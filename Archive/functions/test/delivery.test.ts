import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { onEmailCreated } from "../src/delivery";
import { buildEmail } from "../src/templates/email";
import { db, stopEnv, waitOptions } from "./helpers";

// Using testMail for direct calls so the emulator doesn't process the same email.
const mail = db.collection("testMail").doc();
const queued = db.collection("mail").doc();
const send = vi.fn<typeof fetch>();

// Matching the document written by the account email functions.
const email = {
    to: ["archive@example.com"],
    message: buildEmail("verify", "https://example.com/verify"),
    expiresAt: Timestamp.fromMillis(Date.now() + 86400000)
};

const createEmailEvent = async (overrides: Partial<typeof email> = {}) => {
    await mail.create({ ...email, ...overrides });

    return {
        params: { mailId: mail.id },
        data: await mail.get()
    } as Parameters<typeof onEmailCreated.run>[0];
};

// Replacing the external request and secret while keeping Firestore writes local.
beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubGlobal("fetch", send);
});

afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    send.mockReset();

    await Promise.all([mail.delete(), queued.delete()]);
});

afterAll(stopEnv);

describe("onEmailCreated", () => {
    it("processes the real mail collection without sending from the emulator", async () => {
        await queued.create(email);

        // Waiting for the separate Functions emulator to update the document.
        await vi.waitFor(async () => {
            expect((await queued.get()).get("delivery.state")).toBe("SKIPPED");
        }, waitOptions);
    }, 30000);

    it("sends both formats once and saves the provider's message ID", async () => {
        const event = await createEmailEvent();
        send.mockResolvedValueOnce(Response.json({ id: "email-1" }));

        // Replaying the original event after the first request succeeds.
        await onEmailCreated.run(event);
        await onEmailCreated.run(event);

        expect(send).toHaveBeenCalledTimes(1);
        const [url, request] = send.mock.calls[0];
        expect(url).toBe("https://api.resend.com/emails");
        expect(request?.headers).toMatchObject({ Authorization: "Bearer test-key" });
        expect(JSON.parse(String(request?.body))).toEqual({
            from: "Archive <noreply@usearchive.app>",
            to: email.to,
            ...email.message
        });

        expect((await mail.get()).get("delivery")).toMatchObject({ state: "ACCEPTED", id: "email-1" });
    });

    it("reuses the same key after a timeout or a temporary rejection", async () => {
        const event = await createEmailEvent();
        send.mockRejectedValueOnce(new Error("Timeout"))
            .mockResolvedValueOnce(new Response(null, { status: 429 }))
            .mockResolvedValueOnce(Response.json({ id: "email-2" }));

        // Firebase retries failed invocations with the original creation snapshot.
        await expect(onEmailCreated.run(event)).rejects.toThrow("Email request failed");
        await expect(onEmailCreated.run(event)).rejects.toThrow("Temporary email delivery failure");
        expect((await mail.get()).get("delivery.state")).toBe("RETRYING");

        await onEmailCreated.run(event);

        for (const [, request] of send.mock.calls) {
            expect(request?.headers).toMatchObject({ "Idempotency-Key": `archive/${mail.id}` });
        }
        expect((await mail.get()).get("delivery.state")).toBe("ACCEPTED");
    });

    it("stops on a permanent rejection without storing the response body", async () => {
        const event = await createEmailEvent();
        send.mockResolvedValueOnce(new Response("Private details", { status: 422 }));

        await onEmailCreated.run(event);
        await onEmailCreated.run(event);

        expect(send).toHaveBeenCalledTimes(1);
        expect((await mail.get()).get("delivery")).toEqual({
            state: "FAILED", status: 422, updatedAt: expect.any(Timestamp)
        });
    });

    it("rejects a queued action link with multiple recipients", async () => {
        const event = await createEmailEvent({ to: [...email.to, "other@example.com"] });

        await onEmailCreated.run(event);

        expect((await mail.get()).get("delivery.state")).toBe("FAILED");
        expect(send).not.toHaveBeenCalled();
    });

    it("skips expired mail and leaves deleted documents alone", async () => {
        // Simulating a retry before and after Firestore's TTL cleanup.
        const event = await createEmailEvent({ expiresAt: Timestamp.fromMillis(0) });

        await onEmailCreated.run(event);
        expect((await mail.get()).get("delivery.state")).toBe("EXPIRED");

        await mail.delete();
        await onEmailCreated.run(event);
        expect((await mail.get()).exists).toBe(false);
        expect(send).not.toHaveBeenCalled();
    });
});

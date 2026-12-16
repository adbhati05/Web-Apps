import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initializeApp, deleteApp } from "firebase/app";
import { getAuth as getClientAuth, connectAuthEmulator, checkActionCode, applyActionCode } from "firebase/auth";
import { getAuth } from "firebase-admin/auth";
import { createHash } from "node:crypto";
import { sendVerificationReceipt, changePassword, requestEmailChange, requestPasswordReset, requestVerification } from "../src/emails";
import { db, requestFor, stopEnv } from "./helpers";

// Use the same signed-out SDK as the action pages, connected only to the local Auth emulator.
const app = initializeApp({ projectId: "demo-archive", apiKey: "demo" }, "email-actions");
const client = getClientAuth(app);
connectAuthEmulator(client, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });

afterAll(async () => {
    await deleteApp(app);
    await stopEnv();
});

// Keeping the current and proposed addresses separate so each test can verify the recipient.
const uid = db.collection("users").doc().id.toLowerCase();
const email = uid + "@example.com";
const next = uid + "-new@example.com";

// Looking up only the mail and cooldown documents created for these addresses.
const mail = (address: string) => db.collection("mail").where("to", "array-contains", address);
const limit = (action: string, address: string) =>
    db.collection("emailLimits").doc(createHash("sha256").update(action + ":" + address).digest("hex"));

// Creating a fresh Auth account and routing reset links to the local app.
beforeEach(async () => {
    vi.stubEnv("APP_ORIGIN", "http://localhost:5173");
    await getAuth().createUser({ uid, email, password: "TestPass1!" });
});

// Restoring the environment and clearing delivery state between tests.
afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();

    await getAuth().deleteUser(uid);

    // Checking both recipients because an email change targets the proposed address.
    for (const address of [email, next]) {
        const messages = await mail(address).get();
        await Promise.all(messages.docs.map(doc => doc.ref.delete()));
        await Promise.all(["verify", "reset", "change"].map(action => limit(action, address).delete()));
    }
});

// Exercise the Auth emulator's one-time code endpoint without sending real email.
const reset = (oobCode: string) => fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=demo`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ oobCode, newPassword: "Changed2!" }) }
);

describe("authentication emails", () => {
    it("rejects signed-out verification and stale credentials for sensitive changes", async () => {
        // Simulating a signed-in account whose last authentication is too old.
        const request = requestFor(uid, { email: next, password: "TestNew2!" });
        request.auth!.token.auth_time = 1;

        await expect(changePassword.run(request)).rejects.toMatchObject({ code: "failed-precondition" });
        await expect(requestEmailChange.run(request)).rejects.toMatchObject({ code: "failed-precondition" });

        // Removing the identity entirely to test a signed-out verification request.
        delete request.auth;
        await expect(requestVerification.run(request)).rejects.toMatchObject({ code: "unauthenticated" });
        expect((await mail(email).get()).empty).toBe(true);
    });

    it("uses the signed-in address and rate limits resends", async () => {
        // Submitting a different address to check that verification uses the address in Auth.
        const request = requestFor(uid, { email: next });
        await requestVerification.run(request);

        // Requesting a second link before the one-minute cooldown expires.
        await expect(requestVerification.run(request)).rejects.toMatchObject({ code: "resource-exhausted" });

        // Checking both message formats and confirming nothing reached the submitted address.
        const messages = await mail(email).get();
        expect(messages.size).toBe(1);
        expect(messages.docs[0].get("message.html")).toContain("Verify email");
        expect(messages.docs[0].get("message.text")).toContain("oobCode=");
        expect((await mail(next).get()).empty).toBe(true);
    });

    it.each(["verify", "change"] as const)("confirms the branded %s link and queues one receipt", async action => {
        const recipient = action === "verify" ? email : next;
        if (action === "verify") await requestVerification.run(requestFor(uid));
        else await requestEmailChange.run(requestFor(uid, { email: next }));

        // Checking the actual link delivered to a browser that isn't signed in.
        const text = (await mail(recipient).get()).docs[0].get("message.text");
        const link = new URL(text.match(/http[^\s]+/)[0]);
        expect(link.origin).toBe("http://localhost:5173");
        expect(link.pathname).toBe(action === "verify" ? "/verify-email" : "/confirm-email-change");
        expect(link.searchParams.get("mode")).toBe(action === "verify" ? "verifyEmail" : "verifyAndChangeEmail");

        // A recipient supplied by the browser must never override the private queue.
        const code = link.searchParams.get("oobCode")!;
        const request = requestFor("", { code, email: "wrong@example.com" });
        delete request.auth;
        await sendVerificationReceipt.run(request);
        expect((await mail(recipient).get()).size).toBe(1);

        // Checking the operation and target before applying it, just like the branded pages.
        const info = await checkActionCode(client, code);
        expect(info.operation).toBe(action === "verify" ? "VERIFY_EMAIL" : "VERIFY_AND_CHANGE_EMAIL");
        expect(info.data.email).toBe(recipient);

        await applyActionCode(client, code);
        await expect(applyActionCode(client, code)).rejects.toThrow();
        expect(await getAuth().getUser(uid)).toMatchObject({ email: recipient, emailVerified: true });

        // Two simultaneous callbacks should still produce a single link-free confirmation.
        await Promise.all([sendVerificationReceipt.run(request), sendVerificationReceipt.run(request)]);
        const messages = await mail(recipient).get();
        expect(messages.size).toBe(2);
        const receipt = messages.docs.find(doc => doc.get("message.subject") === "Archive | Email verified");
        expect(receipt?.get("message.html")).toContain("Your email address has been verified");
        expect(receipt?.get("message.html")).not.toContain("href=");
    });

    it("can retry after a failed send and the cooldown", async () => {
        // Failing link generation once so the queue should remain empty.
        vi.spyOn(getAuth(), "generateEmailVerificationLink").mockRejectedValueOnce(new Error("Offline"));
        await expect(requestVerification.run(requestFor(uid))).rejects.toThrow("Offline");
        expect((await mail(email).get()).empty).toBe(true);

        // Expiring the cooldown in Firestore so the retry can run immediately.
        await limit("verify", email).update({ expiresAt: new Date(0) });
        await requestVerification.run(requestFor(uid));
        expect((await mail(email).get()).size).toBe(1);
    });

    it("sends an email change link to the new address without changing it yet", async () => {
        // Requesting confirmation at the proposed address.
        await requestEmailChange.run(requestFor(uid, { email: next }));

        // Checking that the original login stays active until the action code is used.
        expect((await mail(next).get()).docs[0].get("message.text")).toContain("oobCode=");
        expect((await getAuth().getUser(uid)).email).toBe(email);
    });

    it("returns the same response for unknown addresses and queues a single-use reset link", async () => {
        // Requesting resets for a registered address and an unused address.
        const known = await requestPasswordReset.run(requestFor("", { email }));
        const unknown = await requestPasswordReset.run(requestFor("", { email: next }));

        // The caller sees the same result, but only the registered address should receive a link.
        expect(known).toBe(unknown);
        expect((await mail(next).get()).empty).toBe(true);

        // Reading the link from the plain-text email to check the app route.
        const text = (await mail(email).get()).docs[0].get("message.text");
        const link = new URL(text.match(/http[^\s]+/)[0]);
        expect(link.pathname).toBe("/reset-password");

        // Redeeming the code once, then checking that reused and invalid codes fail.
        const code = link.searchParams.get("oobCode")!;
        expect((await reset(code)).ok).toBe(true);
        expect((await reset(code)).ok).toBe(false);
        expect((await reset("invalid")).ok).toBe(false);
    });

    it("queues a password-free notification only after a successful change", async () => {
        // Rejecting a weak password should leave the mail queue empty.
        await expect(changePassword.run(requestFor(uid, { password: "short" }))).rejects.toThrow();
        expect((await mail(email).get()).empty).toBe(true);

        // Changing the password with a recently authenticated request.
        const password = "DifferentPass1!";
        await changePassword.run(requestFor(uid, { password }));

        // Inspecting the entire queued document for accidental password disclosure.
        const messages = await mail(email).get();
        expect(messages.size).toBe(1);
        expect(JSON.stringify(messages.docs[0].data())).not.toContain(password);
    });
});

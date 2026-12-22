import { afterAll, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { notifyRecipient } from "../src/push";
import { db, stopEnv, waitOptions } from "./helpers";

afterAll(stopEnv);

describe("chat previews", () => {
    it("keeps the newest message through late writes, edits and unsends", async () => {
        // Using a new chat so the preview starts empty.
        const chat = db.collection("chats").doc();
        const messages = chat.collection("messages");
        const latest = messages.doc();
        const createdAt = Timestamp.now();

        try {
            // Writing the message without a preview to trigger onMessageCreated.
            await chat.set({ participantIds: ["a", "b"] });
            await latest.set({ senderId: "a", text: "first", createdAt });

            // Waiting for the initial preview before testing later changes.
            await vi.waitFor(async () => {
                expect((await chat.get()).get("lastMessage.text")).toBe("first");
            }, waitOptions);

            // The older send arrives late and must never replace the newer preview.
            await messages.add({ senderId: "b", text: "old", createdAt: Timestamp.fromMillis(10) });

            // Editing the newer message while the older send may still be processing.
            await latest.update({ text: "edited", editedAt: Timestamp.now() });

            // Checking that the chat list picks up the edit.
            await vi.waitFor(async () => {
                expect((await chat.get()).get("lastMessage.text")).toBe("edited");
            }, waitOptions);

            // Unsending the latest message after its edited text has appeared.
            await latest.delete();

            // Checking that unsending clears the text and preserves the original send time.
            await vi.waitFor(async () => {
                const parent = await chat.get();
                expect(parent.get("lastMessage")).toMatchObject({ text: "", unsent: true, messageId: latest.id });
                expect(parent.get("updatedAt").isEqual(createdAt)).toBe(true);
            }, waitOptions);
        } finally {
            // Removing the test chat and its remaining message.
            await db.recursiveDelete(chat);
        }
    }, 90000);

    it("sends only to opted-in devices and removes expired tokens", async () => {
        const uid = db.collection("users").doc().id;
        const devices = db.doc(`users/${uid}/private/tokens`);

        // Simulating one successful push and one expired device without contacting FCM.
        const send = vi.spyOn(getMessaging(), "sendEachForMulticast").mockResolvedValue({
            successCount: 1,
            failureCount: 1,
            responses: [{ success: true }, { success: false, error: {
                code: "messaging/registration-token-not-registered", message: "Expired", toJSON: () => ({})
            } }]
        });

        try {
            // Checking that a missing token document skips delivery.
            await notifyRecipient(uid, { action: "message", chatId: "chat1" });
            expect(send).not.toHaveBeenCalled();

            // Registering both tokens in the same order as the mocked responses.
            await devices.set({ devices: ["current", "expired"] });
            await notifyRecipient(uid, { action: "message", chatId: "chat1" });

            // Checking the outgoing payload and confirming only the expired registration was removed.
            expect(send).toHaveBeenCalledWith({ tokens: ["current", "expired"], data: { action: "message", chatId: "chat1" } });
            expect((await devices.get()).get("devices")).toEqual(["current"]);
        } finally {
            // Restoring the Firebase Messaging method and removing the test registrations.
            send.mockRestore();
            await devices.delete();
        }
    });
});

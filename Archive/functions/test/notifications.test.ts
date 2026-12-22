import { afterAll, describe, expect, it, vi } from "vitest";
import { getMessaging } from "firebase-admin/messaging";
import { recordActivity } from "../src/notifications";
import { db, stopEnv, waitOptions } from "./helpers";

afterAll(stopEnv);

// Give each test its own users and post so delayed triggers can't affect another case.
const fixture = async () => {
    const users = db.collection("users");
    const owner = users.doc();
    const actor = users.doc();
    const post = db.collection("posts").doc();
    const inbox = owner.collection("notifications");
    const like = post.collection("likes").doc(actor.id);

    await owner.set({ username: "owner" });
    await actor.set({ username: "actor" });
    await post.set({ uid: owner.id });

    // Deleting the test users also clears their notifications, blocks and browser registrations.
    const cleanup = async () => {
        for (const ref of [post, owner, actor]) await db.recursiveDelete(ref);
    };

    return { owner, actor, post, inbox, like, cleanup };
};

describe("Activity notifications", () => {
    it("sends a single private activity link across retries and skips disconnected browsers", async () => {
        const { owner, actor, inbox, cleanup } = await fixture();
        const devices = owner.collection("private").doc("tokens");

        // Use a separate path so the emulator trigger can't race the mocked delivery.
        const post = db.collection("testPosts").doc();
        const like = post.collection("likes").doc(actor.id);
        const send = vi.spyOn(getMessaging(), "sendEachForMulticast").mockResolvedValue({
            successCount: 1, failureCount: 0, responses: [{ success: true }]
        });

        try {
            await devices.set({ devices: ["browser"] });
            await post.set({ uid: owner.id });
            await like.set({ uid: actor.id });
            const original = await like.get();

            // Running both calls together to check that only one gets to send the push.
            await Promise.all([recordActivity(original, "postLike"), recordActivity(original, "postLike")]);
            const alert = (await inbox.get()).docs[0];
            expect(send).toHaveBeenCalledWith({ tokens: ["browser"], data: { action: "activity", id: alert.id } });
            expect(send).toHaveBeenCalledTimes(1);

            // Disconnecting push still leaves the new comment in the drawer.
            await devices.delete();
            const comment = await post.collection("comments").add({ uid: actor.id, comment: "Private text" });
            await recordActivity(await comment.get(), "comment");
            expect((await inbox.get()).size).toBe(2);
            expect(send).toHaveBeenCalledTimes(1);
        } finally {
            send.mockRestore();
            await db.recursiveDelete(post);
            await cleanup();
        }
    }, 60000);

    it("preserves read state on retries and removes only the undone like or follow", async () => {
        const { owner, actor, inbox, like, cleanup } = await fixture();
        const follow = owner.collection("followers").doc(actor.id);

        try {
            await like.set({ uid: actor.id });
            const first = await like.get();
            await vi.waitFor(async () => expect((await inbox.get()).size).toBe(1), waitOptions);

            // A duplicate delivery must leave the original read flag intact.
            const alert = (await inbox.get()).docs[0];
            expect(alert.data()).toMatchObject({ type: "postLike", actorId: actor.id, read: false });
            expect(alert.data()).not.toHaveProperty("commentId");
            await alert.ref.update({ read: true });
            await recordActivity(first, "postLike");
            expect((await alert.ref.get()).get("read")).toBe(true);

            // Reuse the same path before replaying the old event.
            await like.delete();
            await like.set({ uid: actor.id });
            await recordActivity(first, "postLike");

            // Writing both halves of the follow, just like the app does. Only one notification should show up.
            await follow.set({ uid: actor.id });
            await actor.collection("following").doc(owner.id).set({ uid: owner.id });

            await vi.waitFor(async () => {
                expect((await alert.ref.get()).exists).toBe(false);
                expect((await inbox.get()).docs.map(d => d.get("type")).sort()).toEqual(["follow", "postLike"]);
            }, waitOptions);

            await follow.delete();
            await like.delete();
            await vi.waitFor(async () => expect((await inbox.get()).empty).toBe(true), waitOptions);
        } finally {
            await cleanup();
        }
    }, 90000);

    it("routes comments, targeted replies and nested likes to their authors and cleans up the thread", async () => {
        const { owner, actor, post, inbox, cleanup } = await fixture();
        const other = actor.collection("notifications");
        const comment = post.collection("comments").doc();
        const reply = comment.collection("replies").doc();

        try {
            // The two users like each other's rows so we can check which inbox each like ends up in.
            await comment.set({ uid: actor.id });
            await comment.collection("likes").doc(owner.id).set({ uid: owner.id });
            await reply.set({ uid: owner.id });
            await reply.collection("likes").doc(actor.id).set({ uid: actor.id });

            // Responding to the post owner's reply should notify them exactly once.
            await comment.collection("replies").add({ uid: actor.id, replyTo: { id: reply.id, uid: owner.id } });
            await vi.waitFor(async () => {
                expect((await inbox.get()).docs.map(d => d.get("type")).sort()).toEqual(["comment", "reply", "replyLike"]);
                expect((await other.get()).docs.map(d => d.get("type")).sort()).toEqual(["commentLike", "reply"]);
            }, waitOptions);

            // Deleting just the top-level comment lets the triggers handle its replies, likes and corresponding alerts.
            await comment.delete();
            await vi.waitFor(async () => {
                expect((await inbox.get()).empty).toBe(true);
                expect((await other.get()).empty).toBe(true);
            }, waitOptions);
        } finally {
            await cleanup();
        }
    }, 90000);

    it("skips self actions, muted categories and blocked pairs in either direction", async () => {
        const { owner, actor, post, inbox, like, cleanup } = await fixture();

        try {
            const ownLike = post.collection("likes").doc(owner.id);
            await ownLike.set({ uid: owner.id });
            await recordActivity(await ownLike.get(), "postLike");

            const settings = owner.collection("private").doc("settings");
            await settings.set({ notifications: { likes: false } });
            await like.set({ uid: actor.id });
            await recordActivity(await like.get(), "postLike");
            expect((await inbox.get()).empty).toBe(true);

            // Blocking clears previous alerts as well as suppressing future ones.
            await post.collection("comments").add({ uid: actor.id });
            await vi.waitFor(async () => expect((await inbox.get()).size).toBe(1), waitOptions);
            await actor.collection("blocked").doc(owner.id).set({ uid: owner.id });
            await vi.waitFor(async () => expect((await inbox.get()).empty).toBe(true), waitOptions);

            // Turning likes back on to make sure the block alone keeps the replayed like out of the inbox.
            await settings.delete();
            await recordActivity(await like.get(), "postLike");
            const follow = actor.collection("followers").doc(owner.id);
            await follow.set({ uid: owner.id });
            await recordActivity(await follow.get(), "follow");
            expect((await inbox.get()).empty).toBe(true);
            expect((await actor.collection("notifications").get()).empty).toBe(true);
        } finally {
            await cleanup();
        }
    }, 90000);
});

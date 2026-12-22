import { afterAll, describe, expect, it, vi } from "vitest";
import { getAuth } from "firebase-admin/auth";
import { deleteAccount, signUp } from "../src/account";
import { bucket, db, requestFor, stopEnv, uploadTestImage, waitOptions } from "./helpers";

afterAll(stopEnv);

// Generating a unique username and matching email for each registration attempt.
const credentials = () => {
    const username = db.collection("users").doc().id.slice(0, 14).toLowerCase();
    return { username, email: username + "@example.com", displayName: "Test", password: "TestPass1!" };
};

describe("signUp", () => {
    it("reserves a lowercase name before Auth creation and releases it after an Auth failure", async () => {
        // Preparing two identities so the username and email conflicts can be tested independently.
        const data = credentials();
        const other = credentials();
        const claim = db.collection("usernames").doc(data.username);
        const second = db.collection("usernames").doc(other.username);

        // Submitting the name in uppercase to check how the claim is stored.
        await signUp.run(requestFor("", { ...data, username: data.username.toUpperCase() }));
        const user = await getAuth().getUserByEmail(data.email);
        const profile = db.collection("users").doc(user.uid);

        try {
            // Checking that the lowercase claim points to the Auth user and the public profile omits email.
            expect((await claim.get()).get("uid")).toBe(user.uid);
            expect((await profile.get()).data()).toMatchObject({ username: data.username, postCount: 0 });
            expect((await profile.get()).get("email")).toBeUndefined();

            // Reusing the username must fail before Auth creates a second account.
            await expect(signUp.run(requestFor("", { ...other, username: data.username }))).rejects.toMatchObject({ code: "already-exists" });
            await expect(getAuth().getUserByEmail(other.email)).rejects.toMatchObject({ code: "auth/user-not-found" });

            // Reusing the email fails later, so the newly reserved name should be available again.
            await expect(signUp.run(requestFor("", { ...data, username: other.username }))).rejects.toMatchObject({ code: "already-exists" });
            expect((await second.get()).exists).toBe(false);
        } finally {
            // Removing the test account and both possible claims from the emulators.
            await Promise.all([profile.delete(), claim.delete(), second.delete(), getAuth().deleteUser(user.uid)]);
        }
    }, 30000);

    // Checking both length boundaries and an invalid character directly against the callable.
    it.each(["ab", "two words", "a".repeat(17)])("rejects invalid username %s", async username => {
        await expect(signUp.run(requestFor("", { ...credentials(), username }))).rejects.toMatchObject({ code: "invalid-argument" });
    });

    it("rejects weak passwords", async () => {
        // Bypassing the sign-up form to exercise server-side password validation.
        await expect(signUp.run(requestFor("", { ...credentials(), password: "weak" }))).rejects.toMatchObject({ code: "invalid-argument" });
    });
});

describe("deleteAccount", () => {
    it("requires recent authentication", async () => {
        // Backdating the last sign-in while keeping the caller authenticated.
        const request = requestFor("stale");
        request.auth!.token.auth_time = 1;

        await expect(deleteAccount.run(request)).rejects.toMatchObject({ code: "failed-precondition" });
    });

    it("removes account data, mirrors and shared chats while preserving another profile", async () => {
        // Registering the account through the same callable used by the sign-up form.
        const data = credentials();
        await signUp.run(requestFor("", data));

        // Using a second profile to check which records and images should survive.
        const { uid } = await getAuth().getUserByEmail(data.email);
        const user = db.collection("users").doc(uid);
        const other = db.collection("users").doc();
        const post = db.collection("posts").doc();
        const own = db.collection("posts").doc();
        const chat = db.collection("chats").doc();

        const image = bucket.file(`profile/${uid}/123.jpg`);
        const claim = db.collection("usernames").doc(data.username);
        const postImage = bucket.file(`posts/${uid}/123.jpg`);
        const otherImage = bucket.file(`posts/${other.id}/123.jpg`);

        // Including both sides of the follows, private records and activity on the other user's post.
        const thread = post.collection("comments").doc();
        const removedThread = post.collection("comments").doc();
        const nested = removedThread.collection("replies").doc();
        const incoming = user.collection("notifications").doc();
        const outgoing = other.collection("notifications").doc();
        const records = [
            user.collection("following").doc(other.id),
            user.collection("followers").doc(other.id),
            user.collection("archive").doc(),
            user.collection("fits").doc(),
            user.collection("private").doc("settings"),
            other.collection("followers").doc(uid),
            other.collection("following").doc(uid),
            other.collection("blocked").doc(uid),
            post.collection("likes").doc(uid),
            thread.collection("replies").doc(),
            removedThread
        ];

        try {
            // The other user's thread should survive without the deleted user's reply.
            const batch = db.batch();
            batch.set(other, { followerCount: 1, followingCount: 1 });
            batch.set(post, { uid: other.id, likeCount: 1, commentCount: 2 });
            batch.set(thread, { uid: other.id, replyCount: 1 });

            // The other author's reply belongs to the thread being removed, so it must go too.
            batch.set(nested, { uid: other.id });

            // Removing an account also clears its activity from the other inbox.
            batch.set(incoming, { actorId: other.id });
            batch.set(outgoing, { actorId: uid });
            batch.set(own, { uid, imageURL: await uploadTestImage(postImage) });
            batch.set(chat, { participantIds: [uid, other.id] });
            for (const ref of records) batch.set(ref, { uid });

            await batch.commit();
            await Promise.all([uploadTestImage(image), uploadTestImage(otherImage)]);

            // A supplied UID must never redirect deletion to a different account.
            await deleteAccount.run(requestFor(uid, { uid: other.id }));

            // Checking that the account's documents and both image folders were cleared.
            const deleted = await db.getAll(user, claim, chat, own, incoming, outgoing, ...records);
            expect(deleted.every(doc => !doc.exists)).toBe(true);
            expect((await image.exists())[0]).toBe(false);
            expect((await postImage.exists())[0]).toBe(false);

            // Confirming the other profile and image survived with corrected follow counts.
            expect((await otherImage.exists())[0]).toBe(true);
            expect((await other.get()).data()).toMatchObject({ followerCount: 0, followingCount: 0 });

            // Checking Auth separately because removing a profile alone leaves the login active.
            await expect(getAuth().getUser(uid)).rejects.toMatchObject({ code: "auth/user-not-found" });

            // The comment trigger can finish after the deletion callable returns.
            await vi.waitFor(async () => {
                expect((await post.get()).data()).toMatchObject({ commentCount: 1, likeCount: 0 });
                expect((await nested.get()).exists).toBe(false);
                expect((await thread.get()).get("replyCount")).toBe(0);
            }, waitOptions);
        } finally {
            // Cleaning up only these accounts and images, even when an assertion fails.
            await Promise.all([user, other, post, own, chat, claim].map(ref => db.recursiveDelete(ref)));
            await Promise.all([image, postImage, otherImage].map(file => file.delete({ ignoreNotFound: true })));
            await getAuth().deleteUsers([uid]);
        }
    }, 60000);
});

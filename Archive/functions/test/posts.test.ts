import { describe, it, expect, afterAll, vi } from "vitest";
import { onPostDeleted, onReplyCreated, refreshCounts } from "../src/posts";
import { getStorage } from "firebase-admin/storage";
import { FieldPath, type DocumentReference } from "firebase-admin/firestore";
import { db, bucket, getImageURL, uploadTestImage, stopEnv, waitOptions } from "./helpers";

// Using testPosts for direct calls so the emulator doesn't trigger a second deletion.
const createPostRefs = (collection: "posts" | "testPosts") => {
    const postRef = db.collection(collection).doc();
    const likeRef = postRef.collection("likes").doc("userA");
    const commentRef = postRef.collection("comments").doc("comment1");
    const commentLikeRef = commentRef.collection("likes").doc("userB");

    return { postRef, likeRef, commentRef, commentLikeRef };
};

// Capturing the post before deletion to simulate the Firestore event.
const createPostDeletionEvent = async (postRef: DocumentReference) => {
    const snapshot = await postRef.get();

    await postRef.delete();

    return {
        params: {
            postId: postRef.id
        },
        data: snapshot
    } as Parameters<typeof onPostDeleted.run>[0];
};

// Closing the testing environment once all tests in this file have finished.
afterAll(stopEnv);

describe("onPostDeleted", () => {
    it("deletes a post's likes, comments, and nested comment likes", async () => {
        const { postRef, likeRef, commentRef, commentLikeRef } = createPostRefs("posts");

        // Creating the test post, its like, a comment, and a like on that comment.
        const batch = db.batch();

        batch.set(postRef, {
            uid: "testUser1",
            username: "john",
            caption: "Testing post cleanup",
            likeCount: 1,
            commentCount: 1
        });

        batch.set(likeRef, {
            uid: "userA"
        });

        batch.set(commentRef, {
            uid: "userA",
            comment: "Nice outfit!",
            likeCount: 1
        });

        batch.set(commentLikeRef, {
            uid: "userB"
        });

        await batch.commit();

        // Confirming the documents exist before testing their deletion.
        expect((await likeRef.get()).exists).toBe(true);
        expect((await commentRef.get()).exists).toBe(true);
        expect((await commentLikeRef.get()).exists).toBe(true);

        // Deleting the parent document to trigger onPostDeleted.
        await postRef.delete();

        // Waiting for onPostDeleted (Cloud Function) to finish removing the associated docs.
        await vi.waitFor(async () => {
            expect((await likeRef.get()).exists).toBe(false);
            expect((await commentRef.get()).exists).toBe(false);
            expect((await commentLikeRef.get()).exists).toBe(false);
        }, {
            timeout: 15000,
            interval: 200
        });
    }, 20000); // Max duration of 20 seconds.

    it("deletes a post's associated image from Storage", async () => {
        // Creating a unique post reference and test user ID.
        const postRef = db.collection("posts").doc();
        const userId = postRef.id;

        // Uploading the post image to the Storage emulator.
        const imageRef = bucket.file(`posts/${userId}/${Date.now()}.jpg`);
        const imageURL = await uploadTestImage(imageRef);

        // Creating the test post with its associated image URL.
        await postRef.set({
            uid: userId,
            username: "john",
            caption: "Testing post image cleanup",
            imageURL,
            likeCount: 0,
            commentCount: 0
        });

        // Confirming the image exists before testing its deletion.
        expect((await imageRef.exists())[0]).toBe(true);

        // Deleting the parent document to trigger onPostDeleted.
        await postRef.delete();

        // Waiting for onPostDeleted to remove the associated image.
        await vi.waitFor(async () => {
            expect((await imageRef.exists())[0]).toBe(false);
        }, {
            timeout: 15000,
            interval: 200
        });
    }, 20000);

    // Checking idempotency by processing the same deletion event twice.
    it("handles repeated processing of the same post deletion", async () => {
        const { postRef, likeRef } = createPostRefs("testPosts");
        const userId = postRef.id;

        const imageRef = bucket.file(`posts/${userId}/${Date.now()}.jpg`);
        const imageURL = await uploadTestImage(imageRef);

        // Creating the test post and an associated like.
        await postRef.set({
            uid: userId,
            imageURL
        });

        await likeRef.set({
            uid: "userA"
        });

        // Confirming the image and like exist before testing deletion.
        expect((await imageRef.exists())[0]).toBe(true);
        expect((await likeRef.get()).exists).toBe(true);

        // Simulating the deletion event received by onPostDeleted.
        const event = await createPostDeletionEvent(postRef);

        // Processing the deletion event for the first time.
        await onPostDeleted.run(event);

        // Confirming the associated documents and image were deleted.
        expect((await likeRef.get()).exists).toBe(false);
        expect((await imageRef.exists())[0]).toBe(false);

        // Processing the same event again after cleanup has already occurred.
        await onPostDeleted.run(event);

        // Confirming repeated execution leaves the data deleted.
        expect((await likeRef.get()).exists).toBe(false);
        expect((await imageRef.exists())[0]).toBe(false);
    }, 20000);

    it("preserves images belonging to another user", async () => {
        // Referencing an image outside the post owner's folder.
        const { postRef, likeRef } = createPostRefs("testPosts");
        const imageOwnerId = db.collection("users").doc().id;
        const imageRef = bucket.file(`posts/${imageOwnerId}/${Date.now()}.jpg`);

        try {
            const imageURL = await uploadTestImage(imageRef);

            await postRef.set({ uid: postRef.id, imageURL });
            await likeRef.set({ uid: "userA" });

            // Confirming the image and like exist before testing deletion.
            expect((await imageRef.exists())[0]).toBe(true);
            expect((await likeRef.get()).exists).toBe(true);

            // Simulating the deletion event received by onPostDeleted.
            const event = await createPostDeletionEvent(postRef);

            // Processing the deletion event.
            await onPostDeleted.run(event);

            // Confirming Firestore cleanup occurred while preserving the other user's image.
            expect((await likeRef.get()).exists).toBe(false);
            expect((await imageRef.exists())[0]).toBe(true);
        } finally {
            // Removing the remaining test data from the emulators.
            await db.recursiveDelete(postRef);
            await imageRef.delete({ ignoreNotFound: true });
        }
    }, 20000);

    // Constructing the expected Storage emulator URL prefix.
    const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    const prefix = `http://${host}/v0/b/${bucket.name}/o/`;

    it.each([
        {
            scenario: "a malformed URL",
            imageURL: "invalid-url"
        },
        {
            scenario: "an incorrect hostname",
            imageURL: `https://example.com/v0/b/${bucket.name}/o/posts%2FtestUser1%2F123.jpg`
        },
        {
            scenario: "an incorrect Storage bucket",
            imageURL: `http://${host}/v0/b/another-bucket/o/posts%2FtestUser1%2F123.jpg`
        },
        {
            scenario: "an incorrect folder",
            imageURL: getImageURL("profiles/testUser1/123.jpg")
        },
        {
            scenario: "an unsupported file extension",
            imageURL: getImageURL("posts/testUser1/123.png")
        },
        {
            scenario: "an invalid filename",
            imageURL: getImageURL("posts/testUser1/outfit.jpg")
        },
        {
            scenario: "an improperly encoded URL",
            imageURL: `${prefix}posts%2FtestUser1%2F%ZZ.jpg`
        },
        {
            scenario: "a non-string image URL",
            imageURL: 123
        }
    ])("skips image deletion for $scenario", async ({ imageURL }) => {
        const { postRef, likeRef } = createPostRefs("testPosts");

        // Ensuring the Cloud Function uses the same bucket instance as the test.
        const bucketSpy = vi.spyOn(getStorage(), "bucket").mockReturnValue(bucket);

        // Monitoring attempts to reference files in Storage.
        const fileSpy = vi.spyOn(bucket, "file");

        try {
            // Creating a test post containing an invalid image URL.
            await postRef.set({
                uid: "testUser1",
                imageURL
            });

            await likeRef.set({
                uid: "userA"
            });

            // Confirming the like exists before testing deletion.
            expect((await likeRef.get()).exists).toBe(true);

            // Simulating the deletion event received by onPostDeleted.
            const event = await createPostDeletionEvent(postRef);

            // Processing the deletion event.
            await onPostDeleted.run(event);

            // Confirming Firestore cleanup occurred without referencing a Storage file.
            expect((await likeRef.get()).exists).toBe(false);
            expect(fileSpy).not.toHaveBeenCalled();
        } finally {
            // Restoring the original Storage methods.
            fileSpy.mockRestore();
            bucketSpy.mockRestore();

            // Removing any remaining test documents.
            await db.recursiveDelete(postRef);
        }
    }, 20000);

    it("preserves unrelated posts and their associated data", async () => {
        // Keeping both images in the same folder to check that only one is removed.
        const postA = createPostRefs("testPosts");
        const postB = createPostRefs("testPosts");
        const userId = postA.postRef.id;
        const imageA = bucket.file(`posts/${userId}/123.jpg`);
        const imageB = bucket.file(`posts/${userId}/456.jpg`);

        try {
            const [imageURLA, imageURLB] = await Promise.all([
                uploadTestImage(imageA),
                uploadTestImage(imageB)
            ]);

            // Creating both posts and their associated documents in a single batch.
            const batch = db.batch();

            batch.set(postA.postRef, {
                uid: userId,
                imageURL: imageURLA
            });

            batch.set(postB.postRef, {
                uid: userId,
                imageURL: imageURLB
            });

            batch.set(postA.likeRef, { uid: "userA" });
            batch.set(postB.likeRef, { uid: "userA" });

            batch.set(postA.commentRef, { uid: "userA", comment: "Nice outfit!" });
            batch.set(postB.commentRef, { uid: "userA", comment: "Great outfit!" });

            batch.set(postA.commentLikeRef, { uid: "userB" });
            batch.set(postB.commentLikeRef, { uid: "userB" });

            await batch.commit();

            // Confirming both posts' associated documents and images exist.
            expect((await postA.likeRef.get()).exists).toBe(true);
            expect((await postA.commentRef.get()).exists).toBe(true);
            expect((await postA.commentLikeRef.get()).exists).toBe(true);
            expect((await imageA.exists())[0]).toBe(true);

            expect((await postB.postRef.get()).exists).toBe(true);
            expect((await postB.likeRef.get()).exists).toBe(true);
            expect((await postB.commentRef.get()).exists).toBe(true);
            expect((await postB.commentLikeRef.get()).exists).toBe(true);
            expect((await imageB.exists())[0]).toBe(true);

            // Simulating the deletion event received by onPostDeleted.
            const event = await createPostDeletionEvent(postA.postRef);

            // Processing Post A's deletion event.
            await onPostDeleted.run(event);

            // Confirming Post A and its associated data were deleted.
            expect((await postA.postRef.get()).exists).toBe(false);
            expect((await postA.likeRef.get()).exists).toBe(false);
            expect((await postA.commentRef.get()).exists).toBe(false);
            expect((await postA.commentLikeRef.get()).exists).toBe(false);
            expect((await imageA.exists())[0]).toBe(false);

            // Confirming Post B and its associated data remain intact.
            expect((await postB.postRef.get()).exists).toBe(true);
            expect((await postB.likeRef.get()).exists).toBe(true);
            expect((await postB.commentRef.get()).exists).toBe(true);
            expect((await postB.commentLikeRef.get()).exists).toBe(true);
            expect((await imageB.exists())[0]).toBe(true);
        } finally {
            // Removing any remaining test documents and images.
            await Promise.all([
                db.recursiveDelete(postA.postRef),
                db.recursiveDelete(postB.postRef),
                imageA.delete({ ignoreNotFound: true }),
                imageB.delete({ ignoreNotFound: true })
            ]);
        }
    }, 20000);
});

describe("comment triggers", () => {
    it("recounts comments and removes nested likes after deletion", async () => {
        // Using the posts collection so the Functions emulator runs both comment triggers.
        const { postRef, commentRef, commentLikeRef } = createPostRefs("posts");
        const other = postRef.collection("comments").doc();

        try {
            // Creating two comments and liking only the one we'll delete.
            await postRef.set({ commentCount: 0 });
            await commentRef.set({ uid: "one" });
            await other.set({ uid: "two" });
            await commentLikeRef.set({ uid: "three" });

            // Waiting for both comments to appear in the stored count.
            await vi.waitFor(async () => {
                expect((await postRef.get()).get("commentCount")).toBe(2);
            }, waitOptions);

            // Deleting only the comment leaves its like for onCommentDeleted to remove.
            await commentRef.delete();

            // Checking the updated count, nested like and surviving comment together.
            await vi.waitFor(async () => {
                expect((await postRef.get()).get("commentCount")).toBe(1);
                expect((await commentLikeRef.get()).exists).toBe(false);
                expect((await other.get()).exists).toBe(true);
            }, waitOptions);
        } finally {
            // Removing the remaining post and its second comment.
            await db.recursiveDelete(postRef);
        }
    }, 60000);
});

describe("Reply counts and cleanup", () => {
    it("adds up replies across threads and corrects an older total", async () => {
        const { postRef, commentRef } = createPostRefs("posts");
        const other = postRef.collection("comments").doc();
        const plain = postRef.collection("comments").doc();

        try {
            // Two comments have a reply each. The third never gets a replyCount, like comments from before threads existed.
            await postRef.set({ commentCount: 0 });
            await Promise.all([commentRef, other, plain].map(ref => ref.set({ uid: "userA" })));
            await Promise.all([commentRef, other].map(ref => ref.collection("replies").add({ uid: "userB" })));

            await vi.waitFor(async () => {
                expect((await postRef.get()).get("commentCount")).toBe(5);
            }, waitOptions);
            expect((await plain.get()).get("replyCount")).toBeUndefined();

            // Put back a total that left out the replies, then recount the way the backfill script does.
            await postRef.update({ commentCount: 3 });
            await refreshCounts(postRef.id);
            expect((await postRef.get()).get("commentCount")).toBe(5);
        } finally {
            await db.recursiveDelete(postRef);
        }
    }, 60000);

    it("recounts concurrent replies and ignores late events after deletion", async () => {
        const { postRef, commentRef } = createPostRefs("posts");
        const first = commentRef.collection("replies").doc();
        const second = commentRef.collection("replies").doc();
        const firstLike = first.collection("likes").doc("userB");
        const secondLike = second.collection("likes").doc("userA");

        try {
            // Two authors replying at once should count toward the thread and the post's total.
            await postRef.set({ commentCount: 0 });
            await commentRef.set({ uid: "userA" });
            await Promise.all([first.set({ uid: "userA" }), second.set({ uid: "userB" })]);
            await Promise.all([firstLike.set({ uid: "userB" }), secondLike.set({ uid: "userA" })]);

            await vi.waitFor(async () => {
                expect((await postRef.get()).get("commentCount")).toBe(3);
                expect((await commentRef.get()).get("replyCount")).toBe(2);
            }, waitOptions);

            // A creation event carries a query snapshot of the reply before it's deleted.
            const snapshot = await first.parent.where(FieldPath.documentId(), "==", first.id).get();
            expect(snapshot.size).toBe(1);

            type ReplyEvent = Parameters<typeof onReplyCreated.run>[0];
            const event: Pick<ReplyEvent, "params" | "data"> = {
                params: { postId: postRef.id, commentId: commentRef.id, replyId: first.id },
                data: snapshot.docs[0]
            };

            // Wait for the like and count cleanup before replaying creation so the two checks are independent.
            await first.delete();
            await vi.waitFor(async () => {
                expect((await firstLike.get()).exists).toBe(false);
                expect((await commentRef.get()).get("replyCount")).toBe(1);
                expect((await postRef.get()).get("commentCount")).toBe(2);
            }, waitOptions);

            // Replaying the event shouldn't count the deleted reply again in either place.
            await onReplyCreated.run(event as ReplyEvent);
            expect((await commentRef.get()).get("replyCount")).toBe(1);
            expect((await postRef.get()).get("commentCount")).toBe(2);

            // Removing the parent clears the remaining reply and its likes, even from another author.
            await commentRef.delete();
            await vi.waitFor(async () => {
                expect((await second.get()).exists).toBe(false);
                expect((await secondLike.get()).exists).toBe(false);
                expect((await postRef.get()).get("commentCount")).toBe(0);
            }, waitOptions);

            await onReplyCreated.run(event as ReplyEvent);
            expect((await commentRef.get()).exists).toBe(false);
        } finally {
            await db.recursiveDelete(postRef);
        }
    }, 60000);
});

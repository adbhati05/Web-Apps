import { onDocumentCreated, onDocumentDeleted } from "firebase-functions/v2/firestore";
import { AggregateField, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import * as logger from "firebase-functions/logger";

// Extracting the Storage path from the download URL saved on the post.
const getPostImagePath = (
    imageURL: unknown,
    userId: unknown,
    bucketName: string
): string | null => {
    // Checking the field types before parsing the URL.
    if (typeof imageURL !== "string" || typeof userId !== "string" || !userId) {
        return null;
    }

    // The Functions emulator supplies the Storage emulator's host and port when both are running.
    const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    const origin = host
        ? `http://${host}`
        : "https://firebasestorage.googleapis.com";

    // The bucket name comes before the encoded file path in both local and deployed URLs.
    const prefix = `/v0/b/${bucketName}/o/`;

    try {
        const url = new URL(imageURL);

        // Ensuring the URL points to the expected Storage service and bucket.
        if (url.origin !== origin || !url.pathname.startsWith(prefix)) {
            return null;
        }

        // Using pathname leaves out the download token. Decoding turns %2F back into a slash.
        // Splitting the path lets us check the folder, owner and filename separately.
        const path = decodeURIComponent(url.pathname.slice(prefix.length));
        const parts = path.split("/");

        // Only accepting files directly inside the owner's posts/{uid}/ folder.
        if (parts.length !== 3 || parts[0] !== "posts" || parts[1] !== userId) {
            return null;
        }

        // Archive names uploads with a timestamp and .jpg. Also accept .jpeg files.
        return /^\d+\.jpe?g$/.test(parts[2]) ? path : null;
    } catch {
        // Invalid URLs and improperly encoded paths cannot be used for deletion.
        return null;
    }
};

// This function triggers whenever a post document is deleted from Firestore.
export const onPostDeleted = onDocumentDeleted(
    "posts/{postId}",
    async (event) => {
        // Retrieving the Firestore instance and default Storage bucket.
        const db = getFirestore();
        const bucket = getStorage().bucket();

        // Retrieving the post ID and a snapshot of the document just before deletion.
        const deletedPostId = event.params.postId;
        const deletedPost = event.data;

        // Logging the deletion event to confirm that the function was triggered.
        logger.info("Post deletion detected.", { deletedPostId });

        // Exiting if the snapshot is unavailable.
        if (!deletedPost) {
            logger.error("Deleted post snapshot unavailable.", { deletedPostId });
            return;
        }

        // Reading the image URL and owner's UID from the snapshot.
        const deletedPostData = deletedPost.data();
        const imageURL = deletedPostData.imageURL;
        const userId = deletedPostData.uid;

        // Validating the path before using the Admin SDK to delete the image.
        const imagePath = getPostImagePath(imageURL, userId, bucket.name);

        // Deleting a post document leaves its likes and comments in Firestore.
        // These references point to the remaining subcollections. recursiveDelete also removes each comment's likes.
        const likesRef = deletedPost.ref.collection("likes");
        const commentsRef = deletedPost.ref.collection("comments");

        try {
            await db.recursiveDelete(likesRef);
            await db.recursiveDelete(commentsRef);

            logger.info("Post subcollections deleted successfully.", { deletedPostId });
        } catch (error) {
            logger.error("Error deleting post subcollections.", {
                deletedPostId,
                error
            });

            // Rethrowing so Firebase marks this invocation as failed.
            throw error;
        }

        // Finishing the Firestore cleanup first so an invalid image path can't leave orphaned documents.
        if (!imagePath) {
            logger.warn("Skipping deletion of invalid or missing post image.", { deletedPostId });
            return;
        }

        try {
            // Referencing and deleting the post's image from Firebase Storage.
            const imageRef = bucket.file(imagePath);

            // Account cleanup or an earlier invocation may already have deleted the image.
            await imageRef.delete({ ignoreNotFound: true });

            logger.info("Post image cleanup completed successfully.", { deletedPostId });
        } catch (error) {
            logger.error("Error deleting post image.", {
                deletedPostId,
                error
            });

            throw error;
        }
    }
);

// Refreshing the totals after a comment or reply is added or deleted. The backfill script passes only the post.
// commentCount covers the whole conversation. Each comment's replyCount covers just its own thread.
export const refreshCounts = async (postId: string, commentId?: string) => {
    const db = getFirestore();
    const post = db.collection("posts").doc(postId);
    const comments = post.collection("comments");
    const comment = commentId ? comments.doc(commentId) : null;

    await db.runTransaction(async transaction => {
        // Never recreate a post or comment after a cascading deletion.
        if (!(await transaction.get(post)).exists) return;
        const thread = comment && await transaction.get(comment);
        if (thread && !thread.exists) return;

        // Counting the remaining docs lets us use the current total even if Firebase delivers the same event twice.
        // Keep these separate. Combining them would skip older comments that have no replyCount.
        const topLevel = (await transaction.get(comments.count())).data().count;
        const replyTotal = await transaction.get(comments.aggregate({ replies: AggregateField.sum("replyCount") }));
        let commentCount = topLevel + replyTotal.data().replies;

        // The sum still includes this thread's old count. Swap in the new one before saving both together.
        if (comment && thread) {
            const replyCount = (await transaction.get(comment.collection("replies").count())).data().count;
            commentCount += replyCount - (thread.get("replyCount") ?? 0);
            transaction.update(comment, { replyCount });
        }

        transaction.update(post, { commentCount });
    });
};

const comments = "posts/{postId}/comments/{commentId}";
const replies = comments + "/replies/{replyId}";

// Refreshing the post's total after a new comment reaches Firestore.
export const onCommentCreated = onDocumentCreated(comments, event =>
    refreshCounts(event.params.postId)
);

// Firestore leaves subcollections behind. Removing the thread also clears its replies' likes.
export const onCommentDeleted = onDocumentDeleted(comments, async event => {
    const comment = event.data?.ref;
    if (comment) {
        await getFirestore().recursiveDelete(comment.collection("likes"));
        await getFirestore().recursiveDelete(comment.collection("replies"));
    }

    // Its replies leave the total along with it.
    await refreshCounts(event.params.postId);
});

// A reply changes its own thread's count and the post's total.
export const onReplyCreated = onDocumentCreated(replies, event =>
    refreshCounts(event.params.postId, event.params.commentId)
);

export const onReplyDeleted = onDocumentDeleted(replies, async event => {
    // Deleting a single reply leaves the rest of the thread intact. Only its own likes need to go.
    if (event.data) await getFirestore().recursiveDelete(event.data.ref.collection("likes"));

    await refreshCounts(event.params.postId, event.params.commentId);
});

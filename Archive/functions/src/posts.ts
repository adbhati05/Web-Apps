import { onDocumentCreated, onDocumentDeleted } from "firebase-functions/v2/firestore";
import { getFirestore } from "firebase-admin/firestore";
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

// Recounting inside a transaction keeps duplicate and out-of-order events harmless.
const refreshCommentCount = async (postId: string) => {
    const db = getFirestore();
    const post = db.collection("posts").doc(postId);

    await db.runTransaction(async transaction => {
        // Skipping the recount when the post itself was deleted.
        if (!(await transaction.get(post)).exists) return;

        // Counting the remaining documents instead of applying a second increment on retries.
        const count = await transaction.get(post.collection("comments").count());
        transaction.update(post, { commentCount: count.data().count });
    });
};

const comments = "posts/{postId}/comments/{commentId}";

// Refreshing the post's comment count after a new comment reaches Firestore.
export const onCommentCreated = onDocumentCreated(comments, event =>
    refreshCommentCount(event.params.postId)
);

// Removing nested likes before updating the surviving post.
export const onCommentDeleted = onDocumentDeleted(comments, async event => {
    // A comment's likes survive deletion of their parent document.
    if (event.data) await getFirestore().recursiveDelete(event.data.ref.collection("likes"));

    await refreshCommentCount(event.params.postId);
});

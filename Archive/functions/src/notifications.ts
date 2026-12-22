import { createHash } from "node:crypto";
import { getFirestore, type DocumentSnapshot } from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { notifyRecipient } from "./push";

type Activity = "postLike" | "commentLike" | "replyLike" | "comment" | "reply" | "follow";

// A like on a post, comment or reply uses the same Likes switch, even though each opens a different row.
const categories = {
    postLike: "likes", commentLike: "likes", replyLike: "likes",
    comment: "comments", reply: "replies", follow: "follows"
};

// Likes and follows reuse their paths. Include the creation time so a late undo only
// removes the original alert, even if the same person has since liked the post again.
const activityId = (source: DocumentSnapshot) => {
    const { seconds, nanoseconds } = source.createTime!;
    return createHash("sha256").update(`${source.ref.path}:${seconds}:${nanoseconds}`).digest("hex");
};

// Only store IDs. Names are resolved from current profiles and private text never enters a push.
export const recordActivity = async (source: DocumentSnapshot, type: Activity) => {
    if (!source.createTime) return;

    const db = getFirestore();
    const createdAt = source.createTime;
    const id = activityId(source);
    const actorId = source.get("uid");
    const category = categories[type];

    // Only include IDs for the levels present in the source path. A like ends with the liker's UID.
    const path = source.ref.path.split("/");
    const postId = path[1];
    const commentId = path[2] === "comments" ? path[3] : undefined;
    const replyId = path[4] === "replies" ? path[5] : undefined;
    const follow = type === "follow";
    const parent = source.ref.parent.parent!;

    // Address a direct reply to the sibling's author, otherwise to the top-level commenter.
    const target = type === "reply" && source.get("replyTo.id");
    const owner = target ? source.ref.parent.doc(target) : parent;

    const recipient = await db.runTransaction(async transaction => {
        // Ignore retries after an undo, a replacement at the same path or a parent deletion.
        const [current, original] = await transaction.getAll(source.ref, owner);
        if (!current.createTime?.isEqual(createdAt) || !original.exists) return;

        // For a follow, the profile's doc ID tells us who was followed. For a like or comment, uid is on the doc itself.
        const uid = follow ? parent.id : original.get("uid");
        if (!uid || !actorId || uid === actorId) return;
        if (target && uid !== source.get("replyTo.uid")) return;

        const profile = db.collection("users").doc(uid);
        const actor = db.collection("users").doc(actorId);
        const alert = profile.collection("notifications").doc(id);

        // Checking both accounts, their blocks and the existing notification in the same transaction as the write.
        const [user, author, settings, blocked, reverse, existing] = await transaction.getAll(
            profile, actor, profile.collection("private").doc("settings"),
            profile.collection("blocked").doc(actorId), actor.collection("blocked").doc(uid), alert
        );

        if (!user.exists || !author.exists || blocked.exists || reverse.exists || existing.exists) return;
        if (settings.get(`notifications.${category}`) === false) return;

        // A cascading deletion can leave a child visible briefly after its post or thread disappears.
        const post = db.collection(path[0]).doc(postId);
        if (commentId && !owner.isEqual(post) && !(await transaction.get(post)).exists) return;
        if (commentId && replyId) {
            const thread = post.collection("comments").doc(commentId);
            if (!owner.isEqual(thread) && !(await transaction.get(thread)).exists) return;
        }

        // Using the original action's time keeps a delayed notification in the right date group.
        transaction.create(alert, {
            actorId, type, category, sourceKey: id, read: false, createdAt,
            ...(!follow && { postId }),
            ...(!follow && commentId && { commentId }),
            ...(replyId && { replyId })
        });
        return uid;
    });

    // Only the invocation that created the entry can send a push.
    if (recipient) await notifyRecipient(recipient, { action: "activity", id });
};

// Resolve removals by source key because the original owner document may already be gone.
const activityTrigger = (path: string, type: Activity) => onDocumentWritten(path, async event => {
    if (!event.data) return;
    const { before, after } = event.data;

    // An edit or a change to a comment's counters leaves the doc on both sides, so neither sends another alert.
    if (!before.exists && after.exists) {
        await recordActivity(after, type);
    } else if (before.exists && !after.exists) {
        const entries = await getFirestore().collectionGroup("notifications")
            .where("sourceKey", "==", activityId(before)).get();

        await Promise.all(entries.docs.map(entry => entry.ref.delete()));
    }
});

const post = "posts/{postId}";
const comment = post + "/comments/{commentId}";
const reply = comment + "/replies/{replyId}";

export const onPostLikeActivity = activityTrigger(post + "/likes/{uid}", "postLike");
export const onCommentLikeActivity = activityTrigger(comment + "/likes/{uid}", "commentLike");
export const onReplyLikeActivity = activityTrigger(reply + "/likes/{uid}", "replyLike");
export const onCommentActivity = activityTrigger(comment, "comment");
export const onReplyActivity = activityTrigger(reply, "reply");

// Only the followers side of the mirrored relationship creates an alert.
export const onFollowActivity = activityTrigger("users/{uid}/followers/{actorId}", "follow");

// Clear old activity in both directions. A delayed block event must spare newer activity after unblocking.
export const onActivityBlocked = onDocumentCreated("users/{uid}/blocked/{other}", async event => {
    const block = event.data;
    if (!block) return;

    const { uid, other } = event.params;
    const clear = async (owner: string, actor: string) => {
        const db = getFirestore();
        const entries = db.collection(`users/${owner}/notifications`).where("actorId", "==", actor).limit(200);
        let page = await entries.get();

        // Bound each batch even when two accounts have a long interaction history.
        while (!page.empty) {
            const batch = db.batch();
            for (const entry of page.docs) {
                if (entry.get("createdAt") <= block.createTime) batch.delete(entry.ref);
            }

            await batch.commit();
            if (page.size < 200) break;
            page = await entries.startAfter(page.docs[page.size - 1]).get();
        }
    };

    // Each user has their own inbox, so both lookups can run at the same time.
    await Promise.all([clear(uid, other), clear(other, uid)]);
});

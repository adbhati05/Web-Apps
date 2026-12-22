import { randomUUID } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore, type DocumentReference, type Query } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { requireUser, validateEmail, validatePassword } from "./validation";

// Creating the username claim, Auth account and public profile under one UID.
export const signUp = onCall({ enforceAppCheck: true }, async request => {
    // Checking the same input requirements used by the sign-up form.
    const email = validateEmail(request.data?.email);
    const password = validatePassword(request.data?.password);
    const { username: name, displayName } = request.data;

    if (typeof name !== "string" || !/^[a-zA-Z0-9_]{3,16}$/.test(name)
        || typeof displayName !== "string" || !displayName.trim() || displayName.length > 30) {
        throw new HttpsError("invalid-argument", "Check your username and display name.");
    }

    // Lowercasing the claim ID makes usernames unique regardless of capitalization.
    const db = getFirestore();
    const username = name.toLowerCase();
    const uid = randomUUID();
    const claim = db.collection("usernames").doc(username);

    // Reserve the name before creating an Auth account. Never retry Auth inside a transaction.
    await db.runTransaction(async transaction => {
        if ((await transaction.get(claim)).exists) {
            throw new HttpsError("already-exists", "That username is already taken.");
        }

        transaction.create(claim, { uid, username, createdAt: FieldValue.serverTimestamp() });
    });

    let created = false;

    try {
        // Tracking whether this attempt created an account in case the profile write fails.
        await getAuth().createUser({ uid, email, password, displayName });
        created = true;

        // Keeping the email in Auth and starting the public counters at zero.
        await db.collection("users").doc(uid).create({
            displayName,
            username,
            createdAt: FieldValue.serverTimestamp(),
            followerCount: 0,
            followingCount: 0,
            postCount: 0
        });
    } catch (error) {
        // Roll back only this attempt's account and reservation.
        if (created) await getAuth().deleteUser(uid);
        await releaseName(username, uid);

        // Distinguishing an existing email from a taken username in the sign-up form.
        if (error instanceof Error && "code" in error && error.code === "auth/email-already-exists") {
            throw new HttpsError("already-exists", "That email is already registered.", "email");
        }

        throw new HttpsError("internal", "Could not create your account.");
    }
});

// Rechecking ownership before releasing a failed reservation.
const releaseName = async (username: string, uid: string) => {
    const db = getFirestore();
    const claim = db.collection("usernames").doc(username);

    await db.runTransaction(async transaction => {
        if ((await transaction.get(claim)).get("uid") === uid) transaction.delete(claim);
    });
};

// Process small groups so large accounts don't need one unbounded batch.
const removeAll = async (query: Query, remove: (ref: DocumentReference) => Promise<unknown>) => {
    while (true) {
        // Each deletion removes a result, so the next query starts with the remaining records.
        const page = await query.limit(25).get();
        if (page.empty) return;

        await Promise.all(page.docs.map(doc => remove(doc.ref)));
    }
};

// Delete the relationship and adjust the surviving owner's counter exactly once.
const removeCounted = async (ref: DocumentReference, field: string, mirror?: DocumentReference) => {
    // Moving up from the like or follow document to the post, comment or profile it belongs to.
    const owner = ref.parent.parent!;

    await getFirestore().runTransaction(async transaction => {
        const [record, user] = await transaction.getAll(ref, owner);

        // Skipping the decrement if an earlier cleanup already removed either document.
        if (record.exists && user.exists) {
            transaction.update(owner, { [field]: Math.max(0, (user.get(field) ?? 0) - 1) });
        }

        // Removing the paired follow document in the same transaction when a mirror exists.
        transaction.delete(ref);
        if (mirror) transaction.delete(mirror);
    });
};

// Post triggers may remove an image between listing the folder and deleting the file.
const removeImages = async (prefix: string) => {
    const bucket = getStorage().bucket();

    while (true) {
        const [files] = await bucket.getFiles({ prefix, maxResults: 25, autoPaginate: false });
        if (!files.length) return;

        await Promise.all(files.map(file => file.delete({ ignoreNotFound: true })));
    }
};

// Removing the signed-in user's data before deleting their Firebase Auth account.
export const deleteAccount = onCall({ enforceAppCheck: true, timeoutSeconds: 540 }, async request => {
    // Using the recently authenticated UID prevents the caller from selecting another account.
    const uid = requireUser(request, true);
    const db = getFirestore();
    const profile = db.collection("users").doc(uid);

    // Searching across subcollections also finds activity on other users' posts.
    const authored = (name: string) => db.collectionGroup(name).where("uid", "==", uid);

    // Deletion triggers clear descendants and recount surviving posts and threads.
    await removeAll(db.collection("posts").where("uid", "==", uid), ref => ref.delete());
    await removeAll(authored("comments"), ref => ref.delete());

    // Replies can also be under someone else's comment, so deleting this user's own threads won't catch all of them.
    await removeAll(authored("replies"), ref => ref.delete());
    await removeAll(authored("likes"), ref => removeCounted(ref, "likeCount"));

    // Removing entries where another user blocked the deleted account.
    await removeAll(authored("blocked"), ref => ref.delete());

    // Each follower loses one following entry.
    await removeAll(profile.collection("followers"), ref =>
        removeCounted(db.doc(`users/${ref.id}/following/${uid}`), "followingCount", ref)
    );

    // Each account this user followed loses one follower.
    await removeAll(profile.collection("following"), ref =>
        removeCounted(db.doc(`users/${ref.id}/followers/${uid}`), "followerCount", ref)
    );

    // Remove shared conversations for both participants, including all messages.
    await removeAll(db.collection("chats").where("participantIds", "array-contains", uid), ref =>
        db.recursiveDelete(ref)
    );

    // The trailing slash limits both searches to this user's folders.
    await removeImages(`posts/${uid}/`);
    await removeImages(`profile/${uid}/`);

    // Keep the profile until private data, fits and archived pieces are gone.
    for (const collection of await profile.listCollections()) await db.recursiveDelete(collection);

    // Releasing the current username and deleting the profile in one transaction.
    await db.runTransaction(async transaction => {
        const username = (await transaction.get(profile)).get("username");
        if (username) {
            const claim = db.collection("usernames").doc(username);
            if ((await transaction.get(claim)).get("uid") === uid) transaction.delete(claim);
        }

        transaction.delete(profile);
    });

    // Clear both sides after removing the profile so late activity can't recreate its inbox.
    await removeAll(db.collectionGroup("notifications").where("actorId", "==", uid), ref => ref.delete());
    await db.recursiveDelete(profile.collection("notifications"));

    // Leaving Auth until last lets the user sign in again if an earlier cleanup step fails.
    await getAuth().deleteUser(uid);
});

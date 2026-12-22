import { getFirestore, type Query } from "firebase-admin/firestore";
import { onDocumentUpdated } from "firebase-functions/v2/firestore";

// Read the live profile on every page so a delayed rename can't overwrite a newer name.
const updateAuthors = async (uid: string, query: Query) => {
    const db = getFirestore();
    const profile = db.collection("users").doc(uid);

    // Limiting each transaction to one page of the author's documents.
    let page = query.limit(200);

    while (true) {
        const last = await db.runTransaction(async transaction => {
            // Stopping if the account was deleted during the rename.
            const user = await transaction.get(profile);
            if (!user.exists) return;

            const records = await transaction.get(page);
            const username = user.get("username");

            // Skipping documents already written with the current username.
            for (const record of records.docs) {
                if (record.get("username") !== username) transaction.update(record.ref, { username });
            }

            // A full page supplies the cursor for the next query.
            return records.size === 200 ? records.docs[199] : undefined;
        });

        if (!last) break;
        page = query.startAfter(last).limit(200);
    }
};

// Keeping stored author names in sync when the profile username changes.
export const onUsernameChanged = onDocumentUpdated("users/{uid}", async event => {
    // Ignoring profile edits and counter updates that leave the username unchanged.
    if (!event.data || event.data.before.get("username") === event.data.after.get("username")) return;

    const db = getFirestore();
    const { uid } = event.params;

    // Posts live at the root. Comments and replies can belong to any post, so they need a collection group query.
    await updateAuthors(uid, db.collection("posts").where("uid", "==", uid));
    await updateAuthors(uid, db.collectionGroup("comments").where("uid", "==", uid));
    await updateAuthors(uid, db.collectionGroup("replies").where("uid", "==", uid));
});

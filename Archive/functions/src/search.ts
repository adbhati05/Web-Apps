import { FieldPath, getFirestore, type DocumentData, type DocumentReference } from "firebase-admin/firestore";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { requireUser } from "./validation";

// Each private search document shares its ID with the profile or post it points to.
type Source = "users" | "posts";
const indexes = { users: "accountSearch", posts: "postSearch" };
const pageSize = 12;

// Keep underscores in usernames. Spaces and punctuation split a caption into individual words.
const words = (text: string) => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}_]+/gu) ?? [];

// Keep the searchable fields together so a query can match a caption and a piece name on the same post.
const searchWords = (source: Source, data: DocumentData) => {
    if (source === "users") return words(`${data.username ?? ""} ${data.displayName ?? ""}`);

    const names = (data.pieces ?? []).map((piece: { name: string }) => piece.name);
    return words([data.caption, ...names].join(" "));
};

// Index short prefixes for search as you type. Longer words are checked in full before returning a match.
const prefix = (word: string) => Array.from(word).slice(0, 24).join("");

// Both the write triggers and the one-time backfill come through here.
export const refreshSearchEntry = async (source: Source, ref: DocumentReference) => {
    const db = getFirestore();
    const entry = db.collection(indexes[source]).doc(ref.id);

    // A delayed edit or backfill should always use the latest version, even if the item was deleted.
    await db.runTransaction(async transaction => {
        const data = (await transaction.get(ref)).data();

        // The source was deleted. Remove the matching entry even if an older edit started this transaction.
        if (!data) {
            transaction.delete(entry);
            return;
        }

        // Store each word once. For a piece called Hat, post search can find it with h, ha or hat.
        const terms = [...new Set(searchWords(source, data))];
        const prefixes = new Set<string>();
        for (const term of terms) {
            let start = "";
            for (const letter of prefix(term)) {
                start += letter;
                prefixes.add(start);
            }
        }

        // Sort accounts alphabetically and posts newest first. The document ID breaks ties.
        transaction.set(entry, {
            uid: source === "users" ? ref.id : data.uid ?? ref.id,
            order: source === "users" ? data.username ?? ref.id : -(data.createdAt?.toMillis?.() ?? 0),
            terms,
            prefixes: [...prefixes]
        });
    });
};

// Likes and follow counts change often. Only rebuild when the searchable content changes.
export const onAccountSearchWritten = onDocumentWritten("users/{uid}", async event => {
    if (!event.data) return;
    const { before, after } = event.data;
    if (before.exists && after.exists && before.get("username") === after.get("username")
        && before.get("displayName") === after.get("displayName")) return;

    await refreshSearchEntry("users", after.ref);
});

// A new comment updates the post's count too. Skip that write unless the caption or pieces changed.
export const onPostSearchWritten = onDocumentWritten("posts/{postId}", async event => {
    if (!event.data) return;
    const { before, after } = event.data;
    if (before.exists && after.exists && before.get("caption") === after.get("caption")
        && JSON.stringify(before.get("pieces")) === JSON.stringify(after.get("pieces"))) return;

    await refreshSearchEntry("posts", after.ref);
});

// IDs supplied by the browser have to point to a single document within the collection we choose.
const validId = (id: unknown): id is string =>
    typeof id === "string" && id.length > 0 && id.length <= 1500 && !id.includes("/");

// Read both sides of a block privately. A list search must also match an actual follow on that profile.
const visibleIds = async (viewer: string, ids: string[], owner?: string, list?: string) => {
    const users = getFirestore().collection("users");

    // A page of posts might all be from the same person. Check each author just once.
    const unique = [...new Set(ids)];
    const refs = unique.flatMap(uid => [
        users.doc(viewer).collection("blocked").doc(uid),
        users.doc(uid).collection("blocked").doc(viewer),
        ...(owner && list ? [users.doc(owner).collection(list).doc(uid)] : [])
    ]);

    const visible = new Set<string>();
    if (!refs.length) return visible;

    // getAll returns the documents in request order. Each user has two block checks and, for list searches, a third membership check.
    const docs = await getFirestore().getAll(...refs);
    unique.forEach((uid, index) => {
        const offset = index * (list ? 3 : 2);
        if (docs[offset].exists || docs[offset + 1].exists) return;
        if (!list || docs[offset + 2].exists) visible.add(uid);
    });
    return visible;
};

// The browser gets the matching IDs and a place to resume. The search terms and block documents stay here.
export const searchArchive = onCall({ enforceAppCheck: true, invoker: "public" }, async request => {
    const viewer = requireUser(request);
    const { kind, text, owner, list, cursor } = request.data ?? {};
    if ((kind !== "accounts" && kind !== "posts") || typeof text !== "string" || text.length > 100) {
        throw new HttpsError("invalid-argument", "Invalid search.");
    }

    // Only the two follow modals pass a list. They need both the profile being viewed and which list was opened.
    if (owner !== undefined || list !== undefined) {
        if (kind !== "accounts" || !validId(owner) || (list !== "followers" && list !== "following")) {
            throw new HttpsError("invalid-argument", "Invalid follow list.");
        }
    }

    // An account cursor sorts by username. A post cursor uses the negative creation time to put recent posts first.
    if (cursor != null && (!validId(cursor.id) || (kind === "accounts"
        ? typeof cursor.order !== "string" || cursor.order.length > 128
        : !Number.isFinite(cursor.order)))) {
        throw new HttpsError("invalid-argument", "Invalid search cursor.");
    }

    // Narrow the query with the longest word, then check all the other words on each candidate.
    const terms = words(text).sort((a, b) => b.length - a.length);
    if (text.trim() && !terms.length) return { ids: [], cursor: null };

    // Opening Search with an empty field goes straight to the newest posts without filtering by prefix.
    const source = kind === "accounts" ? "users" : "posts";
    const collection = getFirestore().collection(indexes[source]);
    const matches = terms[0] ? collection.where("prefixes", "array-contains", prefix(terms[0])) : collection;
    const ordered = matches.orderBy("order").orderBy(FieldPath.documentId());

    // Bound reads for sparse matches. Continue from the last inspected row, even when the page was filtered out.
    const ids: string[] = [];
    let next = cursor;
    for (let batch = 0; batch < 3; batch++) {
        const query = next ? ordered.startAfter(next.order, next.id) : ordered;

        // Read one extra document to tell whether Load more is needed, leaving that document for the next page.
        const page = await query.limit(pageSize + 1).get();
        const rows = page.docs.slice(0, pageSize);

        // A prefix hit alone isn't enough. Every word typed has to match the start of a word on this same entry.
        const candidates = rows.filter(row =>
            terms.every(term => row.get("terms").some((word: string) => word.startsWith(term))));

        // Check blocks against the author of each matching post, since the post ID alone tells us nothing about who wrote it.
        const visible = await visibleIds(viewer, candidates.map(row => row.get("uid")), owner, list);

        // Walk the original rows so we can stop as soon as the page fills without skipping the remaining matches.
        for (const row of rows) {
            next = { id: row.id, order: row.get("order") };
            if (candidates.includes(row) && visible.has(row.get("uid"))) ids.push(row.id);
            if (ids.length === pageSize) return { ids, cursor: row === page.docs.at(-1) ? null : next };
        }
        if (page.size <= pageSize) return { ids, cursor: null };
    }

    return { ids, cursor: next };
});

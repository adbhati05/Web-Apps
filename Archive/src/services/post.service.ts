import { commitWithLimit } from './limits.service';
// This will include all Firebase functionality necessary for post operations.
import { collection, doc, onSnapshot, getDoc, getDocs, deleteDoc, updateDoc, writeBatch, increment, query, orderBy, where, serverTimestamp, limit, startAfter, collectionGroup, documentId } from 'firebase/firestore';
import type { QueryDocumentSnapshot, QueryConstraint, DocumentData } from 'firebase/firestore';
import { db } from '../firebase';
import { storageService } from './storage.service';
import type { Post, Comment, CommentPiece, UserInfo, PostPiece } from '../types';
import { docData } from '../utils/timestamps';

// Limits the number of posts fetched in one go for pagination. Should be kept at 30 or fewer, choosing 10 for now.
export const FEED_PAGE_SIZE = 10;

// Same idea as FEED_PAGE_SIZE for a profile's grid. A multiple of 3, so each page fills whole rows of the grid (there's no like lookup here, so the 30 cap doesn't apply).
export const PROFILE_PAGE_SIZE = 12;

// Same idea as FEED_PAGE_SIZE for a post's comments in the overlay. Also kept at 30 or fewer, since getLikedCommentIds uses the same "in" filter as getLikedPostIds.
export const COMMENT_PAGE_SIZE = 20;

// A parent ID switches all comment operations to that comment's one level of replies.
const commentCollection = (postId: string, parentId?: string) => parentId
    ? collection(db, "posts", postId, "comments", parentId, "replies")
    : collection(db, "posts", postId, "comments");

// Keeping track of where each page of the feed ends via the last post's snapshot. startAfter in the next query will pick up right after it.
export type PostCursor = QueryDocumentSnapshot<DocumentData>;

// Initializing the PostPage type. cursor is null when the page comes back empty.
export type PostPage = {
    posts: Post[],
    cursor: PostCursor | null,
    hasMore: boolean
};

// Only top-level comments carry a piece. Replies always follow their parent thread.
type CommentPageOptions = {
    cursor?: PostCursor,
    parentId?: string,
    pieceId?: string,
    focusId?: string // The comment or reply opened from a notification.
};

// One page of a post's comments, the same shape as PostPage (cursor is the last comment's snapshot, null when the page is empty).
export type CommentPage = {
    comments: Comment[],
    cursor: PostCursor | null,
    hasMore: boolean
};

// The fields on a post that its owner is allowed to edit after creation. Everything else (uid,
// createdAt, the counters) is frozen by the security rules, so the service doesn't accept them either.
export type PostContentUpdate = Partial<Pick<Post, 'caption' | 'pieces' | 'hasDetails' | 'imageURL'>>;

// A post being edited or deleted, as reported to the pages showing it (see subscribeToPostChanges below).
export type PostChange = { type: 'updated', post: Post } | { type: 'deleted', postId: string };

// Everyone currently listening for post changes. A Set, so the same listener can't be added twice and removing one is a single call.
const postChangeListeners = new Set<(change: PostChange) => void>();

// Tells every listener about an edit or deletion. Called by updatePost and deletePost once the write has gone through.
const notifyPostChange = (change: PostChange) => {
    postChangeListeners.forEach(listener => listener(change));
};

export const postService = {
    // Activity can point to a post outside the loaded feed.
    async getPost(postId: string): Promise<Post | null> {
        const snapshot = await getDoc(doc(db, "posts", postId));
        return snapshot.exists() ? { ...docData(snapshot), id: postId } as Post : null;
    },

    // Keep a loaded card or overlay in sync with edits made from another account.
    subscribeToPost(postId: string, onChange: (post: Post | null) => void, onError: (error: Error) => void) {
        return onSnapshot(doc(db, "posts", postId), { includeMetadataChanges: true }, snapshot => {
            // Wait for pending writes to settle. A cache miss alone doesn't mean the post was deleted.
            if (snapshot.metadata.hasPendingWrites || (!snapshot.exists() && snapshot.metadata.fromCache)) return;
            onChange(snapshot.exists() ? { ...docData(snapshot), id: postId } as Post : null);
        }, onError);
    },

    async createPost(
        caption: string,
        pieces: PostPiece[],
        hasDetails: boolean,
        imageURL: string,
        userInfo: UserInfo
    ): Promise<Post> {
        // Upload the image to Firebase Storage
        const uploadedImageURL = await storageService.uploadPostImage(imageURL, userInfo.uid);

        // Prepare the post object (types.ts defines the Post interface).
        // The security rules require uid to match the signed-in user and both counters to start at 0.
        const postRef = doc(collection(db, "posts"));
        const post: Post = {
            id: postRef.id,
            uid: userInfo.uid,
            username: userInfo.username, // The actual username, not displayName, since display names can be edited now and this has to keep matching the /profile/:username link.
            caption,
            pieces,
            hasDetails,
            createdAt: new Date().toISOString(), // Only a local stand-in for the returned post; the doc itself gets the server's time below.
            imageURL: uploadedImageURL,
            likeCount: 0, // Likes live in the posts/{id}/likes subcollection; this is just the denormalized count.
            commentCount: 0 // Same for comments (posts/{id}/comments subcollection).
        };

        // Save to Firestore. createdAt is the server's time (the rules accept nothing else), so nobody can date a post to pin it to the top of the feed.
        // The poster's postCount goes up in the same batch, which the rules require (it's what the profile shows as the post total, since the grid only loads one page).
        const batch = writeBatch(db);
        batch.set(postRef, { ...post, createdAt: serverTimestamp() });
        batch.update(doc(db, "users", userInfo.uid), { postCount: increment(1) });
        await batch.commit();

        return post;
    },

    // Fetches one page of the feed by newest first. The cursor is left out on the first page to ensure that the previous page's cursor is used for the next page.
    // The FEED_PAGE_SIZE + 1 fetch is a greedy way to see if there's another page to fetch (if that extra post exists, it's shown at the start of the next page).
    async getPosts(cursor?: PostCursor): Promise<PostPage> {
        const constraints: QueryConstraint[] = [
            orderBy("createdAt", "desc"),
            ...(cursor ? [startAfter(cursor)] : []),
            limit(FEED_PAGE_SIZE + 1)
        ];

        // querySnapshot contains all the posts that match the query established by the constraints above. The slice() call below takes only the first FEED_PAGE_SIZE posts, leaving the extra one to indicate whether there's another page.
        const querySnapshot = await getDocs(query(collection(db, "posts"), ...constraints));
        const pageDocs = querySnapshot.docs.slice(0, FEED_PAGE_SIZE);

        return {
            posts: pageDocs.map(doc => ({ id: doc.id, ...docData(doc) } as Post)),
            cursor: pageDocs[pageDocs.length - 1] ?? null,
            hasMore: querySnapshot.docs.length > FEED_PAGE_SIZE
        };
    },

    // Fetches one page of a user's posts, newest first (the profile page's grid). Same shape and cursor as getPosts, just filtered to one user.
    // Filtering on uid and ordering by createdAt together needs a composite index (uid ascending, createdAt descending), which is in firebase/firestore.indexes.json. Firestore does the sorting now, so each page really is the next newest posts.
    async getPostsByUser(uid: string, cursor?: PostCursor): Promise<PostPage> {
        const constraints: QueryConstraint[] = [
            where("uid", "==", uid),
            orderBy("createdAt", "desc"),
            ...(cursor ? [startAfter(cursor)] : []),
            limit(PROFILE_PAGE_SIZE + 1)
        ];

        const querySnapshot = await getDocs(query(collection(db, "posts"), ...constraints));
        const pageDocs = querySnapshot.docs.slice(0, PROFILE_PAGE_SIZE);

        return {
            posts: pageDocs.map(doc => ({ id: doc.id, ...docData(doc) } as Post)),
            cursor: pageDocs[pageDocs.length - 1] ?? null,
            hasMore: querySnapshot.docs.length > PROFILE_PAGE_SIZE
        };
    },

    // Content-only updates by the post's owner. The security rules reject attempts to change uid/createdAt or the like/comment counters through this path, and the PostContentUpdate type keeps the client honest about that.
    // Takes the whole post (like deletePost) rather than just its ID, so it can hand back the updated post and tell the pages showing it (via notifyPostChange) without another read.
    async updatePost(post: Post, updates: PostContentUpdate): Promise<Post> {
        // updates is a partial Post holding only the fields being changed (the Edit post form sends caption, pieces, and hasDetails).
        await updateDoc(doc(db, "posts", post.id), {
            ...updates,
            updatedAt: serverTimestamp()
        });

        // The updated post, which goes out to every page showing it. updatedAt is a local stand-in for the server's time, which only matters until the next fetch.
        const updatedPost: Post = { ...post, ...updates, updatedAt: new Date().toISOString() };
        notifyPostChange({ type: 'updated', post: updatedPost });

        return updatedPost;
    },

    async deletePost(post: Post): Promise<void> {
        // Delete document from Firestore, with the owner's postCount going down in the same batch (the rules require the pairing, same as createPost).
        // onPostDeleted removes the image and remaining subcollections.
        const batch = writeBatch(db);
        batch.delete(doc(db, "posts", post.id));
        batch.update(doc(db, "users", post.uid), { postCount: increment(-1) });
        await batch.commit();

        // Tell the pages showing the post (the feed, the profile grid) to drop it.
        notifyPostChange({ type: 'deleted', postId: post.id });
    },

    // Listens for posts being edited or deleted in this browser tab, and returns the function that stops listening (run it in useEffect cleanup, same as chat.service's subscriptions).
    // The feed and the profile grid each keep their own list of posts, and a post can be edited from somewhere that doesn't own that list (the overlay on Home is opened by the page, not the feed). This is how those lists hear about the change.
    // It only covers changes made here; another user's edit shows up the next time the posts are fetched, since posts don't use onSnapshot (yet).
    subscribeToPostChanges(listener: (change: PostChange) => void): () => void {
        postChangeListeners.add(listener);
        return () => {
            postChangeListeners.delete(listener);
        };
    },

    // Checks which of the given posts a user has liked, in one query instead of one read per post (a read of a missing like doc still costs a read). Returns the IDs of the liked ones.
    // collectionGroup searches every "likes" subcollection at once. Comment likes also live in subcollections called "likes", so the query is narrowed to the exact like paths for these posts (posts/{postId}/likes/{uid}, since a like's doc ID is the liker's UID).
    // The uid filter is what the rules check before allowing the query (see the collection-group likes rule), and "in" takes at most 30 values, which is why FEED_PAGE_SIZE has to stay at 30 or fewer.
    async getLikedPostIds(postIds: string[], userId: string): Promise<Set<string>> {
        // "in" throws on an empty list, which an empty page would otherwise send.
        if (postIds.length === 0) return new Set();

        const q = query(
            collectionGroup(db, "likes"),
            where("uid", "==", userId),
            where(documentId(), "in", postIds.map(postId => `posts/${postId}/likes/${userId}`))
        );
        const querySnapshot = await getDocs(q);

        // A like's parent is the likes subcollection and that one's parent is the post, so parent.parent.id is the ID of the post that was liked.
        return new Set(querySnapshot.docs.map(doc => doc.ref.parent.parent!.id));
    },

    // Toggles a like on a post and returns the NEW liked state (true = now liked). The like doc write and the counter change are committed in one atomic batch.
    // The security rules actually require this in both directions (the counter can't move without the like doc, and the like doc can't be created or deleted without the counter), so the count can never drift from reality.
    async toggleLike(postId: string, userId: string): Promise<boolean> {
        const postRef = doc(db, "posts", postId);
        const likeRef = doc(db, "posts", postId, "likes", userId);

        // Asking the server (not the cache) whether the like doc exists, so a stale UI can't
        // double-like or double-unlike.
        const likeDoc = await getDoc(likeRef);
        const batch = writeBatch(db);
        let nowLiked: boolean;

        if (likeDoc.exists()) {
            // Unlike: remove the like doc, decrement the counter.
            batch.delete(likeRef);
            batch.update(postRef, { likeCount: increment(-1) });
            nowLiked = false;
        } else {
            // Like: create the like doc (ID = the liker's UID), increment the counter.
            batch.set(likeRef, { uid: userId, createdAt: serverTimestamp() });
            batch.update(postRef, { likeCount: increment(1) });
            nowLiked = true;
        }

        await batch.commit();
        return nowLiked;
    },

    // Fetches one page of a post's comments, oldest first. Works the same way as getPosts: leave cursor out for the first page, then pass the previous page's cursor to get the next one.
    // Since comments are oldest first, each page moves forward in time (newer comments), and the COMMENT_PAGE_SIZE + 1 fetch is the same check for whether another page exists.
    async getComments(postId: string, { cursor, parentId, pieceId }: CommentPageOptions = {}): Promise<CommentPage> {
        // Filter before applying the page limit so a match beyond the first 20 comments is still found.
        const constraints: QueryConstraint[] = [
            ...(pieceId && !parentId ? [where("piece.pieceId", "==", pieceId)] : []),
            orderBy("createdAt", "asc"),
            ...(cursor ? [startAfter(cursor)] : []),
            limit(COMMENT_PAGE_SIZE + 1)
        ];

        const querySnapshot = await getDocs(query(commentCollection(postId, parentId), ...constraints));
        // Use the last displayed comment as the cursor. Using the extra one would skip it on the next page.
        const pageDocs = querySnapshot.docs.slice(0, COMMENT_PAGE_SIZE);

        return {
            comments: pageDocs.map(doc => ({ id: doc.id, ...docData(doc) } as Comment)),
            cursor: pageDocs[pageDocs.length - 1] ?? null,
            hasMore: querySnapshot.docs.length > COMMENT_PAGE_SIZE
        };
    },

    // Load the comments and their likes together. The open thread listens for changes to its authors.
    async fetchCommentPage(postId: string, uid: string, options: CommentPageOptions = {}) {
        const { parentId, focusId, pieceId } = options;
        const page = await postService.getComments(postId, options);

        // Put the linked row first without moving the cursor past intervening pages.
        // mergeComments skips the extra row when its normal page eventually loads.
        let unavailable = false;
        if (focusId && !pieceId) {
            let focused = page.comments.find(item => item.id === focusId);
            if (!focused) {

                // Fetching just the linked row saves us from reading every page between it and the start of the list.
                const snapshot = await getDoc(doc(commentCollection(postId, parentId), focusId));
                if (snapshot.exists()) focused = { ...docData(snapshot), id: snapshot.id } as Comment;
                else unavailable = true;
            }

            if (focused) page.comments = [focused, ...page.comments.filter(item => item.id !== focusId)];
        }

        const likedIds = await postService.getLikedCommentIds(postId, page.comments.map(comment => comment.id), uid, parentId);

        // Turning the set of liked IDs into the lookup each Comment uses to fill in its heart.
        const likedFlags: Record<string, boolean> = {};
        page.comments.forEach(comment => { likedFlags[comment.id] = likedIds.has(comment.id); });

        return { ...page, likedFlags, unavailable };
    },

    // Adds a page of comments to the ones already shown, skipping any that are already there, and keeps the list oldest first.
    // The sort matters because a comment you post goes straight onto the end of the list, even if newer pages haven't loaded yet, so those pages' comments have to slot in before it.
    mergeComments(loaded: Comment[], page: Comment[]): Comment[] {
        const loadedIds = new Set(loaded.map(comment => comment.id));
        return [...loaded, ...page.filter(comment => !loadedIds.has(comment.id))]
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },

    // The trigger updates the stored count while the UI appends the new comment immediately.
    // piece is set when the comment is about one specific piece of the post (see CommentPiece in types.ts). The rules check it against the post's real piece.
    async addComment(postId: string, comment: string, userInfo: UserInfo, options: { piece?: CommentPiece; parentId?: string; replyTo?: Comment["replyTo"] } = {}): Promise<Comment> {
        const { piece, parentId, replyTo } = options;
        const commentRef = doc(commentCollection(postId, parentId)); // Auto-generated ID.

        const newComment: Comment = {
            id: commentRef.id,
            uid: userInfo.uid,
            username: userInfo.username, // Same reasoning as in createPost.
            comment,
            createdAt: new Date().toISOString(), // Local stand-in for the returned comment, same as createPost.
            likeCount: 0, // Comment likes live in the comment's own likes subcollection; the rules require this to start at 0.
            ...(piece && { piece }),
            ...(replyTo && { replyTo })
        };

        // Saving the comment and cooldown together. The trigger recounts comments after the write.
        const batch = writeBatch(db);
        batch.set(commentRef, { ...newComment, createdAt: serverTimestamp() });
        await commitWithLimit(batch, userInfo.uid, 'lastCommentAt', commentRef.path);

        return newComment;
    },

    // Same idea as getLikedPostIds. Check the signed-in user's likes for a page of comments or replies in one query.
    async getLikedCommentIds(postId: string, commentIds: string[], userId: string, parentId?: string): Promise<Set<string>> {
        if (commentIds.length === 0) return new Set();

        // The same collection group includes post, comment and reply likes. The full paths narrow it down to this page.
        const path = commentCollection(postId, parentId).path;
        const q = query(
            collectionGroup(db, "likes"),
            where("uid", "==", userId),
            where(documentId(), "in", commentIds.map(commentId => `${path}/${commentId}/likes/${userId}`))
        );
        const querySnapshot = await getDocs(q);

        // Same as getLikedPostIds: a like's parent.parent is the comment that was liked.
        return new Set(querySnapshot.docs.map(doc => doc.ref.parent.parent!.id));
    },

    // Toggles a like on a comment and returns the NEW liked state (true = now liked). Same atomic batch pattern as toggleLike: the like doc and the comment's likeCount move together, which is what the security rules require.
    async toggleCommentLike(postId: string, commentId: string, userId: string, parentId?: string): Promise<boolean> {
        const commentRef = doc(commentCollection(postId, parentId), commentId);
        const likeRef = doc(commentRef, "likes", userId);

        // Asking the server (not the cache) whether the like doc exists, so a stale UI can't double-like or double-unlike.
        const likeDoc = await getDoc(likeRef);
        const batch = writeBatch(db);
        let nowLiked: boolean;

        if (likeDoc.exists()) {
            batch.delete(likeRef);
            batch.update(commentRef, { likeCount: increment(-1) });
            nowLiked = false;
        } else {
            batch.set(likeRef, { uid: userId, createdAt: serverTimestamp() });
            batch.update(commentRef, { likeCount: increment(1) });
            nowLiked = true;
        }

        await batch.commit();
        return nowLiked;
    },

    // Edits a comment's text. The security rules only let the author do this and only let comment/editedAt change, so nothing else is sent. Returns an editedAt stamp so the UI can mark the comment as edited without refetching.
    async editComment(postId: string, commentId: string, comment: string, parentId?: string): Promise<string> {
        await updateDoc(doc(commentCollection(postId, parentId), commentId), { comment, editedAt: serverTimestamp() });
        return new Date().toISOString(); // Local stand-in for the server's time; the UI only uses it to show "edited".
    },

    // The deletion triggers remove descendants and recount the affected list.
    async deleteComment(postId: string, commentId: string, parentId?: string): Promise<void> {
        await deleteDoc(doc(commentCollection(postId, parentId), commentId));
    }
};

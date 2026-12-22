// Note that adding a question mark (?) after a prop name in an interface makes that prop optional.
// Every timestamp here (createdAt, updatedAt, editedAt, lastRead) is an ISO string. Firestore stores them as server Timestamps (written with serverTimestamp(), which the rules require),
// and the services convert them back to ISO strings as they read each doc (docData in src/utils/timestamps.ts), so nothing outside the services ever handles a Timestamp.

// This will represent each user in the database.
// Followers and following live in subcollections (users/{uid}/followers and users/{uid}/following) rather than arrays here, for the same reason likes and comments do on posts.
export interface UserInfo {
    uid: string; // Unique identifier for each user.
    // No email field: user docs are readable by every signed-in user, so it would be public. Firebase Auth already stores it (auth.currentUser.email).
    displayName: string; // This will hold the inputted username when user signs up.
    username: string; // This will be used to be added to a collection to ensure no duplicate usernames.
    createdAt: string;
    profilePicURL?: string;
    bio?: string; // Optional since sign-up doesn't set it, profile editing will.
    followerCount?: number; // Denormalized counts of the followers/following subcollections, kept in sync by the security rules like the post counters.
    followingCount?: number; // Both are set to 0 at sign-up, but stay optional since user docs made before this change don't have them yet.
    postCount?: number; // Denormalized count of the user's posts, moved with each post created or deleted (the rules require it). The profile shows this, since its grid only loads one page of posts. Optional for the same reason as the two above.
}

// This will represent each details object that contains information such as name, price, size, materials, etc.
export interface PieceDetail {
    name: string;
    price?: string;
    size?: string;
    materials?: string;
    dateAcquired?: string;
}

// A piece as it's stored on a post: its fields plus an id (a short random string from newPieceId in src/utils/pieces.ts).
// Favorites and comments about a piece point at this id rather than the piece's position in the list, since editing a post can remove a piece and shift the ones after it.
// Pieces saved before ids existed don't have one until their post is edited (EditPostOverlay gives them one), which is why code reading an old post can't assume it's there.
export interface PostPiece extends PieceDetail {
    id: string;
}

// This will represent each post in the database.
// Likes and comments live in subcollections (posts/{id}/likes and posts/{id}/comments) so a popular post can't blow past Firestore's 1MiB document limit and the feed doesn't download every like/comment.
// The post doc only carries denormalized counters, which the security rules keep in sync with the subcollections.
export interface Post {
    id: string; // Unique identifier for each post.
    uid: string; // Which user this post belongs to.
    username: string; // Display name or username of the poster.
    caption: string;
    pieces: PostPiece[]; // Array of details objects, each with its own id.
    hasDetails: boolean; // Will be used to render different post cards whether the post has details or not.
    createdAt: string;
    updatedAt?: string;
    imageURL: string;
    likeCount: number; // Denormalized count of docs in the likes subcollection.
    commentCount: number; // Denormalized count of the comments and all of their replies. Triggers keep it up to date.
}

// This will represent each doc in a likes subcollection. The doc ID is the liker's UID, which is what lets the security rules enforce one like per user, toggling your own like only.
// The same shape is reused for post likes (posts/{id}/likes) and comment likes (posts/{id}/comments/{id}/likes).
export interface Like {
    uid: string; // Who liked the post or comment (same as the doc ID).
    createdAt: string;
}

// This will represent each doc in a post's comments subcollection.
// (No postId field needed, the parent post is implied by the subcollection path.)
export interface Comment {
    id: string; // Unique identifier for each comment, allowing users to comment multiple times.
    uid: string; // Which user made the comment.
    username: string;
    comment: string;
    createdAt: string;
    editedAt?: string; // Only set once the author edits the comment, which is what the UI uses to mark it as edited.
    likeCount: number; // Denormalized count of docs in this comment's own likes subcollection, same pattern as the post's counters above.
    replyCount?: number; // Only top-level comments have a thread. Older comments start at zero.
    replyTo?: { id: string; uid: string }; // A reply addressed to another reply in the same thread.
    piece?: CommentPiece; // Only set when the comment is about one specific piece of the post (picked with a piece's Comment option).
}

// A copy of the post's piece that a comment is about, shown above the comment in the same shape as the piece on the post.
// pieceId is which of the post's pieces it is (see PostPiece), which is what the rules check the copy against. Comments can't be edited to change it.
// (Comments made before piece ids existed stored a pieceIndex instead. The comment only ever shows its own copy, so those still display fine.)
export interface CommentPiece extends PieceDetail {
    pieceId: string;
    hasDetails: boolean; // Copied from the post, so the comment shows the piece as an expandable one only if the post did.
}

// This will represent each doc in a user's followers or following subcollection (users/{uid}/followers/{followerUid} and users/{uid}/following/{followedUid}).
// Same idea as Like: the doc ID is the other user's UID, which is what lets the rules pin who may create or delete it, and one follow/unfollow writes both mirrored docs in a single batch.
export interface Follow {
    uid: string; // The other user in the relationship (same as the doc ID).
    createdAt: string;
}

// The slice of the latest message copied onto its chat doc, written in the same batch as the message itself, so the chat list can render a row without loading any messages.
// It's a copy of the message doc's fields, which is what the rules check to tie the two together. Editing or unsending the latest message updates this copy in the same batch.
export interface MessagePreview {
    messageId: string; // Which message this is a copy of, so the rules can tell when an edit or unsend has to update the preview too.
    senderId: string;
    text: string; // Emptied when the message is unsent, so the chat list never shows unsent text.
    createdAt: string;
    editedAt?: string; // Copied over when the latest message is edited.
    unsent?: boolean; // Set when the latest message is unsent, so the list can say so instead of showing an empty preview.
}

// Which message a reply is replying to. Deliberately no copy of the original's text: the quote above the reply is looked up from the original message itself, so editing or unsending the original updates (or hides) the quote too.
export interface MessageReply {
    messageId: string;
    senderId: string; // Who sent the original, so the quote can say "Replying to you" or "Replying to them" even before the original has loaded.
}

// This will represent each doc in the chats collection. For one-to-one chats the doc ID is the two participant UIDs sorted and joined, so the same pair can never end up with two chats.
// Messages live in chats/{id}/messages, so this doc only carries what the list view needs.
// A chat doc is only created along with its first message (see chatService.sendMessage), so opening someone's chat without sending anything doesn't leave an empty chat in their list.
export interface Chat {
    id: string; // The doc ID (uidA_uidB). Not stored as a field, it's filled in from the doc when reading.
    participantIds: string[]; // Sorted. Queried with array-contains to find the current user's chats, and what the rules check for the list query.
    createdAt: string;
    updatedAt: string; // Bumped with every message (always equal to lastMessage.createdAt) so the list can be ordered by recent activity.
    lastMessage: MessagePreview; // The chat list waits for the trigger to populate this field.
    lastRead: Record<string, string>; // Each participant's last read time also drives the "Seen" label.
    unreadCount: number; // Derived locally from incoming messages since my last read, never stored on the chat.
}

// This will represent each doc in a chat's messages subcollection.
// (No chatId field, the parent chat is implied by the subcollection path, same as Comment.)
export interface Message {
    id: string; // The doc ID. Not stored as a field, it's filled in from the doc when reading.
    senderId: string; // The rules require this to be the caller's own UID.
    text: string; // 1-1000 characters, enforced by the rules.
    createdAt: string; // Set by the server like every other timestamp (see the note at the top of this file).
    editedAt?: string; // Only set once the sender edits the message (allowed for 15 minutes after sending), which is what the UI uses to mark it as edited.
    replyTo?: MessageReply; // Only set when the message is a reply to another one.
}

// This will represent each doc in a user's archive (users/{uid}/archive/{pieceId}), the list of pieces in the right side bar of their style board.
// A piece gets there two ways: favoriting it from someone's post (source "favorite"), or adding one of your own (source "own"). It's a copy of the piece, so the archive doesn't break if the post is deleted. While the post exists, the board shows its current name and details instead (getCurrentPiece in src/utils/pieces.ts).
// A favorite's doc ID is postId_pieceId, which is what stops the same piece from being favorited twice. Your own pieces get an auto-generated ID.
export interface ArchivedPiece extends PieceDetail {
    id: string; // The doc ID. Not stored as a field, it's filled in from the doc when reading.
    hasDetails: boolean; // Whether the piece came with details (price, size, etc.), which decides whether it's shown as an expandable piece.
    source: 'favorite' | 'own';
    fromUid: string; // Who the piece is from: the post's owner for a favorite, yourself for your own.
    fromUsername: string; // Their username when the piece was added, shown under the piece's name.
    postId?: string; // Favorites only: which post (and which of its pieces) this came from.
    pieceId?: string;
    createdAt: string;
}

// The five parts of an outfit, in the order the fit form and fit cards show them.
export type FitSection = 'headwear' | 'tops' | 'bottoms' | 'footwear' | 'accessories';

// A piece inside a planned fit: a copy of the archived piece it was picked from, so removing that piece from the archive later doesn't change fits that already use it.
export interface FitPiece extends PieceDetail {
    postId?: string; // Favorites keep the original photo available even after removal from the archive.
    archiveId: string; // Which archived piece it was picked from, so the fit form can tell which pieces are already in a section.
    hasDetails: boolean;
    fromUsername: string;
}

// This will represent each doc in a user's fits (users/{uid}/fits/{fitId}), the planned outfits on their style board.
// Each section holds any number of pieces (up to 10, enforced by the rules), so layered tops or several accessories both work.
export interface Fit {
    id: string; // The doc ID. Not stored as a field, it's filled in from the doc when reading.
    name?: string; // Optional. A fit without one is shown as "Fit #" plus its position on the board.
    sections: Record<FitSection, FitPiece[]>;
    createdAt: string;
    updatedAt?: string; // Only set once the fit is edited.
}

// Kept separate from UserInfo since other people can read a profile.
export interface PrivateSettings {
    whoCanMessage: 'everyone' | 'following' | 'nobody';
}

// Missing switches default to on. Browser registration stays separate and device-specific.
export type NotificationCategory = 'messages' | 'likes' | 'comments' | 'replies' | 'follows';
export type NotificationPreferences = Record<NotificationCategory, boolean>;

// Message alerts come from chat read receipts. Only social activity has its own inbox documents.
export interface ActivityNotification {
    id: string;
    actorId: string;
    type: 'postLike' | 'commentLike' | 'replyLike' | 'comment' | 'reply' | 'follow';
    createdAt: string;
    read: boolean;
    postId?: string;
    commentId?: string;
    replyId?: string;
}

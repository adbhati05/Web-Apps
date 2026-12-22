import { useProfiles } from '../utils/useLiveDocuments';
import { useImperativeHandle, useState, type Ref } from 'react';
import Comment from './Comment';
import './CommentThread.css';
import LoadingSpinner from './LoadingSpinner';
import { useSignedInUser } from '../auth/UserAuthContext';
import { useAlert } from '../alerts/AlertContext';
import { postService, type PostCursor } from '../services/post.service';
import { logError } from '../utils/logger';
import type { Comment as CommentData, UserInfo } from '../types';

// Replies to another reply still belong to the original comment.
export interface ReplyTarget {
    parentId: string,
    username: string,
    replyTo?: CommentData['replyTo'],
}

interface CommentThreadProps {
    ref?: Ref<(reply: CommentData) => void>,
    onReply: (target: ReplyTarget) => void,
    onReplyDeleted: (parentId: string, replyId: string) => void,
    postId: string,
    postOwnerId: string,
    comment: CommentData,
    author?: UserInfo,
    initialReplies?: Awaited<ReturnType<typeof postService.fetchCommentPage>>,
    initiallyLiked: boolean,
    onEdit: (commentId: string, text: string) => Promise<void>,
    onDelete: (commentId: string) => void,
}

// Each top-level comment owns its own cursor. Opening a thread never advances the overlay's comment list.
const CommentThread = ({ ref, onReply, onReplyDeleted, postId, postOwnerId, comment, author, initialReplies, initiallyLiked, onEdit, onDelete }: CommentThreadProps) => {
    const user = useSignedInUser();
    const { showAlert } = useAlert();

    // PostOverlay already fetched the first page for a reply opened through Notifications. Otherwise the thread starts closed.
    const [expanded, setExpanded] = useState(!!initialReplies);
    const [loading, setLoading] = useState(false);
    const [cursor, setCursor] = useState<PostCursor | null>(initialReplies?.cursor ?? null);
    const [hasMore, setHasMore] = useState(initialReplies?.hasMore ?? !!comment.replyCount);
    const [replies, setReplies] = useState<CommentData[]>(initialReplies?.comments ?? []);

    // A reply can mention someone on another page. Listen for both names while the thread is expanded.
    const authors = useProfiles(expanded ? replies.flatMap(reply =>
        reply.replyTo ? [reply.uid, reply.replyTo.uid] : [reply.uid]
    ) : []);

    const [likedByMe, setLikedByMe] = useState<Record<string, boolean>>(initialReplies?.likedFlags ?? {});

    // The stored count can lag behind local writes. Once the last page loads we know the exact total.
    const [count, setCount] = useState(comment.replyCount ?? 0);
    const total = hasMore ? Math.max(count, replies.length + 1) : replies.length;

    const loadReplies = async () => {
        if (loading || !hasMore) return;

        setLoading(true);
        try {
            const page = await postService.fetchCommentPage(postId, user.uid, {
                parentId: comment.id,
                cursor: cursor ?? undefined
            });

            // A reply you just posted may also be on this page. Merge by ID so it only shows up once.
            setReplies(prev => postService.mergeComments(prev, page.comments));
            setLikedByMe(prev => ({ ...prev, ...page.likedFlags }));
            setCursor(page.cursor);
            setHasMore(page.hasMore);
        } catch (error) {
            // Leaving the cursor in place lets Load more retry the same page.
            logError("Failed to load replies:", error);
            showAlert("error", "Couldn't load replies. Try again.");
        }
        setLoading(false);
    };

    // Only the thread being answered receives the saved reply from the overlay.
    // Using the current cursor avoids reloading pages opened while you were typing.
    useImperativeHandle(ref, () => (reply: CommentData) => {
        setReplies(prev => postService.mergeComments(prev, [reply]));
        setCount(prev => prev + 1);

        // Show the first page alongside your new reply if the thread was still closed.
        setExpanded(true);
        if (!cursor) loadReplies();
    });

    // Comment stays in edit mode if the write fails, just like it does for a top-level edit.
    const editReply = async (id: string, text: string) => {
        const editedAt = await postService.editComment(postId, id, text, comment.id);
        setReplies(prev => prev.map(reply => reply.id === id ? { ...reply, comment: text, editedAt } : reply));
    };

    const deleteReply = async (id: string) => {
        try {
            await postService.deleteComment(postId, id, comment.id);
            setReplies(prev => prev.filter(reply => reply.id !== id));
            setCount(prev => prev - 1);

            // The shared input may still be addressing the deleted reply.
            onReplyDeleted(comment.id, id);
        } catch (error) {
            logError("Failed to delete reply:", error);
            showAlert("error", "Couldn't delete that reply. Try again.");
        }
    };

    // The post owner can remove either kind of row. Only the author can edit it.
    const renderRow = (item: CommentData, isReply: boolean) => (
        <Comment
            key={item.id}
            postId={postId}
            parentId={isReply ? comment.id : undefined}
            comment={item}
            author={isReply ? authors[item.uid] : author}
            replyToName={item.replyTo && authors[item.replyTo.uid]?.username}
            initiallyLiked={isReply ? !!likedByMe[item.id] : initiallyLiked}
            currentUserId={user.uid}
            canEdit={user.uid === item.uid}
            canDelete={user.uid === item.uid || user.uid === postOwnerId}
            onEdit={isReply ? editReply : onEdit}
            onDelete={isReply ? deleteReply : onDelete}
            onReply={() => onReply({
                parentId: comment.id,
                username: (isReply ? authors[item.uid] : author)?.username ?? item.username,
                replyTo: isReply ? { id: item.id, uid: item.uid } : undefined
            })}
        />
    );

    return (
        <div className='comment-thread'>
            {renderRow(comment, false)}

            {/* Reopening a thread uses its loaded rows and picks up where Load more left off. */}
            {total > 0 && (
                <button className='comment-reply-button comment-thread-toggle' aria-expanded={expanded} onClick={() => {
                    if (!expanded && !cursor) loadReplies();
                    setExpanded(!expanded);
                }}>
                    {expanded ? 'Hide replies' : `View replies (${total})`}
                </button>
            )}

            {/* Hiding loaded rows preserves their likes and unfinished edits between toggles. */}
            <div className='comment-replies' hidden={!expanded || !total}>
                {replies.map(reply => renderRow(reply, true))}
                {loading ? (
                    <LoadingSpinner size="sm" label="Loading replies..." />
                ) : hasMore && (
                    <button className='comment-list-load-more' onClick={loadReplies}>Load more replies</button>
                )}
            </div>
        </div>
    );
};

export default CommentThread;

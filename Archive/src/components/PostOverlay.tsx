import { useLiveDocuments, useProfiles } from '../utils/useLiveDocuments';
import { WriteLimitError } from '../services/limits.service';
import './PostOverlay.css';
import CommentFilter from './CommentFilter';
import CommentThread, { type ReplyTarget } from './CommentThread';
import LoadingSpinner from './LoadingSpinner';
import PostMenu from './PostMenu';
import { useDialog } from '../utils/useDialog';
import pfp_placeholder from '../assets/pfp_placeholder.png';
import { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { postService, type PostCursor } from '../services/post.service';
import { copyPiece } from '../utils/pieces';
import { useSignedInUser, useUserAuth } from '../auth/UserAuthContext';
import { useAlert } from '../alerts/AlertContext';
import { BsChevronDown, BsHeart, BsXCircle, BsX } from 'react-icons/bs';
import type { Post, Comment as CommentData, CommentPiece } from '../types';
import { COMMENT_MAX } from '../utils/limits';
import { logError } from '../utils/logger';

// TO-DO: The like count in the header is display only for now. Making it clickable means lifting the liked/count state out of PostCard so the card and the overlay can't disagree.

// Formats a date string into a readable format like "March 14, 2026" (same helper as the one in PostFeed).
const formatDate = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
};

// initialPieceIndex is set when the overlay was opened from a piece's Comment option, so the comment box starts with that piece attached.
interface PostOverlayProps {
    post: Post,
    onClose: () => void,
    initialPieceIndex?: number,
    showMobilePhoto?: boolean, // The Style Board only shows a thumbnail before opening the post.
    // Notifications can point to a specific comment, or a reply under it.
    commentId?: string,
    replyId?: string,
}

const PostOverlay = ({ post: initialPost, onClose, initialPieceIndex, showMobilePhoto, commentId, replyId }: PostOverlayProps) => {

    // The overlay keeps its own copy of the post, so an edit made from its menu shows up right away (the page that opened it still holds the old version until it's closed and reopened).
    const [post, setPost] = useState(initialPost);

    // The overlay needs the full user profile (not just the UID) since addComment stores the username on the comment doc.
    const userInfo = useSignedInUser();
    const { requireVerification } = useUserAuth();
    const { showAlert } = useAlert();
    const currentUserId = userInfo.uid;

    // The first page of replies for the thread opened through Notifications, if any.
    const [linkedReplies, setLinkedReplies] = useState<Awaited<ReturnType<typeof postService.fetchCommentPage>>>();
    const [comments, setComments] = useState<CommentData[]>([]);

    // Only Comment from a piece's menu starts a draft with that piece attached.
    const initialPieceId = initialPieceIndex === undefined ? undefined : initialPost.pieces[initialPieceIndex]?.id;
    const [pieceId, setPieceId] = useState(initialPieceId);
    const [attachedPieceId, setAttachedPieceId] = useState(initialPieceId);
    const attachedPiece = attachedPieceId ? post.pieces.find(piece => piece.id === attachedPieceId) : undefined;

    // A notification pins its thread on entry only. Switching filters returns to normal page order.
    const [focus, setFocus] = useState({ commentId, replyId });

    // The comment input, so clicking anywhere in the comment box (including on the piece label) puts the cursor in it.
    const commentInputRef = useRef<HTMLInputElement>(null);

    // Tracks which of the fetched comments the current user has liked (comment ID -> liked?), the same lookup PostFeed does for posts.
    const [likedByMe, setLikedByMe] = useState<Record<string, boolean>>({});

    // The post author's and every commenter's profile (UID -> profile), for their pictures and profile links. Same idea as the authors lookup in PostFeed.
    const authors = useProfiles([post.uid, ...comments.map(comment => comment.uid)]);

    // Keep the original draft and any attached piece while the same input is used for a reply.
    const [newComment, setNewComment] = useState('');
    const [reply, setReply] = useState<ReplyTarget>();
    const [replyDraft, setReplyDraft] = useState('');
    const showReply = useRef<(saved: CommentData) => void>(null);

    // The mention is part of the input only. Firestore stores the target separately from the text.
    const mention = reply ? `@${reply.username} ` : '';
    const text = (reply ? replyDraft : newComment).trim();

    const [posting, setPosting] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);

    // The same pagination state as the feed: where the last loaded page of comments ended, whether there's another page, and whether one is loading right now.
    const [cursor, setCursor] = useState<PostCursor | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [loadMore, setLoadMore] = useState(false);

    // True when loading another page failed, which pauses loading on scroll until the Load more button is clicked (same reason as the feed: otherwise it would keep retrying while the end is in view).
    const [loadMoreFailed, setLoadMoreFailed] = useState(false);

    // The box at the end of the comment list. Scrolling near it loads the next page.
    const commentsEndRef = useRef<HTMLDivElement>(null);

    // Switching lists leaves the draft and its attachment alone.
    const selectPiece = (id?: string) => {
        if (pieceId === id) return;
        setLoading(true);
        setFocus({ commentId: undefined, replyId: undefined });
        setPieceId(id);
    };

    // A later page can finish after switching away from a piece and back to it.
    // A new request number distinguishes those visits even though their piece IDs match.
    const requestId = useRef(0);

    useEffect(() => {
        const request = ++requestId.current;

        // The cursor and the Load more button belong to the previous list, even if both pieces have the same name.
        setLoading(true);
        setLoadError(false);
        setLoadMore(false);
        setLoadMoreFailed(false);
        setHasMore(false);
        setCursor(null);

        const fetchComments = async () => {
            try {
                // A reply link gives us both IDs up front, so its thread can load alongside the first page of comments.
                const [page, thread] = await Promise.all([
                    postService.fetchCommentPage(post.id, currentUserId, { pieceId, focusId: focus.commentId }),
                    focus.commentId && focus.replyId
                        ? postService.fetchCommentPage(post.id, currentUserId, { parentId: focus.commentId, focusId: focus.replyId })
                        : undefined
                ]);

                if (request !== requestId.current) return;

                // The linked row may have been deleted since the notification came in. Still show the rest of the post.
                if (page.unavailable || thread?.unavailable) {
                    showAlert("info", "That comment or reply is no longer available.");
                }

                // Only the matching CommentThread gets this page. The others fetch their replies when expanded.
                setLinkedReplies(thread?.unavailable ? undefined : thread);

                setComments(page.comments);
                setLikedByMe(page.likedFlags);
                setCursor(page.cursor);
                setHasMore(page.hasMore);
            } catch (error) {
                // Shown in place of the list, so a failed load no longer looks like a post with no comments.
                if (request !== requestId.current) return;
                logError("Failed to load comments:", error);
                setLoadError(true);
            } finally {
                if (request === requestId.current) setLoading(false);
            }
        };

        fetchComments();
        return () => { requestId.current = request + 1; };
    }, [post.id, currentUserId, pieceId, focus, showAlert]);

    // Fetches the next page of comments and adds it to the list. Same guard and failure handling as loadMorePosts in the feed: a failure shows an alert and leaves the loaded comments (and the Load more button) in place.
    const loadMoreComments = useCallback(async () => {
        if (loading || loadMore || !hasMore || !cursor) return;
        const request = requestId.current;

        setLoadMore(true);
        setLoadMoreFailed(false);
        try {
            const page = await postService.fetchCommentPage(post.id, currentUserId, { cursor, pieceId });
            if (request !== requestId.current) return;

            setComments(prev => postService.mergeComments(prev, page.comments));
            setLikedByMe(prev => ({ ...prev, ...page.likedFlags }));
            setCursor(page.cursor);
            setHasMore(page.hasMore);
        } catch (error) {
            if (request !== requestId.current) return;
            logError("Failed to load more comments:", error);
            showAlert('error', "Couldn't load more comments. Try again.");
            setLoadMoreFailed(true);
        }
        setLoadMore(false);
    }, [loading, loadMore, hasMore, cursor, post.id, currentUserId, pieceId, showAlert]);

    // Loads the next page when the end of the comment list is within 200px of view, the same IntersectionObserver setup as the feed.
    // root is the comment list's own scroll box (.comment-list-container), since only the list scrolls inside the overlay.
    useEffect(() => {
        const commentsEnd = commentsEndRef.current;
        if (!commentsEnd || !hasMore || loadMore || loadMoreFailed) return;

        const request = requestId.current;
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting || request !== requestId.current) return;
            observer.disconnect();
            loadMoreComments();
        }, { root: commentsEnd.closest('.comment-list-container'), rootMargin: '0px 0px 200px 0px' });

        observer.observe(commentsEnd);
        return () => observer.disconnect();
    }, [hasMore, loadMore, loadMoreFailed, loadMoreComments]);

    // Share Escape and Tab with the other dialogs so Edit post and Delete post can open on top of the comments.
    const dialogRef = useDialog(onClose);

    // Keep the Reply button handy so Escape can take the user back to the same comment.
    const replyButton = useRef<Element | null>(null);

    // Move to the composer at the bottom of the post without touching the comment the user was already writing.
    const startReply = (target: ReplyTarget) => {
        if (posting || !requireVerification("reply to comments")) return;

        replyButton.current = document.activeElement;
        setReply(target);
        commentInputRef.current?.focus();
    };

    const cancelReply = () => {
        setReply(undefined);
        setReplyDraft('');
    };

    // Removing the mention returns to the original comment instead of sending a reply to the wrong person.
    const changeDraft = (value: string) => {
        if (!reply) setNewComment(value);
        else if (value.startsWith(mention)) setReplyDraft(value.slice(mention.length));
        else cancelReply();
    };

    const handleAddComment = async () => {
        if (!text || posting || loading || loadError) return;
        if (!requireVerification(reply ? "reply to comments" : "comment")) return;

        setPosting(true);
        try {
            if (reply) {
                const saved = await postService.addComment(post.id, text, userInfo, {
                    parentId: reply.parentId,
                    replyTo: reply.replyTo
                });

                // Switching filters can hide the thread while the reply is being drafted.
                if (showReply.current) showReply.current(saved);
                else showAlert("info", "Reply posted. View it in All comments.");

                cancelReply();
                return;
            }

            // A comment about a piece carries a copy of that piece, which the rules check against the post. It's shown above the comment the same way the piece looks on the post.
            const piece: CommentPiece | undefined = attachedPiece && {
                pieceId: attachedPiece.id,
                ...copyPiece(attachedPiece, post.hasDetails),
                hasDetails: post.hasDetails
            };

            const comment = await postService.addComment(post.id, text, userInfo, { piece });

            // A general comment belongs in All comments, even when you're reading a piece's threads.
            if (!pieceId || pieceId === piece?.pieceId) {
                setComments(prev => [...prev, comment]);
            } else {
                showAlert("info", "Comment posted. View it in All comments.");
            }

            setNewComment('');
            setAttachedPieceId(undefined);
        } catch (error) {
            // The typed comment stays in the box, so it can just be posted again.
            if (error instanceof WriteLimitError) {
                showAlert('warning', error.message);
            } else {
                logError("Failed to add comment:", error);
                showAlert("error", reply ? "Couldn't post your reply. Try again." : "Couldn't post your comment. Try again.");
            }
        } finally {
            setPosting(false);
        }
    };

    // Editing and deletion live here rather than in the Comment component, since it's this list that has to update afterwards.
    // This one deliberately doesn't catch, so the Comment component can tell whether the save went through and stay in edit mode if it didn't.
    const handleEditComment = async (commentId: string, text: string) => {
        const editedAt = await postService.editComment(post.id, commentId, text);
        setComments(prev => prev.map(comment => comment.id === commentId ? { ...comment, comment: text, editedAt } : comment));
    };

    const handleDeleteComment = async (commentId: string) => {
        try {
            await postService.deleteComment(post.id, commentId);
            setComments(prev => prev.filter(comment => comment.id !== commentId));
            if (reply?.parentId === commentId) cancelReply();
        } catch (error) {
            logError("Failed to delete comment:", error);
            showAlert("error", "Couldn't delete that comment. Try again.");
        }
    };

    // Removing the selected piece returns the list to All comments, including its old threads.
    const handlePostUpdated = (updated: Post) => {
        if (pieceId && !updated.pieces.some(piece => piece.id === pieceId)) selectPiece();
        if (attachedPieceId && !updated.pieces.some(piece => piece.id === attachedPieceId)) setAttachedPieceId(undefined);
        setPost(updated);
    };

    // Follow the piece by ID while the overlay is open. Close it if the owner deletes the post.
    useLiveDocuments([post.id], postService.subscribeToPost, (_, updated) => {
        if (updated) handlePostUpdated(updated);
        else onClose();
    });

    const postAuthor = authors[post.uid];

    // Your own post gets the Edit/Delete menu. An edit updates the overlay's copy of the post, and a delete closes the overlay, since there's no post left to show.
    const postMenu = currentUserId === post.uid
        ? <PostMenu post={post} onUpdated={handlePostUpdated} onDeleted={onClose} />
        : null;

    return (
        // Clicking the backdrop closes the overlay. stopPropagation on the card keeps clicks inside it from bubbling up to the backdrop and closing it too.
        <div className='post-overlay-backdrop' onClick={onClose}>
            <div className={`post-overlay-container${showMobilePhoto ? ' post-overlay-with-photo' : ''}`} ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Comments on ${post.username}'s post`} onClick={(e) => e.stopPropagation()}>
                <div className='image-container'>
                    <img src={post.imageURL} alt={post.caption} className='post-image' />
                </div>

                <div className='info-container'>
                    {/* This header only appears on smaller screens, where the overlay becomes a comments-only bottom sheet. */}
                    <div className='mobile-comments-header'>
                        <button className='mobile-overlay-close-button' onClick={onClose} aria-label="Close comments" data-initial-focus>
                            <BsChevronDown />
                        </button>
                        <p>Comments</p>
                        {/* The desktop header (with the menu) is hidden on smaller screens, so the menu also sits in the corner of this one. */}
                        {postMenu && <div className='mobile-post-menu'>{postMenu}</div>}
                    </div>

                    <div className='post-info-header'>
                        {/* Links to the poster's profile once their profile has loaded, same as the post card. */}
                        {postAuthor ? (
                            <Link to={`/profile/${postAuthor.username}`} className='post-info-account post-info-account-link'>
                                <img src={postAuthor.profilePicURL || pfp_placeholder} alt="Profile" className='post-info-pfp' />
                                <p className='username'>{postAuthor.username}</p>
                            </Link>
                        ) : (
                            <div className='post-info-account'>
                                <img src={pfp_placeholder} alt="Profile" className='post-info-pfp' />
                                <p className='username'>{post.username}</p>
                            </div>
                        )}
                        <div className='post-overlay-actions'>
                            {postMenu}
                            <button className='overlay-close-button' onClick={onClose} aria-label="Close" data-initial-focus>
                                <BsXCircle />
                            </button>
                        </div>
                    </div>

                    <div className='post-info-body'>
                        <p className='caption'>{post.caption}</p>

                        <div className='post-info-bottom'>
                            <div className='post-info-actions'>
                                <div className='post-info-likes'>
                                    <BsHeart />
                                    <p>{post.likeCount || 0}</p>
                                </div>
                            </div>
                             <p className='date'>{formatDate(post.createdAt)}</p>
                        </div>
                    </div>

                    {/* Remounting the scroll box starts each selection at the top without clearing the draft. */}
                    <div className='comment-browser'>
                        {/* The dropdown stays put while the comments underneath it scroll. */}
                        <CommentFilter pieces={post.pieces} selectedId={pieceId} onSelect={selectPiece} disabled={posting} />

                        <div className='comment-list-container' key={pieceId ?? 'all-comments'}>
                            {loading ? (
                                <LoadingSpinner size="sm" label="Loading comments..." />
                            ) : loadError ? (
                                <p className='comment-list-message'>Couldn't load comments.</p>
                            ) : comments.length === 0 && !hasMore ? (
                                // Only empty if there's nothing left to load either, same as the feed. If every loaded comment was deleted but more exist, the end box below loads the next page.
                                <p className='comment-list-message'>{pieceId ? 'No comments on this piece yet.' : 'No comments yet.'}</p>
                            ) : (
                                <>
                                    {comments.map((comment) => (
                                        <CommentThread
                                            key={comment.id}
                                            ref={reply?.parentId === comment.id ? showReply : undefined}
                                            onReply={startReply}
                                            onReplyDeleted={(parentId, id) => {
                                                if (reply?.parentId === parentId && reply.replyTo?.id === id) cancelReply();
                                            }}
                                            postId={post.id}
                                            comment={comment}
                                            initialReplies={comment.id === focus.commentId ? linkedReplies : undefined}
                                            author={authors[comment.uid]}
                                            initiallyLiked={likedByMe[comment.id] || false}
                                            postOwnerId={post.uid}
                                            onEdit={handleEditComment}
                                            onDelete={handleDeleteComment}
                                        />
                                    ))}

                                    {/* Only shown while there's another page, same as the feed's end box. The button is the fallback for when loading on scroll fails. */}
                                    {hasMore && (
                                        <div className='comment-list-end' ref={commentsEndRef}>
                                            {loadMore ? (
                                                <LoadingSpinner size="sm" label="Loading more comments..." />
                                            ) : (
                                                <button className='comment-list-load-more' onClick={loadMoreComments}>Load more comments</button>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    <div className='add-comment-container'>
                        {/* The visible comment box. It holds the piece the next comment is about (when there is one) and the text field side by side, so the piece's label sits inside the box, before the text.
                            Clicking anywhere in the box puts the cursor in the text field, so it behaves like one input. */}
                        <div className='add-comment-field' onClick={() => commentInputRef.current?.focus()}>
                            {!reply && attachedPiece && (
                                <div className='add-comment-piece'>
                                    <span className='add-comment-piece-label'>{attachedPiece.name}</span>
                                    {/* stopPropagation keeps the X's click from also focusing the text field through the box's onClick. */}
                                    <button className='add-comment-piece-remove' disabled={posting} onClick={(e) => { e.stopPropagation(); setAttachedPieceId(undefined); }} aria-label="Remove piece">
                                        <BsX />
                                    </button>
                                </div>
                            )}
                            <input
                                ref={commentInputRef}
                                className='add-comment-input'
                                type="text"
                                aria-label={reply ? `Reply to @${reply.username}` : "Add a comment"}
                                placeholder={attachedPiece ? "Comment on this piece..." : "Add a comment..."}
                                value={reply ? mention + replyDraft : newComment}
                                disabled={posting}
                                maxLength={COMMENT_MAX + mention.length}
                                onChange={e => changeDraft(e.target.value)}
                                onKeyDown={e => {
                                    if (e.nativeEvent.isComposing) return;
                                    if (e.key === 'Enter') handleAddComment();

                                    // Escape leaves the reply first, keeping the post open.
                                    if (reply && e.key === 'Escape') {
                                        e.stopPropagation();
                                        cancelReply();
                                        if (replyButton.current instanceof HTMLElement) replyButton.current.focus();
                                    }
                                }}
                            />
                        </div>
                        <button
                            className='add-comment-button'
                            onClick={handleAddComment}
                            disabled={!text || posting || loading || loadError}
                        >
                            Post
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PostOverlay;

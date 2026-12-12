import { WriteLimitError } from '../services/limits.service';
import './PostOverlay.css';
import Comment from './Comment';
import LoadingSpinner from './LoadingSpinner';
import PostMenu from './PostMenu';
import { isModalOpen } from './Modal';
import pfp_placeholder from '../assets/pfp_placeholder.png';
import { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { postService, type PostCursor } from '../services/post.service';
import { profileService } from '../services/profile.service';
import { copyPiece } from '../utils/pieces';
import { useSignedInUser, useUserAuth } from '../auth/UserAuthContext';
import { useAlert } from '../alerts/AlertContext';
import { BsChevronDown, BsHeart, BsXCircle, BsX } from 'react-icons/bs';
import type { Post, Comment as CommentData, CommentPiece, UserInfo } from '../types';
import { COMMENT_MAX } from '../utils/limits';
import { logError } from '../utils/logger';

// TO-DO: The like count in the header is display only for now. Making it clickable means lifting the liked/count state out of PostCard so the card and the overlay can't disagree.

// Formats a date string into a readable format like "March 14, 2026" (same helper as the one in PostFeed).
const formatDate = (dateStr: string): string => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
};

// Fetches one page of a post's comments plus what the Comment components need: whether the signed-in user has liked each one, and each commenter's profile.
// Same idea as fetchFeedPage in PostFeed: it's used for the first page and every page after it, so each page only looks up its own comments.
// The post's author is looked up alongside the commenters for the overlay's header (it comes out of the profile cache when the feed already fetched it).
const fetchCommentPage = async (postId: string, postAuthorUid: string, uid: string, cursor?: PostCursor) => {
    const page = await postService.getComments(postId, cursor);

    // The like lookup and the profile lookups don't depend on each other, so they run concurrently, same as the feed.
    const [likedIds, pageAuthors] = await Promise.all([
        postService.getLikedCommentIds(postId, page.comments.map(comment => comment.id), uid),
        profileService.getProfilesByUids([postAuthorUid, ...page.comments.map(comment => comment.uid)])
    ]);

    const likedFlags: Record<string, boolean> = {};
    page.comments.forEach(comment => { likedFlags[comment.id] = likedIds.has(comment.id); });

    return { ...page, likedFlags, pageAuthors };
};

// Adds a page of comments to the ones already shown, skipping any that are already there, and keeps the list oldest first.
// The sort matters because a comment you post goes straight onto the end of the list, even if newer pages haven't loaded yet, so those pages' comments have to slot in before it.
const mergeComments = (loaded: CommentData[], page: CommentData[]): CommentData[] => {
    const loadedIds = new Set(loaded.map(comment => comment.id));
    return [...loaded, ...page.filter(comment => !loadedIds.has(comment.id))]
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
};

// initialPieceIndex is set when the overlay was opened from a piece's Comment option, so the comment box starts with that piece attached.
interface PostOverlayProps {
    post: Post,
    onClose: () => void,
    initialPieceIndex?: number,
}

const PostOverlay = ({ post: initialPost, onClose, initialPieceIndex }: PostOverlayProps) => {

    // The overlay keeps its own copy of the post, so an edit made from its menu shows up right away (the page that opened it still holds the old version until it's closed and reopened).
    const [post, setPost] = useState(initialPost);

    // The overlay needs the full user profile (not just the UID) since addComment stores the username on the comment doc.
    const userInfo = useSignedInUser();
    const { requireVerification } = useUserAuth();
    const { showAlert } = useAlert();
    const currentUserId = userInfo.uid;

    const [comments, setComments] = useState<CommentData[]>([]);

    // Which of the post's pieces the next comment is about (shown as a small label above the comment box with an X to remove it), or null for a regular comment.
    // It's kept as the piece's id rather than its position, so an edit made from the overlay's menu (which can remove pieces and shift the rest) can't swap in a different piece.
    // A piece saved before ids existed has none, so it can't be attached and the overlay just opens with a regular comment box.
    const [attachedPieceId, setAttachedPieceId] = useState<string | null>(
        initialPieceIndex !== undefined ? initialPost.pieces[initialPieceIndex]?.id ?? null : null
    );
    const attachedPiece = attachedPieceId !== null ? post.pieces.find(piece => piece.id === attachedPieceId) : undefined;

    // The comment input, so clicking anywhere in the comment box (including on the piece label) puts the cursor in it.
    const commentInputRef = useRef<HTMLInputElement>(null);

    // Tracks which of the fetched comments the current user has liked (comment ID -> liked?), the same lookup PostFeed does for posts.
    const [likedByMe, setLikedByMe] = useState<Record<string, boolean>>({});

    // The post author's and every commenter's profile (UID -> profile), for their pictures and profile links. Same idea as the authors lookup in PostFeed.
    const [authors, setAuthors] = useState<Record<string, UserInfo>>({});

    const [newComment, setNewComment] = useState('');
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

    // Fetching the first page of the post's comments, plus whether the signed-in user has liked each one and the commenters' profiles.
    useEffect(() => {
        const fetchComments = async () => {
            try {
                const page = await fetchCommentPage(post.id, post.uid, currentUserId);

                setComments(page.comments);
                setLikedByMe(page.likedFlags);
                setAuthors(page.pageAuthors);
                setCursor(page.cursor);
                setHasMore(page.hasMore);
            } catch (error) {
                // Shown in place of the list, so a failed load no longer looks like a post with no comments.
                logError("Failed to load comments:", error);
                setLoadError(true);
            }
            setLoading(false);
        };

        fetchComments();
    }, [post.id, post.uid, currentUserId]);

    // Fetches the next page of comments and adds it to the list. Same guard and failure handling as loadMorePosts in the feed: a failure shows an alert and leaves the loaded comments (and the Load more button) in place.
    const loadMoreComments = useCallback(async () => {
        if (loadMore || !hasMore || !cursor) return;

        setLoadMore(true);
        setLoadMoreFailed(false);
        try {
            const page = await fetchCommentPage(post.id, post.uid, currentUserId, cursor);

            setComments(prev => mergeComments(prev, page.comments));
            setLikedByMe(prev => ({ ...prev, ...page.likedFlags }));
            setAuthors(prev => ({ ...prev, ...page.pageAuthors }));
            setCursor(page.cursor);
            setHasMore(page.hasMore);
        } catch (error) {
            logError("Failed to load more comments:", error);
            showAlert('error', "Couldn't load more comments. Try again.");
            setLoadMoreFailed(true);
        }
        setLoadMore(false);
    }, [loadMore, hasMore, cursor, post.id, post.uid, currentUserId, showAlert]);

    // Loads the next page when the end of the comment list is within 200px of view, the same IntersectionObserver setup as the feed.
    // root is the comment list's own scroll box (.comment-list-container), since only the list scrolls inside the overlay.
    useEffect(() => {
        const commentsEnd = commentsEndRef.current;
        if (!commentsEnd || !hasMore || loadMore || loadMoreFailed) return;

        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            observer.disconnect();
            loadMoreComments();
        }, { root: commentsEnd.closest('.comment-list-container'), rootMargin: '0px 0px 200px 0px' });

        observer.observe(commentsEnd);
        return () => observer.disconnect();
    }, [hasMore, loadMore, loadMoreFailed, loadMoreComments]);

    // Closing on Escape, and locking the page behind the overlay so it can't scroll while the modal is open, this ensures a good user experience.
    // The function returned at the end is the cleanup, which React runs when the overlay unmounts, so neither the listener nor the scroll lock outlives it.
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // When the Edit post or Delete post modal is open over the overlay, Escape belongs to that modal, so the overlay stays open.
            if (e.key === 'Escape' && !isModalOpen()) onClose();
        };

        document.addEventListener('keydown', handleKeyDown);
        document.body.style.overflow = 'hidden';

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = '';
        };
    }, [onClose]);

    const handleAddComment = async () => {
        if (!requireVerification("comment")) return;

        const text = newComment.trim();

        // Guarding against empty comments and double submits from a fast second click.
        if (!text || posting) return;

        setPosting(true);
        try {
            // addComment returns the new comment, so it can be appended straight to the list instead of refetching all of them.
            // A comment about a piece carries a copy of that piece, which the rules check against the post. It's shown above the comment the same way the piece looks on the post.
            const piece: CommentPiece | undefined = attachedPiece && {
                pieceId: attachedPiece.id,
                ...copyPiece(attachedPiece, post.hasDetails),
                hasDetails: post.hasDetails
            };

            const comment = await postService.addComment(post.id, text, userInfo, piece);
            setComments(prev => [...prev, comment]);

            // You're the author of the new comment, so your own profile goes straight into the lookup instead of fetching it.
            setAuthors(prev => ({ ...prev, [userInfo.uid]: userInfo }));
            setNewComment('');

            // The piece only applies to the comment it was attached for, so the next one starts as a regular comment.
            setAttachedPieceId(null);
        } catch (error) {
            // The typed comment stays in the box, so it can just be posted again.
            if (error instanceof WriteLimitError) {
                showAlert('warning', error.message);
            } else {
                logError("Failed to add comment:", error);
                showAlert("error", "Couldn't post your comment. Try again.");
            }
        }
        setPosting(false);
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
        } catch (error) {
            logError("Failed to delete comment:", error);
            showAlert("error", "Couldn't delete that comment. Try again.");
        }
    };

    const postAuthor = authors[post.uid];

    // Your own post gets the Edit/Delete menu. An edit updates the overlay's copy of the post, and a delete closes the overlay, since there's no post left to show.
    const postMenu = currentUserId === post.uid
        ? <PostMenu post={post} onUpdated={setPost} onDeleted={onClose} />
        : null;

    return (
        // Clicking the backdrop closes the overlay. stopPropagation on the card keeps clicks inside it from bubbling up to the backdrop and closing it too.
        <div className='post-overlay-backdrop' onClick={onClose}>
            <div className='post-overlay-container' role="dialog" aria-modal="true" aria-label={`Comments on ${post.username}'s post`} onClick={(e) => e.stopPropagation()}>
                <div className='image-container'>
                    <img src={post.imageURL} alt={post.caption} className='post-image' />
                </div>

                <div className='info-container'>
                    {/* This header only appears on smaller screens, where the overlay becomes a comments-only bottom sheet. */}
                    <div className='mobile-comments-header'>
                        <button className='mobile-overlay-close-button' onClick={onClose} aria-label="Close comments">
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
                            <button className='overlay-close-button' onClick={onClose} aria-label="Close">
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

                    <div className='add-comment-container'>
                        {/* The visible comment box. It holds the piece the next comment is about (when there is one) and the text field side by side, so the piece's label sits inside the box, before the text.
                            Clicking anywhere in the box puts the cursor in the text field, so it behaves like one input. */}
                        <div className='add-comment-field' onClick={() => commentInputRef.current?.focus()}>
                            {attachedPiece && (
                                <div className='add-comment-piece'>
                                    <span className='add-comment-piece-label'>{attachedPiece.name}</span>
                                    {/* stopPropagation keeps the X's click from also focusing the text field through the box's onClick. */}
                                    <button className='add-comment-piece-remove' onClick={(e) => { e.stopPropagation(); setAttachedPieceId(null); }} aria-label="Remove piece">
                                        <BsX />
                                    </button>
                                </div>
                            )}
                            <input
                                ref={commentInputRef}
                                className='add-comment-input'
                                type="text"
                                placeholder={attachedPiece ? "Comment on this piece..." : "Add a comment..."}
                                value={newComment}
                                maxLength={COMMENT_MAX} // Same cap the rules enforce, so an over-long comment is stopped here instead of being rejected by the server.
                                onChange={(e) => setNewComment(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') handleAddComment(); }}
                            />
                        </div>
                        <button
                            className='add-comment-button'
                            onClick={handleAddComment}
                            disabled={!newComment.trim() || posting}
                        >
                            Post
                        </button>
                    </div>

                    {/* This is the only part of the panel that scrolls, the header and comment box above it stay put. */}
                    <div className='comment-list-container'>
                        {loading ? (
                            <LoadingSpinner size="sm" label="Loading comments..." />
                        ) : loadError ? (
                            <p className='comment-list-message'>Couldn't load comments.</p>
                        ) : comments.length === 0 && !hasMore ? (
                            // Only empty if there's nothing left to load either, same as the feed. If every loaded comment was deleted but more exist, the end box below loads the next page.
                            <p className='comment-list-message'>No comments yet.</p>
                        ) : (
                            <>
                                {comments.map((comment) => (
                                    <Comment
                                        key={comment.id}
                                        postId={post.id}
                                        comment={comment}
                                        author={authors[comment.uid]}
                                        initiallyLiked={likedByMe[comment.id] || false}
                                        currentUserId={currentUserId}
                                        canEdit={currentUserId === comment.uid}
                                        canDelete={currentUserId === comment.uid || currentUserId === post.uid}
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
            </div>
        </div>
    );
};

export default PostOverlay;

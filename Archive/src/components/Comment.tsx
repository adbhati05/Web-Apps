import { useUserAuth } from '../auth/UserAuthContext';
import './Comment.css';
import pfp_placeholder from '../assets/pfp_placeholder.png';
import { useState } from 'react';
import { useMenu } from '../utils/useMenu';
import { Link } from 'react-router-dom';
import { postService } from '../services/post.service';
import { useAlert } from '../alerts/AlertContext';
import { BsHeart, BsHeartFill, BsList } from 'react-icons/bs';
import PieceItem from './PieceItem';
import type { Comment as CommentData, UserInfo } from '../types';
import { COMMENT_MAX } from '../utils/limits';
import { logError } from '../utils/logger';

// The Comment interface from types.ts is renamed to CommentData on import above, since this component already takes the name Comment.

// Both levels use the same row. The list that owns it handles edits and deletions.
interface CommentProps {
    postId: string,
    // Set on replies so the like button writes under the right top-level comment.
    parentId?: string,
    replyToName?: string,
    onReply: () => void,
    comment: CommentData,
    author?: UserInfo, // The profile lookup can fail, so we fall back to the username stored on the comment.
    initiallyLiked: boolean, // Whether the signed-in user already has a doc in this comment's likes subcollection (looked up with the page).
    currentUserId?: string,
    canEdit: boolean, // True only for the comment's author, matching what the security rules permit.
    canDelete: boolean, // True when the signed-in user wrote this comment or owns the post, matching what the security rules permit.
    onEdit: (commentId: string, comment: string) => Promise<void>, // Async so this component knows when the save went through and can leave edit mode.
    onDelete: (commentId: string) => void,
}

// Turns an ISO timestamp into the short age shown under the comment ("15 days", "3 hours", and so on).
const formatAge = (dateStr: string): string => {
    const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);

    // Each entry is a unit label and how many seconds one of that unit is worth, checked from largest to smallest.
    const units: [string, number][] = [
        ['year', 31536000],
        ['month', 2592000],
        ['week', 604800],
        ['day', 86400],
        ['hour', 3600],
        ['minute', 60]
    ];

    for (const [label, unitSeconds] of units) {
        const count = Math.floor(seconds / unitSeconds);
        if (count >= 1) return `${count} ${label}${count === 1 ? '' : 's'}`;
    }

    return 'Just now';
};

const Comment = ({ postId, parentId, replyToName, onReply, comment, author, initiallyLiked, currentUserId, canEdit, canDelete, onEdit, onDelete }: CommentProps) => {

    const [liked, setLiked] = useState(initiallyLiked);

    const { requireVerification } = useUserAuth();
    const { showAlert } = useAlert();

    // Older comments were written before likeCount existed, so fall back to 0 rather than rendering undefined.
    const [likeCount, setLikeCount] = useState(comment.likeCount ?? 0);

    // Keep a reference to this comment's menu button so saving or cancelling an edit takes you back to the right row.
    const { menuOpen, closeMenu, triggerProps, menuContainer } = useMenu();

    // Edit mode keeps its own draft so cancelling throws the changes away without touching the real comment.
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(comment.comment);
    const [saving, setSaving] = useState(false);

    // Same optimistic update as the post like button in PostCard: flip the UI right away, then reconcile with whatever the server says the new state actually is.
    const handleLike = async () => {
        if (!liked && !requireVerification("like comments")) return;

        if (!currentUserId) return;

        const isLiked = liked;
        setLiked(!isLiked);
        setLikeCount(prev => isLiked ? prev - 1 : prev + 1);

        try {
            const nowLiked = await postService.toggleCommentLike(postId, comment.id, currentUserId, parentId);
            if (nowLiked !== !isLiked) {
                setLiked(nowLiked);
                setLikeCount(prev => nowLiked ? prev + 1 : prev - 1);
            }
        } catch (error) {
            logError("Failed to toggle comment like:", error);

            // Upon error, rollback both optimistic updates and let the user know why the heart flipped back.
            setLiked(isLiked);
            setLikeCount(prev => isLiked ? prev + 1 : prev - 1);
            showAlert("error", "Couldn't update your like. Try again.");
        }
    };
    
    const startEditing = () => {
        setDraft(comment.comment);
        setEditing(true);
        closeMenu();
    };

    // Return to the same comment after its edit field disappears.
    const cancelEditing = () => {
        triggerProps.ref.current?.focus();
        setEditing(false);
        setDraft(comment.comment);
    };

    const handleSave = async () => {
        const text = draft.trim();

        // Nothing to save if the box is empty, or if the text hasn't actually changed.
        if (!text || text === comment.comment || saving) return;

        setSaving(true);
        try {
            await onEdit(comment.id, text);
            triggerProps.ref.current?.focus();
            setEditing(false);
        } catch (error) {
            // Staying in edit mode on failure so the draft isn't lost.
            logError("Failed to edit comment:", error);
            showAlert("error", "Couldn't save your edit. Try again.");
        }
        setSaving(false);
    };

    // Enter saves and Escape cancels. stopPropagation on Escape keeps it from also reaching the overlay's own Escape listener, which would close the whole overlay.
    const handleEditKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') handleSave();
        if (e.key === 'Escape') {
            e.stopPropagation();
            cancelEditing();
        }
    };

    return (
        <div className='comment-row'>
            <img src={author?.profilePicURL || pfp_placeholder} alt="Profile" className='comment-pfp' />

            <div className='comment-body'>
                <div className='comment-header'>
                    <div className='comment-byline'>
                        {author ? (
                            <Link to={`/profile/${author.username}`} className='comment-username comment-username-link'>{author.username}</Link>
                        ) : (
                            <span className='comment-username'>{comment.username}</span>
                        )}
                        <span className='comment-age'>
                            {formatAge(comment.createdAt)}
                            {comment.editedAt && ' (edited)'}
                        </span>
                    </div>

                    <div className='comment-actions'>
                        <button className='comment-like-button' aria-label="Like comment" aria-pressed={liked} onClick={handleLike}>
                            {liked ? <BsHeartFill className='comment-like-button-liked' /> : <BsHeart />}
                        </button>

                        {/* The menu only renders for people the rules would actually let do something, and each item inside it is gated the same way. */}
                        {/* For instance, the post owner can delete any comment, but can't edit any of them except their own. While commenters can edit AND delete their own comments, but not anyone else's. */}
                        {(canEdit || canDelete) && (
                            <div className='comment-menu-container' {...menuContainer}>
                                <button className='comment-menu-button' aria-label="Comment options" {...triggerProps}>
                                    <BsList />
                                </button>
                                {menuOpen && (
                                    <div className='comment-menu' role="menu" aria-label="Comment options">
                                        {canEdit && (
                                            <button role="menuitem" className='comment-menu-item' onClick={startEditing}>Edit</button>
                                        )}
                                        {canDelete && (
                                            <button role="menuitem" className='comment-menu-item comment-menu-item-danger' onClick={() => { closeMenu(); onDelete(comment.id); }}>Delete</button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* A comment about a piece shows that piece above its text, in the same shape as the piece on the post.
                    It's only for display (no actions, so the name isn't a button and there's no menu), since the same piece is right there on the post to favorite or comment on. Details can still be expanded. */}
                {comment.piece && (
                    <div className='comment-piece'>
                        <PieceItem piece={comment.piece} hasDetails={comment.piece.hasDetails} />
                    </div>
                )}

                {editing ? (
                    <div className='comment-edit-container'>
                        <input
                            className='comment-edit-input'
                            type="text"
                            value={draft}
                            maxLength={COMMENT_MAX} // Same cap the security rules enforce.
                            autoFocus
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={handleEditKeyDown}
                        />
                        <div className='comment-edit-actions'>
                            <button className='comment-edit-button' onClick={cancelEditing} disabled={saving}>Cancel</button>
                            <button className='comment-edit-button comment-edit-button-save' onClick={handleSave} disabled={!draft.trim() || draft.trim() === comment.comment || saving}>Save</button>
                        </div>
                    </div>
                ) : (
                    <p className='comment-text'>
                        {/* The @username is looked up separately so editing the text doesn't change who the reply is for. */}
                        {replyToName && <strong>@{replyToName} </strong>}
                        {comment.comment}
                    </p>
                )}

                <div className='comment-meta'>
                    {likeCount > 0 && <span className='comment-like-count'>{likeCount} {likeCount === 1 ? 'like' : 'likes'}</span>}
                    {likeCount > 0 && !editing && <span aria-hidden="true">|</span>}
                    {!editing && <button className='comment-reply-button' onClick={onReply}>Reply</button>}
                </div>
            </div>
        </div>
    );
};

export default Comment;

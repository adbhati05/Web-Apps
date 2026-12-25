import './EditPostOverlay.css';
import { useState } from 'react';
import Modal from './Modal';
import PostFields from './PostFields';
import type { Post, PostPiece } from '../types';
import { cleanPieces, emptyPiece, getPiecesProblem } from '../utils/pieces';

// This component is the overlay for editing one of your own posts, opened from the Edit option in the post's menu (PostMenu), which does the actual saving through onSave and closes the overlay once it's done.
// The caption and pieces are the same fields as on the Post page (PostFields). The photo can't be changed here, only what's written about it.
// The layout follows editing a post on Instagram's web app: the photo on the left, and on the right the caption at the top with the pieces under it. On mobile the two stack, photo first.
interface EditPostOverlayProps {
    post: Post,
    onClose: () => void,
    onSave: (caption: string, pieces: PostPiece[], hasDetails: boolean) => Promise<void>, // Async so the overlay knows when the save went through and can keep the form if it didn't.
}

const EditPostOverlay = ({ post, onClose, onSave }: EditPostOverlayProps) => {
    // The form starts filled in with the post as it is now. Older pieces might be missing some detail fields, so each one is spread over a blank piece to fill those in with empty strings.
    // The same spread gives pieces saved before ids existed a new id (the blank piece's), while pieces that already have one keep theirs, so favorites and comments pointing at them still match after the edit.
    const [caption, setCaption] = useState(post.caption);
    const [pieces, setPieces] = useState<PostPiece[]>(() => (post.pieces || []).map(piece => ({ ...emptyPiece(), ...piece })));
    const [detailsEnabled, setDetailsEnabled] = useState(post.hasDetails);
    const [saving, setSaving] = useState(false);

    // Same requirements as creating a post, with the first thing missing shown next to Save. Older posts can have details on with some pieces left blank, so this can show up as soon as the form opens.
    const missing = !caption.trim() ? 'Add a caption' : getPiecesProblem(pieces, detailsEnabled);

    const handleSave = async () => {
        if (missing || saving) return;

        setSaving(true);
        try {
            await onSave(caption.trim(), cleanPieces(pieces, detailsEnabled), detailsEnabled && pieces.length > 0);
            onClose();
        } catch {
            // PostMenu already showed an error alert, so staying open with the edits still in the form is all that's left to do here.
            setSaving(false);
        }
    };

    return (
        <Modal
            title="Edit post"
            onClose={onClose}
            size="lg" // The wider card, so the photo and the form fit side by side.
            // No Cancel button: the Modal's X (or Escape, or clicking outside) closes it without saving.
            footer={
                <>
                    <span className='edit-post-overlay-status' role="status">{missing}</span>
                    <button className='modal-button modal-button-primary' onClick={handleSave} disabled={!!missing || saving}>
                        {saving ? 'Saving...' : 'Save'}
                    </button>
                </>
            }
        >
            <div className='edit-post-overlay-layout'>
                {/* The photo on the left (it can't be edited, it's there so it's clear which post this is). It stays in view while the form next to it scrolls. */}
                <div className='edit-post-overlay-image-container'>
                    <img src={post.imageURL} alt="Post" className='edit-post-overlay-image' />
                </div>

                {/* The form on the right: the caption at the top, then the pieces. */}
                <div className='edit-post-overlay-form'>
                    <PostFields
                        caption={caption}
                        onCaptionChange={setCaption}
                        pieces={pieces}
                        onPiecesChange={setPieces}
                        detailsEnabled={detailsEnabled}
                        onDetailsEnabledChange={setDetailsEnabled}
                    />
                </div>
            </div>
        </Modal>
    );
};

export default EditPostOverlay;

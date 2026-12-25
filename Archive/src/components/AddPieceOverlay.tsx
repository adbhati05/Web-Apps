import './AddPieceOverlay.css';
import { useState } from 'react';
import { BsSquare, BsCheckSquare } from 'react-icons/bs';
import Modal from './Modal';
import type { PieceDetail } from '../types';
import { PIECE_FIELD_MAX } from '../utils/limits';
import { getFilledDetails } from '../utils/pieces';

// This component is the overlay for adding one of your own pieces to your style board archive, opened from the Add a piece button at the top of the archive side bar.
// It works like adding a piece to a post (PostFields), but with its own boxed fields: a name, plus an optional "Include details" checkbox that shows the price, size, materials, and date acquired fields.
// The style board page does the actual saving through onAdd, and closes the overlay once it's done.
interface AddPieceOverlayProps {
    onClose: () => void,
    onAdd: (piece: PieceDetail, hasDetails: boolean) => Promise<void>, // Async so the overlay knows when the save went through and can keep the form if it didn't.
}


const AddPieceOverlay = ({ onClose, onAdd }: AddPieceOverlayProps) => {
    const [name, setName] = useState('');
    const [detailsEnabled, setDetailsEnabled] = useState(false);
    const [price, setPrice] = useState('');
    const [size, setSize] = useState('');
    const [materials, setMaterials] = useState('');
    const [dateAcquired, setDateAcquired] = useState('');
    const [saving, setSaving] = useState(false);

    const trimmedName = name.trim();

    // Same rule as posts: with "Include details" checked, the piece needs at least one. The footer says so while the button is disabled.
    const missingDetails = detailsEnabled && !getFilledDetails({ name, price, size, materials, dateAcquired }).length;

    const handleAdd = async () => {
        // Guarding against an empty name, missing details and double submits, since Enter in the name field gets here too.
        if (!trimmedName || missingDetails || saving) return;

        setSaving(true);
        try {
            await onAdd({ name: trimmedName, price: price.trim(), size: size.trim(), materials: materials.trim(), dateAcquired: dateAcquired.trim() }, detailsEnabled);
            onClose();
        } catch {
            // The page already showed an error alert, so staying open with the form filled in is all that's left to do here.
            setSaving(false);
        }
    };

    // Each detail field, in the same order as the post form.
    const detailFields = [
        { label: 'Price', value: price, setValue: setPrice },
        { label: 'Size', value: size, setValue: setSize },
        { label: 'Materials', value: materials, setValue: setMaterials },
        { label: 'Date acquired', value: dateAcquired, setValue: setDateAcquired },
    ];

    return (
        <Modal
            title="Add your own piece"
            onClose={onClose}
            // No Cancel button: the Modal's X (or Escape, or clicking outside) closes it.
            footer={
                <>
                    <span className='add-piece-overlay-status' role="status">{missingDetails && 'Needs at least one detail'}</span>
                    <button className='modal-button modal-button-primary' onClick={handleAdd} disabled={!trimmedName || missingDetails || saving}>
                        {saving ? 'Adding...' : 'Add to collection'}
                    </button>
                </>
            }
        >
            <div className='add-piece-overlay-form'>
                <div className='add-piece-overlay-field'>
                    <label htmlFor="add-piece-name" className='add-piece-overlay-label'>Name</label>
                    {/* Have the modal start in the name field so the user can type as soon as it opens. */}
                    <input
                        id="add-piece-name"
                        className='add-piece-overlay-input'
                        type="text"
                        placeholder="e.g. Black denim jacket"
                        value={name}
                        maxLength={PIECE_FIELD_MAX}
                        data-initial-focus
                        onChange={(e) => setName(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleAdd(); }}
                    />
                </div>

                {/* Same clickable checkbox label as the post form's "Include details". */}
                <button className='add-piece-overlay-details-toggle' onClick={() => setDetailsEnabled(prev => !prev)} aria-pressed={detailsEnabled}>
                    {detailsEnabled ? <BsCheckSquare /> : <BsSquare />}
                    Include details
                </button>

                {detailsEnabled && (
                    <div className='add-piece-overlay-details'>
                        {/* The labels stay in view once a field is filled in, so a value like "40" still makes sense. */}
                        {detailFields.map(({ label, value, setValue }) => (
                            <label key={label} className='add-piece-overlay-detail'>
                                <span className='add-piece-overlay-detail-label'>{label}</span>
                                <input
                                    className='add-piece-overlay-input'
                                    type="text"
                                    value={value}
                                    maxLength={PIECE_FIELD_MAX}
                                    onChange={(e) => setValue(e.target.value)}
                                />
                            </label>
                        ))}
                    </div>
                )}
            </div>
        </Modal>
    );
};

export default AddPieceOverlay;

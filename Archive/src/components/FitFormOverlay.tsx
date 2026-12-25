import type { RenderThumbnail } from './PieceThumbnail';
import './FitFormOverlay.css';
import { useState } from 'react';
import { BsPlus, BsX } from 'react-icons/bs';
import Modal from './Modal';
import { FIT_SECTIONS, emptySections, copyFitPiece } from '../services/fit.service';
import { FIT_SECTION_MAX, FIT_NAME_MAX } from '../utils/limits';
import type { ArchivedPiece, Fit, FitSection } from '../types';

// This component is the overlay for planning a fit, opened from the big plus button on the style board (to add a new fit) or by clicking a fit on the board (to edit it).
// It has an optional name and one section for each part of an outfit (Headwear, Tops, Bottoms, Footwear, Accessories). Each section's Add button opens a list of the pieces in your archive to pick from.
// The style board page does the actual saving and deleting through the callbacks, and closes the overlay once they're done.
interface FitFormOverlayProps {
    renderThumbnail: RenderThumbnail,
    viewingPost: boolean,
    archive: ArchivedPiece[],
    fit?: Fit, // The fit being edited. Not passed when planning a new one.
    defaultLabel: string, // What the fit is called without a name ("Fit #3"), shown as the name field's placeholder.
    onClose: () => void,
    onSave: (name: string, sections: Fit['sections']) => Promise<void>, // Async so the form knows when the save went through and can stay open if it didn't.
    onDelete?: () => Promise<void>, // Only for an existing fit.
}

const FitFormOverlay = ({ renderThumbnail, viewingPost, archive, fit, defaultLabel, onClose, onSave, onDelete }: FitFormOverlayProps) => {
    // Drafts of the name and sections, so nothing on the board changes until Save. Editing starts from the fit's current pieces.
    const [name, setName] = useState(fit?.name ?? '');
    const [sections, setSections] = useState<Fit['sections']>(fit ? { ...emptySections(), ...fit.sections } : emptySections());

    // Which section's piece picker is open, if any. Only one at a time, so the form doesn't get crowded.
    const [pickerSection, setPickerSection] = useState<FitSection | null>(null);

    const [saving, setSaving] = useState(false);

    // Whether the "Delete this fit?" confirmation is open on top of the form. Delete fit opens it, and only its Delete button actually deletes.
    const [confirmingDelete, setConfirmingDelete] = useState(false);

    const totalPieces = FIT_SECTIONS.reduce((total, { key }) => total + sections[key].length, 0);

    // Adds an archived piece to a section as its own copy (see FitPiece), so the fit keeps it even if it's later removed from the archive.
    const addPiece = (section: FitSection, archived: ArchivedPiece) => {
        const fitPiece = copyFitPiece(archived);
        setSections(prev => ({ ...prev, [section]: [...prev[section], fitPiece] }));

        // Closing the picker once the section is full, since nothing more can go in it.
        if (sections[section].length + 1 >= FIT_SECTION_MAX) setPickerSection(null);
    };

    const removePiece = (section: FitSection, index: number) => {
        setSections(prev => ({ ...prev, [section]: prev[section].filter((_, i) => i !== index) }));
    };

    const handleSave = async () => {
        // A fit needs at least one piece, and saving twice in a row is ignored.
        if (totalPieces === 0 || saving) return;

        setSaving(true);
        try {
            await onSave(name.trim(), sections);
            onClose();
        } catch {
            // The page already showed an error alert, so the form just stays open with the drafts intact.
            setSaving(false);
        }
    };

    // Runs from the confirmation's Delete button. On failure the page already showed an error alert, so the confirmation closes and the form stays open.
    const handleDelete = async () => {
        if (!onDelete || saving) return;

        setSaving(true);
        try {
            await onDelete();
            onClose();
        } catch {
            setSaving(false);
            setConfirmingDelete(false);
        }
    };

    // Closing the confirmation (Cancel, its X, Escape, or clicking outside it) goes back to the form. Ignored mid-delete so the request isn't left without its spinner text.
    const closeConfirmation = () => {
        if (!saving) setConfirmingDelete(false);
    };

    // Keep the draft and picker selection here while the post handles Escape.
    if (viewingPost) return null;

    return (
        <>
        <Modal
            title={fit ? `Edit ${fit.name || defaultLabel}` : 'Plan a fit'}
            onClose={onClose}
            // No Cancel button: the Modal's X (or Escape, or clicking outside) closes it without saving.
            footer={
                <>
                    {onDelete && (
                        <button className='modal-button modal-button-danger modal-button-left' onClick={() => setConfirmingDelete(true)} disabled={saving}>
                            Delete fit
                        </button>
                    )}
                    <button className='modal-button modal-button-primary' onClick={handleSave} disabled={totalPieces === 0 || saving}>
                        {saving ? 'Saving...' : fit ? 'Save changes' : 'Add to board'}
                    </button>
                </>
            }
        >
            <div className='fit-form'>
                <div className='fit-form-field'>
                    <label htmlFor="fit-form-name" className='fit-form-label'>Name <span className='fit-form-optional'>(optional)</span></label>
                    <input
                        id="fit-form-name"
                        className='fit-form-input'
                        type="text"
                        placeholder={defaultLabel}
                        value={name}
                        maxLength={FIT_NAME_MAX}
                        onChange={(e) => setName(e.target.value)}
                    />
                </div>

                {archive.length === 0 && (
                    <p className='fit-form-hint'>Your collection is empty. Favorite pieces from posts on the feed, or add your own from the Collection, to start planning fits.</p>
                )}

                {FIT_SECTIONS.map(({ key, label }) => {
                    // The picker only lists pieces that aren't already in this section.
                    const usedIds = new Set(sections[key].map(piece => piece.archiveId));
                    const available = archive.filter(piece => !usedIds.has(piece.id));
                    const full = sections[key].length >= FIT_SECTION_MAX;

                    return (
                        <div key={key} className='fit-form-section'>
                            <div className='fit-form-section-header'>
                                <span className='fit-form-label'>{label}</span>
                                <button
                                    className='fit-form-add-button'
                                    onClick={() => setPickerSection(prev => (prev === key ? null : key))}
                                    disabled={archive.length === 0 || full}
                                    aria-expanded={pickerSection === key}
                                >
                                    <BsPlus />
                                    {pickerSection === key ? 'Done' : 'Add'}
                                </button>
                            </div>

                            {/* The pieces picked for this section, each with an X to take it back out. */}
                            {sections[key].length > 0 ? (
                                <div className='fit-form-chips'>
                                    {sections[key].map((piece, index) => (
                                        <span key={`${piece.archiveId}-${index}`} className='fit-form-chip'>
                                            {renderThumbnail(piece)}
                                            <span className='fit-form-chip-name'>{piece.name}</span>
                                            <button className='fit-form-chip-remove' onClick={() => removePiece(key, index)} aria-label={`Remove ${piece.name}`}>
                                                <BsX />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            ) : (
                                <p className='fit-form-empty'>Nothing yet</p>
                            )}

                            {/* The thumbnail opens the outfit. Clicking the name adds the piece to this section. */}
                            {pickerSection === key && (
                                <div className='fit-form-picker'>
                                    {available.length === 0 ? (
                                        <p className='fit-form-empty'>Every piece in your collection is already in {label.toLowerCase()}.</p>
                                    ) : (
                                        available.map(piece => (
                                            <div key={piece.id} className='fit-form-picker-row'>
                                                {renderThumbnail(piece)}
                                                <button className='fit-form-picker-item' onClick={() => addPiece(key, piece)}>
                                                    <span className='fit-form-picker-name'>{piece.name}</span>
                                                    <span className='fit-form-picker-from'>{piece.source === 'own' ? 'Your piece' : `from ${piece.fromUsername}`}</span>
                                                </button>
                                            </div>
                                        ))
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </Modal>

        {/* The delete confirmation, a smaller modal stacked on top of the form. */}
        {confirmingDelete && (
            <Modal
                title="Delete this fit?"
                size="sm"
                showCloseButton={false}
                onClose={closeConfirmation}
                footer={
                    <>
                        <button className='modal-button' onClick={closeConfirmation} disabled={saving}>Cancel</button>
                        <button className='modal-button modal-button-danger' onClick={handleDelete} disabled={saving}>
                            {saving ? 'Deleting...' : 'Delete'}
                        </button>
                    </>
                }
            >
                <p className='modal-confirm-text'>{fit?.name || defaultLabel} will be removed from your board. This can't be undone.</p>
            </Modal>
        )}
        </>
    );
};

export default FitFormOverlay;

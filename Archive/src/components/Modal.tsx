import './Modal.css';
import { useDialog } from '../utils/useDialog';
import { BsXCircle } from 'react-icons/bs';

// Shared frame for forms, lists and confirmations. PostOverlay uses the same keyboard handling with its own layout.
interface ModalProps {
    title: string,
    onClose: () => void,
    children: React.ReactNode,
    footer?: React.ReactNode, // Buttons pinned to the bottom of the card (Cancel/Save, for instance), so they stay in view while the content scrolls.
    size?: 'md' | 'sm' | 'lg', // 'sm' is a narrower card for short confirmations (like deleting a fit), 'lg' a wider one for side-by-side layouts (the photo next to the form in Edit post). Defaults to 'md'.
    showCloseButton?: boolean, // The X in the header. Defaults to true; confirmations turn it off since their Cancel button already does the same thing. Escape and clicking outside still close either way.
}

const Modal = ({ title, onClose, children, footer, size = 'md', showCloseButton = true }: ModalProps) => {
    // The card keeps Tab inside the modal and remembers which button to return to when it closes.
    const dialogRef = useDialog(onClose);

    return (
        // Clicking the backdrop closes the modal. stopPropagation on the card keeps clicks inside it from bubbling up to the backdrop.
        <div className='modal-backdrop' onClick={onClose}>
            <div className={`modal-card${size !== 'md' ? ` modal-card-${size}` : ''}`} ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
                <div className='modal-header'>
                    <h2 className='modal-title'>{title}</h2>
                    {showCloseButton && (
                        <button className='modal-close-button' onClick={onClose} aria-label="Close">
                            <BsXCircle />
                        </button>
                    )}
                </div>

                {/* Only the content scrolls, so the title and the footer's buttons always stay in view. */}
                <div className='modal-content'>{children}</div>

                {footer && <div className='modal-footer'>{footer}</div>}
            </div>
        </div>
    );
};

export default Modal;

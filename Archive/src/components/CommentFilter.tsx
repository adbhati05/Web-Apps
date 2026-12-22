import './CommentFilter.css';
import { useEffect, useRef, useState } from 'react';
import { BsCheckLg, BsChevronDown } from 'react-icons/bs';
import type { PostPiece } from '../types';

// PostOverlay uses the selected ID to fetch the first page for that piece.
interface CommentFilterProps {
    pieces: PostPiece[],
    selectedId?: string,
    disabled: boolean,
    onSelect: (pieceId?: string) => void,
}

const CommentFilter = ({ pieces, selectedId, disabled, onSelect }: CommentFilterProps) => {
    const [open, setOpen] = useState(false);
    const container = useRef<HTMLDivElement>(null);

    // The button gets focus back after a selection. The menu ref lets the arrow keys move between its options.
    const trigger = useRef<HTMLButtonElement>(null);
    const menu = useRef<HTMLDivElement>(null);

    // Comments on older pieces without IDs still appear in All comments.
    const available = pieces.filter(piece => piece.id);
    const options = [
        { id: undefined, label: 'All comments' },
        ...available.map(piece => {
            // Number identical names in post order. The ID stays the same if the post is edited.
            const matches = available.filter(other => other.name === piece.name);
            const label = matches.length > 1 ? `${piece.name} (${matches.indexOf(piece) + 1})` : piece.name;
            return { id: piece.id, label };
        })
    ];

    useEffect(() => {
        if (!open) return;

        // Start on the current filter, including when it's below the visible part of a long menu.
        menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();

        // Checking both clicks and focus changes so tabbing out closes the dropdown too.
        const closeOutside = (event: PointerEvent | FocusEvent) => {
            if (!container.current?.contains(event.target as Node)) setOpen(false);
        };

        document.addEventListener('pointerdown', closeOutside);
        document.addEventListener('focusin', closeOutside);
        return () => {
            document.removeEventListener('pointerdown', closeOutside);
            document.removeEventListener('focusin', closeOutside);
        };
    }, [open]);

    const closeMenu = () => {
        setOpen(false);
        trigger.current?.focus();
    };

    // Escape belongs to the dropdown first, then to the overlay once the menu is closed.
    const handleKeyDown = (event: React.KeyboardEvent) => {
        if (!open) return;
        if (event.key === 'Escape') {
            event.stopPropagation();
            closeMenu();
        }

        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();

        const buttons = Array.from(menu.current?.querySelectorAll('button') ?? []);
        const index = buttons.findIndex(button => button === document.activeElement);

        // Wrap around to the other end when moving past the first or last piece.
        const step = event.key === 'ArrowDown' ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
    };

    // There's nothing to filter if All comments would be the only option.
    if (!available.length) return null;

    return (
        <div className='comment-filter' ref={container} onKeyDown={handleKeyDown}>
            <button className='comment-filter-button' ref={trigger} disabled={disabled}
                aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(prev => !prev)}>
                <span>{options.find(option => option.id === selectedId)?.label}</span>
                <BsChevronDown />
            </button>

            {open && (
                <div className='comment-filter-menu' ref={menu} role="menu" aria-label="Filter comments by piece">
                    {/* All comments includes threads about pieces removed from the post. */}
                    {options.map(({ id, label }) => (
                        <button key={id ?? 'all-comments'} role="menuitemradio" aria-checked={id === selectedId}
                            className='comment-filter-option' tabIndex={-1} onClick={() => {
                                closeMenu();
                                onSelect(id);
                            }}>
                            <span>{label}</span>
                            {id === selectedId && <BsCheckLg />}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export default CommentFilter;

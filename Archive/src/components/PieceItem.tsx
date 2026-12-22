import './PieceItem.css';
import { createPortal } from 'react-dom';
import { useState, useLayoutEffect, useRef } from 'react';
import { useMenu } from '../utils/useMenu';
import { BsChevronDown } from 'react-icons/bs';
import type { PieceDetail } from '../types';

// This component is a single piece of an outfit, shown the same way everywhere pieces appear: on post cards, on comments about a piece, in the style board's archive, and inside planned fits.
// The piece's name is a button that opens a small menu of actions passed in by whoever uses this component (Favorite and Comment on a post, Remove in the archive, and so on). A piece with details (price, size, materials, date acquired) also gets a chevron on the right that expands and collapses them,
// kept separate from the name so opening the menu and showing the details never get in each other's way. It's a plain show/hide with no animation, replacing the MUI accordion the post cards used before (which had the "bounce" when expanding).
export interface PieceAction {
    label: string,
    onClick: () => void,
    danger?: boolean, // Shown in red, for actions like Remove.
}

interface PieceItemProps {
    piece: PieceDetail,
    hasDetails: boolean,
    detailsDropdown?: boolean,
    thumbnail?: React.ReactNode, // Only the Style Board links a piece back to the original photo.
    subtitle?: string, // A smaller line under the name, like who the piece is from in the archive.
    actions?: PieceAction[], // The menu options. Without any, the name is plain text instead of a button.
}

const PieceItem = ({ piece, hasDetails, detailsDropdown, thumbnail, subtitle, actions }: PieceItemProps) => {

    // The name opens the actions and the chevron opens the details. Either one can be used on its own.
    const { menuOpen, closeMenu, triggerProps, menuContainer } = useMenu();
    const [expanded, setExpanded] = useState(false);

    // The archive is narrower than the details, so its dropdown sits outside the scrolling sidebar.
    const headerRef = useRef<HTMLDivElement>(null);
    const toggleRef = useRef<HTMLButtonElement>(null);
    const detailsRef = useRef<HTMLUListElement>(null);

    // Position the archive dropdown before the browser paints it so it opens beside the right piece.
    useLayoutEffect(() => {
        const header = headerRef.current;
        const list = detailsRef.current;
        if (!detailsDropdown || !expanded || !header || !list) return;

        // Line up the right edges. For a piece near the bottom, use the space above it instead.
        const position = () => {
            const row = header.getBoundingClientRect();
            const gap = 5;
            const below = window.innerHeight - row.bottom - gap;
            const above = row.top - gap;
            const openAbove = list.scrollHeight > below && above > below;

            list.style.maxHeight = `${Math.max(0, (openAbove ? above : below) - gap)}px`;
            list.style.top = `${openAbove ? row.top - gap - list.offsetHeight : row.bottom + gap}px`;
            list.style.left = `${Math.max(gap, row.right - list.offsetWidth)}px`;
        };

        // Scrolling through long materials is fine. Scrolling the archive closes the dropdown.
        const closeOutside = (event: Event) => {
            if (!list.contains(event.target as Node)) setExpanded(false);
        };
        const dismiss = (event: Event) => {
            if (!toggleRef.current?.contains(event.target as Node)) closeOutside(event);
        };
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setExpanded(false);
        };

        position();

        // Recheck the position if the row changes size after the photo loads.
        const observer = new ResizeObserver(position);
        observer.observe(header);
        window.addEventListener('resize', position);
        document.addEventListener('scroll', closeOutside, true);
        document.addEventListener('mousedown', dismiss);
        document.addEventListener('focusin', dismiss);
        document.addEventListener('keydown', handleEscape);

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', position);
            document.removeEventListener('scroll', closeOutside, true);
            document.removeEventListener('mousedown', dismiss);
            document.removeEventListener('focusin', dismiss);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [detailsDropdown, expanded]);

    // Only the details that were actually filled in are listed. A piece that has details turned on but none filled in gets no chevron, since there'd be nothing to show.
    const details = hasDetails ? [
        { label: 'Price', value: piece.price },
        { label: 'Size', value: piece.size },
        { label: 'Materials', value: piece.materials },
        { label: 'Date Acquired', value: piece.dateAcquired },
    ].filter(({ value }) => !!value) : [];

    // Posts and comments keep the same list inline under the piece.
    const detailList = expanded && (
        <ul ref={detailsRef} className={`piece-item-detail-list${detailsDropdown ? ' piece-details-dropdown' : ''}`}>
            {details.map(({ label, value }) => (
                <li key={label}><span>{label}</span><span>{value}</span></li>
            ))}
        </ul>
    );

    const hasActions = !!actions && actions.length > 0;

    return (
        <div className={`piece-item${menuOpen ? ' piece-item-menu-open' : ''}`}>
            <div className='piece-item-header' ref={headerRef}>
                {thumbnail}
                <div className='piece-item-name-container' {...menuContainer}>
                    {hasActions ? (
                        <button className='piece-item-name-button' {...triggerProps}>
                            <span className='piece-item-name'>{piece.name}</span>
                            {subtitle && <span className='piece-item-subtitle'>{subtitle}</span>}
                        </button>
                    ) : (
                        <div className='piece-item-name-text'>
                            <span className='piece-item-name'>{piece.name}</span>
                            {subtitle && <span className='piece-item-subtitle'>{subtitle}</span>}
                        </div>
                    )}

                    {/* Each option closes the menu before running, so it never stays open over whatever the option opens (the post overlay, for instance). */}
                    {menuOpen && hasActions && (
                        <div className='piece-item-menu' role="menu" aria-label={piece.name}>
                            {actions!.map(({ label, onClick, danger }) => (
                                <button
                                    key={label}
                                    role="menuitem"
                                    className={`piece-item-menu-item${danger ? ' piece-item-menu-item-danger' : ''}`}
                                    onClick={() => { closeMenu(); onClick(); }}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {details.length > 0 && (
                    <button
                        ref={toggleRef}
                        className={`piece-item-expand-button${expanded ? ' piece-item-expand-button-open' : ''}`}
                        onClick={() => setExpanded(prev => !prev)}
                        aria-expanded={expanded}
                        aria-label={expanded ? 'Hide details' : 'Show details'}
                    >
                        <BsChevronDown />
                    </button>
                )}
            </div>

            {/* Render the archive's details outside its scroll box so the sidebar won't cut off a wider dropdown. */}
            {detailsDropdown && detailList ? createPortal(detailList, document.body) : detailList}
        </div>
    );
};

export default PieceItem;

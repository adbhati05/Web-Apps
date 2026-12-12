import './OptionsMenu.css';
import { useState, useEffect, useRef } from 'react';
import { BsList } from 'react-icons/bs';

// Posts and profiles share the same three-line menu. Each caller handles its own actions and confirmation modals.
interface OptionsMenuProps {
    label: string,
    actions: { label: string, onClick: () => void, danger?: boolean }[],
    disabled?: boolean,
}

const OptionsMenu = ({ label, actions, disabled }: OptionsMenuProps) => {
    const [menuOpen, setMenuOpen] = useState(false);

    // A ref to the button and its menu, used below to tell whether a click landed inside or outside the menu.
    const menuRef = useRef<HTMLDivElement>(null);

    // Closes the menu when the user clicks anywhere outside it, same approach as the Comment and PieceItem menus.
    useEffect(() => {
        if (!menuOpen) return;

        const handleClickOutside = (e: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [menuOpen]);

    return (
        <div className='post-menu-container' ref={menuRef}>
            <button className='post-menu-button' onClick={() => setMenuOpen(prev => !prev)} disabled={disabled} aria-label={label} aria-haspopup="menu" aria-expanded={menuOpen}>
                <BsList />
            </button>

            {/* Close the menu before running the action so it doesn't stay open behind a modal. */}
            {menuOpen && (
                <div className='post-menu' role="menu" aria-label={label}>
                    {actions.map(({ label, onClick, danger }) => (
                        <button
                            key={label}
                            role="menuitem"
                            className={`post-menu-item${danger ? ' post-menu-item-danger' : ''}`}
                            onClick={() => { setMenuOpen(false); onClick(); }}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export default OptionsMenu;

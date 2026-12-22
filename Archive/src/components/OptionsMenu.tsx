import './OptionsMenu.css';
import { useMenu } from '../utils/useMenu';
import { BsList } from 'react-icons/bs';

// Posts and profiles share the same three-line menu. Each caller handles its own actions and confirmation modals.
interface OptionsMenuProps {
    label: string,
    actions: { label: string, onClick: () => void, danger?: boolean }[],
    disabled?: boolean,
}

const OptionsMenu = ({ label, actions, disabled }: OptionsMenuProps) => {
    // Keep the keyboard controls here so the post and profile menus only have to supply their actions.
    const { menuOpen, closeMenu, triggerProps, menuContainer } = useMenu();

    return (
        <div className='post-menu-container' {...menuContainer}>
            <button className='post-menu-button' {...triggerProps} disabled={disabled} aria-label={label}>
                <BsList />
            </button>

            {/* Close the menu before running the action so it doesn't stay open behind a modal. */}
            {menuOpen && (
                <div className='post-menu' role="menu" aria-label={label}>
                    {/* The caller decides which actions to show and which ones get the red label. */}
                    {actions.map(({ label, onClick, danger }) => (
                        <button
                            key={label}
                            role="menuitem"
                            className={`post-menu-item${danger ? ' post-menu-item-danger' : ''}`}
                            onClick={() => { closeMenu(); onClick(); }}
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

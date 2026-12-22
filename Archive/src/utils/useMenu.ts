import { useEffect, useLayoutEffect, useRef, useState } from 'react';

// Menus open below their button. The last message or comment in a full list may only have room above it.
// Scrollable parents cut the menu off before the window does, so narrow the visible area down to what they all show.
const placeMenu = (container: HTMLElement) => {
    const menu = container.querySelector<HTMLElement>('[role="menu"]');
    if (!menu) return;

    let top = 0;
    let bottom = window.innerHeight;
    for (let parent = container.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowY === 'visible') continue;

        const visible = parent.getBoundingClientRect();
        top = Math.max(top, visible.top);
        bottom = Math.min(bottom, visible.bottom);
    }

    // The gap between the button and the menu stays the same on either side.
    const button = container.getBoundingClientRect();
    const { bottom: menuBottom, height } = menu.getBoundingClientRect();
    const gap = menuBottom - height - button.bottom;

    // Only flip when the whole menu fits above. You can scroll down to a menu that runs past the bottom, but not up past the top.
    const openAbove = menuBottom > bottom && button.top - gap - height >= top;
    menu.classList.toggle('menu-above', openAbove);
};

// The profile dropdown and action menus all have a button followed by a list of actions.
export const useMenu = () => {
    const [menuOpen, setMenuOpen] = useState(false);

    // The container includes both the button and its actions. The button itself gets focus back on Escape.
    const container = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const startAtEnd = useRef(false);

    // Check what's actually in the menu since the available actions depend on who owns the post, comment or message.
    const getItems = () => Array.from(container.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);

    // ArrowUp opens at the last action. Enter, Space and ArrowDown start at the first.
    useLayoutEffect(() => {
        if (!menuOpen || !container.current) return;

        // Pick a side first. Focusing an action that's still cut off would scroll the list.
        placeMenu(container.current);

        const items = getItems();
        items[startAtEnd.current ? items.length - 1 : 0]?.focus();
    }, [menuOpen]);

    useEffect(() => {
        if (!menuOpen) return;

        // Leave focus where the user clicked or tabbed to outside the menu.
        const closeOutside = (event: PointerEvent | FocusEvent) => {
            if (!container.current?.contains(event.target as Node)) setMenuOpen(false);
        };

        document.addEventListener('pointerdown', closeOutside);
        document.addEventListener('focusin', closeOutside);

        // Once the menu closes there's no need to keep listening for clicks or focus changes on the page.
        return () => {
            document.removeEventListener('pointerdown', closeOutside);
            document.removeEventListener('focusin', closeOutside);
        };
    }, [menuOpen]);

    // An action can open a modal. Give it a button to come back to once the menu items disappear.
    const closeMenu = () => {
        trigger.current?.focus({ preventScroll: true });
        setMenuOpen(false);
    };

    const handleKeyDown = (event: React.KeyboardEvent) => {
        // Handle Escape here first so closing a comment's menu keeps the post overlay open.
        if (menuOpen && event.key === 'Escape') {
            event.stopPropagation();
            closeMenu();
            return;
        }

        const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
        if (!arrow && !(menuOpen && (event.key === 'Home' || event.key === 'End'))) return;
        event.preventDefault();

        // The buttons haven't rendered yet. Remember which end to focus once the menu opens.
        if (!menuOpen) {
            startAtEnd.current = event.key === 'ArrowUp';
            setMenuOpen(true);
            return;
        }

        // Wrap in either direction, skipping any disabled actions.
        const items = getItems();
        const index = items.findIndex(item => item === document.activeElement);
        if (event.key === 'Home') items[0]?.focus();
        else if (event.key === 'End') items[items.length - 1]?.focus();
        else if (event.key === 'ArrowUp') items[index <= 0 ? items.length - 1 : index - 1]?.focus();
        else (items[index + 1] ?? items[0])?.focus();
    };

    // A click or Enter should start at the first item even if the last time we opened the menu was with ArrowUp.
    const triggerProps = {
        ref: trigger,
        'aria-expanded': menuOpen,
        'aria-haspopup': 'menu' as const,
        onClick: () => {
            startAtEnd.current = false;
            setMenuOpen(previous => !previous);
        },
    };

    return { menuOpen, closeMenu, triggerProps, menuContainer: { ref: container, onKeyDown: handleKeyDown } };
};

import { useEffect, useLayoutEffect, useRef } from 'react';

// Edit and delete confirmations can sit over another dialog. Only the top one handles Tab and Escape.
const dialogs: HTMLDivElement[] = [];
let previousOverflow = '';

// Check each time since controls can be hidden on mobile or disabled while saving.
const getControls = (dialog: HTMLDivElement) => {
    const controls = dialog.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]');

    // The post overlay has two close buttons. Only the one shown at the current screen width belongs in the tab order.
    return Array.from(controls).filter(control =>
        control.tabIndex >= 0 && !control.matches(':disabled') && !control.closest('[inert]') && control.getClientRects().length
    );
};

export const useDialog = (onClose: () => void) => {
    const dialogRef = useRef<HTMLDivElement>(null);

    // Save the opener once, even if the parent passes a new onClose while the user types.
    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        const opener = document.activeElement;

        // Remember the page's scroll setting when the first dialog opens. Any confirmations on top share that same lock.
        if (!dialogs.length) previousOverflow = document.body.style.overflow;
        dialogs.push(dialog);
        document.body.style.overflow = 'hidden';

        // Some forms start in a specific field. Otherwise start at the close button or the first available action.
        const controls = getControls(dialog);
        const first = controls.find(control => control.matches('[data-initial-focus]')) ?? controls[0];
        (first ?? dialog).focus({ preventScroll: true });

        return () => {
            // Closing a confirmation should leave the form underneath it open and the page behind both of them still locked.
            const wasOnTop = dialogs[dialogs.length - 1] === dialog;
            dialogs.splice(dialogs.indexOf(dialog), 1);
            if (!dialogs.length) document.body.style.overflow = previousOverflow;

            // A delete can remove the opener along with the dialog.
            if (wasOnTop && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);

    // Keep the latest close handler without moving focus back to the first field every time the form changes.
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const dialog = dialogRef.current;

            // Leave the key alone if an inner control already handled it or the user is still composing a character.
            if (!dialog || dialogs[dialogs.length - 1] !== dialog || event.defaultPrevented || event.isComposing) return;

            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
                return;
            }

            // Let the browser move between controls, wrapping only at either end of the dialog.
            if (event.key !== 'Tab') return;
            const controls = getControls(dialog);
            const index = controls.findIndex(control => control === document.activeElement);
            // A menu can focus a radio option outside the normal tab order.
            if (index === -1 && dialog.contains(document.activeElement) && document.activeElement !== dialog) return;

            // If the focused button disappeared, pick up at the beginning or end depending on which way the user is tabbing.
            if (index === -1 || index === (event.shiftKey ? 0 : controls.length - 1)) {
                event.preventDefault();
                const next = event.shiftKey ? controls[controls.length - 1] : controls[0];
                (next ?? dialog).focus();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    return dialogRef;
};

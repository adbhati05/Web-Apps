import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { UserAuthProvider } from './auth/UserAuthContext';
import { AlertProvider } from './alerts/AlertContext';
import router from './routes';

import './App.css';

const App = () => {
  // Browsers also match :focus-visible when a text field is clicked. Keep the extra outline for keyboard navigation.
  useEffect(() => {
    const root = document.documentElement;

    // Tab moves between controls and the arrow keys move between menu items.
    const showFocus = (event: KeyboardEvent) => {
      if (event.key === 'Tab' || event.key.startsWith('Arrow')) root.classList.add('keyboard-navigation');
    };
    const hideFocus = () => root.classList.remove('keyboard-navigation');

    // Listen before the controls handle the event so a menu can stop it from reaching the dialog and still show focus.
    document.addEventListener('keydown', showFocus, true);
    document.addEventListener('pointerdown', hideFocus, true);
    return () => {
      document.removeEventListener('keydown', showFocus, true);
      document.removeEventListener('pointerdown', hideFocus, true);
      hideFocus();
    };
  }, []);

  return (
    // AlertProvider sits outermost so every part of the app (including the auth context and the login/sign-up pages) can show alerts.
    <AlertProvider>
      <UserAuthProvider>
        <RouterProvider router={router} />
      </UserAuthProvider>
    </AlertProvider>
  );
}

export default App;
import { arrayRemove, arrayUnion, doc, getDoc, setDoc } from 'firebase/firestore';
import app, { db } from '../firebase';
import { logError } from '../utils/logger';

// Using the public Web Push key configured for this Firebase project.
const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;

// Keeping all devices in Firestore and this browser's token under an account-specific key.
const devices = (uid: string) => doc(db, 'users', uid, 'private', 'tokens');
const key = (uid: string) => `archive:notifications:${uid}`;

export const notificationService = {
    // Checking browser support before loading Firebase Messaging or requesting permission.
    async supported() {
        if (!vapidKey || !('Notification' in window)) return false;

        const { isSupported } = await import('firebase/messaging');
        return isSupported();
    },

    // A browser is opted in only while permission and its saved registration both exist.
    async enabled(uid: string) {
        const token = localStorage.getItem(key(uid));
        if (!token || Notification.permission !== 'granted') return false;

        const snapshot = await getDoc(devices(uid));
        return snapshot.data()?.devices?.includes(token) === true;
    },

    // Request browser permission only after the user turns on the switch.
    async enable(uid: string) {
        if (await Notification.requestPermission() !== 'granted') {
            throw new Error("Notifications are blocked.");
        }

        // Registering the worker that handles incoming messages when Archive is in the background.
        const { getMessaging, getToken } = await import('firebase/messaging');
        const serviceWorkerRegistration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
        const token = await getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration });
        if (!token) throw new Error("No notification token.");

        // Removing the previous token if Firebase issued a replacement for this browser.
        const previous = localStorage.getItem(key(uid));
        if (previous && previous !== token) await setDoc(devices(uid), { devices: arrayRemove(previous) }, { merge: true });

        // Adding this device without overwriting the user's other registrations.
        await setDoc(devices(uid), { devices: arrayUnion(token) }, { merge: true });
        localStorage.setItem(key(uid), token);
    },

    // Turning off alerts on this browser leaves the user's other devices connected.
    async disable(uid: string) {
        const token = localStorage.getItem(key(uid));
        if (!token) return;

        await setDoc(devices(uid), { devices: arrayRemove(token) }, { merge: true });
        this.forget(uid);
    },

    // Clearing only the local preference after the server registration has been removed.
    forget(uid: string) {
        try {
            localStorage.removeItem(key(uid));
        } catch (error) {
            logError("Couldn't clear this browser's notification preference", error);
        }
    },

    // Try both cleanup steps while still signed in. Offline devices must still be able to log out.
    async disconnect(uid: string) {
        try {
            if (!localStorage.getItem(key(uid))) return;

            // Revoking the browser's FCM registration separately from the Firestore update.
            const unregister = async () => {
                const { deleteToken, getMessaging } = await import('firebase/messaging');
                await deleteToken(getMessaging(app));
            };

            // Giving both operations up to three seconds before allowing sign-out to continue.
            const cleanup = Promise.allSettled([this.disable(uid), unregister()]);
            const results = await Promise.race([cleanup, new Promise<null>(resolve => setTimeout(() => resolve(null), 3000))]);

            if (!results || results.some(result => result.status === 'rejected')) {
                logError("Notification cleanup incomplete", "Check the browser's notification permissions.");
            }
        } catch (error) {
            logError("Couldn't unregister notifications", error);
        }
    }
};

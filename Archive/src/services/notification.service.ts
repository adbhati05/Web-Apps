import type { ActivityNotification, NotificationCategory, NotificationPreferences } from '../types';
import { docData } from '../utils/timestamps';
import { arrayRemove, arrayUnion, collection, doc, getDoc, limit, onSnapshot, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import app, { db } from '../firebase';
import { logError } from '../utils/logger';

// Using the public Web Push key configured for this Firebase project.
const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;

// Keeping all devices in Firestore and this browser's token under an account-specific key.
const devices = (uid: string) => doc(db, 'users', uid, 'private', 'tokens');
const key = (uid: string) => `archive:notifications:${uid}`;

const settings = (uid: string) => doc(db, 'users', uid, 'private', 'settings');
const inbox = (uid: string) => collection(db, 'users', uid, 'notifications');
const defaults: NotificationPreferences = { messages: true, likes: true, comments: true, replies: true, follows: true };

// Apply the same category filter to the bell and drawer so a muted row can't leave a dot behind.
const enabledCategories = (preferences: NotificationPreferences) =>
    (Object.keys(defaults) as NotificationCategory[]).filter(key => key !== 'messages' && preferences[key]);

export const notificationService = {
    // A new account might have no settings doc, and an older one might only have whoCanMessage.
    subscribeToPreferences(uid: string, onChange: (value: NotificationPreferences) => void, onError: (error: Error) => void) {
        return onSnapshot(settings(uid), snapshot => {
            onChange({ ...defaults, ...snapshot.data()?.notifications });
        }, onError);
    },

    // Merging a single switch preserves the messaging audience and other devices' changes.
    async setPreference(uid: string, category: NotificationCategory, enabled: boolean) {
        await setDoc(settings(uid), { notifications: { [category]: enabled } }, { merge: true });
    },

    subscribeToUnread(uid: string, preferences: NotificationPreferences, onChange: (value: boolean) => void, onError: (error: Error) => void) {
        const categories = enabledCategories(preferences);
        if (!categories.length) {
            onChange(false);
            return;
        }

        // One match is enough, even if the oldest unread item is several pages down.
        const unread = query(inbox(uid), where('category', 'in', categories), where('read', '==', false), limit(1));
        return onSnapshot(unread, snapshot => onChange(!snapshot.empty), onError);
    },

    // Grow a single live window when loading older activity. Undoing a like removes its row on every page.
    subscribeToActivity(uid: string, preferences: NotificationPreferences, size: number,
        onChange: (items: ActivityNotification[], hasMore: boolean) => void, onError: (error: Error) => void) {
        const categories = enabledCategories(preferences);
        if (!categories.length) {
            onChange([], false);
            return;
        }

        const recent = query(inbox(uid), where('category', 'in', categories), orderBy('createdAt', 'desc'), limit(size + 1));
        return onSnapshot(recent, snapshot => {
            // The extra doc tells us whether to show Load older activity. It belongs to the next page.
            const rows = snapshot.docs.slice(0, size).map(row => ({ id: row.id, ...docData(row) } as ActivityNotification));
            onChange(rows, snapshot.size > size);
        }, onError);
    },

    // Both push clicks and drawer links resolve against the current account's private inbox.
    async openActivity(uid: string, id: string) {
        if (!/^[a-f0-9]{64}$/.test(id)) return null;
        const ref = doc(inbox(uid), id);
        const snapshot = await getDoc(ref);
        if (!snapshot.exists()) return null;

        // Opening an entry only clears its dot. Keeping the doc lets you revisit it from the drawer.
        if (!snapshot.get('read')) await updateDoc(ref, { read: true });
        return { id, ...docData(snapshot) } as ActivityNotification;
    },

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

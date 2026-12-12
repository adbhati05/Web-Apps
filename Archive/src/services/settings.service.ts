import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { PrivateSettings } from '../types';

export const settingsService = {
    // Accounts only get a settings doc when they first change a preference.
    async getSettings(uid: string): Promise<PrivateSettings> {
        const snapshot = await getDoc(doc(db, 'users', uid, 'private', 'settings'));
        return { whoCanMessage: snapshot.data()?.whoCanMessage ?? 'everyone' };
    },

    async updateSettings(uid: string, settings: PrivateSettings): Promise<void> {
        await setDoc(doc(db, 'users', uid, 'private', 'settings'), settings, { merge: true });
    }
};

import { doc, getDoc, serverTimestamp, type WriteBatch } from 'firebase/firestore';
import { db } from '../firebase';

// These local checks give immediate feedback. Firestore enforces the same windows across devices.
const windows = { lastCommentAt: 5000, lastMessageAt: 1000 };
type Timer = keyof typeof windows;
const lastWrite = new Map<string, number>();

export class WriteLimitError extends Error {}

export async function commitWithLimit(batch: WriteBatch, uid: string, timer: Timer, path: string) {
    const key = uid + timer;
    const warning = timer === 'lastCommentAt'
        ? "You're commenting too fast. Wait a moment."
        : "You're sending messages too fast. Wait a moment.";

    if (Date.now() - (lastWrite.get(key) ?? 0) < windows[timer]) throw new WriteLimitError(warning);

    // Merge so a comment never resets the message timer, or vice versa.
    const limits = doc(db, 'users', uid, 'private', 'limits');
    batch.set(limits, { [timer]: serverTimestamp(), [timer + 'Path']: path }, { merge: true });

    try {
        await batch.commit();
        lastWrite.set(key, Date.now());
    } catch (error) {
        // A different tab may have just sent something. Only read the timer on a denial.
        if (error instanceof Error && 'code' in error && error.code === 'permission-denied') {
            const snapshot = await getDoc(limits);
            const previous = snapshot.get(timer)?.toMillis();
            if (previous && Date.now() - previous < windows[timer]) throw new WriteLimitError(warning);
        }
        throw error;
    }
}

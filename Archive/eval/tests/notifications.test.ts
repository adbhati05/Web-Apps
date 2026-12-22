import { expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, getDoc, query, where, limit, orderBy, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, anon, seed } from './helpers';

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

it('keeps activity private and permits only marking an existing entry read', async () => {
    const path = 'users/alice/notifications/one';
    const entry = doc(as('alice'), path);
    const data = { actorId: 'bob', type: 'follow', read: false };

    // Even the owner cannot manufacture a notification or change its sender.
    await assertFails(setDoc(entry, data));
    await seed(db => setDoc(doc(db, path), data));
    await assertSucceeds(getDocs(entry.parent));
    await assertFails(getDoc(doc(anon(), path)));
    await assertFails(getDocs(collection(as('bob'), 'users/alice/notifications')));
    await assertFails(updateDoc(doc(as('bob'), path), { read: true }));
    await assertFails(updateDoc(entry, { read: true, actorId: 'alice' }));

    // Once the recipient opens a row they can't put the unread dot back or delete the row themselves.
    await assertSucceeds(updateDoc(entry, { read: true }));
    await assertFails(updateDoc(entry, { read: false }));
    await assertFails(deleteDoc(entry));
});

it('allows private boolean switches independently of message privacy', async () => {
    const settings = doc(as('alice'), 'users/alice/private/settings');

    // Accounts can change notification settings before choosing a chat audience.
    await assertSucceeds(setDoc(settings, { notifications: { likes: false } }));
    await assertSucceeds(updateDoc(settings, { whoCanMessage: 'following', 'notifications.messages': true }));
    await assertFails(updateDoc(settings, { 'notifications.likes': 'yes' }));
    await assertFails(updateDoc(settings, { 'notifications.extra': true }));
    await assertFails(updateDoc(doc(as('bob'), settings.path), { 'notifications.likes': true }));
});

it('shares read state across sessions and filters muted categories from both queries', async () => {
    const path = 'users/alice/notifications';
    await seed(async db => {
        await setDoc(doc(db, path, 'older'), { category: 'likes', createdAt: 1, read: false });
        await setDoc(doc(db, path, 'newer'), { category: 'replies', createdAt: 2, read: false });
        await setDoc(doc(db, path, 'muted'), { category: 'follows', createdAt: 3, read: false });
    });

    // The bell still finds an older unread item outside the first page.
    const enabled = where('category', 'in', ['likes', 'replies']);
    const inbox = collection(as('alice'), path);
    const latest = query(inbox, enabled, orderBy('createdAt', 'desc'), limit(1));
    const unread = query(inbox, enabled, where('read', '==', false), limit(1));
    expect((await getDocs(latest)).docs[0].id).toBe('newer');

    // Marking both entries read from another session. The muted follow shouldn't keep the first session's bell lit.
    const otherSession = as('alice');
    await updateDoc(doc(otherSession, path, 'newer'), { read: true });
    expect((await getDocs(unread)).docs[0].id).toBe('older');
    await updateDoc(doc(otherSession, path, 'older'), { read: true });
    expect((await getDocs(unread)).empty).toBe(true);
});

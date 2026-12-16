import { it, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, unverified, seed, now, minutesAgo, seedUser, seedPost,
    validPost, postInBatch, validComment, commentInBatch, likeInBatch } from './helpers';

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

it('only the owner can read or save messaging preferences', async () => {
    const settings = doc(unverified('alice'), 'users/alice/private/settings');
    const other = doc(as('bob'), settings.path);
    await assertSucceeds(setDoc(settings, { whoCanMessage: 'everyone' }));
    await assertSucceeds(getDoc(settings));
    await assertFails(getDoc(other));
    await assertFails(setDoc(other, { whoCanMessage: 'nobody' }));
    await assertFails(updateDoc(settings, { whoCanMessage: 'friends' }));
    await assertFails(updateDoc(settings, { extra: true }));
    await assertFails(setDoc(doc(as('alice'), 'users/alice/private/unknown'), { extra: true }));
});

it('blocks are private and only the owner can add or remove them', async () => {
    const block = doc(as('alice'), 'users/alice/blocked/bob');
    const other = doc(as('bob'), block.path);
    const data = { uid: 'bob', createdAt: now() };
    await assertFails(setDoc(other, data));
    await assertFails(setDoc(block, { ...data, uid: 'carol' }));
    await assertSucceeds(setDoc(block, data));
    await assertSucceeds(getDoc(block));
    await assertFails(getDoc(other));
    await assertFails(deleteDoc(other));
    await assertSucceeds(deleteDoc(block));
});

it('unverified users can read posts but cannot post, comment or like either kind of content', async () => {
    await seedUser('bob');
    await seedPost('p1', 'alice');
    const db = unverified('bob');
    const post = doc(db, 'posts/p1');
    const comment = doc(db, 'posts/p1/comments/c1');
    await assertSucceeds(getDoc(post));
    await assertFails(postInBatch(db, 'p2', validPost('bob', 'p2'), 'bob'));
    await assertFails(commentInBatch(db, 'p1', 'c1', validComment('bob', 'c1')));
    await assertFails(likeInBatch(db, post, doc(post, 'likes/bob'), 'bob', true));
    await seed(admin => setDoc(doc(admin, comment.path), validComment('alice', 'c1')));
    await assertFails(likeInBatch(db, comment, doc(comment, 'likes/bob'), 'bob', true));
});

it('blocking stops comments until the post owner unblocks the commenter', async () => {
    await seedPost('p1', 'alice');
    const block = doc(as('alice'), 'users/alice/blocked/bob');
    const comment = () => commentInBatch(as('bob'), 'p1', 'c1', validComment('bob', 'c1'));
    await setDoc(block, { uid: 'bob', createdAt: now() });
    await assertFails(comment());
    await deleteDoc(block);
    await assertSucceeds(comment());
});

it('a comment needs its own timer even when the post counter moves correctly', async () => {
    await seedPost('p1', 'alice');
    const db = as('bob');
    const batch = writeBatch(db);
    batch.set(doc(db, 'posts/p1/comments/c1'), validComment('bob', 'c1'));
    await assertFails(batch.commit());
});

it('the five second timer applies across posts and survives a message timer update', async () => {
    await seedPost('p1', 'alice');
    await seedPost('p2', 'alice');
    const db = as('bob');
    const limits = doc(db, 'users/bob/private/limits');
    const next = () => commentInBatch(db, 'p2', 'c2', validComment('bob', 'c2'));

    await assertSucceeds(commentInBatch(db, 'p1', 'c1', validComment('bob', 'c1')));
    await assertFails(updateDoc(limits, { lastCommentAt: minutesAgo(1) }));
    await assertFails(deleteDoc(limits));
    await assertFails(getDoc(doc(as('alice'), limits.path)));
    const message = { lastMessageAt: now(), lastMessageAtPath: 'chats/alice_bob/messages/m1' };
    await assertFails(setDoc(limits, message));
    await assertSucceeds(updateDoc(limits, message));
    await assertFails(next());
    await seed(admin => updateDoc(doc(admin, limits.path), { lastCommentAt: minutesAgo(1) }));
    await assertSucceeds(next());
});

it('keeps delivery requests private and server-only', async () => {
    const ref = doc(as('alice'), 'mail/action');

    // Clients must neither read action links nor queue mail directly.
    await assertFails(getDoc(ref));
    await assertFails(setDoc(ref, { to: 'alice@example.com' }));
});

it('only allows the owner to manage their browser tokens', async () => {
    const path = 'users/alice/private/tokens';
    await assertSucceeds(setDoc(doc(as('alice'), path), { devices: ['test'] }));

    // Checking that another account cannot inspect or clear the owner's tokens.
    await assertFails(getDoc(doc(as('bob'), path)));
    await assertFails(setDoc(doc(as('bob'), path), { devices: [] }));

    // Even the owner is limited to ten browser registrations.
    await assertFails(setDoc(doc(as('alice'), path), { devices: Array(11).fill('test') }));
});

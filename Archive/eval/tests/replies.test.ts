// Replies share the post's comment timer but have their own ownership, likes and thread boundary.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, collectionGroup, where, documentId, setDoc, updateDoc, deleteDoc, writeBatch, query, orderBy, limit, startAfter } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, anon, unverified, seed, now, minutesAgo, validComment, seedPost, likeInBatch, commentInBatch } from './helpers';

beforeAll(startEnv);
afterAll(stopEnv);

const parent = 'posts/p1/comments/c1';
const thread = parent + '/replies';
const reply = thread + '/r1';

// Alice owns the post, Bob wrote the parent comment and Carol wrote the first reply.
beforeEach(async () => {
    await clearAll();
    await seedPost('p1', 'alice');
    await seed(async db => {
        await setDoc(doc(db, parent), validComment('bob', 'c1'));
        await setDoc(doc(db, reply), validComment('carol', 'r1'));
    });
});

// Pairing the reply with the same path-bound timer used by the client.
const add = (changes: Record<string, unknown> = {}, db = as('dave'), path = thread) => {
    const ref = doc(db, path, 'r2');
    const batch = writeBatch(db);
    batch.set(ref, { ...validComment('dave', 'r2'), ...changes });
    batch.set(doc(db, 'users/dave/private/limits'), { lastCommentAt: now(), lastCommentAtPath: ref.path });
    return batch.commit();
};

describe('comment replies', () => {
    it('pages replies separately from comments and accepts a sibling target', async () => {
        await assertSucceeds(add({ replyTo: { id: 'r1', uid: 'carol' } }));

        // Loading one reply at a time makes the first reply the cursor for the one we just added.
        const ordered = query(collection(as('bob'), thread), orderBy('createdAt'), limit(1));
        const first = await assertSucceeds(getDocs(ordered));
        const second = await assertSucceeds(getDocs(query(ordered, startAfter(first.docs[0]))));
        expect(second.docs[0]?.id).toBe('r2');
        await assertFails(getDoc(doc(anon(), reply)));
    });

    it('checks verification and the presence of the parent in the same post', async () => {
        await assertFails(add({}, unverified('dave')));
        await assertFails(add({}, as('dave'), 'posts/p1/comments/missing/replies'));
        await assertFails(add({}, as('dave'), reply + '/replies'));
        await assertFails(add({ replyTo: { id: 'missing', uid: 'carol' } }));
        await assertFails(add({ replyTo: { id: 'r1', uid: 'bob' } }));
    });

    it.each(['alice', 'bob', 'carol'])('respects a block by %s', async owner => {
        await seed(db => setDoc(doc(db, 'users', owner, 'blocked', 'dave'), { uid: 'dave' }));
        await assertFails(add({ replyTo: { id: 'r1', uid: 'carol' } }));
    });

    it('accepts a targeted reply once the previous comment timer expires', async () => {
        // This exercises all three block checks alongside an existing timer document.
        await seed(db => setDoc(doc(db, 'users/dave/private/limits'), {
            lastCommentAt: minutesAgo(1),
            lastCommentAtPath: parent
        }));

        await assertSucceeds(add({ replyTo: { id: 'r1', uid: 'carol' } }));
    });

    it('shares the same five-second cooldown after a reply', async () => {
        await assertFails(setDoc(doc(as('dave'), thread, 'r2'), validComment('dave', 'r2')));
        await assertSucceeds(add());
        await assertFails(commentInBatch(as('dave'), 'p1', 'c2', validComment('dave', 'c2')));
    });

    it('rejects replies immediately after posting a comment', async () => {
        await assertSucceeds(commentInBatch(as('dave'), 'p1', 'c2', validComment('dave', 'c2')));
        await assertFails(add());
    });

    it('rejects forged authors, counters, empty text and oversized replies', async () => {
        for (const changes of [{ uid: 'bob' }, { id: 'wrong' }, { likeCount: 1 }, { replyCount: 1 },
            { comment: '' }, { comment: 'a'.repeat(501) }, { editedAt: now() }]) {
            await assertFails(add(changes));
        }
        await assertFails(updateDoc(doc(as('bob'), parent), { replyCount: 10 }));
    });

    it('only lets the author edit text and allows post owner moderation', async () => {
        const edit = { comment: 'Updated', editedAt: now() };
        await assertSucceeds(updateDoc(doc(as('carol'), reply), edit));
        await assertFails(updateDoc(doc(as('carol'), reply), { ...edit, uid: 'alice' }));
        await assertFails(updateDoc(doc(as('alice'), reply), edit));

        // Bob wrote the parent comment, but only Carol or the post owner can delete Carol's reply.
        await assertFails(deleteDoc(doc(as('bob'), reply)));
        await assertSucceeds(deleteDoc(doc(as('alice'), reply)));
        await assertSucceeds(add());
        await assertSucceeds(deleteDoc(doc(as('dave'), thread, 'r2')));
    });

    it('pairs a reply like with its own counter and supports undo', async () => {
        const db = as('bob');
        const target = doc(db, reply);
        const like = doc(target, 'likes/bob');
        await assertFails(updateDoc(target, { likeCount: 1 }));
        await assertSucceeds(likeInBatch(db, target, like, 'bob', true));

        // The page lookup must find nested likes using their full document paths.
        const liked = query(collectionGroup(db, 'likes'), where('uid', '==', 'bob'), where(documentId(), 'in', [like.path]));
        expect((await assertSucceeds(getDocs(liked))).size).toBe(1);

        await assertSucceeds(likeInBatch(db, target, like, 'bob', false));
    });
});

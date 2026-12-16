// Rules for posts/{postId}/comments/{commentId} and the comment's own likes subcollection.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, increment, collectionGroup, query, where, documentId } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, anon, seed, now, minutesAgo, validComment, validLike, seedPost, likeInBatch, commentInBatch } from './helpers';

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

// alice owns post p1, bob wrote comment c1 on it, carol is a third party.
const POST = 'p1';
const COMMENT = 'c1';
const commentRef = (uid: string) => doc(as(uid), 'posts', POST, 'comments', COMMENT);

const addComment = (uid: string, data: Record<string, unknown>) => commentInBatch(as(uid), POST, COMMENT, data);

const seedComment = () => seed(db => setDoc(doc(db, 'posts', POST, 'comments', COMMENT), validComment('bob', COMMENT)));

beforeEach(() => seedPost(POST, 'alice', { commentCount: 1 }));

describe('comments read', () => {
    beforeEach(seedComment);

    it('signed-in users can read comments', () =>
        assertSucceeds(getDoc(doc(as('carol'), 'posts', POST, 'comments', COMMENT))));

    it('signed-out visitors cannot read them', () =>
        assertFails(getDoc(doc(anon(), 'posts', POST, 'comments', COMMENT))));
});

describe('comments create', () => {
    it('a valid comment as yourself with likeCount 0', () =>
        assertSucceeds(addComment('carol', validComment('carol', COMMENT))));

    it('cannot comment as someone else', () =>
        assertFails(addComment('carol', validComment('bob', COMMENT))));

    it('signed-out visitors cannot comment', () =>
        assertFails(commentInBatch(anon(), POST, COMMENT, validComment('carol', COMMENT))));

    it('likeCount must start at 0', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), likeCount: 1 })));

    it('empty text is rejected', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), comment: '' })));

    it('text is capped at 500 characters', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), comment: 'x'.repeat(501) })));

    it('doc id must match the id field', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), id: 'other' })));

    it('editedAt cannot be set at creation', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), editedAt: now() })));

    // Comments are listed oldest first, so a client-chosen date could pin a comment to the top (1970) or the bottom (the future) forever.
    it('createdAt cannot be a client-chosen date in the future', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), createdAt: minutesAgo(-60) })));

    it('createdAt cannot be a client-chosen date in the past', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), createdAt: minutesAgo(60 * 24 * 365 * 56) })));

    it('username has to be a valid username (no oversized strings)', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), username: 'x'.repeat(1000) })));

    it('a comment needs its private cooldown write', () =>
        assertFails(setDoc(commentRef('carol'), validComment('carol', COMMENT))));

    it('the client cannot set the counter', () => {
        const db = as('carol');
        const batch = writeBatch(db);

        // Pairing a valid comment with its required cooldown to isolate the forbidden counter write.
        batch.set(doc(db, 'posts', POST, 'comments', COMMENT), validComment('carol', COMMENT));
        batch.set(doc(db, 'users/carol/private/limits'), { lastCommentAt: now(), lastCommentAtPath: commentRef('carol').path });

        batch.update(doc(db, 'posts', POST), { commentCount: increment(1) });
        return assertFails(batch.commit());
    });

    it('cannot comment on a post that doesn\'t exist', () =>
        assertFails(commentInBatch(as('carol'), 'nope', COMMENT, validComment('carol', COMMENT))));
});

describe('comments update: like counter', () => {
    beforeEach(seedComment);

    const like = (uid: string, liking: boolean) => {
        const db = as(uid);
        return likeInBatch(db, doc(db, 'posts', POST, 'comments', COMMENT), doc(db, 'posts', POST, 'comments', COMMENT, 'likes', uid), uid, liking);
    };

    it('liking writes the like doc and moves the counter by +1 in one batch', () =>
        assertSucceeds(like('carol', true)));

    it('unliking deletes the like doc and moves the counter by -1', async () => {
        await seed(db => Promise.all([
            setDoc(doc(db, 'posts', POST, 'comments', COMMENT, 'likes', 'carol'), validLike('carol')),
            updateDoc(doc(db, 'posts', POST, 'comments', COMMENT), { likeCount: 1 }),
        ]).then(() => undefined));
        await assertSucceeds(like('carol', false));
    });

    it('the counter cannot move without a like doc in the same batch', () =>
        assertFails(updateDoc(commentRef('carol'), { likeCount: 1 })));

    // Same loop as the post likes test: like in a batch, then delete just the like doc. The second step is denied.
    it('like-then-delete-the-like-doc cannot inflate the count', async () => {
        await assertSucceeds(like('carol', true));
        await assertFails(deleteDoc(doc(as('carol'), 'posts', POST, 'comments', COMMENT, 'likes', 'carol')));
    });
});

describe('comments update: author editing text', () => {
    beforeEach(seedComment);

    it('author can edit the text and stamp editedAt', () =>
        assertSucceeds(updateDoc(commentRef('bob'), { comment: 'edited', editedAt: now() })));

    it('editedAt must be included with the edit, so an edited comment is always marked', () =>
        assertFails(updateDoc(commentRef('bob'), { comment: 'edited' })));

    it('editedAt has to be the server\'s time', async () => {
        await assertFails(updateDoc(commentRef('bob'), { comment: 'edited', editedAt: minutesAgo(-60) }));
        await assertFails(updateDoc(commentRef('bob'), { comment: 'edited', editedAt: 'x'.repeat(1000) }));
    });

    it('an edit cannot touch likeCount', () =>
        assertFails(updateDoc(commentRef('bob'), { comment: 'edited', editedAt: now(), likeCount: 99 })));

    it('an edit cannot reassign uid', () =>
        assertFails(updateDoc(commentRef('bob'), { comment: 'edited', editedAt: now(), uid: 'carol' })));

    it('an edit cannot leave the text empty', () =>
        assertFails(updateDoc(commentRef('bob'), { comment: '', editedAt: now() })));

    it('a third party cannot edit it', () =>
        assertFails(updateDoc(commentRef('carol'), { comment: 'hijacked', editedAt: now() })));

    it('the post owner cannot edit someone else\'s comment (moderation is delete-only)', () =>
        assertFails(updateDoc(commentRef('alice'), { comment: 'hijacked', editedAt: now() })));
});

describe('comments delete', () => {
    beforeEach(seedComment);

    it('author can delete their comment', () =>
        assertSucceeds(deleteDoc(doc(as('bob'), 'posts', POST, 'comments', COMMENT))));

    it('clients cannot decrement the count when deleting a comment', () => {
        const db = as('bob');
        const batch = writeBatch(db);
        batch.delete(doc(db, 'posts', POST, 'comments', COMMENT));

        // The author may remove the comment, but the trigger owns the decrement.
        batch.update(doc(db, 'posts', POST), { commentCount: increment(-1) });
        return assertFails(batch.commit());
    });

    it('post owner can delete any comment on their post (moderation)', () =>
        assertSucceeds(deleteDoc(doc(as('alice'), 'posts', POST, 'comments', COMMENT))));

    it('a third party cannot delete it', () =>
        assertFails(deleteDoc(doc(as('carol'), 'posts', POST, 'comments', COMMENT))));

    it('signed-out visitors cannot delete it', () =>
        assertFails(deleteDoc(doc(anon(), 'posts', POST, 'comments', COMMENT))));
});

describe('posts/{postId}/comments/{commentId}/likes/{uid}', () => {
    beforeEach(seedComment);

    // Same idea as likeAs in posts.test.ts: the like always goes with its counter, so only the like doc's own checks can reject it.
    const likeAs = (actor: string, target: string, likeData: Record<string, unknown> = validLike(target)) => {
        const db = as(actor);
        return likeInBatch(db, doc(db, 'posts', POST, 'comments', COMMENT), doc(db, 'posts', POST, 'comments', COMMENT, 'likes', target), target, true, likeData);
    };
    const unlikeAs = (actor: string, target: string) => {
        const db = as(actor);
        return likeInBatch(db, doc(db, 'posts', POST, 'comments', COMMENT), doc(db, 'posts', POST, 'comments', COMMENT, 'likes', target), target, false);
    };

    it('signed-in users can read, signed-out visitors cannot', async () => {
        await seed(db => setDoc(doc(db, 'posts', POST, 'comments', COMMENT, 'likes', 'carol'), validLike('carol')));
        await assertSucceeds(getDoc(doc(as('bob'), 'posts', POST, 'comments', COMMENT, 'likes', 'carol')));
        await assertFails(getDoc(doc(anon(), 'posts', POST, 'comments', COMMENT, 'likes', 'carol')));
    });

    it('a user can create their own like doc', () =>
        assertSucceeds(likeAs('carol', 'carol')));

    it('cannot create a like doc under another uid', () =>
        assertFails(likeAs('carol', 'bob')));

    it('a like doc cannot be created without the counter moving', () =>
        assertFails(setDoc(doc(as('carol'), 'posts', POST, 'comments', COMMENT, 'likes', 'carol'), validLike('carol'))));

    it('createdAt has to be the server\'s time', () =>
        assertFails(likeAs('carol', 'carol', { ...validLike('carol'), createdAt: minutesAgo(-60) })));

    it('cannot be updated', async () => {
        await seed(db => setDoc(doc(db, 'posts', POST, 'comments', COMMENT, 'likes', 'carol'), validLike('carol')));
        await assertFails(updateDoc(doc(as('carol'), 'posts', POST, 'comments', COMMENT, 'likes', 'carol'), { createdAt: now() }));
    });

    it('owner can delete their like doc, others cannot', async () => {
        await seed(db => Promise.all([
            setDoc(doc(db, 'posts', POST, 'comments', COMMENT, 'likes', 'carol'), validLike('carol')),
            updateDoc(doc(db, 'posts', POST, 'comments', COMMENT), { likeCount: 1 }),
        ]).then(() => undefined));
        await assertFails(unlikeAs('bob', 'carol'));
        await assertSucceeds(unlikeAs('carol', 'carol'));
    });
});

// Comments about one specific piece of the post (picked with the piece's Comment option). The piece is a copy of the post's piece, checked against the real post.
describe('comments about a piece', () => {
    const jacket = { name: 'Black Denim Jacket', price: '$80', size: 'M', materials: 'Denim', dateAcquired: '' };
    const pieces = [{ id: 'jacket1', ...jacket }];
    const piece = { pieceId: 'jacket1', ...jacket, hasDetails: true };

    beforeEach(() => seedPost(POST, 'alice', { commentCount: 1, pieces, hasDetails: true }));

    it('a comment about a piece of the post succeeds', () =>
        assertSucceeds(addComment('carol', { ...validComment('carol', COMMENT), piece })));

    it('the piece name has to match the post\'s piece with that id', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, name: 'Made-up Jacket' } })));

    it('the piece id has to exist on the post', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, pieceId: 'missing1' } })));

    // The whole point of ids: the piece is found wherever it sits in the list, so removing an earlier piece (which shifts this one) doesn't break comments about it.
    it('the piece is found by id at any position (after an edit shifted it)', async () => {
        await seedPost(POST, 'alice', { commentCount: 1, pieces: [{ id: 'shirt1', name: 'Shirt' }, { id: 'hat1', name: 'Hat' }, ...pieces], hasDetails: true });
        await assertSucceeds(addComment('carol', { ...validComment('carol', COMMENT), piece }));
    });

    // A piece saved before ids existed has nothing to match, so it can't be commented on until its post is edited.
    it('a piece without an id (an older post) cannot be commented on', async () => {
        await seedPost(POST, 'alice', { commentCount: 1, pieces: [jacket], hasDetails: true });
        await assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece }));
    });

    it('the old pieceIndex field is no longer accepted', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, pieceIndex: 0 } })));

    it('the details setting has to match the post', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, hasDetails: false } })));

    it('the piece cannot carry extra fields', () =>
        assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, color: 'black' } })));

    // A non-string detail would crash the piece when it's expanded (PieceItem prints each detail), and an oversized one bloats every load of the comments.
    it('the piece\'s details have to be strings of at most 100 characters', async () => {
        await assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, price: { boom: true } } }));
        await assertFails(addComment('carol', { ...validComment('carol', COMMENT), piece: { ...piece, materials: 'x'.repeat(101) } }));
    });

    it('editing the comment cannot change its piece', async () => {
        await seed(db => setDoc(doc(db, 'posts', POST, 'comments', COMMENT), { ...validComment('bob', COMMENT), piece }));
        await assertFails(updateDoc(commentRef('bob'), { comment: 'edited', editedAt: now(), piece: { ...piece, name: 'Other' } }));
    });
});

// The comment overlay's one-query-per-page like check (postService.getLikedCommentIds). Same collection-group query as the feed's, with comment like paths.
describe('comment likes collection-group query (the overlay\'s like check)', () => {
    // carol has liked comments c1 and c2, plus the post itself (a post like also lives in a "likes" subcollection).
    beforeEach(() => seed(async db => {
        await setDoc(doc(db, 'posts', POST, 'comments', 'c1'), validComment('bob', 'c1'));
        await setDoc(doc(db, 'posts', POST, 'comments', 'c2'), validComment('bob', 'c2'));
        await setDoc(doc(db, 'posts', POST, 'comments', 'c1', 'likes', 'carol'), validLike('carol'));
        await setDoc(doc(db, 'posts', POST, 'comments', 'c2', 'likes', 'carol'), validLike('carol'));
        await setDoc(doc(db, 'posts', POST, 'likes', 'carol'), validLike('carol'));
    }));

    it('you can check your own likes across a page of comments in one query (post likes left out)', async () => {
        const snapshot = await assertSucceeds(getDocs(query(
            collectionGroup(as('carol'), 'likes'),
            where('uid', '==', 'carol'),
            where(documentId(), 'in', ['c1', 'c2', 'c3'].map(commentId => `posts/${POST}/comments/${commentId}/likes/carol`))
        )));
        expect(snapshot.docs.map(like => like.ref.parent.parent!.id).sort()).toEqual(['c1', 'c2']);
    });
});

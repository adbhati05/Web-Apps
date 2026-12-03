// Rules for posts/{postId} and posts/{postId}/likes/{uid}.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, increment, collection, collectionGroup, query, where, documentId } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, anon, seed, now, minutesAgo, storageURL, validPost, validLike, seedPost, seedUser, likeInBatch, postInBatch, deletePostInBatch } from './helpers';

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

// alice owns post p1 throughout. bob and carol are other signed-in users.
const POST = 'p1';

// A piece exactly as PostDescription sends it: its id plus all five fields, with '' for details that weren't filled in.
const piece = (extra: Record<string, unknown> = {}) => ({ id: 'piece1', name: 'Black Denim Jacket', price: '$80', size: 'M', materials: 'Denim', dateAcquired: '', ...extra });

// uid creating p1 the way postService.createPost does (the post plus their postCount +1 in one batch), so the counter isn't what rejects the failing cases below.
const postAs = (uid: string, data: Record<string, unknown>) => postInBatch(as(uid), POST, data, uid);

// alice creating p1 with the given fields overriding the valid post.
const createPost = (overrides: Record<string, unknown>) =>
    postAs('alice', { ...validPost('alice', POST), ...overrides });

// The posts rules read the poster's user doc (for postCount), so every test starts with alice and bob having one. alice's starts at 1, since the seeded posts below are hers.
beforeEach(() => Promise.all([seedUser('alice', { postCount: 1 }), seedUser('bob')]).then(() => undefined));

describe('posts/{postId} read', () => {
    beforeEach(() => seedPost(POST, 'alice'));

    it('signed-in users can read posts', () =>
        assertSucceeds(getDoc(doc(as('bob'), 'posts', POST))));

    // Every page that shows posts is behind the login, so signed-out reads would only serve scrapers.
    it('signed-out visitors cannot read posts', () =>
        assertFails(getDoc(doc(anon(), 'posts', POST))));

    it('signed-out visitors cannot list the posts collection', () =>
        assertFails(getDocs(collection(anon(), 'posts'))));
});

describe('posts/{postId} create', () => {
    it('a valid post as yourself with both counters at 0', () =>
        assertSucceeds(postAs('alice', validPost('alice', POST))));

    it('cannot post as someone else', () =>
        assertFails(postAs('bob', validPost('alice', POST))));

    it('signed-out visitors cannot post', () =>
        assertFails(setDoc(doc(anon(), 'posts', POST), validPost('alice', POST))));

    it('counters must start at 0', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), likeCount: 50 })));

    it('doc id must match the id field', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), id: 'somethingElse' })));

    it('caption is capped at 500 characters', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), caption: 'x'.repeat(501) })));

    it('at most 8 pieces', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), pieces: Array(9).fill({ name: 'shirt' }) })));

    it('no extra fields', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), featured: true })));

    it('hasDetails must be a boolean', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), hasDetails: 'yes' })));

    // createdAt is what the feed sorts by, so it has to be the server's time (serverTimestamp()). Any client-chosen date could pin a post to the top or bury it.
    it('createdAt cannot be a client-chosen date in the future', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), createdAt: minutesAgo(-60) })));

    it('createdAt cannot be a client-chosen date in the past', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), createdAt: minutesAgo(60) })));

    // The two strings that got past the old ISO-string check (audit section 9.9): a negative hour count, and missing zero padding that sorts above every real date as text.
    it('createdAt cannot be a string, even one the old check accepted', async () => {
        await assertFails(postAs('alice', { ...validPost('alice', POST), createdAt: '9999-12-31T-70000000:00:00.000Z' }));
        await assertFails(postAs('alice', { ...validPost('alice', POST), createdAt: '2026-9-9T9:9:9' }));
    });

    it('updatedAt cannot be set at creation', () =>
        assertFails(postAs('alice', { ...validPost('alice', POST), updatedAt: now() })));

    // The stored username is the fallback shown when the author lookup fails, so it has to look like a real username (no 900KB strings).
    it('username has to be a valid username', async () => {
        await assertFails(postAs('alice', { ...validPost('alice', POST), username: 'x'.repeat(17) }));
        await assertFails(postAs('alice', { ...validPost('alice', POST), username: 42 }));
    });
});

// Each piece is checked field by field (pieceValid in the rules), at all 8 possible positions.
describe('posts/{postId} create: pieces', () => {
    it('pieces with details succeed (empty details are fine)', () =>
        assertSucceeds(createPost({ pieces: [piece(), piece({ name: 'White Sneakers', price: '', size: '', materials: '' })], hasDetails: true })));

    it('a piece with just an id and a name succeeds', () =>
        assertSucceeds(createPost({ pieces: [{ id: 'piece1', name: 'shirt' }] })));

    // Favorites and comments about a piece point at its id, so every new piece needs one.
    it('a piece has to have an id', () =>
        assertFails(createPost({ pieces: [{ name: 'shirt' }] })));

    it('a piece id can only be letters and digits (1-32 of them)', async () => {
        await assertFails(createPost({ pieces: [piece({ id: '' })] }));
        await assertFails(createPost({ pieces: [piece({ id: 'has/slash' })] }));
        await assertFails(createPost({ pieces: [piece({ id: 'x'.repeat(33) })] }));
        await assertFails(createPost({ pieces: [piece({ id: 7 })] }));
    });

    it('8 valid pieces succeed (the most a post can have)', () =>
        assertSucceeds(createPost({ pieces: Array(8).fill(piece()) })));

    it('a piece name cannot be empty', () =>
        assertFails(createPost({ pieces: [piece({ name: '' })] })));

    it('a piece name is capped at 100 characters', () =>
        assertFails(createPost({ pieces: [piece({ name: 'x'.repeat(101) })] })));

    it('a detail is capped at 100 characters', () =>
        assertFails(createPost({ pieces: [piece({ materials: 'x'.repeat(101) })] })));

    it('details have to be strings', () =>
        assertFails(createPost({ pieces: [piece({ price: 80 })] })));

    it('a piece cannot carry extra fields', () =>
        assertFails(createPost({ pieces: [piece({ link: 'https://example.com' })] })));

    it('a piece has to be a map, not a plain string', () =>
        assertFails(createPost({ pieces: ['Black Denim Jacket'] })));

    // Rules have no loops, so each position is its own line in piecesValid. This proves the last one is there too.
    it('a bad piece in the 8th spot is caught too', () =>
        assertFails(createPost({ pieces: [...Array(7).fill(piece()), piece({ name: '' })] })));
});

// The image has to be in alice's own posts/ folder in the app's Storage bucket (isOwnStorageURL in the rules).
describe('posts/{postId} create: imageURL', () => {
    it('an image in your own posts folder succeeds', () =>
        assertSucceeds(createPost({ imageURL: storageURL('posts', 'alice', 'other.jpg') })));

    it('an image on another site is rejected (a tracking pixel, for instance)', () =>
        assertFails(createPost({ imageURL: 'https://example.com/fit.jpg' })));

    it('an image in someone else\'s folder is rejected', () =>
        assertFails(createPost({ imageURL: storageURL('posts', 'bob') })));

    it('an image in your profile folder is rejected (posts use the posts folder)', () =>
        assertFails(createPost({ imageURL: storageURL('profile', 'alice') })));

    it('a lookalike domain is rejected', () =>
        assertFails(createPost({ imageURL: storageURL('posts', 'alice').replace('googleapis.com', 'googleapis.com.evil.example') })));

    it('another Firebase project\'s bucket is rejected', () =>
        assertFails(createPost({ imageURL: storageURL('posts', 'alice').replace('fitlog-9ffc1', 'someone-else') })));
});

describe('posts/{postId} update: owner editing content', () => {
    // Seeded with likes so the "counters stay frozen" checks are meaningful.
    beforeEach(() => seedPost(POST, 'alice', { likeCount: 3, commentCount: 2 }));

    it('owner can edit the caption', () =>
        assertSucceeds(updateDoc(doc(as('alice'), 'posts', POST), { caption: 'updated', updatedAt: now() })));

    it('non-owner cannot edit it', () =>
        assertFails(updateDoc(doc(as('bob'), 'posts', POST), { caption: 'hijacked' })));

    it('owner cannot reassign the post to another uid', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { uid: 'bob' })));

    it('owner cannot backdate createdAt', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { createdAt: minutesAgo(60 * 24 * 365) })));

    it('updatedAt has to be the server\'s time', async () => {
        await assertFails(updateDoc(doc(as('alice'), 'posts', POST), { caption: 'updated', updatedAt: minutesAgo(-60) }));
        await assertFails(updateDoc(doc(as('alice'), 'posts', POST), { caption: 'updated', updatedAt: { any: 'thing' } }));
    });

    it('owner cannot change the stored username (no posing as someone else)', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { username: 'bob' })));

    it('owner cannot bump the counters while editing content', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { caption: 'updated', likeCount: 999 })));

    it('owner cannot change the image to one on another site', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { imageURL: 'https://example.com/fit.jpg' })));

    it('owner cannot change the pieces to invalid ones', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { pieces: [piece({ name: 'x'.repeat(101) })] })));

    // Pieces and the image are only checked when they change, so a post written before these checks existed can still be edited.
    it('a caption edit still works on an older post whose image is outside the bucket', async () => {
        await seedPost(POST, 'alice', { likeCount: 3, commentCount: 2, imageURL: 'https://example.com/old.jpg' });
        await assertSucceeds(updateDoc(doc(as('alice'), 'posts', POST), { caption: 'updated', updatedAt: now() }));
    });

    // A post saved before piece ids existed: its caption can still be edited on its own, and saving its pieces (which EditPostOverlay does with an id added to each) is allowed.
    it('an older post without piece ids can be edited, and its pieces given ids', async () => {
        await seedPost(POST, 'alice', { likeCount: 3, commentCount: 2, pieces: [{ name: 'shirt', price: '', size: '', materials: '', dateAcquired: '' }] });
        await assertSucceeds(updateDoc(doc(as('alice'), 'posts', POST), { caption: 'updated', updatedAt: now() }));
        await assertSucceeds(updateDoc(doc(as('alice'), 'posts', POST), { pieces: [piece({ name: 'shirt' })], updatedAt: now() }));
    });

    // ...but pieces being saved without ids are rejected, so an edit can't strip them.
    it('an edit cannot save pieces without ids', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { pieces: [{ name: 'shirt' }], updatedAt: now() })));
});

describe('posts/{postId} update: like counter', () => {
    beforeEach(() => seedPost(POST, 'alice'));

    const like = (uid: string, liking: boolean) => {
        const db = as(uid);
        return likeInBatch(db, doc(db, 'posts', POST), doc(db, 'posts', POST, 'likes', uid), uid, liking);
    };

    it('liking writes the like doc and moves the counter by +1 in one batch', () =>
        assertSucceeds(like('bob', true)));

    it('unliking deletes the like doc and moves the counter by -1', async () => {
        await seed(db => Promise.all([
            setDoc(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob')),
            updateDoc(doc(db, 'posts', POST), { likeCount: 1 }),
        ]).then(() => undefined));
        await assertSucceeds(like('bob', false));
    });

    it('the counter cannot move without a like doc in the same batch', () =>
        assertFails(updateDoc(doc(as('bob'), 'posts', POST), { likeCount: 1 })));

    it('the counter cannot jump by more than 1, even with a like doc', () => {
        const db = as('bob');
        const batch = writeBatch(db);
        batch.set(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob'));
        batch.update(doc(db, 'posts', POST), { likeCount: increment(2) });
        return assertFails(batch.commit());
    });

    it('cannot like the same post twice', async () => {
        await seed(db => Promise.all([
            setDoc(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob')),
            updateDoc(doc(db, 'posts', POST), { likeCount: 1 }),
        ]).then(() => undefined));
        await assertFails(like('bob', true));
    });

    it('cannot unlike a post you never liked', () =>
        assertFails(like('bob', false)));

    // The other direction (the like doc can't move without the counter), which is what stops one user from inflating or deflating the count in a loop.
    it('a like doc cannot be created without the counter moving', () =>
        assertFails(setDoc(doc(as('bob'), 'posts', POST, 'likes', 'bob'), validLike('bob'))));

    it('a like doc cannot be deleted without the counter moving', async () => {
        await seed(db => Promise.all([
            setDoc(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob')),
            updateDoc(doc(db, 'posts', POST), { likeCount: 1 }),
        ]).then(() => undefined));
        await assertFails(deleteDoc(doc(as('bob'), 'posts', POST, 'likes', 'bob')));
    });

    // The exact loop from audit section 9.9: like in a batch, then delete just the like doc. The second step is now denied, so the count stays honest.
    it('like-then-delete-the-like-doc cannot inflate the count', async () => {
        await assertSucceeds(like('bob', true));
        await assertFails(deleteDoc(doc(as('bob'), 'posts', POST, 'likes', 'bob')));
    });

    it('cannot move the counter by writing a like doc under someone else\'s uid', () => {
        const db = as('bob');
        const batch = writeBatch(db);
        batch.set(doc(db, 'posts', POST, 'likes', 'carol'), validLike('carol'));
        batch.update(doc(db, 'posts', POST), { likeCount: increment(1) });
        return assertFails(batch.commit());
    });
});

describe('posts/{postId} update: comment counter', () => {
    beforeEach(() => seedPost(POST, 'alice'));

    // This pins the known gap: the comment id is client-generated, so the rules can't tie the counter to a comment doc the way they tie likeCount to the like doc.
    // If this test ever starts failing, the comment counter Cloud Function from to-do.txt Phase D has probably landed and the rule should be tightened to match.
    it('+1 succeeds on its own (not bound to a comment doc, see to-do)', () =>
        assertSucceeds(updateDoc(doc(as('bob'), 'posts', POST), { commentCount: 1 })));

    it('cannot go below 0', () =>
        assertFails(updateDoc(doc(as('bob'), 'posts', POST), { commentCount: -1 })));

    it('cannot jump by more than 1', () =>
        assertFails(updateDoc(doc(as('bob'), 'posts', POST), { commentCount: 2 })));

    it('cannot change the counter and the caption in the same write', () =>
        assertFails(updateDoc(doc(as('alice'), 'posts', POST), { commentCount: 1, caption: 'sneaky' })));
});

describe('posts/{postId} delete', () => {
    beforeEach(() => seedPost(POST, 'alice'));

    it('owner can delete their post (with their postCount going down)', () =>
        assertSucceeds(deletePostInBatch(as('alice'), POST, 'alice')));

    it('another user cannot delete it', () =>
        assertFails(deletePostInBatch(as('bob'), POST, 'bob')));

    it('signed-out visitors cannot delete it', () =>
        assertFails(deleteDoc(doc(anon(), 'posts', POST))));

    it('the post cannot be deleted without the postCount going down', () =>
        assertFails(deleteDoc(doc(as('alice'), 'posts', POST))));
});

// postCount on the user doc: the profile's post total, which has to move with every post created or deleted (postService.createPost/deletePost).
describe('postCount pairing', () => {
    it('a post cannot be created without the postCount going up', () =>
        assertFails(setDoc(doc(as('alice'), 'posts', POST), validPost('alice', POST))));

    it('the postCount has to move by exactly 1', () =>
        assertFails(postInBatch(as('alice'), POST, validPost('alice', POST), 'alice', 2)));

    it('cannot move someone else\'s postCount', () =>
        assertFails(postInBatch(as('alice'), POST, validPost('alice', POST), 'bob')));

    // Same caveat as followingCount: the user doc's rules can't see which post was written, so the owner moving their own counter by 1 on its own is allowed (they can only misreport their own total).
    it('the owner can move their own postCount by 1 on its own (known gap, see the users rules)', () =>
        assertSucceeds(updateDoc(doc(as('alice'), 'users', 'alice'), { postCount: 2 })));

    it('nobody else can move it, and it cannot go below 0', async () => {
        await assertFails(updateDoc(doc(as('bob'), 'users', 'alice'), { postCount: 2 }));
        await assertFails(updateDoc(doc(as('bob'), 'users', 'bob'), { postCount: -1 }));
    });

    // User docs made before postCount existed count as 0, so their first post (or a backfill) still works.
    it('a user doc without postCount can still post', async () => {
        await seed(db => setDoc(doc(db, 'users', 'alice'), { displayName: 'alice', username: 'alice', createdAt: now(), followerCount: 0, followingCount: 0 }));
        await assertSucceeds(postAs('alice', validPost('alice', POST)));
    });
});

describe('posts/{postId}/likes/{uid}', () => {
    beforeEach(() => seedPost(POST, 'alice'));

    // Likes and unlikes always go through likeInBatch (the counter moves with them), so the like doc's own checks are what's being tested here.
    // likeData swaps in a broken like doc for bob's own likes/bob, and the target uid can be changed for the "someone else's uid" cases.
    const likeAs = (actor: string, target: string, likeData: Record<string, unknown> = validLike(target)) => {
        const db = as(actor);
        return likeInBatch(db, doc(db, 'posts', POST), doc(db, 'posts', POST, 'likes', target), target, true, likeData);
    };

    it('signed-in users can read a like doc (the feed\'s like check reads these, see the collection-group tests below), signed-out visitors cannot', async () => {
        await seed(db => setDoc(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob')));
        await assertSucceeds(getDoc(doc(as('carol'), 'posts', POST, 'likes', 'bob')));
        await assertFails(getDoc(doc(anon(), 'posts', POST, 'likes', 'bob')));
    });

    it('a user can create their own like doc (with the counter)', () =>
        assertSucceeds(likeAs('bob', 'bob')));

    it('cannot create a like doc under another uid', () =>
        assertFails(likeAs('bob', 'carol')));

    it('uid field must match the doc id', () =>
        assertFails(likeAs('bob', 'bob', validLike('carol'))));

    it('no extra fields', () =>
        assertFails(likeAs('bob', 'bob', { ...validLike('bob'), weight: 10 })));

    it('createdAt has to be the server\'s time', () =>
        assertFails(likeAs('bob', 'bob', { ...validLike('bob'), createdAt: minutesAgo(-60) })));

    it('cannot be updated', async () => {
        await seed(db => setDoc(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob')));
        await assertFails(updateDoc(doc(as('bob'), 'posts', POST, 'likes', 'bob'), { createdAt: now() }));
    });

    it('owner can delete their like doc (with the counter), another user cannot', async () => {
        await seed(db => Promise.all([
            setDoc(doc(db, 'posts', POST, 'likes', 'bob'), validLike('bob')),
            updateDoc(doc(db, 'posts', POST), { likeCount: 1 }),
        ]).then(() => undefined));
        const carol = as('carol');
        await assertFails(likeInBatch(carol, doc(carol, 'posts', POST), doc(carol, 'posts', POST, 'likes', 'bob'), 'bob', false));
        const bob = as('bob');
        await assertSucceeds(likeInBatch(bob, doc(bob, 'posts', POST), doc(bob, 'posts', POST, 'likes', 'bob'), 'bob', false));
    });
});

// The feed's one-query-per-page like check (postService.getLikedPostIds): a collection-group query across every likes subcollection, allowed by the top-level match /{path=**}/likes rule.
describe('likes collection-group query (the feed\'s like check)', () => {
    // bob has liked p1 and p2, carol has liked p1. There's also a comment like by bob, which lives in a "likes" subcollection too.
    beforeEach(() => seed(async db => {
        await setDoc(doc(db, 'posts', 'p1'), validPost('alice', 'p1'));
        await setDoc(doc(db, 'posts', 'p2'), validPost('alice', 'p2'));
        await setDoc(doc(db, 'posts', 'p1', 'likes', 'bob'), validLike('bob'));
        await setDoc(doc(db, 'posts', 'p2', 'likes', 'bob'), validLike('bob'));
        await setDoc(doc(db, 'posts', 'p1', 'likes', 'carol'), validLike('carol'));
        await setDoc(doc(db, 'posts', 'p1', 'comments', 'c1', 'likes', 'bob'), validLike('bob'));
    }));

    // The same query getLikedPostIds sends, as actor, asking about uid's likes on the given posts.
    const likedQuery = (actor: string, uid: string, postIds: string[]) =>
        query(
            collectionGroup(as(actor), 'likes'),
            where('uid', '==', uid),
            where(documentId(), 'in', postIds.map(postId => `posts/${postId}/likes/${uid}`))
        );

    it('you can check your own likes across a page of posts in one query', async () => {
        const snapshot = await assertSucceeds(getDocs(likedQuery('bob', 'bob', ['p1', 'p2', 'p3'])));

        // Only the two post likes come back: the comment like is left out by the path filter, and p3 has no like.
        expect(snapshot.docs.map(like => like.ref.parent.parent!.id).sort()).toEqual(['p1', 'p2']);
    });

    // With exact paths in the filter, each named like is checked against the nested likes rule, like reading them one by one. Any signed-in user can already read a single like doc,
    // so checking someone else's likes on specific posts is allowed (it reveals nothing new). If the nested read rule is ever tightened, this test is the one that should change with it.
    it('checking specific posts works for anyone signed in, same as reading those like docs one by one', () =>
        assertSucceeds(getDocs(likedQuery('carol', 'bob', ['p1', 'p2']))));

    // The collection-group rule is what covers queries without the path filter: you can list your own likes across the whole app, which also keeps the feed's query working however the uid filter gets checked.
    it('you can list all of your own likes across the app (uid filter alone)', () =>
        assertSucceeds(getDocs(query(collectionGroup(as('bob'), 'likes'), where('uid', '==', 'bob')))));

    // ...but not someone else's, so nobody can pull up everything a user has liked.
    it('you cannot list all of someone else\'s likes', () =>
        assertFails(getDocs(query(collectionGroup(as('carol'), 'likes'), where('uid', '==', 'bob')))));

    it('you cannot list every like in the app (no uid filter)', () =>
        assertFails(getDocs(query(collectionGroup(as('carol'), 'likes')))));

    it('signed-out visitors cannot run it', () =>
        assertFails(getDocs(query(collectionGroup(anon(), 'likes'), where('uid', '==', 'bob')))));
});

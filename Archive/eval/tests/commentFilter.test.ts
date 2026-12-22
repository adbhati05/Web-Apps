/// <reference types="vite/client" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { deleteDoc, doc, getDoc, setDoc, Timestamp, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { as, clearAll, seed, seedPost, startEnv, stopEnv, validComment } from './helpers';
import { COMMENT_PAGE_SIZE, postService } from '../../src/services/post.service';

// Use the real comment queries against the emulator. Image uploads don't need a live app.
let client: Firestore;
vi.mock('../../src/firebase', () => ({ get db() { return client; } }));
vi.mock('../../src/services/storage.service', () => ({ storageService: {} }));
const first = { id: 'firstShirt01', name: 'Shirt' };
const second = { id: 'otherShirt02', name: 'Shirt' };
const comments = 'posts/outfit/comments';

beforeAll(startEnv);
afterAll(stopEnv);

beforeEach(async () => {
    await clearAll();
    client = as('alice');
    await seedPost('outfit', 'alice', { pieces: [first, second] });
});

// Give every comment a predictable position in the oldest-first query.
const comment = (id: string, time: number, piece?: typeof first) => ({
    ...validComment('alice', id),
    createdAt: Timestamp.fromMillis(time),
    ...(piece && { piece: { pieceId: piece.id, name: piece.name, hasDetails: false } })
});

it('filters by stable ID before pagination and uses the filtered cursor for older and newer matches', async () => {
    await seed(async db => {
        const batch = writeBatch(db);

        // The first matching comment comes after an entire page about a different shirt.
        for (let i = 0; i <= COMMENT_PAGE_SIZE; i++) {
            batch.set(doc(db, comments, 'a' + i), comment('a' + i, i, first));
            batch.set(doc(db, comments, 'b' + i), comment('b' + i, COMMENT_PAGE_SIZE + i + 1, second));
        }
        await batch.commit();
    });

    const page = await postService.getComments('outfit', { pieceId: second.id });
    expect(page.comments).toHaveLength(COMMENT_PAGE_SIZE);
    expect(page.comments.every(row => row.piece?.pieceId === second.id)).toBe(true);
    expect(page.comments[0].id).toBe('b0');
    expect(page.hasMore).toBe(true);

    // Only one matching shirt comment is left. Starting over without a filter should bring back the other shirt.
    const next = await postService.getComments('outfit', { pieceId: second.id, cursor: page.cursor! });
    expect(next.comments.map(row => row.id)).toEqual(['b' + COMMENT_PAGE_SIZE]);
    expect(next.hasMore).toBe(false);
    expect((await postService.getComments('outfit')).comments[0].id).toBe('a0');
});

it('keeps untagged, legacy and removed pieces in All comments without changing the post count', async () => {
    await seed(async db => {
        await setDoc(doc(db, comments, 'plain'), comment('plain', 1));
        await setDoc(doc(db, comments, 'legacy'), { ...comment('legacy', 2), piece: { pieceIndex: 0, name: 'Shirt' } });
        await setDoc(doc(db, comments, 'removed'), comment('removed', 3, first));

        // Removing the first shirt shifts the second one into its old position. The older comments still belong in All comments.
        await updateDoc(doc(db, 'posts/outfit'), { pieces: [second], commentCount: 3 });
    });

    const filtered = await postService.getComments('outfit', { pieceId: second.id });
    expect(filtered.comments).toEqual([]);
    expect(filtered.hasMore).toBe(false);

    const all = await postService.getComments('outfit');
    expect(all.comments.map(row => row.id)).toEqual(['plain', 'legacy', 'removed']);
    expect((await getDoc(doc(client, 'posts/outfit'))).get('commentCount')).toBe(3);
});

it('keeps replies with their parent and prevents a notification target from bypassing the filter', async () => {
    await seed(async db => {
        await setDoc(doc(db, comments, 'one'), { ...comment('one', 1, first), replyCount: 1 });
        await setDoc(doc(db, comments, 'two'), comment('two', 2, second));
        await setDoc(doc(db, comments, 'one/replies/reply'), comment('reply', 3));
    });

    // The notification points to the second shirt, but the user has since switched to the first.
    const page = await postService.fetchCommentPage('outfit', 'alice', { pieceId: first.id, focusId: 'two' });
    expect(page.comments.map(row => row.id)).toEqual(['one']);
    expect(page.comments[0].replyCount).toBe(1);

    const thread = await postService.getComments('outfit', { parentId: 'one', pieceId: first.id });
    expect(thread.comments.map(row => row.id)).toEqual(['reply']);
});

it('tracks piece edits, removals and deletion while another client has the post open', async () => {
    let names: string[] | null | undefined;
    const stop = postService.subscribeToPost('outfit', post => {
        names = post ? post.pieces.map(piece => piece.name) : null;
    }, error => { throw error; });

    try {
        // Wait for the original pair before editing the post from a separate session.
        await vi.waitFor(() => expect(names).toEqual(['Shirt', 'Shirt']));
        await seed(db => updateDoc(doc(db, 'posts/outfit'), { pieces: [{ ...first, name: 'Jacket' }] }));
        await vi.waitFor(() => expect(names).toEqual(['Jacket']));

        // A deleted post should close the overlay and disappear from the feed.
        await seed(db => deleteDoc(doc(db, 'posts/outfit')));
        await vi.waitFor(() => expect(names).toBeNull());
    } finally {
        stop();
    }
});

/// <reference types="vite/client" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { assertFails } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import { as, clearAll, seed, seedPost, seedUser, startEnv, stopEnv } from './helpers';
import { searchService } from '../../src/services/search.service';

// Only mock the callable response. Follow status and result documents come from the emulator.
let client: Firestore;
const lookup = vi.hoisted(() => vi.fn());
vi.mock('../../src/firebase', () => ({ get db() { return client; }, functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => lookup }));
vi.mock('../../src/services/notification.service', () => ({ notificationService: {} }));

beforeAll(startEnv);
afterAll(stopEnv);

// Start each search as Alice without carrying over the previous page or any of her follows.
beforeEach(async () => {
    await clearAll();
    client = as('alice');
    lookup.mockReset();
});

it.each(['accountSearch', 'postSearch'])('keeps %s private even for the indexed author', async name => {
    // Only the Admin SDK should be able to generate or inspect these prefixes.
    await seed(db => setDoc(doc(db, name, 'alice'), { prefixes: ['al'] }));
    const entry = doc(client, name, 'alice');
    await assertFails(getDoc(entry));
    await assertFails(setDoc(entry, { prefixes: ['fake'] }));
    await assertFails(deleteDoc(entry));
});

it('keeps the search order, skips deleted accounts and checks the viewer’s follows', async () => {
    // Alice follows Sam. Bob owns the list she's searching, so his follows shouldn't decide which button she sees.
    await seedUser('bob');
    await seedUser('sam');
    await seed(db => setDoc(doc(db, 'users/alice/following/sam'), { uid: 'sam' }));

    // The callable can return a different order than a Firestore document ID query.
    lookup.mockResolvedValue({ data: { ids: ['sam', 'gone', 'bob'], cursor: null } });
    const request = { kind: 'accounts', text: 's', list: 'following', owner: 'bob' } as const;
    const page = await searchService.getPage('alice', request);

    // The missing profile drops out while Sam and Bob keep their original order and follow state.
    expect(lookup).toHaveBeenCalledWith(request);
    expect(page.accounts.map(row => [row.profile.uid, row.following])).toEqual([['sam', true], ['bob', false]]);
});

it('keeps the next cursor through an empty page and reads recent posts in order', async () => {
    // Simulate a batch where every match was filtered out but the callable still has more entries to check.
    const cursor = { id: 'hidden', order: -1 };
    lookup.mockResolvedValueOnce({ data: { ids: [], cursor } });
    const first = await searchService.getPage('alice', { kind: 'posts', text: '' });
    expect(first.cursor).toEqual(cursor);

    // An unavailable post should leave the rest of the grid usable.
    await seedPost('one', 'sam');
    await seedPost('two', 'bob');
    lookup.mockResolvedValueOnce({ data: { ids: ['two', 'missing', 'one'], cursor: null } });
    const next = await searchService.getPage('alice', { kind: 'posts', text: '', cursor });
    expect(next.posts.map(post => post.id)).toEqual(['two', 'one']);

    // The grid expects the same date string it gets on a profile.
    expect(typeof next.posts[0].createdAt).toBe('string');
});

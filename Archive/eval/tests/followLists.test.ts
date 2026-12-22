/// <reference types="vite/client" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { deleteDoc, doc, getDoc, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { anon, as, clearAll, minutesAgo, now, seed, seedUser, startEnv, stopEnv, validUser } from './helpers';
import { FOLLOW_PAGE_SIZE, followService } from '../../src/services/follow.service';

// Use the real follow and profile lookups without starting Firebase Auth or browser push.
let client: Firestore;
vi.mock('../../src/firebase', () => ({ get db() { return client; } }));
vi.mock('../../src/services/notification.service', () => ({ notificationService: {} }));

beforeAll(startEnv);
afterAll(stopEnv);

// Alice is the signed-in viewer for both lists, including when she opens Bob's profile.
beforeEach(async () => {
    await clearAll();
    client = as('alice');
    await seedUser('alice');
    await seedUser('bob');
});

it.each(['followers', 'following'] as const)('pages through %s in follow order, even when names repeat', async list => {
    // The oldest account should be the only one left after loading a full page.
    await seed(async db => {
        const batch = writeBatch(db);
        for (let i = 0; i <= FOLLOW_PAGE_SIZE; i++) {
            const uid = 'user' + i;
            batch.set(doc(db, 'users', uid), validUser(uid, { displayName: 'Sam' }));
            batch.set(doc(db, 'users', 'bob', list, uid), { uid, createdAt: minutesAgo(i) });
        }
        await batch.commit();
    });

    // Load the same page the modal opens with. The newest follows should come first.
    const first = await followService.getListPage('bob', 'alice', list);
    expect(first.rows.map(row => row.profile.uid)).toEqual(Array.from({ length: FOLLOW_PAGE_SIZE }, (_, i) => 'user' + i));
    expect(first.hasMore).toBe(true);

    // Continue from that page's last follow so the last account shows up just once.
    const last = await followService.getListPage('bob', 'alice', list, first.cursor!);
    expect(last.rows.map(row => row.profile.uid)).toEqual(['user' + FOLLOW_PAGE_SIZE]);
    expect(last.hasMore).toBe(false);
});

it('shows who you follow when looking at someone else’s list', async () => {
    await seedUser('sam');
    await seedUser('max');

    // Bob follows both accounts, but only one should say Following for Alice.
    client = as('bob');
    await followService.toggleFollow('bob', 'sam');
    await followService.toggleFollow('bob', 'max');
    client = as('alice');
    await followService.toggleFollow('alice', 'sam');

    // The list comes from Bob, but the button beside each profile should reflect Alice's follows.
    const page = await followService.getListPage('bob', 'alice', 'following');
    expect(page.rows.filter(row => row.following).map(row => row.profile.uid)).toEqual(['sam']);
    expect(page.rows.find(row => row.profile.uid === 'max')?.following).toBe(false);
});

it('keeps both counts and both lists in sync after following and unfollowing', async () => {
    const following = () => followService.getListPage('alice', 'alice', 'following');
    const followers = () => followService.getListPage('bob', 'alice', 'followers');

    // An empty list needs no follow status lookup.
    expect((await following()).rows).toEqual([]);

    // Check both sides of the same follow before undoing it below.
    expect(await followService.toggleFollow('alice', 'bob')).toBe(true);
    expect((await following()).rows[0]).toMatchObject({ following: true, profile: { uid: 'bob', followerCount: 1 } });
    expect((await followers()).rows[0].profile.uid).toBe('alice');
    expect((await getDoc(doc(client, 'users/alice'))).get('followingCount')).toBe(1);

    // Reopening both lists should reflect the removal without a page refresh.
    expect(await followService.toggleFollow('alice', 'bob')).toBe(false);
    expect((await following()).rows).toEqual([]);
    expect((await followers()).rows).toEqual([]);
    expect((await getDoc(doc(client, 'users/alice'))).get('followingCount')).toBe(0);
    expect((await getDoc(doc(client, 'users/bob'))).get('followerCount')).toBe(0);
});

it('skips a deleted profile even if it was cached on the previous visit', async () => {
    // Open the list once while Bob's profile is still available to populate the cache.
    await followService.toggleFollow('alice', 'bob');
    const load = () => followService.getListPage('alice', 'alice', 'following');
    expect((await load()).rows).toHaveLength(1);

    // Account cleanup can leave the follow in place briefly after the profile disappears.
    await seed(async db => {
        await deleteDoc(doc(db, 'users/bob'));
        await setDoc(doc(db, 'users/sam'), validUser('sam'));
        await setDoc(doc(db, 'users/alice/following/sam'), { uid: 'sam', createdAt: now() });
    });

    // Reopening the list should pick up Sam and skip Bob's leftover follow document.
    expect((await load()).rows.map(row => row.profile.uid)).toEqual(['sam']);
});

it('reports a denied page instead of showing a misleading empty list', async () => {
    client = anon();
    await expect(followService.getListPage('bob', 'alice', 'followers')).rejects.toMatchObject({ code: 'permission-denied' });
});

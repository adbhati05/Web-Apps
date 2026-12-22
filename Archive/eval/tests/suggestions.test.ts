/// <reference types="vite/client" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { deleteDoc, updateDoc, doc, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { as, clearAll, minutesAgo, now, seed, seedUser, startEnv, stopEnv } from './helpers';
import { followService } from '../../src/services/follow.service';
import { suggestionService } from '../../src/services/suggestion.service';
import { profileService } from '../../src/services/profile.service';

// Keep the profile reads, follow writes and private block queries on the same signed-in emulator client.
let client: Firestore;
vi.mock('../../src/firebase', () => ({ get db() { return client; } }));
vi.mock('../../src/services/notification.service', () => ({ notificationService: {} }));

beforeAll(startEnv);
afterAll(stopEnv);

beforeEach(async () => {
    // Reset the cached request too, otherwise Alice could see suggestions from the previous test.
    await clearAll();
    suggestionService.clearCache();
    client = as('alice');
    await seedUser('alice');
});

// Give each account a predictable place in the sample, newest first.
const follows = (uid: string, ids: string[]) => seed(async db => {
    const batch = writeBatch(db);
    ids.forEach((id, i) => {
        batch.set(doc(db, 'users', uid, 'following', id), { uid: id, createdAt: minutesAgo(i) });
    });
    await batch.commit();
});

it('puts shared connections ahead of more popular accounts and skips existing follows and blocks', async () => {
    // Bob and Sam both follow shared. Only Bob follows single, so it should come second.
    await follows('alice', ['bob', 'sam', 'third', 'fourth', 'fifth', 'older']);
    await follows('bob', ['alice', 'single', 'shared', 'older', 'blocked', 'deleted']);
    await follows('sam', ['shared']);
    await followService.block('alice', 'blocked');

    // Older is outside the five-account sample but Alice already follows them.
    for (const id of ['shared', 'single', 'older', 'blocked']) await seedUser(id);
    await seedUser('popular', { followerCount: 100 });

    const accounts = await suggestionService.getSuggestions('alice');
    expect(accounts.map(profile => profile.uid)).toEqual(['shared', 'single', 'popular']);
});

it('samples only the five newest follows and ten accounts from each', async () => {
    // Put outside just past both limits so we'd catch either lookup reading too far.
    await follows('alice', ['bob', 'two', 'three', 'four', 'five', 'six']);
    await follows('bob', [...Array.from({ length: 10 }, (_, i) => 'user' + i), 'outside']);
    await follows('six', ['outside']);

    // Enough eligible connections exist that neither out-of-sample path should affect the ranking.
    for (let i = 0; i < 10; i++) await seedUser('user' + i);
    await seedUser('outside', { followerCount: 500 });
    const accounts = await suggestionService.getSuggestions('alice');
    expect(accounts.map(profile => profile.uid)).toEqual(Array.from({ length: 10 }, (_, i) => 'user' + i));
});

it('shows popular accounts to a new user and replaces followed or blocked rows while Home is open', async () => {
    // Give Alice seven possible suggestions in a known order. Only the first five fit in the sidebar.
    for (let i = 0; i < 7; i++) await seedUser('user' + i, { followerCount: 10 - i });

    let visible: string[] = [];
    const stop = suggestionService.subscribe('alice', accounts => {
        visible = accounts.map(profile => profile.uid);
    }, error => { throw error; });

    try {
        // Wait for both the follow and block listeners before checking the first five.
        await vi.waitFor(() => expect(visible).toEqual(['user0', 'user1', 'user2', 'user3', 'user4']));

        // Following in the sidebar and blocking from another tab both free a spot for the next account.
        await followService.toggleFollow('alice', 'user0');
        await seed(db => setDoc(doc(db, 'users/alice/blocked/user1'), { uid: 'user1', createdAt: now() }));

        // The same subscription should fill both spots without reloading Home.
        await vi.waitFor(() => expect(visible).toEqual(['user2', 'user3', 'user4', 'user5', 'user6']));
    } finally {
        stop();
    }
});

it('keeps an empty list when every other account is followed or blocked', async () => {
    await seedUser('bob');
    await seedUser('sam');
    await followService.toggleFollow('alice', 'bob');
    await followService.block('alice', 'sam');

    // The popularity fallback still needs to respect both exclusions.
    expect(await suggestionService.getSuggestions('alice')).toEqual([]);
});

it('shares a session request but drops it on sign-out or a change of account', async () => {
    await seedUser('bob');
    await followService.block('alice', 'bob');

    // Returning to Home while the first request is running should reuse that same promise.
    const first = suggestionService.getSuggestions('alice');
    expect(suggestionService.getSuggestions('alice')).toBe(first);
    expect(await first).toEqual([]);

    // A new sign-in can see profiles created after the previous Home visit.
    await seedUser('sam');
    suggestionService.clearCache();
    expect((await suggestionService.getSuggestions('alice')).map(profile => profile.uid)).toEqual(['sam']);

    client = as('bob');

    // Switching to Bob should start over with his own follows and blocks.
    const accounts = await suggestionService.getSuggestions('bob');
    expect(accounts.map(profile => profile.uid).sort()).toEqual(['alice', 'sam']);
});

it('updates a renamed author and clears the cached profile after deletion', async () => {
    await seedUser('bob', { username: 'before' });
    let name: string | undefined;
    const stop = profileService.subscribeToUserInfo('bob', profile => {
        name = profile?.username;
    }, error => { throw error; });

    try {
        // A second client changes the name while the first still has the author on screen.
        await vi.waitFor(() => expect(name).toBe('before'));
        await seed(db => updateDoc(doc(db, 'users/bob'), { username: 'after' }));
        await vi.waitFor(() => expect(name).toBe('after'));
        expect((await profileService.getProfileByUid('bob'))?.username).toBe('after');

        // A later lookup shouldn't bring back the deleted profile.
        await seed(db => deleteDoc(doc(db, 'users/bob')));
        await vi.waitFor(() => expect(name).toBeUndefined());
        expect(await profileService.getProfileByUid('bob')).toBeNull();
    } finally {
        stop();
    }
});

it('replaces a deleted suggestion and keeps it out on the next visit to Home', async () => {
    // The sixth account should move up when the first one disappears.
    for (let i = 0; i < 6; i++) await seedUser('user' + i, { username: 'name' + i, followerCount: 10 - i });

    let names: string[] = [];
    const listen = () => suggestionService.subscribe('alice', accounts => {
        names = accounts.map(profile => profile.username);
    }, error => { throw error; });

    let stop = listen();
    try {
        await vi.waitFor(() => expect(names[0]).toBe('name0'));
        await seed(db => updateDoc(doc(db, 'users/user0'), { username: 'renamed' }));
        await vi.waitFor(() => expect(names[0]).toBe('renamed'));

        await seed(db => deleteDoc(doc(db, 'users/user0')));
        const remaining = ['name1', 'name2', 'name3', 'name4', 'name5'];
        await vi.waitFor(() => expect(names).toEqual(remaining));

        // Reuse the same session's ranking after leaving Home.
        stop();
        names = [];
        stop = listen();
        await vi.waitFor(() => expect(names).toEqual(remaining));
    } finally {
        stop();
    }
});

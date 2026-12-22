/// <reference types="vite/client" />
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { deleteDoc, doc, setDoc, Timestamp, updateDoc, type Firestore } from 'firebase/firestore';
import { as, clearAll, seed, startEnv, stopEnv } from './helpers';
import { chatService } from '../../src/services/chat.service';
import { activityPeriod } from '../../src/utils/activityDates';
import type { Chat } from '../../src/types';

// Exercise the same subscription the sidebar uses, with a signed-in emulator client.
let client: Firestore;
vi.mock('../../src/firebase', () => ({ get db() { return client; } }));

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

it('counts individual incoming messages, including when the latest was unsent', async () => {
    client = as('alice');
    const path = 'chats/alice_bob';
    const message = (senderId: string, time: number) => ({ senderId, createdAt: Timestamp.fromMillis(time) });

    await seed(async db => {
        await setDoc(doc(db, path), {
            participantIds: ['alice', 'bob'],
            lastRead: { alice: Timestamp.fromMillis(1) },
            lastMessage: { ...message('bob', 5), messageId: 'last', unsent: true },
            updatedAt: Timestamp.fromMillis(5)
        });

        // The already-read message and Alice's own message both stay out of the count.
        for (const [id, sender, time] of [['old', 'bob', 1], ['mine', 'alice', 2], ['a', 'bob', 3], ['b', 'bob', 4]] as const) {
            await setDoc(doc(db, path, 'messages', id), message(sender, time));
        }
    });

    let chats: Chat[] = [];
    const stop = chatService.subscribeToChats('alice', value => { chats = value; }, error => { throw error; });
    try {
        await vi.waitFor(() => expect(chats[0]?.unreadCount).toBe(2));

        // Removing an older message doesn't update the preview. Reading on another device clears the rest.
        await seed(db => deleteDoc(doc(db, path, 'messages', 'a')));
        await vi.waitFor(() => expect(chats[0]?.unreadCount).toBe(1));
        await seed(db => updateDoc(doc(db, path), { 'lastRead.alice': Timestamp.fromMillis(6) }));
        await vi.waitFor(() => expect(chats[0]?.unreadCount).toBe(0));
    } finally {
        stop();
    }
});

it('groups activity by local midnight, Monday and the first day of the month', () => {
    // Using a Wednesday so a Monday and the Sunday just before it fall into different groups.
    const now = new Date(2026, 11, 16, 12);
    expect(activityPeriod('2026-12-16T00:00:00', now)).toBe('Today');
    expect(activityPeriod('2026-12-14T00:00:00', now)).toBe('This Week');
    expect(activityPeriod('2026-12-13T23:59:59', now)).toBe('This Month');
    expect(activityPeriod('2026-11-30T23:59:59', now)).toBe('Older');
    expect(activityPeriod('2026-11-30T12:00:00', new Date(2026, 11, 1))).toBe('This Week');
});

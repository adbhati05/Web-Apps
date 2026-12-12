// Rules for chats/{chatId} and chats/{chatId}/messages/{messageId}.
import { describe, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, writeBatch, deleteField, type Firestore, type DocumentData } from 'firebase/firestore';
import { startEnv, clearAll, stopEnv, as, unverified, seed, now, minutesAgo } from './helpers';

beforeAll(startEnv);
beforeEach(clearAll);
afterAll(stopEnv);

const validUser = (username: string) => ({ displayName: username, username, createdAt: now(), followerCount: 0, followingCount: 0, postCount: 0 });

// A message doc's fields, and the preview the chat doc carries for it (the same fields plus which message it's a copy of).
// createdAt is now() (serverTimestamp) for anything being sent, or a fixed Timestamp for seeded messages, hence unknown.
type Msg = { senderId: string, text: string, createdAt: unknown, replyTo?: { messageId: string, senderId: string } };
const message = (senderId: string, text = 'nice fit', extra: Partial<Msg> = {}): Msg => ({ senderId, text, createdAt: now(), ...extra });
const previewOf = (messageId: string, msg: Msg) => ({ messageId, senderId: msg.senderId, text: msg.text, createdAt: msg.createdAt });

// Mirrors chatService.sendMessage for a brand-new chat: the chat doc (with this message as its preview) and the message doc in one batch.
// Anything in `chat` overrides the chat doc's fields, so a test can break one at a time.
function firstMessageBatch(db: Firestore, chatId: string, sender: string, participants: string[], chat: Record<string, unknown> = {}, msg = message(sender)) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'chats', chatId), {
        participantIds: participants,
        createdAt: msg.createdAt,
        updatedAt: msg.createdAt,
        lastMessage: previewOf('m1', msg),
        lastRead: { [sender]: msg.createdAt },
        ...chat,
    });
    const ref = doc(db, 'chats', chatId, 'messages', 'm1');
    batch.set(doc(db, 'users', msg.senderId, 'private', 'limits'), { lastMessageAt: now(), lastMessageAtPath: ref.path }, { merge: true });
    batch.set(ref, msg);
    return batch.commit();
}

// Mirrors chatService.sendMessage for an existing chat: the preview update and the message doc in one batch.
function nextMessageBatch(db: Firestore, chatId: string, messageId: string, msg: Msg, preview: DocumentData = { lastMessage: previewOf(messageId, msg), updatedAt: msg.createdAt }) {
    const batch = writeBatch(db);
    batch.update(doc(db, 'chats', chatId), preview);
    const ref = doc(db, 'chats', chatId, 'messages', messageId);
    batch.set(doc(db, 'users', msg.senderId, 'private', 'limits'), { lastMessageAt: now(), lastMessageAtPath: ref.path }, { merge: true });
    batch.set(ref, msg);
    return batch.commit();
}

// Seeds an existing alice_bob chat: m1 from bob (older), then m2 from alice (the latest, so it's the one in the preview). createdAt for alice's message can be pushed back to test the edit window.
const seedChat = (aliceSentMinutesAgo = 1) => seed(async db => {
    const m1 = message('bob', 'hey', { createdAt: minutesAgo(30) });
    const m2 = message('alice', 'hi!', { createdAt: minutesAgo(aliceSentMinutesAgo) });
    await setDoc(doc(db, 'chats/alice_bob'), { participantIds: ['alice', 'bob'], createdAt: m1.createdAt, updatedAt: m2.createdAt, lastMessage: previewOf('m2', m2), lastRead: { alice: m2.createdAt } });
    await setDoc(doc(db, 'chats/alice_bob/messages/m1'), m1);
    await setDoc(doc(db, 'chats/alice_bob/messages/m2'), m2);
});

beforeEach(() => seed(async db => {
    await setDoc(doc(db, 'users/alice'), validUser('alice'));
    await setDoc(doc(db, 'users/bob'), validUser('bob'));
    await setDoc(doc(db, 'users/carol'), validUser('carol'));
}));

describe('starting a chat (first message)', () => {
    it('the first message batch (chat doc + message) succeeds', () =>
        assertSucceeds(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'bob'])));

    it('cannot start a chat between two other people', () =>
        assertFails(firstMessageBatch(as('carol'), 'alice_bob', 'carol', ['alice', 'bob'], {}, message('carol'))));

    it('the chat id has to match the participants', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'carol'])));

    it('participants have to be sorted', () =>
        assertFails(firstMessageBatch(as('alice'), 'bob_alice', 'alice', ['bob', 'alice'])));

    it('cannot start a chat with yourself', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_alice', 'alice', ['alice', 'alice'])));

    it('cannot start a chat with a user that doesn\'t exist', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_zed', 'alice', ['alice', 'zed'])));

    it('lastRead cannot hold anyone but the participants', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'bob'], { lastRead: { carol: now() } })));

    // Setting the other person's read state at creation would hide the unread dot from them and show "Seen" to the sender right away.
    it('lastRead cannot hold the other participant\'s key, only the sender\'s', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'bob'], { lastRead: { alice: now(), bob: minutesAgo(-60 * 24 * 365) } })));

    it('the sender\'s own lastRead has to be the server\'s time', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'bob'], { lastRead: { alice: 12345 } })));

    it('the chat doc cannot carry extra fields', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'bob'], { pinned: true })));

    it('the chat doc\'s createdAt has to be the server\'s time', () =>
        assertFails(firstMessageBatch(as('alice'), 'alice_bob', 'alice', ['alice', 'bob'], { createdAt: minutesAgo(-60) })));

    it('a message cannot be sent into a chat that doesn\'t exist', () =>
        assertFails(setDoc(doc(as('alice'), 'chats/alice_bob/messages/m1'), message('alice'))));
});

describe('sending messages', () => {
    beforeEach(() => seedChat());

    it('a participant can send a message (preview + message batch)', () =>
        assertSucceeds(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob'))));

    it('a non-participant cannot send a message', () =>
        assertFails(nextMessageBatch(as('carol'), 'alice_bob', 'm3', message('carol'))));

    it('cannot send a message as someone else', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('alice'))));

    it('a message cannot be sent without its preview moving with it', () =>
        assertFails(setDoc(doc(as('bob'), 'chats/alice_bob/messages/m3'), message('bob'))));

    it('the preview has to copy the message\'s text', () => {
        const msg = message('bob');
        return assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', msg, { lastMessage: { ...previewOf('m3', msg), text: 'something else' }, updatedAt: msg.createdAt }));
    });

    it('the preview has to point at the message being sent', () => {
        const msg = message('bob');
        return assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', msg, { lastMessage: previewOf('m1', msg), updatedAt: msg.createdAt }));
    });

    it('updatedAt has to match the preview\'s timestamp', () => {
        const msg = message('bob');
        return assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', msg, { lastMessage: previewOf('m3', msg), updatedAt: minutesAgo(60) }));
    });

    it('empty messages are rejected', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', ''))));

    it('messages are capped at 1000 characters', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'x'.repeat(1001)))));

    it('createdAt cannot be a client-chosen date in the future (it would stretch the edit window)', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'from the future', { createdAt: minutesAgo(-60) }))));

    // The case from audit section 9.9: a message dated years back would land in the middle of the chat's history, as if it had been said back then.
    it('createdAt cannot be a client-chosen date in the past', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'from 2020', { createdAt: minutesAgo(60 * 24 * 365 * 6) }))));

    it('createdAt cannot be a string', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'hi', { createdAt: '2026-9-9T9:9:9' }))));

    it('the preview alone cannot be future-dated either (it would jump to the top of the chat list)', () => {
        const msg = message('bob', 'hi', { createdAt: minutesAgo(-60) });
        return assertFails(updateDoc(doc(as('bob'), 'chats/alice_bob'), { lastMessage: previewOf('m3', msg), updatedAt: msg.createdAt }));
    });

    it('a participant cannot bypass message limits with a preview alone', () => {
        const msg = message('bob');
        return assertFails(updateDoc(doc(as('bob'), 'chats/alice_bob'), { lastMessage: previewOf('m3', msg), updatedAt: msg.createdAt }));
    });
});

describe('replies', () => {
    beforeEach(() => seedChat());

    it('can reply to a message in the same chat', () =>
        assertSucceeds(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'agreed', { replyTo: { messageId: 'm2', senderId: 'alice' } }))));

    it('cannot reply to a message that doesn\'t exist', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'agreed', { replyTo: { messageId: 'nope', senderId: 'alice' } }))));

    it('the reply has to name the original\'s real sender', () =>
        assertFails(nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob', 'agreed', { replyTo: { messageId: 'm2', senderId: 'bob' } }))));
});

describe('editing messages', () => {
    // Mirrors chatService.editMessage. m2 is the latest message, so the preview moves with it.
    const editLatest = (db: Firestore, text: string, previewText = text) => {
        const editedAt = now();
        const batch = writeBatch(db);
        batch.update(doc(db, 'chats/alice_bob/messages/m2'), { text, editedAt });
        batch.update(doc(db, 'chats/alice_bob'), { 'lastMessage.text': previewText, 'lastMessage.editedAt': editedAt });
        return batch.commit();
    };

    it('editedAt has to be the server\'s time', async () => {
        await seedChat(5);
        const db = as('alice');
        const batch = writeBatch(db);
        batch.update(doc(db, 'chats/alice_bob/messages/m2'), { text: 'hi (edited)', editedAt: minutesAgo(-60) });
        batch.update(doc(db, 'chats/alice_bob'), { 'lastMessage.text': 'hi (edited)', 'lastMessage.editedAt': minutesAgo(-60) });
        await assertFails(batch.commit());
    });

    it('the sender can edit their latest message within 15 minutes (message + preview batch)', async () => {
        await seedChat(5);
        await assertSucceeds(editLatest(as('alice'), 'hi! (edited)'));
    });

    it('cannot edit after 15 minutes', async () => {
        await seedChat(20);
        await assertFails(editLatest(as('alice'), 'too late'));
    });

    it('cannot edit the latest message without updating the preview', async () => {
        await seedChat(5);
        await assertFails(updateDoc(doc(as('alice'), 'chats/alice_bob/messages/m2'), { text: 'sneaky', editedAt: now() }));
    });

    it('the preview has to get the same new text', async () => {
        await seedChat(5);
        await assertFails(editLatest(as('alice'), 'real text', 'different preview'));
    });

    it('cannot edit someone else\'s message', async () => {
        await seedChat(5);
        await assertFails(updateDoc(doc(as('alice'), 'chats/alice_bob/messages/m1'), { text: 'changed', editedAt: now() }));
    });

    it('an edit can only change the text (not who sent it or when)', async () => {
        await seedChat(5);
        const db = as('alice');
        const editedAt = now();
        const batch = writeBatch(db);
        batch.update(doc(db, 'chats/alice_bob/messages/m2'), { text: 'hi', editedAt, createdAt: now() });
        batch.update(doc(db, 'chats/alice_bob'), { 'lastMessage.text': 'hi', 'lastMessage.editedAt': editedAt });
        await assertFails(batch.commit());
    });

    // An older message isn't in the preview, so editing it is just the one write. Seeded fresh so it's inside the window.
    it('editing an older message doesn\'t need the preview', async () => {
        await seedChat();
        await seed(db => setDoc(doc(db, 'chats/alice_bob/messages/m0'), message('alice', 'older', { createdAt: minutesAgo(3) })));
        await assertSucceeds(updateDoc(doc(as('alice'), 'chats/alice_bob/messages/m0'), { text: 'older (edited)', editedAt: now() }));
    });
});

describe('unsending messages', () => {
    beforeEach(() => seedChat(60));

    // Mirrors chatService.unsendMessage. m2 is the latest message, so the preview is emptied and marked unsent with it.
    const unsendLatest = (db: Firestore, preview: DocumentData = { 'lastMessage.text': '', 'lastMessage.unsent': true }) => {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'chats/alice_bob/messages/m2'));
        batch.update(doc(db, 'chats/alice_bob'), preview);
        return batch.commit();
    };

    it('the sender can unsend their latest message at any time (message + preview batch)', () =>
        assertSucceeds(unsendLatest(as('alice'))));

    // chatService.unsendMessage also removes the preview's editedAt (with deleteField), since an unsent preview can't carry one.
    it('unsending a latest message that was edited removes editedAt from the preview too', async () => {
        await seed(db => updateDoc(doc(db, 'chats/alice_bob'), { 'lastMessage.editedAt': minutesAgo(30) }));
        await assertSucceeds(unsendLatest(as('alice'), { 'lastMessage.text': '', 'lastMessage.unsent': true, 'lastMessage.editedAt': deleteField() }));
    });

    it('an unsent preview cannot keep its editedAt', async () => {
        await seed(db => updateDoc(doc(db, 'chats/alice_bob'), { 'lastMessage.editedAt': minutesAgo(30) }));
        await assertFails(unsendLatest(as('alice')));
    });

    it('cannot unsend the latest message without clearing the preview', () =>
        assertFails(deleteDoc(doc(as('alice'), 'chats/alice_bob/messages/m2'))));

    it('the preview\'s text has to be emptied', () =>
        assertFails(unsendLatest(as('alice'), { 'lastMessage.unsent': true })));

    it('cannot unsend someone else\'s message', () =>
        assertFails(deleteDoc(doc(as('alice'), 'chats/alice_bob/messages/m1'))));

    it('the preview cannot be marked unsent while the message still exists', () =>
        assertFails(updateDoc(doc(as('alice'), 'chats/alice_bob'), { 'lastMessage.text': '', 'lastMessage.unsent': true })));

    it('the other participant cannot touch your preview', () =>
        assertFails(updateDoc(doc(as('bob'), 'chats/alice_bob'), { 'lastMessage.text': '', 'lastMessage.unsent': true })));

    it('unsending an older message doesn\'t need the preview', async () => {
        await seed(db => setDoc(doc(db, 'chats/alice_bob/messages/m0'), message('alice', 'older', { createdAt: minutesAgo(90) })));
        await assertSucceeds(deleteDoc(doc(as('alice'), 'chats/alice_bob/messages/m0')));
    });
});

describe('reading', () => {
    beforeEach(() => seedChat());

    it('participants can read the chat and its messages', async () => {
        await assertSucceeds(getDoc(doc(as('bob'), 'chats/alice_bob')));
        await assertSucceeds(getDocs(collection(as('bob'), 'chats', 'alice_bob', 'messages')));
    });

    it('non-participants cannot read the chat or its messages', async () => {
        await assertFails(getDoc(doc(as('carol'), 'chats/alice_bob')));
        await assertFails(getDocs(collection(as('carol'), 'chats', 'alice_bob', 'messages')));
    });

    // chatService.sendMessage checks whether the chat exists before the first message, so a participant has to be able to read one that isn't there yet.
    it('a participant can check for a chat that doesn\'t exist yet', () =>
        assertSucceeds(getDoc(doc(as('alice'), 'chats/alice_carol'))));

    it('the chat list query (participantIds array-contains me) succeeds', () =>
        assertSucceeds(getDocs(query(collection(as('bob'), 'chats'), where('participantIds', 'array-contains', 'bob')))));

    it('listing every chat without that filter is denied', () =>
        assertFails(getDocs(collection(as('bob'), 'chats'))));
});

describe('read state and deleting', () => {
    beforeEach(() => seedChat());

    it('a participant can mark the chat read for themselves', () =>
        assertSucceeds(updateDoc(doc(as('bob'), 'chats/alice_bob'), { 'lastRead.bob': now() })));

    it('the read time has to be the server\'s time', () =>
        assertFails(updateDoc(doc(as('bob'), 'chats/alice_bob'), { 'lastRead.bob': minutesAgo(-60 * 24 * 365) })));

    it('cannot mark it read on the other participant\'s behalf', () =>
        assertFails(updateDoc(doc(as('bob'), 'chats/alice_bob'), { 'lastRead.alice': now() })));

    it('a non-participant cannot add themselves to lastRead', () =>
        assertFails(updateDoc(doc(as('carol'), 'chats/alice_bob'), { 'lastRead.carol': now() })));

    it('chats cannot be deleted yet', () =>
        assertFails(deleteDoc(doc(as('alice'), 'chats/alice_bob'))));
});

describe('message permissions', () => {
    const first = () => firstMessageBatch(as('bob'), 'alice_bob', 'bob', ['alice', 'bob']);
    const next = () => nextMessageBatch(as('bob'), 'alice_bob', 'm3', message('bob'));

    it('requires verification for new and existing chats', async () => {
        const db = unverified('bob');
        await assertFails(firstMessageBatch(db, 'alice_bob', 'bob', ['alice', 'bob']));
        await seedChat();
        await assertSucceeds(getDoc(doc(db, 'chats/alice_bob/messages/m1')));
        await assertFails(nextMessageBatch(db, 'alice_bob', 'm3', message('bob')));
    });

    it.each(['nobody', 'following', 'blocked'])('respects %s for new and existing chats', async choice => {
        const db = as('alice');
        if (choice === 'blocked') {
            await setDoc(doc(db, 'users/alice/blocked/bob'), { uid: 'bob', createdAt: now() });
        } else {
            await setDoc(doc(db, 'users/alice/private/settings'), { whoCanMessage: choice });
        }

        await assertFails(first());
        await seedChat();
        await assertFails(next());
        await assertSucceeds(nextMessageBatch(db, 'alice_bob', 'm4', message('alice')));
    });

    it('following checks the recipient’s following list', async () => {
        await setDoc(doc(as('alice'), 'users/alice/private/settings'), { whoCanMessage: 'following' });
        await seed(db => setDoc(doc(db, 'users/alice/following/bob'), { uid: 'bob', createdAt: now() }));
        await assertSucceeds(first());
    });

    it('everyone allows messages, with one second between sends', async () => {
        await setDoc(doc(as('alice'), 'users/alice/private/settings'), { whoCanMessage: 'everyone' });
        await assertSucceeds(first());
        await assertFails(next());
        await seed(db => updateDoc(doc(db, 'users/bob/private/limits'), { lastMessageAt: minutesAgo(1) }));
        await assertSucceeds(next());
    });
});

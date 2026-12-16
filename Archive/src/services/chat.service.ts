import { commitWithLimit } from './limits.service';
// This will include all Firebase functionality necessary for one-to-one chats: the chat list, the messages in a chat, sending, and read state.
// Unlike posts and profiles there's no cache here. Chats use onSnapshot listeners, which push every change (from either person) as it happens, so the listener itself is the source of truth.
// NOTE: onSnapshot returns an unsubscribe function. Whatever component starts a listener has to call it in its useEffect cleanup, otherwise the listener keeps running (and billing reads) after the component is gone.
import { collection, doc, getDoc, onSnapshot, query, where, orderBy, limitToLast, writeBatch, updateDoc, serverTimestamp, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { docData } from '../utils/timestamps';
import type { Chat, Message, MessageReply } from '../types';

// How many of the most recent messages a chat loads. Older ones need pagination (see planning/brainstorming.txt).
const MESSAGE_LIMIT = 50;

// How long after sending a message its sender can still edit it. The rules enforce the same window, this is just so the UI can hide the Edit option once it's passed.
export const EDIT_WINDOW_MS = 15 * 60 * 1000;

export const chatService = {
    // Builds the chat ID for two users: their UIDs sorted and joined with an underscore. Sorting is what makes it the same ID no matter who opens the chat first.
    getChatId(uidA: string, uidB: string): string {
        return [uidA, uidB].sort().join('_');
    },

    // Listens to every chat the user is in and calls onChange with the full list (most recent activity first) whenever any of them changes.
    // The list is sorted here rather than with orderBy in the query, since array-contains + orderBy on another field would need a composite index (same approach as getPostsByUser).
    subscribeToChats(myUid: string, onChange: (chats: Chat[]) => void, onError: (error: Error) => void): () => void {
        const q = query(collection(db, "chats"), where("participantIds", "array-contains", myUid));

        return onSnapshot(q, (snapshot) => {
            // A newly created chat is ready for the list once its first preview arrives.
            const chats = snapshot.docs.filter(doc => doc.get("lastMessage")).map(doc => ({ id: doc.id, ...docData(doc) } as Chat));

            // ISO strings sort correctly as plain strings, so localeCompare is enough to order them by time.
            chats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            onChange(chats);
        }, onError);
    },

    // Listens to the latest messages in a chat (oldest first, so they render top to bottom) and calls onChange whenever one is added.
    // It's fine to listen to a chat that doesn't exist yet (nobody has sent a message): the rules only check the chat ID, so this just returns an empty list until the first message arrives.
    subscribeToMessages(chatId: string, onChange: (messages: Message[]) => void, onError: (error: Error) => void): () => void {
        const q = query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "asc"), limitToLast(MESSAGE_LIMIT));

        return onSnapshot(q, (snapshot) => {
            onChange(snapshot.docs.map(doc => ({ id: doc.id, ...docData(doc) } as Message)));
        }, onError);
    },

    // Fetches a single message, used to show the quote above a reply when the original is older than the messages loaded by subscribeToMessages. Returns null if it no longer exists (unsent).
    async getMessage(chatId: string, messageId: string): Promise<Message | null> {
        const messageDoc = await getDoc(doc(db, "chats", chatId, "messages", messageId));
        return messageDoc.exists() ? ({ id: messageDoc.id, ...docData(messageDoc) } as Message) : null;
    },

    // Create the chat with its first message. Triggers keep the preview in sync.
    async sendMessage(myUid: string, otherUid: string, text: string, replyTo?: MessageReply): Promise<void> {
        const chatId = this.getChatId(myUid, otherUid);
        const chatRef = doc(db, "chats", chatId);
        const messageRef = doc(collection(chatRef, "messages"));

        // The trigger copies this timestamp to the preview after the batch commits.
        const createdAt = serverTimestamp();
        const message = { senderId: myUid, text, createdAt, ...(replyTo && { replyTo }) };

        // Asking the server whether the chat exists yet, since creating and updating it are different writes (and different rules).
        // If both people send their very first message at the same moment, the second batch fails (the create turns into an update the rules don't allow), and simply sending again works.
        const chatDoc = await getDoc(chatRef);
        const batch = writeBatch(db);

        // The first message ID lets the rules verify that the same batch starts the conversation.
        if (!chatDoc.exists()) {
            batch.set(chatRef, {
                participantIds: [myUid, otherUid].sort(),
                createdAt,
                firstMessageId: messageRef.id,
                lastRead: { [myUid]: createdAt } // The sender has obviously seen their own first message. Only their own key is allowed (the other person's read state is theirs to set).
            });
        }

        // Pairing the message with its cooldown. The trigger writes the chat preview separately.
        batch.set(messageRef, message);
        await commitWithLimit(batch, myUid, 'lastMessageAt', messageRef.path);
    },

    // Edits one of your own messages (the rules only allow this within 15 minutes of sending, see EDIT_WINDOW_MS).
    async editMessage(chat: Chat, messageId: string, text: string): Promise<void> {
        await updateDoc(doc(db, "chats", chat.id, "messages", messageId), { text, editedAt: serverTimestamp() });
    },

    // Deleting the message triggers a preview update if it was the latest one.
    async unsendMessage(chat: Chat, messageId: string): Promise<void> {
        await deleteDoc(doc(db, "chats", chat.id, "messages", messageId));
    },

    // Marks a chat as read for myUid by setting only their own key in lastRead to the server's time. The "lastRead.uid" dot path updates that one key without touching the other participant's, which the rules check.
    // Since every message's createdAt is also the server's time, "now" is always at or after the latest message, so the chat ends up counted as read.
    async markRead(chatId: string, myUid: string): Promise<void> {
        await updateDoc(doc(db, "chats", chatId), { [`lastRead.${myUid}`]: serverTimestamp() });
    }
};

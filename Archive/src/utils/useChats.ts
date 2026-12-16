import { useOutletContext } from 'react-router-dom';
import type { Chat } from '../types';

// ProtectedRoutes keeps one chat subscription alive across all signed-in pages.
export interface ChatState {
    chats: Chat[];
    chatsLoading: boolean;
    chatsError: boolean;
}

export const useChats = () => useOutletContext<ChatState>();

// The bell and the chat list use the same read receipt. Unsent messages leave no alert.
export const isUnread = ({ lastMessage, lastRead }: Chat, uid: string) =>
    !lastMessage.unsent && lastMessage.senderId !== uid && (lastRead[uid] ?? '') < lastMessage.createdAt;

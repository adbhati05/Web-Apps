import { useOutletContext } from 'react-router-dom';
import type { Chat } from '../types';

// ProtectedRoutes keeps one chat subscription alive across all signed-in pages.
export interface ChatState {
    chats: Chat[];
    chatsLoading: boolean;
    chatsError: boolean;
}

export const useChats = () => useOutletContext<ChatState>();

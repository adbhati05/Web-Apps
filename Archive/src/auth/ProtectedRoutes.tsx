import { Navigate, Outlet } from 'react-router-dom';
import { useUserAuth } from './UserAuthContext';
import Loading from '../pages/Loading';
import { useEffect, useState } from 'react';
import { chatService } from '../services/chat.service';
import type { ChatState } from '../utils/useChats';
import { logError } from '../utils/logger';

// Sharing the chat list with the sidebar avoids a second listener on the Chat page.
const SignedInPages = ({ uid }: { uid: string }) => {
    const [state, setState] = useState<ChatState>({ chats: [], chatsLoading: true, chatsError: false });

    useEffect(() => {
        return chatService.subscribeToChats(uid, chats => {
            setState({ chats, chatsLoading: false, chatsError: false });
        }, error => {
            logError("Failed to load chats:", error);
            setState({ chats: [], chatsLoading: false, chatsError: true });
        });
    }, [uid]);

    return <Outlet context={state} />;
};

const ProtectedRoutes = () => {
    // Leveraging the useUserAuth hook to get the current state from the auth context.
    const { status, userInfo } = useUserAuth();

    switch (status) {
        // This executes when Firebase hasn't reported who's signed in yet, or if the profile is still loading.
        case 'loading':
            return <Loading />;
        
        // This executes when the user is signed in and their profile is loaded: the only case where pages should render.
        case 'ready':
            // Remounting on account changes clears the previous user's notifications.
            return userInfo ? <SignedInPages key={userInfo.uid} uid={userInfo.uid} /> : <Loading />;
        
        // This executes when the user is signed in, but the profile couldn't be loaded (context already logs the cause so no need to log it here).
        // Throwing an error during render hands it to the route's errorElement, so the "Something went wrong" page will show with the message below.
        case 'error':
            throw new Error("Couldn't load your profile.");
        
        // This executes when the user is signed in, but there's no profile doc present (sign-up failed partway see audit item C-02).
        // For now, this is treated as an error, but ideally an optional CompleteProfile page should be rendered here.
        case 'noProfile':
            throw new Error("Your account has no profile.");
        
        // This executes when the user is signed out: the only case where the user should be redirected to the login page.
        case 'signedOut':
            return <Navigate to='/login' replace />;
    }
};

export default ProtectedRoutes;
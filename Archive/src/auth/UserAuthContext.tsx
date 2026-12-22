import { createContext, useState, useEffect, useContext, useRef } from "react";
import type { User } from 'firebase/auth';
import { onAuthStateChanged } from "firebase/auth";
import { useAlert } from '../alerts/AlertContext';
import { auth } from '../firebase';
import type { UserInfo } from '../types';
import { authService } from '../services/auth.service';
import { suggestionService } from '../services/suggestion.service';
import { profileService } from '../services/profile.service';
import { logError } from '../utils/logger';

const accountLink = { href: '/settings/account-info', label: 'Account info' };

interface UserAuthProviderProps {
    children: React.ReactNode;
};

// Setting up an the interface holding the auth context data (so far it's just the necessary functions, user, and user info | most likely will be expanded in the future).
interface AuthContextData {
    emailVerified: boolean;
    requireVerification: (action: string) => boolean;
    user: User | null;          // Current authenticated user or null if not logged in.
    userInfo: UserInfo | null;  // Current user's info or null if don't exist.
    status: AuthContextState;   // Current auth state (loading, signedOut, ready, noProfile, error).
    signUp: (                   // Rest of the data here are function signatures for auth process.
        email: string,
        password: string,
        displayName: string,
        username: string
    ) => Promise<void>;
    signIn: (
        email: string,
        password: string
    ) => Promise<void>;
    signOut: () => Promise<void>;
    deleteAccount: (currentPassword: string) => Promise<void>; // Goes through the context (not straight to authService) so the listener knows the user doc is about to disappear on purpose.
};

// Setting up possible states for the auth context data, which will be used to prevent a sign-up race condition where new accounts start with null userInfo.
// 'loading': Firebase hasn't determined who's signed in yet, or the profile is still loading. 'signedOut': no user is signed in. 'ready': the user is signed in and their profile (userInfo) is loaded.
// 'noProfile': the user is signed in but their profile isn't found. 'error': the profile couldn't be loaded.
export type AuthContextState = 'loading' | 'signedOut' | 'ready' | 'noProfile' | 'error';

// Initializing UserAuthContext with undefined as it will be populated later.
const UserAuthContext = createContext<AuthContextData | undefined>(undefined);

// This is a Provider component that wraps the entire app to provide authentication context to all child components via the children prop.
export const UserAuthProvider = ({children}: UserAuthProviderProps) => {
    const { showAlert } = useAlert();
    const [emailVerified, setEmailVerified] = useState(false);
    const [user, setUser] = useState<User | null>(null);
    const [userInfo, setUserInfo] = useState<UserInfo | null>(null);
    const [status, setStatus] = useState<AuthContextState>('loading'); // Initializing with 'loading' state since upon render, Firebase hasn't yet reported whether anyone is signed in.

    // Deleting the profile precedes signing out, so briefly ignore that missing document.
    const deletingAccount = useRef(false);

    // If deletion fails after the profile disappears, show the missing profile state.
    const skippedMissingDoc = useRef(false);

    // useEffect hook to set up authentication state listener leveraging onAuthStateChanged from Firebase. Depending on the current user state reported by Firebase, status will be updated accordingly
    useEffect(() => {
        // Setting up listener on the signed-in user's doc. It's replaced every time the signed-in user changes, so it lives here where both the auth callback and cleanup can access it.
        let unsubscribeUserDoc: (() => void) | null = null;

        const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
            // Whoever was signed in previously, their listener is no longer needed.
            unsubscribeUserDoc?.();
            unsubscribeUserDoc = null;
            suggestionService.clearCache();

            setUser(currentUser);
            setEmailVerified(currentUser?.emailVerified ?? false);

            // If no user is signed in, userInfo and status is set accordingly.
            // The profile cache is cleared too, so another account signing in on this tab starts fresh (this also covers account deletion, which signs the user out).
            if (!currentUser) {
                profileService.clearCache();
                setUserInfo(null);
                setStatus('signedOut');
                return;
            }

            setStatus('loading');

            // Subscribing to the signed-in user's doc to get their profile info.
            unsubscribeUserDoc = profileService.subscribeToUserInfo(currentUser.uid, 
                (info) => {
                    if (!info && deletingAccount.current) {
                        skippedMissingDoc.current = true;
                        return;
                    }
                    skippedMissingDoc.current = false;

                    // Otherwise setting status conditionally based on whether the doc exists or not and setting userInfo to the doc's data.
                    setUserInfo(info);
                    setStatus(info ? 'ready' : 'noProfile');
                },
                (error) => {
                    // On sign-out (or right after account deletion), Firestore can reject the listener for losing access before onAuthStateChanged has unsubscribed it. Nobody's signed in by then, so it's not a real error.
                    if (!auth.currentUser) return;

                    // Setting state and userInfo to null when an error occurs while fetching the signed-in user's doc.
                    logError("Failed to load user profile", error);
                    setUserInfo(null);
                    setStatus('error');
                }
            );
        });

        return () => {
            unsubscribeAuth();
            unsubscribeUserDoc?.();
        };
    }, []);
           
    // Verification often happens in another tab. Refresh the token the rules see before enabling writes.
    useEffect(() => {
        if (!user) return;

        const refreshVerification = async () => {
            try {
                await user.reload();
                await user.getIdToken(true);
                if (user === auth.currentUser) setEmailVerified(user.emailVerified);
            } catch (error) {
                logError("Couldn't refresh email verification", error);
            }
        };

        window.addEventListener('focus', refreshVerification);
        return () => window.removeEventListener('focus', refreshVerification);
    }, [user]);

    // Signing in after profile creation lets the verification request use the new account's UID.
    const signUp = async (
        email: string,
        password: string,
        displayName: string,
        username: string
    ) => {
        await authService.signUp(email, password, displayName, username);

        // The account exists even if the verification email cannot be queued.
        try {
            await authService.resendVerification();
            showAlert('info', "Check your inbox to verify your email.");
        } catch (error) {
            logError("Couldn't send verification email", error);
            showAlert('warning', "Couldn't send your verification email.", accountLink);
        }
    };

    const signIn = async (
        email: string,
        password: string
    ) => {
        await authService.signIn(email, password);
    };

    const signOut = async () => {
        await authService.signOut();
    }

    const deleteAccount = async (currentPassword: string) => {
        deletingAccount.current = true;
        skippedMissingDoc.current = false;

        try {
            await authService.deleteAccount(currentPassword);
        } catch (error) {
            // A wrong password fails before anything is deleted, so nothing changes. But if the doc was deleted and the Auth account wasn't, the user is now signed in without a profile.
            if (auth.currentUser && skippedMissingDoc.current) {
                setUserInfo(null);
                setStatus('noProfile');
            }
            throw error; // AccountInfoForm still shows its inline error.
        } finally {
            deletingAccount.current = false;
        }
    };

    // Check before an optimistic change so unverified users can still browse and remove content.
    const requireVerification = (action: string) => {
        if (!emailVerified) showAlert('warning', `Verify your email to ${action}.`, accountLink);
        return emailVerified;
    };

    // This value object will be provided to all consuming components. It contains the current user state and all authentication functions.
    const value: AuthContextData = {
        user,
        emailVerified,
        requireVerification,
        userInfo,
        status,
        signUp,
        signIn,
        signOut,
        deleteAccount
    };

    // Returning the Provider component with the value prop and ensuring children components will have access to the authentication context.
    return(
        <UserAuthContext.Provider value={value}>
            {children}
        </UserAuthContext.Provider>
    );
};

// Custom hook to easily access the authentication context for convenience.
export const useUserAuth = (): AuthContextData => {
    // Making sure to throw an error if context is undefined, which will happen if useUserAuth is called outside of UserAuthProvider.
    const context = useContext(UserAuthContext);
    if (!context) throw new Error("useUserAuth must be used within a UserAuthProvider");
    return context;
}

// For pages and components inside ProtectedRoutes. ProtectedRoutes only renders them once status is 'ready', so the profile is always loaded there, and this hook gives it back as UserInfo (never null).
// That way they don't need their own "userInfo is null" checks. Calling it anywhere else (the login page, for instance) throws, since there's no guarantee there.
export const useSignedInUser = (): UserInfo => {
    const { userInfo } = useUserAuth();
    if (!userInfo) throw new Error("useSignedInUser was called outside ProtectedRoutes, where the profile isn't guaranteed to be loaded.");
    return userInfo;
};

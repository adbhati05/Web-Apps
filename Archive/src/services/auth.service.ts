import { logError } from '../utils/logger';
import { ActionCodeOperation, checkActionCode, applyActionCode } from 'firebase/auth';
import { signInWithEmailAndPassword, signOut, verifyPasswordResetCode, confirmPasswordReset, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { doc, getDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { auth, db, functions } from '../firebase';
import { docData } from '../utils/timestamps';
import { notificationService } from './notification.service';
import type { UserInfo } from '../types';

export type EmailOperation = 'verifyEmail' | 'verifyAndChangeEmail';

// Remember attempts across modal openings in this tab, including addresses without accounts.
// The backend enforces its own cooldown without exposing anyone else's reset requests.
const resetRequests = new Map<string, number>();

export const authService = {
    // This is just a simple function that retrieves the current user's info (AKA that user's document).
    async getUserInfo(uid: string): Promise<UserInfo | null> {
        const userDoc = await getDoc(doc(db, "users", uid));
        return userDoc.exists() ? ({ uid: userDoc.id, ...docData(userDoc) } as UserInfo) : null;
    },

    // The callable reserves the username and creates the profile before the Auth listener starts.
    async signUp(email: string, password: string, displayName: string, username: string): Promise<void> {
        await httpsCallable(functions, 'signUp')({ email, password, displayName, username });

        // Creating a user on the server leaves the browser signed out until this step.
        await signInWithEmailAndPassword(auth, email, password);
    },

    // The callable looks up the verification address using the signed-in account.
    async resendVerification(): Promise<void> {
        await httpsCallable(functions, 'requestVerification')();
    },

    // This function handles user sign-in. The profile itself isn't read here: the auth context's listener on the user doc loads it, and its status ('noProfile') covers an account without one.
    // (Reading it here too used to throw for a missing profile after the user was already signed in, so the login form showed an error for an account the app considered signed in.)
    async signIn(
        email: string,
        password: string
    ): Promise<void> {
        await signInWithEmailAndPassword(auth, email, password);
    },

    // The response is the same whether or not the address has an account.
    async resetPassword(email: string): Promise<number> {
        const address = email.trim().toLowerCase();
        const remaining = (resetRequests.get(address) ?? 0) - Date.now();
        if (remaining > 0) return Math.ceil(remaining / 1000);

        // Count from the click, including time spent waiting for the response.
        const expiresAt = Date.now() + 60000;
        resetRequests.set(address, expiresAt);
        try {
            await httpsCallable(functions, 'requestPasswordReset')({ email: address });
        } catch (error) {
            if (resetRequests.get(address) === expiresAt) resetRequests.delete(address);
            throw error;
        }

        // A delayed timer shouldn't clear a newer request for the same address.
        window.setTimeout(() => {
            if (resetRequests.get(address) === expiresAt) resetRequests.delete(address);
        }, Math.max(0, expiresAt - Date.now()));
        return 0;
    },

    // Matching the actual Firebase operation prevents a changed URL from relabeling an action.
    async checkEmailAction(code: string, operation: EmailOperation): Promise<string> {
        const result = await checkActionCode(auth, code);
        const expected = operation === 'verifyEmail'
            ? ActionCodeOperation.VERIFY_EMAIL
            : ActionCodeOperation.VERIFY_AND_CHANGE_EMAIL;

        return result.operation === expected ? result.data.email ?? '' : '';
    },

    async confirmEmailAction(code: string): Promise<void> {
        await applyActionCode(auth, code);

        // A failed receipt must never prompt the user to apply an already-consumed link again.
        try {
            await httpsCallable(functions, 'sendVerificationReceipt')({ code });
        } catch {
            logError("Couldn't request the verification receipt.", "Email already verified.");
        }

        // Refresh the token used by Firestore rules when this browser is still signed in.
        const user = auth.currentUser;
        if (user) {
            try {
                await user.reload();
                await user.getIdToken(true);
            } catch {
                // A changed address may require signing in again.
            }
        }
    },

    // Checks the code from a reset link (the oobCode in its URL) and returns the email it's for. Throws if the link has expired or was already used.
    // This doesn't use up the code, so the reset page can check it as soon as it opens and only spend it once the new password is submitted.
    async verifyResetCode(code: string): Promise<string> {
        return await verifyPasswordResetCode(auth, code);
    },

    // Sets the new password for the account the reset code belongs to. This is what uses up the code, so the same link can't be used twice.
    async confirmReset(code: string, newPassword: string): Promise<void> {
        await confirmPasswordReset(auth, code, newPassword);
    },

    // Removing this browser's push registration while the user can still update their tokens.
    async signOut(): Promise<void> {
        if (auth.currentUser) await notificationService.disconnect(auth.currentUser.uid);
        await signOut(auth);
    },

    // Confirming the current password refreshes the sign-in time checked by sensitive callables.
    async reauthenticate(currentPassword: string): Promise<void> {
        const user = auth.currentUser;
        if (!user || !user.email) throw new Error("No signed-in user.");

        const credential = EmailAuthProvider.credential(user.email, currentPassword);
        await reauthenticateWithCredential(user, credential);
    },

    // The new address takes effect only after the recipient opens the verification link.
    async changeEmail(newEmail: string, currentPassword: string): Promise<void> {
        await this.reauthenticate(currentPassword);
        await httpsCallable(functions, 'requestEmailChange')({ email: newEmail });
    },

    // The server updates the password before queuing the security notice.
    async changePassword(currentPassword: string, newPassword: string): Promise<void> {
        await this.reauthenticate(currentPassword);
        await httpsCallable(functions, 'changePassword')({ password: newPassword });
    },

    // This function renames a user. Usernames live in two places (the user doc and its claim doc in "usernames"), so all three writes go in one atomic batch:
    // claim the new name, give up the old one, and point the user doc at the new one. The security rules (users update case #4) only accept the username change as part of this exact batch.
    // onUsernameChanged refreshes the stored author names on posts and comments.
    async changeUsername(uid: string, oldUsername: string, newUsername: string): Promise<void> {
        const username = newUsername.toLowerCase();

        if (await this.checkUsernameExists(username)) {
            throw new Error("That username is already taken.");
        }

        const batch = writeBatch(db);
        batch.set(doc(db, "usernames", username), {
            uid,
            username,
            createdAt: serverTimestamp()
        });
        batch.delete(doc(db, "usernames", oldUsername));
        batch.update(doc(db, "users", uid), { username });
        await batch.commit();
    },

    // The callable takes the UID from the authenticated session.
    async deleteAccount(currentPassword: string): Promise<void> {
        await this.reauthenticate(currentPassword);
        const uid = auth.currentUser!.uid;

        // Matching the callable's nine-minute timeout for accounts with large collections.
        await httpsCallable(functions, 'deleteAccount', { timeout: 540000 })();

        // Clearing the local preference after the server removes the account's tokens.
        notificationService.forget(uid);
        await signOut(auth);
    },

    // As its name suggests, this function returns a boolean indicating a username's existence in the "usernames" collection.
    async checkUsernameExists(username: string): Promise<boolean> {
        const usernameDoc = await getDoc(doc(db, "usernames", username.toLowerCase()));
        return usernameDoc.exists();
    }
};
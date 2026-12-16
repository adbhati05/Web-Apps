import { initializeApp } from "firebase-admin/app";
import { setGlobalOptions } from "firebase-functions";

// Initializing the Firebase Admin SDK for all Cloud Functions.
initializeApp();

// Setting the maximum number of instances each function can run simultaneously.
setGlobalOptions({ maxInstances: 10 });

// Exporting the Firestore triggers for posts, messages, profiles and email delivery.
export { onPostDeleted, onCommentCreated, onCommentDeleted } from "./posts";
export { onMessageCreated, onMessageUpdated, onMessageDeleted } from "./chats";
export { onUsernameChanged } from "./users";
export { onEmailCreated } from "./delivery";

// Exporting the account and email actions called directly by the frontend.
export { signUp, deleteAccount } from "./account";
export { sendVerificationReceipt, requestVerification, requestPasswordReset, requestEmailChange, changePassword } from "./emails";

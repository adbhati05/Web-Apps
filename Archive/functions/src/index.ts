import { initializeApp } from "firebase-admin/app";
import { setGlobalOptions } from "firebase-functions";

// Initializing the Firebase Admin SDK for all Cloud Functions.
initializeApp();

// Setting the maximum number of instances each function can run simultaneously.
setGlobalOptions({ maxInstances: 10 });

// Exporting the Firestore triggers for posts, messages, profiles and email delivery.
export { onPostDeleted, onCommentCreated, onCommentDeleted, onReplyCreated, onReplyDeleted } from "./posts";
export { onMessageCreated, onMessageUpdated, onMessageDeleted } from "./chats";
export { onUsernameChanged } from "./users";
export { onEmailCreated } from "./delivery";

// Exporting the account and email actions called directly by the frontend.
export { signUp, deleteAccount } from "./account";
export { sendVerificationReceipt, requestVerification, requestPasswordReset, requestEmailChange, changePassword } from "./emails";

// Social activity and removal of alerts between blocked accounts.
export {
    onPostLikeActivity, onCommentLikeActivity, onReplyLikeActivity,
    onCommentActivity, onReplyActivity, onFollowActivity, onActivityBlocked
} from "./notifications";

// Private search indexes and the signed-in lookup shared by Search and the follow lists.
export { onAccountSearchWritten, onPostSearchWritten, searchArchive } from "./search";

import { initializeApp } from "firebase-admin/app";
import { setGlobalOptions } from "firebase-functions";

// Initializing the Firebase Admin SDK for all Cloud Functions.
initializeApp();

// Setting the maximum number of instances each function can run simultaneously.
setGlobalOptions({ maxInstances: 10 });

// Exporting Cloud Functions responsible for posts.
export { onPostDeleted } from "./posts";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { logError } from "./utils/logger";
import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore"; // This will allow me to use a Firebase database.
import { getFunctions } from "firebase/functions";
import { getAuth } from "firebase/auth"; // This will allow me to set up user-auth for the site (including hashing).
import { getStorage } from "firebase/storage"; // This will allow me to have storage for whenever a user makes a post, etc).

// Initializing the Firebase configuration object with all the details from the project overview.
const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

// Initializing Firebase by passing in the const above into initializeApp.
const app = initializeApp(firebaseConfig);

// Start App Check before any service makes a request. Local builds use a registered debug token.
// Without VITE_APPCHECK_DEBUG_TOKEN, every Chrome profile makes up its own token and Search rejects the unregistered ones.
const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
if (siteKey) {
    if (import.meta.env.DEV) Object.assign(self, { FIREBASE_APPCHECK_DEBUG_TOKEN: import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true });

    initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(siteKey),
        isTokenAutoRefreshEnabled: true
    });
} else {
    logError("App Check is disabled.", "Missing VITE_RECAPTCHA_SITE_KEY");
}

// Sharing the same Firebase app across Auth, callable Functions, Firestore and Storage.
export const db = getFirestore(app);
export const functions = getFunctions(app);
export const auth = getAuth(app);
export const storage = getStorage(app);

export default app;
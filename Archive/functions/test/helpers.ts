import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

// Explicitly connecting the Admin SDK to local Firebase emulators.
process.env.FIRESTORE_EMULATOR_HOST ??= "127.0.0.1:8080";
process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= "127.0.0.1:9199";
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= "127.0.0.1:9099";

// Only accept local emulator overrides when running on alternate ports.
for (const host of [process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_STORAGE_EMULATOR_HOST, process.env.FIREBASE_AUTH_EMULATOR_HOST]) {
    if (!/^127[.]0[.]0[.]1:[0-9]+$/.test(host)) throw new Error("Expected a local emulator.");
}

// Initializing a Firebase Admin app for the local testing environment.
const app = initializeApp({
    projectId: "demo-archive",
    storageBucket: "demo-archive.appspot.com"
});

// Exporting the Firestore database and Storage bucket for use across tests.
export const db = getFirestore(app);
export const bucket = getStorage(app).bucket();

// Building download URLs for files in the local Storage bucket.
export const getImageURL = (path: string) => {
    const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;

    return `http://${host}/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media`;
};

// Uploading placeholder bytes for tests that only check file cleanup.
export const uploadTestImage = async (imageRef: ReturnType<typeof bucket.file>) => {
    await imageRef.save(Buffer.from("Test image"), {
        contentType: "image/jpeg",
        resumable: false
    });

    return getImageURL(imageRef.name);
};

// Cleaning up the connections once the test suite has finished.
export const stopEnv = async () => {
    await deleteApp(app);
};

// Direct callable tests supply an identity without creating a browser session.
export const requestFor = (uid: string, data: Record<string, unknown> = {}) => ({
    data,

    // Firebase measures the last sign-in time in seconds. Tests can override it to simulate a stale session.
    auth: { uid, token: { auth_time: Math.floor(Date.now() / 1000) } }
} as import("firebase-functions/v2/https").CallableRequest);

// Polling for background trigger writes without making every test wait the full timeout.
export const waitOptions = { timeout: 25000, interval: 200 };

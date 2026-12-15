import { initializeApp, deleteApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

// Explicitly connecting the Admin SDK to local Firebase emulators.
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";
process.env.FIREBASE_STORAGE_EMULATOR_HOST = "127.0.0.1:9199";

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

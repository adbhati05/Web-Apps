// Run once after deploying the search triggers. Repeating the command refreshes the same documents.
import { initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { refreshSearchEntry } from "../search";

// Take the project ID from the command so the script doesn't pick up a different Firebase project by default.
const projectId = process.argv[2];
if (!projectId) throw new Error("Pass the Firebase project ID to index.");
initializeApp({ projectId });

const backfill = async () => {
    for (const source of ["users", "posts"] as const) {
        // Only fetch the document references here. The refresh below reads the current fields for each one.
        const ordered = getFirestore().collection(source).orderBy(FieldPath.documentId()).select();
        let cursor: string | undefined;
        let count = 0;

        // Use the same transactional reads as the triggers so edits during the backfill are safe.
        while (true) {
            const page = await (cursor ? ordered.startAfter(cursor) : ordered).limit(25).get();
            if (page.empty) break;

            // Wait for the whole page to finish before moving the cursor past its last document.
            await Promise.all(page.docs.map(doc => refreshSearchEntry(source, doc.ref)));
            count += page.size;
            cursor = page.docs.at(-1)?.id;
        }

        console.log(`Indexed ${count} ${source} in ${projectId}.`);
    }
};

// Leave a failing exit code so a partial run is easy to spot in the terminal.
backfill().catch(error => {
    console.error("Search backfill failed.", error);
    process.exitCode = 1;
});

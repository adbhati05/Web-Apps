// Run once after deploying the triggers that include replies in commentCount. Repeating the command recounts the same posts.
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { refreshCounts } from "../posts";

// Take the project ID from the command so the script doesn't pick up a different Firebase project by default.
const projectId = process.argv[2];
if (!projectId) throw new Error("Pass the Firebase project ID to recount.");
initializeApp({ projectId });

const backfill = async () => {
    // Only the document references are needed. Each recount reads the current comments in its own transaction.
    const posts = await getFirestore().collection("posts").listDocuments();
    for (const post of posts) await refreshCounts(post.id);

    console.log(`Recounted comments on ${posts.length} posts in ${projectId}.`);
};

// Leave a failing exit code so a partial run is easy to spot in the terminal.
backfill().catch(error => {
    console.error("Comment backfill failed.", error);
    process.exitCode = 1;
});

import { afterAll, expect, it, vi } from "vitest";
import { db, stopEnv, waitOptions } from "./helpers";

afterAll(stopEnv);

it("updates the author's posts, comments and replies without renaming other authors", async () => {
    // Creating a post with comments from the author and a second user.
    const user = db.collection("users").doc();
    const post = db.collection("posts").doc();
    const comment = post.collection("comments").doc();
    const other = post.collection("comments").doc();
    const reply = other.collection("replies").doc();

    try {
        // Storing the original username in all copies that should change.
        const author = { uid: user.id, username: "original" };
        await user.set({ username: author.username });
        await post.set(author);
        await comment.set(author);
        await other.set({ uid: "other", username: "other" });
        await reply.set(author);

        // Updating only the profile so the trigger has to refresh the stored author names.
        await user.update({ username: "renamed" });

        // Waiting for all updates and checking that the other author's comment stayed intact.
        await vi.waitFor(async () => {
            expect((await post.get()).get("username")).toBe("renamed");
            expect((await comment.get()).get("username")).toBe("renamed");
            expect((await reply.get()).get("username")).toBe("renamed");
            expect((await other.get()).get("username")).toBe("other");
        }, waitOptions);
    } finally {
        // Removing the post, nested comments and test profile.
        await db.recursiveDelete(post);
        await user.delete();
    }
}, 30000);

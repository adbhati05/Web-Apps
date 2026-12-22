import { afterAll, expect, it, vi } from "vitest";
import { db, requestFor, stopEnv, waitOptions } from "./helpers";
import { refreshSearchEntry, searchArchive } from "../src/search";

afterAll(stopEnv);

// The callable gets the viewer from Auth. Only the list owner and search terms come from the page.
const search = (text: string, options = {}) =>
    searchArchive.run(requestFor("viewer", { kind: "accounts", text, ...options }));

it("indexes a new profile, replaces its old names and drops it on deletion", async () => {
    const profile = db.collection("users").doc();
    try {
        // Give the username and display name different words so either one can lead back to this profile.
        await profile.set({ username: "e8_jordan", displayName: "Morgan Sunlight" });

        // Wait for the Firestore trigger to index the profile before checking both ways of finding it.
        await vi.waitFor(async () => {
            expect((await search("@E8_Jor")).ids).toContain(profile.id);
            expect((await search("mor SUNL")).ids).toContain(profile.id);
        }, waitOptions);

        // A rename changes both username and display name search, including after replaying a write.
        await profile.update({ username: "autumn_eight", displayName: "River" });
        await vi.waitFor(async () => expect((await search("autumn_eig")).ids).toContain(profile.id), waitOptions);
        expect((await search("sunlight")).ids).not.toContain(profile.id);
        expect((await search("e8_jor")).ids).not.toContain(profile.id);
    } finally {
        await profile.delete();
    }

    // The delete trigger runs separately from the profile deletion above.
    await vi.waitFor(async () => expect((await search("autumn_eig")).ids).not.toContain(profile.id), waitOptions);
}, 90000);

it("matches a caption and a piece on the same post and handles edits and late deletion events", async () => {
    const post = db.collection("posts").doc();
    const options = { kind: "posts" };
    try {
        // Split the query across the caption and a tagged piece. Neither field matches the whole query on its own.
        await post.set({ uid: "searchAuthor", caption: "Summer outfit", pieces: [{ name: "Striped Blazer" }] });
        await vi.waitFor(async () => {
            expect((await search("SUMMER blazer", options)).ids).toContain(post.id);
        }, waitOptions);

        // Wait for the replacement piece to appear before checking that the old name is gone.
        await post.update({ pieces: [{ name: "Loafers" }] });
        await vi.waitFor(async () => expect((await search("loafers", options)).ids).toContain(post.id), waitOptions);
        expect((await search("blazer", options)).ids).not.toContain(post.id);

        // A block in either direction hides all posts by that author.
        const block = db.doc("users/searchAuthor/blocked/viewer");
        await block.set({ uid: "viewer" });
        expect((await search("loafers", options)).ids).not.toContain(post.id);
        await block.delete();
    } finally {
        await post.delete();
    }

    // Replay an update after deletion to make sure it can't put the post back in search.
    await refreshSearchEntry("posts", post);
    expect((await search("loafers", options)).ids).not.toContain(post.id);
}, 60000);

it("finds matches past the first page, scopes both lists and skips blocked accounts", async () => {
    // Seed the private index directly so the test controls the order of duplicate names.
    const entries = Array.from({ length: 17 }, (_, i) => db.collection("accountSearch").doc("scope" + i));

    // Put both list matches and one blocked account beyond the first twelve results.
    const followers = db.doc("users/owner/followers/scope16");
    const following = db.doc("users/owner/following/scope14");
    const blocked = db.doc("users/viewer/blocked/scope15");
    try {
        const batch = db.batch();
        entries.forEach((ref, i) => batch.set(ref, {
            uid: ref.id, order: String(i).padStart(2, "0"), terms: ["scopecheck"], prefixes: ["scopecheck"]
        }));
        for (const ref of [followers, following, blocked]) batch.set(ref, { uid: ref.id });
        await batch.commit();

        // Use the cursor the app would receive. The second page should skip scope15 and still reach scope16.
        const first = await search("scopecheck");
        const last = await search("scopecheck", { cursor: first.cursor });
        expect(first.ids).toHaveLength(12);
        expect(last.ids).toEqual(["scope12", "scope13", "scope14", "scope16"]);
        expect(last.cursor).toBeNull();

        // A viewer's own list must never be substituted for the profile they opened.
        expect((await search("scopecheck", { owner: "owner", list: "followers" })).ids).toEqual(["scope16"]);
        expect((await search("scopecheck", { owner: "owner", list: "following" })).ids).toEqual(["scope14"]);
    } finally {
        await Promise.all([...entries, followers, following, blocked].map(ref => ref.delete()));
    }
});

it("rejects signed-out callers and private or malformed list paths", async () => {
    const request = requestFor("viewer");
    await expect(searchArchive.run({ ...request, auth: undefined })).rejects.toMatchObject({ code: "unauthenticated" });

    // Even a signed-in viewer can't choose a private collection or pass a path in place of a profile ID.
    await expect(search("sam", { owner: "owner", list: "blocked" })).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(search("sam", { owner: "a/b/c", list: "followers" })).rejects.toMatchObject({ code: "invalid-argument" });
});

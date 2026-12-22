// This will include all Firebase functionality for following/unfollowing users.
// A follow is stored twice, once on each side (users/{target}/followers/{me} and users/{me}/following/{target}), so either user's list is one subcollection read. Both counters on the user docs move in the same batch, which the security rules require.
import { doc, setDoc, deleteDoc, getDoc, getDocs, collection, documentId, where, writeBatch, increment, serverTimestamp, query, orderBy, startAfter, limit } from 'firebase/firestore';
import type { QueryConstraint } from 'firebase/firestore';
import { db } from '../firebase';
import { docData } from '../utils/timestamps';
import type { PostCursor } from './post.service';
import { profileService } from './profile.service';
import type { Follow, UserInfo } from '../types';

export type FollowList = 'followers' | 'following';

export interface FollowRow {
    profile: UserInfo,
    following: boolean
}

// How many follows one page of a followers/following list holds.
export const FOLLOW_PAGE_SIZE = 20;

// One page of a followers/following list, the same shape as a page of posts (cursor is the last follow's snapshot, null when the page is empty).
export type FollowPage = {
    follows: Follow[],
    cursor: PostCursor | null,
    hasMore: boolean
};

// Fetches one page of users/{uid}/{list} (followers or following), most recent follows first. Same cursor and FOLLOW_PAGE_SIZE + 1 approach as postService.getPosts.
const getFollowPage = async (uid: string, list: FollowList | 'blocked', cursor?: PostCursor): Promise<FollowPage> => {
    const constraints: QueryConstraint[] = [
        orderBy("createdAt", "desc"),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(FOLLOW_PAGE_SIZE + 1)
    ];

    const querySnapshot = await getDocs(query(collection(db, "users", uid, list), ...constraints));
    const pageDocs = querySnapshot.docs.slice(0, FOLLOW_PAGE_SIZE);

    return {
        follows: pageDocs.map(doc => docData(doc) as Follow),
        cursor: pageDocs[pageDocs.length - 1] ?? null,
        hasMore: querySnapshot.docs.length > FOLLOW_PAGE_SIZE
    };
};

export const followService = {
    // Blocks use the same UID and timestamp shape as follows, but only the owner can see them.
    async isBlocked(uid: string, target: string): Promise<boolean> {
        return (await getDoc(doc(db, 'users', uid, 'blocked', target))).exists();
    },

    async block(uid: string, target: string): Promise<void> {
        await setDoc(doc(db, 'users', uid, 'blocked', target), { uid: target, createdAt: serverTimestamp() });
    },

    async unblock(uid: string, target: string): Promise<void> {
        await deleteDoc(doc(db, 'users', uid, 'blocked', target));
    },

    async getBlocked(uid: string, cursor?: PostCursor): Promise<FollowPage> {
        return getFollowPage(uid, 'blocked', cursor);
    },

    // Checks whether myUid currently follows targetUid by looking for the doc in my own following subcollection.
    async isFollowing(myUid: string, targetUid: string): Promise<boolean> {
        const followingDoc = await getDoc(doc(db, "users", myUid, "following", targetUid));
        return followingDoc.exists();
    },

    // Follows or unfollows targetUid and returns the NEW state (true = now following). Same atomic batch pattern as postService.toggleLike, just with two docs and two counters instead of one of each.
    async toggleFollow(myUid: string, targetUid: string): Promise<boolean> {
        const myUserRef = doc(db, "users", myUid);
        const targetUserRef = doc(db, "users", targetUid);
        const followingRef = doc(db, "users", myUid, "following", targetUid);
        const followerRef = doc(db, "users", targetUid, "followers", myUid);

        // Asking the server (not the cache) whether the follow exists, so a stale UI can't double-follow or double-unfollow.
        const followingDoc = await getDoc(followingRef);
        const batch = writeBatch(db);
        let nowFollowing: boolean;

        if (followingDoc.exists()) {
            // Unfollow: remove both docs, decrement both counters.
            batch.delete(followingRef);
            batch.delete(followerRef);
            batch.update(myUserRef, { followingCount: increment(-1) });
            batch.update(targetUserRef, { followerCount: increment(-1) });
            nowFollowing = false;
        } else {
            // Follow: each doc holds the OTHER user's UID (same as its doc ID), increment both counters.
            const createdAt = serverTimestamp();
            batch.set(followingRef, { uid: targetUid, createdAt });
            batch.set(followerRef, { uid: myUid, createdAt });
            batch.update(myUserRef, { followingCount: increment(1) });
            batch.update(targetUserRef, { followerCount: increment(1) });
            nowFollowing = true;
        }

        await batch.commit();
        return nowFollowing;
    },

    // Check just the accounts on this page against your own following list.
    async getFollowingIds(uid: string, ids: string[]): Promise<Set<string>> {
        if (!ids.length) return new Set();

        const following = collection(db, "users", uid, "following");
        const matches = await getDocs(query(following, where(documentId(), "in", ids)));
        return new Set(matches.docs.map(doc => doc.id));
    },

    // The header picks whose list to load, but the buttons always belong to the signed-in user.
    async getListPage(owner: string, viewer: string, list: FollowList, cursor?: PostCursor) {
        const page = list === 'followers'
            ? await this.getFollowers(owner, cursor)
            : await this.getFollowing(owner, cursor);
        const ids = page.follows.map(follow => follow.uid);

        // Your own Following page already tells us which buttons should say Following.
        const [profiles, following] = await Promise.all([
            profileService.getProfilesByUids(ids, true),
            owner === viewer && list === 'following' ? new Set(ids) : this.getFollowingIds(viewer, ids)
        ]);

        // Skip deleted profiles without changing the order or losing the cursor for the next page.
        const rows: FollowRow[] = [];
        for (const uid of ids) {
            if (profiles[uid]) rows.push({ profile: profiles[uid], following: following.has(uid) });
        }

        return { rows, cursor: page.cursor, hasMore: page.hasMore };
    },

    // Fetches one page of the people who follow uid. Each Follow only holds a UID, so pair this with profileService.getProfilesByUids to show names and pictures.
    // Leave cursor out for the first page, then pass the previous page's cursor to get the next one (same as getPosts).
    async getFollowers(uid: string, cursor?: PostCursor): Promise<FollowPage> {
        return getFollowPage(uid, "followers", cursor);
    },

    // Fetches one page of the people uid follows. Same shape as getFollowers.
    async getFollowing(uid: string, cursor?: PostCursor): Promise<FollowPage> {
        return getFollowPage(uid, "following", cursor);
    }
};

// This will include all Firebase functionality necessary for viewing and editing user profiles.
// Fetching a single user doc still goes through authService.getUserInfo, this service just builds the profile-specific lookups on top of it.
import { doc, getDoc, updateDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { authService } from './auth.service';
import type { UserInfo } from '../types';
import { logError } from '../utils/logger';
import { docData } from '../utils/timestamps';

// The fields on a user doc that its owner is allowed to edit. Everything else (username, createdAt, the counters) is frozen by the security rules, so the service doesn't accept them either.
export type ProfileUpdate = Partial<Pick<UserInfo, 'displayName' | 'bio' | 'profilePicURL'>>;

// The feed and the comment overlay look up the author of every post/comment, so without this the same person would be fetched over and over (every page of the feed reuses it).
// Other users' edits won't show up until a reload (or a fresh fetch, see getProfileByUid), which is fine for pictures and names.
const profileCache = new Map<string, UserInfo>();

// The most profiles the cache holds. Scrolling a long feed keeps adding authors, so past this the oldest entries are dropped (a dropped profile is just fetched again if it's needed).
const PROFILE_CACHE_MAX = 500;

// Adds a profile to the cache, dropping the oldest entry once it's full. A Map remembers insertion order, so its first key is always the oldest one,
// and deleting before setting moves a re-cached profile to the newest end, so profiles still in use aren't the ones dropped.
const cacheProfile = (profile: UserInfo) => {
    profileCache.delete(profile.uid);
    profileCache.set(profile.uid, profile);
    if (profileCache.size > PROFILE_CACHE_MAX) {
        profileCache.delete(profileCache.keys().next().value!);
    }
};

export const profileService = {
    // Empties the profile cache. The auth context calls this on sign-out, so the next account to sign in on this tab doesn't start out with the previous account's lookups.
    clearCache(): void {
        profileCache.clear();
    },

    // Listens to one user's doc and calls onChange with their profile whenever it changes (or null if the doc doesn't exist). Returns an unsubscribe function (usual protocol for listeners).
    // Auth context uses this for the signed-in user, so their profile shows up the moment sign-up completes, and any edit (Settings, a follow) updates the top bar and pages on its own.
    subscribeToUserInfo(uid: string, onChange: (userInfo: UserInfo | null) => void, onError: (error: Error) => void): () => void {
        return onSnapshot(doc(db, "users", uid), (docSnapshot) => {
            // While offline, Firestore can report a doc as not existing since nothing has cached yet. This is a false negative, so the listener should ignore it and wait for the server to report the doc's actual state.
            if (!docSnapshot.exists() && docSnapshot.metadata.fromCache) return;

            const userInfo = docSnapshot.exists() ? ({ uid: docSnapshot.id, ...docData(docSnapshot) } as UserInfo) : null;

            // Keeping the cache in sync with the listener, so any author lookups elsewhere see the same values.
            if (userInfo) cacheProfile(userInfo);
            onChange(userInfo);
        }, onError);
    },

    // Fetches a profile by UID. Pass fresh = true to skip the cache, which the profile page does so the counts and bio shown there are always current.
    async getProfileByUid(uid: string, fresh = false): Promise<UserInfo | null> {
        if (!fresh && profileCache.has(uid)) {
            return profileCache.get(uid)!;
        }

        const profile = await authService.getUserInfo(uid);
        if (profile) cacheProfile(profile);
        return profile;
    },

    // Fetches a profile by username (what the /profile/:username route has). The usernames collection maps each username to its owner's UID, so this is two reads: the claim doc, then the user doc.
    async getProfileByUsername(username: string, fresh = false): Promise<UserInfo | null> {
        const usernameDoc = await getDoc(doc(db, "usernames", username.toLowerCase()));
        if (!usernameDoc.exists()) return null;

        return this.getProfileByUid(usernameDoc.data().uid, fresh);
    },

    // Fetches several profiles at once and returns them keyed by UID (uid -> profile), used to show each post/comment author's picture and link.
    // A failed lookup is logged and skipped rather than thrown, so one unreadable profile can't blank out the whole feed.
    async getProfilesByUids(uids: string[]): Promise<Record<string, UserInfo>> {
        // new Set() drops duplicate UIDs, so someone with ten posts in the feed is only looked up once.
        const uniqueUids = [...new Set(uids)];

        const profiles = await Promise.all(
            uniqueUids.map(uid => this.getProfileByUid(uid).catch(error => {
                logError("Failed to load profile:", error, { uid });
                return null;
            }))
        );

        const profilesByUid: Record<string, UserInfo> = {};
        profiles.forEach(profile => { if (profile) profilesByUid[profile.uid] = profile; });
        return profilesByUid;
    },

    // Updates the signed-in user's own profile. The security rules only let the owner do this and only let displayName, bio, and profilePicURL change.
    async updateProfile(uid: string, updates: ProfileUpdate): Promise<void> {
        await updateDoc(doc(db, "users", uid), updates);

        // Keep the cached profile in sync.
        if (profileCache.has(uid)) {
            const currentProfile = profileCache.get(uid)!;
            profileCache.set(uid, { ...currentProfile, ...updates });
        }
    }
};

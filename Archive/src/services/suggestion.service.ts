// Home keeps a short list of suggested accounts for the current sign-in.
import { collection, documentId, getDocs, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { profileService } from './profile.service';
import type { UserInfo } from '../types';
import { docData } from '../utils/timestamps';

// Show five at a time, but check a larger group since some accounts may already be followed or blocked.
const visibleCount = 5;
const pageSize = 20;

// Cache the request too, so returning to Home mid-fetch doesn't repeat the same reads.
let cache: { uid: string, accounts: Promise<UserInfo[]> } | undefined;

// Read just the most recent follows. The document ID is the account on the other end.
const recentFollows = async (uid: string, count: number) => {
    const following = collection(db, 'users', uid, 'following');
    const page = await getDocs(query(following, orderBy('createdAt', 'desc'), limit(count)));
    return page.docs.map(doc => doc.id);
};

// Look at the last ten accounts followed by each of the five people you followed most recently.
const sharedConnections = async (uid: string) => {
    const recent = await recentFollows(uid, 5);
    const lists = await Promise.all(recent.map(id => recentFollows(id, 10)));

    // Each list contributes at most one vote per account. Ties keep the most recent list's order.
    const scores = new Map<string, number>();
    for (const id of lists.flat()) {
        if (id !== uid && !recent.includes(id)) scores.set(id, (scores.get(id) ?? 0) + 1);
    }

    return [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!);
};

// Check candidate IDs against your full following and block lists, even if you followed someone long ago.
const matches = (uid: string, list: 'following' | 'blocked', ids: string[]) =>
    query(collection(db, 'users', uid, list), where(documentId(), 'in', ids));

const eligibleIds = async (uid: string, ids: string[]) => {
    if (!ids.length) return [];

    // Both lookups use the same batch of IDs and can run at the same time.
    const [following, blocked] = await Promise.all([
        getDocs(matches(uid, 'following', ids)),
        getDocs(matches(uid, 'blocked', ids))
    ]);
    const excluded = new Set([...following.docs, ...blocked.docs].map(doc => doc.id));
    return ids.filter(id => id !== uid && !excluded.has(id));
};

const loadSuggestions = async (uid: string) => {
    const ranked = await sharedConnections(uid);
    const accounts: UserInfo[] = [];

    // Work down the ranking in small batches. Keep a few extra rows to replace someone you follow.
    for (let i = 0; i < ranked.length && accounts.length < visibleCount; i += pageSize) {
        const ids = await eligibleIds(uid, ranked.slice(i, i + pageSize));
        const candidates = ids.slice(0, visibleCount * 2 - accounts.length);
        const profiles = await profileService.getProfilesByUids(candidates, true);

        // Go by the ranking above, skipping profiles that have been deleted since the follow was saved.
        for (const id of candidates) {
            if (profiles[id]) accounts.push(profiles[id]);
        }
    }

    if (accounts.length >= visibleCount) return accounts;

    // New accounts have no connections to sample yet. Fill the remaining spots from one page of popular profiles.
    const popular = await getDocs(query(collection(db, 'users'), orderBy('followerCount', 'desc'), limit(pageSize)));
    const ids = popular.docs.map(doc => doc.id).filter(id => !accounts.some(profile => profile.uid === id));
    const eligible = await eligibleIds(uid, ids);

    // Keep the shared connections first and fill in behind them in order of follower count.
    for (const doc of popular.docs) {
        if (eligible.includes(doc.id)) accounts.push({ uid: doc.id, ...docData(doc) } as UserInfo);
        if (accounts.length === visibleCount * 2) break;
    }

    return accounts;
};

export const suggestionService = {
    // Signing out or switching accounts drops the previous user's suggestions.
    clearCache() {
        cache = undefined;
    },

    getSuggestions(uid: string) {
        if (cache?.uid === uid) return cache.accounts;

        const accounts = loadSuggestions(uid).catch(error => {
            // A late failure from a previous sign-in shouldn't clear the current user's request.
            if (cache?.accounts === accounts) cache = undefined;
            throw error;
        });
        cache = { uid, accounts };
        return accounts;
    },

    // Listen only for changes involving these suggestions. This also catches follows or blocks in another tab.
    subscribe(uid: string, onChange: (profiles: UserInfo[]) => void, onError: (error: Error) => void) {
        let cancelled = false;
        const unsubscribe: (() => void)[] = [];

        this.getSuggestions(uid).then(accounts => {
            if (cancelled) return;
            if (!accounts.length) return onChange([]);

            const ids = accounts.map(profile => profile.uid);

            // An empty set means the lookup finished with no matches. Until then, leave it undefined.
            let following: Set<string> | undefined;
            let blocked: Set<string> | undefined;

            let profiles: Map<string, UserInfo> | undefined;

            // Reuse the ranking, but wait for current profiles and exclusions before showing any rows.
            const update = () => {
                if (cancelled || !following || !blocked || !profiles) return;

                const visible: UserInfo[] = [];
                for (const id of ids) {
                    const profile = profiles.get(id);
                    if (profile && !following.has(id) && !blocked.has(id)) visible.push(profile);
                    if (visible.length === visibleCount) break;
                }
                onChange(visible);
            };

            // A deleted account drops out of the query, leaving room for the next suggestion.
            const candidates = query(collection(db, 'users'), where(documentId(), 'in', ids), limit(ids.length));
            unsubscribe.push(onSnapshot(candidates, snapshot => {
                profiles = new Map(snapshot.docs.map(doc => [doc.id, { ...docData(doc), uid: doc.id } as UserInfo]));
                update();
            }, onError));

            unsubscribe.push(onSnapshot(matches(uid, 'following', ids), snapshot => {
                following = new Set(snapshot.docs.map(doc => doc.id));
                update();
            }, onError));

            unsubscribe.push(onSnapshot(matches(uid, 'blocked', ids), snapshot => {
                blocked = new Set(snapshot.docs.map(doc => doc.id));
                update();
            }, onError));
        }).catch(error => { if (!cancelled) onError(error); });

        // Home can unmount before the profiles come back or after the listeners are running. Cover either case.
        return () => {
            cancelled = true;
            unsubscribe.forEach(stop => stop());
        };
    }
};

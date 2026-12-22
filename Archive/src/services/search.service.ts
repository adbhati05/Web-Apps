// The callable checks who can appear in the results. The app reads the matching public docs under the usual rules.
import { collection, documentId, getDocs, limit, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../firebase';
import { followService, type FollowList, type FollowRow } from './follow.service';
import { docData } from '../utils/timestamps';
import type { Post, UserInfo } from '../types';

// The last username or post time can be shared by several results. The document ID breaks the tie.
export type SearchCursor = { id: string, order: string | number };
export interface SearchQuery {
    kind: 'accounts' | 'posts',
    text: string,
    cursor?: SearchCursor,
    owner?: string,
    list?: FollowList
}

// The same callable handles searches across Archive and searches within one profile's follow list.
const searchArchive = httpsCallable<SearchQuery, { ids: string[], cursor: SearchCursor | null }>(functions, 'searchArchive');

export const searchService = {
    async getPage(viewer: string, request: SearchQuery) {
        const { data: { ids, cursor } } = await searchArchive(request);
        const accounts: FollowRow[] = [];
        const posts: Post[] = [];

        // A whole page can be filtered out by blocks or list membership. Keep its cursor for Load more.
        if (!ids.length) return { accounts, posts, cursor };

        const people = request.kind === 'accounts';
        const results = query(collection(db, people ? 'users' : 'posts'), where(documentId(), 'in', ids), limit(12));

        // Look up the Follow buttons alongside the profiles. The photo grid only needs the posts.
        const [page, following] = await Promise.all([
            getDocs(results),
            people ? followService.getFollowingIds(viewer, ids) : new Set<string>()
        ]);

        // Firestore can return IDs out of order. Skip anything deleted since the search ran.
        const byId = new Map(page.docs.map(doc => [doc.id, doc]));
        for (const id of ids) {
            const doc = byId.get(id);
            if (!doc) continue;

            // Give AccountRow the same profile and follow state it gets in the unfiltered list.
            if (people) {
                const profile = { ...docData(doc), uid: id } as UserInfo;
                accounts.push({ profile, following: following.has(id) });
            } else {
                posts.push({ ...docData(doc), id } as Post);
            }
        }

        return { accounts, posts, cursor };
    }
};

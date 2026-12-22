import './SearchResults.css';
import { useEffect, useState } from 'react';
import { useSignedInUser } from '../auth/UserAuthContext';
import { searchService, type SearchCursor, type SearchQuery } from '../services/search.service';
import { postService } from '../services/post.service';
import type { FollowRow } from '../services/follow.service';
import type { Post } from '../types';
import { logError } from '../utils/logger';
import AccountRow from './AccountRow';
import LoadingSpinner from './LoadingSpinner';
import ProfilePostGrid from './ProfilePostGrid';

interface SearchResultsProps extends Omit<SearchQuery, 'cursor'> {
    onNavigate?: () => void,
    onFollowChange?: (uid: string, following: boolean) => void,
    onPostClick?: (post: Post) => void
}

// Each result type owns its cursor. Loading more accounts never moves the post grid's next page.
const SearchResults = ({ text, kind, owner, list, onNavigate, onFollowChange, onPostClick }: SearchResultsProps) => {
    const { uid } = useSignedInUser();

    // A page fills either the account rows or the post grid, depending on where the search was started.
    const [accounts, setAccounts] = useState<FollowRow[]>([]);
    const [posts, setPosts] = useState<Post[]>([]);
    const [cursor, setCursor] = useState<SearchCursor>();
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    // The first page loads on mount. Load more and Try again switch loading back on for the next request.
    useEffect(() => {
        if (!loading) return;
        let cancelled = false;

        const load = async () => {
            try {
                // Omit the list scope entirely for a site-wide search.
                const page = await searchService.getPage(uid, {
                    text, kind,
                    ...(cursor && { cursor }),
                    ...(owner && list && { owner, list })
                });
                if (cancelled) return;

                // An account can move between pages after a rename. Only show its row once.
                setAccounts(prev => [...prev, ...page.accounts.filter(row => !prev.some(item => item.profile.uid === row.profile.uid))]);
                setPosts(prev => [...prev, ...page.posts.filter(post => !prev.some(item => item.id === post.id))]);
                setCursor(page.cursor ?? undefined);
                setFailed(false);
            } catch (error) {
                if (cancelled) return;
                logError("Couldn't load search results:", error);
                setFailed(true);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        // The parent keys this list by the search text. Typing again cancels the timer and ignores late responses.
        const timer = window.setTimeout(load, kind === 'accounts' && text && !cursor ? 300 : 0);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [uid, text, kind, owner, list, cursor, loading]);

    // Keep thumbnails current after editing or deleting your own post in the overlay.
    useEffect(() => {
        if (kind !== 'posts') return;
        return postService.subscribeToPostChanges(change => {
            if (change.type === 'deleted') setPosts(prev => prev.filter(post => post.id !== change.postId));
            else setPosts(prev => prev.map(post => post.id === change.post.id ? change.post : post));
        });
    }, [kind]);

    const updateRow = (target: string, following: boolean) => {
        // Keep the unfiltered list in sync too, so clearing the field doesn't undo the change.
        onFollowChange?.(target, following);

        // Unfollowing someone takes them out of your Following results. They can still match a search everywhere else.
        if (owner === uid && list === 'following' && !following) {
            setAccounts(prev => prev.filter(row => row.profile.uid !== target));
        } else {
            setAccounts(prev => prev.map(row => row.profile.uid === target ? { ...row, following } : row));
        }
    };

    return (
        <div className='search-results'>
            {accounts.map(({ profile, following }) => (
                <AccountRow key={profile.uid} profile={profile} following={following}
                    onFollowChange={updateRow} onNavigate={onNavigate} />
            ))}

            {/* Search already labels the grid with the query, so skip the profile's usual Posts heading. */}
            {posts.length > 0 && onPostClick && (
                <ProfilePostGrid posts={posts} onPostClick={onPostClick} showHeading={false} />
            )}

            {/* Failed pages leave the results and cursor in place so the same page can be retried. */}
            {loading ? (
                <LoadingSpinner size="sm" label={`Loading ${kind}...`} />
            ) : failed ? (
                <>
                    <p role="alert">Couldn't load {kind}.</p>
                    <button className='modal-button' onClick={() => setLoading(true)}>Try again</button>
                </>
            ) : cursor ? (
                <button className='modal-button' onClick={() => setLoading(true)}>Load more {kind}</button>
            ) : !accounts.length && !posts.length && (
                <p role="status">No {kind} found.</p>
            )}
        </div>
    );
};

export default SearchResults;

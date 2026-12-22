import './FollowListModal.css';
import { useEffect, useState } from 'react';
import { useSignedInUser } from '../auth/UserAuthContext';
import { followService, type FollowList, type FollowRow } from '../services/follow.service';
import type { PostCursor } from '../services/post.service';
import { logError } from '../utils/logger';
import AccountRow from './AccountRow';
import LoadingSpinner from './LoadingSpinner';
import SearchField from './SearchField';
import SearchResults from './SearchResults';
import Modal from './Modal';

// The profile you're viewing owns the list. The Follow buttons still belong to the signed-in user.
interface FollowListModalProps {
    owner: string,
    list: FollowList,
    onClose: () => void
}

const FollowListModal = ({ owner, list, onClose }: FollowListModalProps) => {
    const { uid } = useSignedInUser();

    // Hang onto the pages we've already loaded so clearing a search brings back the same list.
    const [rows, setRows] = useState<FollowRow[]>([]);
    const [query, setQuery] = useState('');
    const text = query.trim().toLowerCase();
    const title = list === 'followers' ? 'Followers' : 'Following';

    // The cursor stays on the last successful page so a retry picks up where the list left off.
    const [cursor, setCursor] = useState<PostCursor>();
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    // Opening the modal, clicking Load more and retrying a failed page all go through here.
    useEffect(() => {
        if (!loading) return;
        let cancelled = false;

        const loadPage = async () => {
            try {
                const page = await followService.getListPage(owner, uid, list, cursor);
                if (cancelled) return;

                // Append the next page and drop the cursor once we've reached the end.
                setRows(prev => [...prev, ...page.rows]);
                setCursor(page.hasMore ? page.cursor ?? undefined : undefined);
                setFailed(false);
            } catch (error) {
                if (cancelled) return;
                logError("Failed to load follow list:", error);
                setFailed(true);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        // Clicking a profile or closing the modal can leave a page in flight.
        loadPage();
        return () => { cancelled = true; };
    }, [owner, uid, list, cursor, loading]);

    // Unfollowing only removes a row from your own Following list. Everywhere else just the button changes.
    const updateRow = (target: string, following: boolean) => {
        if (owner === uid && list === 'following' && !following) {
            setRows(prev => prev.filter(row => row.profile.uid !== target));
        } else {
            setRows(prev => prev.map(row => row.profile.uid === target ? { ...row, following } : row));
        }
    };

    return (
        <Modal title={title} onClose={onClose} size="sm">
            <div className='follow-list'>
                <SearchField value={query} onChange={setQuery} placeholder={`Search ${title.toLowerCase()}`} />

                {/* Keep the original rows and cursor while searching the entire list. */}
                {text ? (
                    <SearchResults key={text} kind="accounts" text={text} owner={owner} list={list}
                        onNavigate={onClose} onFollowChange={updateRow} />
                ) : (
                    <>
                        {/* Close the modal when opening a profile, but keep it open when following someone. */}
                        {rows.map(({ profile, following }) => (
                            <AccountRow
                                key={profile.uid}
                                profile={profile}
                                following={following}
                                onFollowChange={updateRow}
                                onNavigate={onClose}
                            />
                        ))}

                        {/* Keep earlier pages visible while the next page loads or needs another try. */}
                        {loading ? (
                            <LoadingSpinner size="sm" label="Loading accounts..." />
                        ) : failed ? (
                            <>
                                <p role="alert">Couldn't load this list.</p>
                                <button className='modal-button' onClick={() => setLoading(true)}>Try again</button>
                            </>
                        ) : cursor ? (
                            <button className='modal-button' onClick={() => setLoading(true)}>Load more</button>
                        ) : !rows.length && (
                            <p>{list === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</p>
                        )}
                    </>
                )}
            </div>
        </Modal>
    );
};

export default FollowListModal;

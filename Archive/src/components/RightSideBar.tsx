import './RightSideBar.css';
import { useEffect, useState } from 'react';
import { useSignedInUser } from '../auth/UserAuthContext';
import { suggestionService } from '../services/suggestion.service';
import type { UserInfo } from '../types';
import { logError } from '../utils/logger';
import AccountRow from './AccountRow';
import LoadingSpinner from './LoadingSpinner';

const Suggestions = ({ uid }: { uid: string }) => {
    // Keep the first load separate from an empty list so No suggestions yet doesn't flash while the profiles load.
    const [accounts, setAccounts] = useState<UserInfo[]>([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    // The listener removes followed and blocked accounts, including changes made outside this sidebar.
    useEffect(() => {
        if (failed) return;

        return suggestionService.subscribe(uid, profiles => {
            setAccounts(profiles);
            setLoading(false);
        }, error => {
            logError("Couldn't load suggested accounts:", error);
            setFailed(true);
        });
    }, [uid, failed]);

    // Trying again clears the error, which starts a fresh subscription above.
    if (failed) {
        return (
            <div className='suggestion-message'>
                <p>Couldn't load suggestions.</p>
                <button className='modal-button' onClick={() => { setLoading(true); setFailed(false); }}>Try again</button>
            </div>
        );
    }

    if (loading) return <LoadingSpinner size="sm" />;
    if (!accounts.length) return <p className='suggestion-message'>No suggestions yet.</p>;

    return (
        <div className='suggested-accounts'>
            {/* Everyone here is someone you can follow. The listener takes their row out once you do. */}
            {accounts.map(profile => (
                <AccountRow key={profile.uid} profile={profile} following={false} />
            ))}
        </div>
    );
};

const RightSideBar = () => {
    const { uid } = useSignedInUser();
    const [visible, setVisible] = useState(() => !window.matchMedia('(max-width: 900px)').matches);

    // Home.css hides this column on smaller screens. Stop its Firestore reads there too.
    useEffect(() => {
        const narrow = window.matchMedia('(max-width: 900px)');
        const resize = () => setVisible(!narrow.matches);
        narrow.addEventListener('change', resize);
        return () => narrow.removeEventListener('change', resize);
    }, []);

    if (!visible) return null;

    return (
        <aside className='home-accounts' aria-label="Accounts">
            <h2>Suggested for you</h2>
            {/* Start with an empty list when switching accounts. */}
            <Suggestions key={uid} uid={uid} />
        </aside>
    );
};

export default RightSideBar;

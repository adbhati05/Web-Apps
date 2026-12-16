import './AccountInfoForm.css';
import './PrivacySettings.css';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAlert } from '../alerts/AlertContext';
import { followService } from '../services/follow.service';
import { settingsService } from '../services/settings.service';
import { profileService } from '../services/profile.service';
import type { PostCursor } from '../services/post.service';
import type { PrivateSettings } from '../types';
import { logError } from '../utils/logger';
import LoadingSpinner from './LoadingSpinner';

const choices = [
    { value: 'everyone', label: 'Everyone' },
    { value: 'following', label: 'People you follow' },
    { value: 'nobody', label: 'Nobody' }
] as const;

// Keep the UID even if a profile is gone so that the block can still be removed.
const loadBlocked = async (uid: string, cursor?: PostCursor) => {
    const page = await followService.getBlocked(uid, cursor);
    const profiles = await profileService.getProfilesByUids(page.follows.map(account => account.uid));
    const accounts = page.follows.map(({ uid }) => ({ uid, username: profiles[uid]?.username }));

    return { accounts, cursor: page.cursor, hasMore: page.hasMore };
};

const PrivacySettings = ({ uid }: { uid: string }) => {
    const { showAlert } = useAlert();
    const [settings, setSettings] = useState<PrivateSettings | null>(null);
    const [blocked, setBlocked] = useState<Awaited<ReturnType<typeof loadBlocked>> | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let cancelled = false;

        Promise.all([settingsService.getSettings(uid), loadBlocked(uid)])
            .then(([preferences, page]) => {
                if (cancelled) return;
                setSettings(preferences);
                setBlocked(page);
            })
            .catch(error => {
                logError("Couldn't load privacy settings", error);
                if (!cancelled) setFailed(true);
            });

        return () => { cancelled = true; };
    }, [uid]);

    // Keep the last saved choice selected if the write fails.
    const changeAudience = async (whoCanMessage: PrivateSettings['whoCanMessage']) => {
        setBusy(true);
        try {
            await settingsService.updateSettings(uid, { whoCanMessage });
            setSettings({ whoCanMessage });
            showAlert('success', "Message preferences updated.");
        } catch (error) {
            logError("Couldn't save message preferences", error);
            showAlert('error', "Couldn't save your choice. Try again.");
        } finally {
            setBusy(false);
        }
    };

    const unblock = async (target: string) => {
        if (!blocked) return;

        setBusy(true);
        try {
            await followService.unblock(uid, target);
            setBlocked({ ...blocked, accounts: blocked.accounts.filter(account => account.uid !== target) });
            showAlert('success', "Account unblocked.");
        } catch (error) {
            logError("Couldn't unblock account", error);
            showAlert('error', "Couldn't unblock that account. Try again.");
        } finally {
            setBusy(false);
        }
    };

    const loadMore = async () => {
        if (!blocked?.cursor) return;

        setBusy(true);
        try {
            const page = await loadBlocked(uid, blocked.cursor);
            setBlocked({ ...page, accounts: [...blocked.accounts, ...page.accounts] });
        } catch (error) {
            logError("Couldn't load blocked accounts", error);
            showAlert('error', "Couldn't load more accounts. Try again.");
        } finally {
            setBusy(false);
        }
    };

    if (failed) return <p>Couldn't load privacy settings. Refresh to try again.</p>;
    if (!settings || !blocked) return <LoadingSpinner label="Loading privacy settings..." />;

    return (
        <div className='account-info-container'>
            <h2 className='account-info-title'>Privacy &amp; Safety</h2>

            <div className='account-info-section' role="radiogroup" aria-labelledby="message-audience">
                <h3 className='account-info-section-title' id="message-audience">Who can message you?</h3>
                <p className='account-info-detail'>This applies to new and existing chats. Blocked accounts can’t message you.</p>
                {/* Only one audience can be active, so the switches share a radio group. */}
                {choices.map(({ value, label }) => (
                    <label className='privacy-choice' key={value}>
                        {label}
                        <input
                            className="toggle-switch"
                            type="radio"
                            name="whoCanMessage"
                            value={value}
                            checked={settings.whoCanMessage === value}
                            onChange={() => changeAudience(value)}
                            disabled={busy}
                        />
                    </label>
                ))}
            </div>

            <div className='account-info-section'>
                <h3 className='account-info-section-title'>Blocked accounts</h3>
                {!blocked.accounts.length && !blocked.hasMore && (
                    <p className='account-info-detail'>You haven’t blocked anyone. You can block someone from their profile.</p>
                )}
                {blocked.accounts.map(({ uid, username }) => (
                    <div className='privacy-account' key={uid}>
                        {username ? <Link to={`/profile/${username}`}>@{username}</Link> : <span>Unavailable account</span>}
                        <button className='account-info-button account-info-button-save' disabled={busy} onClick={() => unblock(uid)}>Unblock</button>
                    </div>
                ))}
                {blocked.hasMore && (
                    <button className='account-info-button' disabled={busy} onClick={loadMore}>Load more</button>
                )}
            </div>
        </div>
    );
};

export default PrivacySettings;

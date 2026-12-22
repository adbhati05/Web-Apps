import './AccountInfoForm.css';
import './PrivacySettings.css';
import { useEffect, useState } from 'react';
import { useAlert } from '../alerts/AlertContext';
import { notificationService } from '../services/notification.service';
import { logError } from '../utils/logger';
import LoadingSpinner from './LoadingSpinner';
import { useNotificationPreferences } from '../utils/useNotificationPreferences';
import type { NotificationCategory } from '../types';

// These switches control the drawer and browser alerts. Messages have their own push setting below.
const categories: [NotificationCategory, string][] = [
    ['likes', 'Likes'],
    ['comments', 'Comments'],
    ['replies', 'Replies'],
    ['follows', 'Follows']
];

const NotificationSettings = ({ uid }: { uid: string }) => {
    const { showAlert } = useAlert();

    const { preferences, error } = useNotificationPreferences(uid);

    // The snapshot listener reflects the write immediately and rolls back a rejected change.
    const changePreference = async (category: NotificationCategory, checked: boolean) => {
        try {
            await notificationService.setPreference(uid, category, checked);
        } catch (error) {
            logError("Couldn't save notification preferences", error);
            showAlert('error', "Couldn't save your notification settings. Try again.");
        }
    };

    // Tracking browser support separately from the user's choice to receive alerts.
    const [enabled, setEnabled] = useState(false);
    const [available, setAvailable] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);

    // Check this browser's registration without prompting for permission.
    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            const supported = await notificationService.supported();

            // Browser permission alone doesn't tell us whether this account registered the device.
            const active = supported && await notificationService.enabled(uid);

            // Ignoring results if the user left Settings or switched accounts while loading.
            if (!cancelled) {
                setEnabled(active);
                setAvailable(supported);
            }
        };

        load().catch(error => {
            logError("Couldn't load notifications", error);
            if (!cancelled) setAvailable(false);
        });

        return () => { cancelled = true; };
    }, [uid]);

    // Disabling the switch while the browser registration changes.
    const toggle = async () => {
        setBusy(true);

        try {
            if (enabled) await notificationService.disable(uid);
            else await notificationService.enable(uid);

            // Updating the switch only after the registration change succeeds.
            setEnabled(!enabled);
        } catch (error) {
            logError("Couldn't update notifications", error);
            showAlert('error', "Check your browser’s notification permissions and try again.");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="account-info-container">
            <h2 className="account-info-title">Notifications</h2>

            <div className="account-info-section">
                <h3 className="account-info-section-title">Activity</h3>
                <p className="account-info-detail">Choose what appears in Notifications and on your connected browsers.</p>
                {error ? (
                    <p className="account-info-detail">Couldn't load your preferences.</p>
                ) : !preferences ? (
                    <LoadingSpinner size="sm" label="Loading preferences..." />
                ) : categories.map(([category, label]) => (
                    <label key={category} className="privacy-choice">
                        {label}
                        <input className="toggle-switch" type="checkbox" role="switch"
                            checked={preferences[category]} onChange={e => changePreference(category, e.target.checked)} />
                    </label>
                ))}
            </div>

            <div className="account-info-section">
                <h3 className="account-info-section-title">Push Notifications</h3>
                <label className="privacy-choice">
                    Browser notifications
                    <input className="toggle-switch" type="checkbox" role="switch"
                        checked={enabled} disabled={!available || busy} onChange={toggle} />
                </label>

                {/* The message preference follows the account, even when this particular browser isn't opted in. */}
                {preferences && (
                    <label className="privacy-choice">
                        Message alerts
                        <input className="toggle-switch" type="checkbox" role="switch"
                            checked={preferences.messages} onChange={e => changePreference('messages', e.target.checked)} />
                    </label>
                )}
                <p className="account-info-detail">Message alerts apply to connected browsers. Unread messages always appear on Chat.</p>
                <p className="account-info-detail">
                    {available === null ? "Checking browser support..." : available
                        ? "Get alerts on this browser until you sign out. Message text stays private."
                        : "Push notifications are unavailable on this browser or site."}
                </p>
            </div>
        </div>
    );
};

export default NotificationSettings;

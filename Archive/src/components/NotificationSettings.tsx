import './AccountInfoForm.css';
import './PrivacySettings.css';
import { useEffect, useState } from 'react';
import { useAlert } from '../alerts/AlertContext';
import { notificationService } from '../services/notification.service';
import { logError } from '../utils/logger';
import LoadingSpinner from './LoadingSpinner';

const NotificationSettings = ({ uid }: { uid: string }) => {
    const { showAlert } = useAlert();

    // Tracking browser support separately from the user's choice to receive alerts.
    const [enabled, setEnabled] = useState(false);
    const [available, setAvailable] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);

    // Check this browser's registration without prompting for permission.
    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            const supported = await notificationService.supported();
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

    if (available === null) return <LoadingSpinner label="Loading notifications..." />;

    return (
        <div className="account-info-container">
            <h2 className="account-info-title">Notifications</h2>

            <div className="account-info-section">
                <label className="privacy-choice">
                    New messages
                    <input className="toggle-switch" type="checkbox" role="switch"
                        checked={enabled} disabled={!available || busy} onChange={toggle} />
                </label>
                <p className="account-info-detail">
                    {available
                        ? "Get alerts on this browser until you sign out. Message text stays private."
                        : "Push notifications are unavailable on this browser or site."}
                </p>
            </div>
        </div>
    );
};

export default NotificationSettings;

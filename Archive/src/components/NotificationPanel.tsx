import { useProfiles } from '../utils/useLiveDocuments';
import './ChatList.css';
import { useEffect, useRef, type RefObject, useState } from 'react';
import { BsXCircle } from 'react-icons/bs';
import { Link, useNavigate } from 'react-router-dom';
import { activityPeriod } from '../utils/activityDates';
import { useSignedInUser } from '../auth/UserAuthContext';
import { notificationService } from '../services/notification.service';
import { logError } from '../utils/logger';
import type { ActivityNotification, NotificationPreferences } from '../types';
import placeholder from '../assets/pfp_placeholder.png';
import LoadingSpinner from './LoadingSpinner';
import './Modal.css';

const pageSize = 20;
// All three likes share a switch in Settings, but each row tells you what was liked.
const descriptions = {
    postLike: 'Liked your post',
    commentLike: 'Liked your comment',
    replyLike: 'Liked your reply',
    comment: 'Commented on your post',
    reply: 'Replied to you',
    follow: 'Started following you'
};

interface ActivityListProps {
    preferences: NotificationPreferences;
    onClose: () => void;
}

// Only subscribe to the full list while the drawer is open.
const ActivityList = ({ preferences, onClose }: ActivityListProps) => {
    const { uid } = useSignedInUser();
    // How many of the newest entries to keep up to date while the drawer is open.
    const [size, setSize] = useState(pageSize);
    const [activity, setActivity] = useState<ActivityNotification[]>([]);

    // Profiles are keyed by UID so a username change still points to the same account.
    const profiles = useProfiles(activity.map(item => item.actorId));

    // Keep track of whether there's another page separately from whether the current one is still loading.
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        // Returning the unsubscribe function stops the previous listener when Load older changes the page size.
        return notificationService.subscribeToActivity(uid, preferences, size, (items, more) => {
            setActivity(items);
            setHasMore(more);
            setLoading(false);
            setFailed(false);
        }, error => {
            logError("Couldn't load activity", error);
            setFailed(true);
            setLoading(false);
        });
    }, [uid, preferences, size]);

    // Rebuild the sections at midnight if the drawer stays open overnight.
    const [today, setToday] = useState(() => new Date());
    useEffect(() => {
        const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
        const timer = window.setTimeout(() => setToday(new Date()), tomorrow.getTime() - Date.now());
        return () => window.clearTimeout(timer);
    }, [today]);

    // Firestore already returns newest first. Group all loaded pages together so a heading appears once.
    const groups = new Map<string, ActivityNotification[]>();
    for (const item of activity) {
        const period = activityPeriod(item.createdAt, today);
        const rows = groups.get(period);
        if (rows) rows.push(item);
        else groups.set(period, [item]);
    }

    // Home uses the entry's ID to open the right post, thread or profile. Read entries keep their spot and lose the dot.
    const renderActivity = (item: ActivityNotification) => {
        const profile = profiles[item.actorId];

        return (
            <Link key={item.id} to={`/?activity=${item.id}`} onClick={onClose}
                className={`chat-list-row${item.read ? '' : ' chat-list-row-unread'}`}>
                <img className="chat-list-pfp" src={profile?.profilePicURL || placeholder} alt="" />
                <span className="chat-list-row-text">
                    <span className="chat-list-username">{profile?.username || 'Archive'}</span>
                    <span className="chat-list-preview">{descriptions[item.type]}</span>
                </span>
                {!item.read && <span className="chat-list-unread-dot" aria-label="Unread" />}
            </Link>
        );
    };

    return (
        <>
            {Array.from(groups, ([period, rows]) => (
                <section key={period} className="notification-group">
                    <h3 className="notification-period">{period}</h3>
                    {rows.map(renderActivity)}
                </section>
            ))}

            {/* Keep the rows already loaded on screen while fetching the next page. */}
            {failed ? (
                <p className="chat-list-message">Couldn't load activity.</p>
            ) : loading ? (
                <LoadingSpinner size="sm" label="Loading activity..." />
            ) : hasMore ? (
                <button className="comment-list-load-more" onClick={() => {
                    setLoading(true);
                    setSize(previous => previous + pageSize);
                }}>Load older activity</button>
            ) : activity.length === 0 && (
                <p className="chat-list-message">No notifications yet.</p>
            )}
        </>
    );
};

interface NotificationPanelProps {
    open: boolean;
    preferences: NotificationPreferences | null;
    preferencesError: boolean;
    bell: RefObject<HTMLButtonElement | null>;
    onClose: () => void;
}

const NotificationPanel = ({ open, bell, onClose, preferences, preferencesError }: NotificationPanelProps) => {
    const navigate = useNavigate();
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);

    // Return keyboard focus to the bell when dismissing the panel.
    const dismiss = () => {
        onClose();
        bell.current?.focus();
    };

    // Start on the X so Tab takes you straight into the notifications when the drawer opens.
    useEffect(() => {
        if (open) closeButton.current?.focus();
    }, [open]);

    useEffect(() => {
        if (!open) return;

        // Dismiss the drawer when clicking or tabbing back to the page. The bell handles its own toggle.
        const outside = (event: PointerEvent | FocusEvent) => {
            const target = event.target as Node;
            if (!panel.current?.contains(target) && !bell.current?.contains(target)) onClose();
        };

        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
                bell.current?.focus();
            }
        };

        document.addEventListener('focusin', outside);
        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', escape);

        // Stop watching the page once the drawer closes so Escape can be used by the next menu or overlay.
        return () => {
            document.removeEventListener('focusin', outside);
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', escape);
        };
    }, [open, bell, onClose]);

    // Keep the drawer mounted for the slide animation. While it's hidden, skip its links and buttons when tabbing.
    return (
        <div className="notification-drawer" inert={!open}>
            <aside id="notifications" ref={panel} className="notification-panel" aria-labelledby="notifications-title">
                <div className="modal-header">
                    <h2 id="notifications-title" className="modal-title">Notifications</h2>
                    <button type="button" ref={closeButton} className="modal-close-button"
                        onClick={dismiss} aria-label="Close notifications">
                        <BsXCircle />
                    </button>
                </div>

                <div className="modal-content">
                    {/* Wait for the user's switches before loading activity so disabled types don't briefly show up. */}
                    {preferencesError ? (
                        <p className="chat-list-message">Couldn't load notification settings.</p>
                    ) : !preferences ? (
                        <LoadingSpinner size="sm" label="Loading notifications..." />
                    ) : open && (
                        <ActivityList preferences={preferences} onClose={onClose} />
                    )}
                </div>

                <div className="modal-footer">
                    <button type="button" className="modal-button modal-button-primary" onClick={() => {
                        onClose();
                        navigate('/settings/notifications');
                    }}>
                        Change settings
                    </button>
                </div>
            </aside>
        </div>
    );
};

export default NotificationPanel;

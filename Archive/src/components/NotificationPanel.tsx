import './ChatList.css';
import { useEffect, useRef, type RefObject, useState } from 'react';
import { BsXCircle } from 'react-icons/bs';
import { Link, useNavigate } from 'react-router-dom';
import { profileService } from '../services/profile.service';
import { useChats } from '../utils/useChats';
import type { Chat, UserInfo } from '../types';
import placeholder from '../assets/pfp_placeholder.png';
import LoadingSpinner from './LoadingSpinner';
import './Modal.css';

// Looking up senders only when the bell opens. The sidebar only needs the read receipts.
const MessageAlerts = ({ chats, onClose }: { chats: Chat[], onClose: () => void }) => {
    const [profiles, setProfiles] = useState<Record<string, UserInfo>>({});

    useEffect(() => {
        let cancelled = false;

        profileService.getProfilesByUids(chats.map(chat => chat.lastMessage.senderId)).then(found => {
            if (!cancelled) setProfiles(found);
        });

        return () => { cancelled = true; };
    }, [chats]);

    // Opening the conversation marks it read through the existing ChatThread listener.
    return chats.map(chat => {
        const sender = profiles[chat.lastMessage.senderId];

        return (
            <Link key={chat.id} className="chat-list-row" onClick={onClose}
                to={sender ? `/chat/${sender.username}` : '/chat'}>
                <img className="chat-list-pfp" src={sender?.profilePicURL || placeholder} alt="" />
                <span className="chat-list-row-text">
                    <span className="chat-list-username">{sender?.username || 'Messages'}</span>
                    <span className="chat-list-preview">New message</span>
                </span>
                <span className="chat-list-unread-dot" />
            </Link>
        );
    });
};

interface NotificationPanelProps {
    open: boolean;
    chats: Chat[];
    bell: RefObject<HTMLButtonElement | null>;
    onClose: () => void;
}

const NotificationPanel = ({ open, chats, bell, onClose }: NotificationPanelProps) => {
    const { chatsLoading, chatsError } = useChats();
    const navigate = useNavigate();
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);

    // Return keyboard focus to the bell when dismissing the panel.
    const dismiss = () => {
        onClose();
        bell.current?.focus();
    };

    useEffect(() => {
        if (open) closeButton.current?.focus();
    }, [open]);

    useEffect(() => {
        if (!open) return;

        // Clicking the bell toggles the panel itself. Other outside clicks dismiss it.
        const outside = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!panel.current?.contains(target) && !bell.current?.contains(target)) onClose();
        };

        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
                bell.current?.focus();
            }
        };

        document.addEventListener('pointerdown', outside);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('keydown', escape);
        };
    }, [open, bell, onClose]);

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
                    {chatsLoading ? (
                        <LoadingSpinner size="sm" label="Loading notifications..." />
                    ) : chatsError ? (
                        <p className="chat-list-message">Couldn't load notifications.</p>
                    ) : chats.length === 0 ? (
                        <p className="chat-list-message">No unread messages.</p>
                    ) : open && (
                        <MessageAlerts chats={chats} onClose={onClose} />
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

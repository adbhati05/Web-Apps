import "./LeftSideBar.css";
import { useEffect, useRef, useState } from "react";
import { useSignedInUser } from "../auth/UserAuthContext";
import { useChats } from "../utils/useChats";
import { useNotificationPreferences } from "../utils/useNotificationPreferences";
import { notificationService } from "../services/notification.service";
import { logError } from "../utils/logger";
import NotificationPanel from "./NotificationPanel";
import { Link } from "react-router-dom";
import {
  BsHouseFill,
  BsEasel2Fill,
  BsPlusSquareFill,
  BsPersonFill,
  BsChatFill,
  BsBellFill,
} from "react-icons/bs";

const LeftSideBar = () => {
  const { uid } = useSignedInUser();
  const { chats } = useChats();
  const [open, setOpen] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);

  // The bell follows the activity switches. Chat counts unread messages across conversations, even with push turned off.
  const { preferences, error } = useNotificationPreferences(uid);
  const unreadMessages = chats.reduce((total, chat) => total + chat.unreadCount, 0);
  const [unreadActivity, setUnreadActivity] = useState(false);

  useEffect(() => {
    if (!preferences) return;

    // The sidebar only needs to know if there's a match. NotificationPanel fetches the actual rows when opened.
    return notificationService.subscribeToUnread(uid, preferences, setUnreadActivity, error => {
      logError("Couldn't load unread activity", error);
      setUnreadActivity(false);
    });
  }, [uid, preferences]);

  return (
    <div className="navigation-sidebar">
      <nav className="sidebar-links" aria-label="Main">
        {/* The aria-labels keep the links named for screen readers on mobile, where the visible text labels are hidden and only the icons render. */}
        <Link to="/" className="left-side-bar-button" aria-label="Home">
          <BsHouseFill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Home</span>
        </Link>
        <hr className="left-side-bar-line" />
        <Link to="/styleboard" className="left-side-bar-button" aria-label="Style Board">
          <BsEasel2Fill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Style Board</span>
        </Link>
        <hr className="left-side-bar-line" />
        <Link to="/post" className="left-side-bar-button" aria-label="Post">
          <BsPlusSquareFill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Post</span>
        </Link>
        <hr className="left-side-bar-line" />
        <Link to="/profile" className="left-side-bar-button" aria-label="Profile">
          <BsPersonFill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Profile</span>
        </Link>
        <hr className="left-side-bar-line" />
        <Link to="/chat" className="left-side-bar-button"
          aria-label={unreadMessages ? `Chat, ${unreadMessages} unread ${unreadMessages === 1 ? 'message' : 'messages'}` : 'Chat'}>
          <span className="left-side-bar-icon sidebar-chat-icon">
            <BsChatFill />

            {/* Keep the badge small on mobile. The link's accessible name still includes the full count. */}
            {unreadMessages > 0 && (
              <span className="sidebar-chat-count" aria-hidden="true">{unreadMessages > 99 ? '99+' : unreadMessages}</span>
            )}
          </span>
          <span className="left-side-bar-label">Chat</span>
        </Link>
        <hr className="left-side-bar-line" />
        <button type="button" ref={bell} className="left-side-bar-button" aria-label="Notifications"
          aria-expanded={open} aria-controls="notifications" onClick={() => setOpen(!open)}>
          <BsBellFill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Notifications</span>
          {unreadActivity && <span className="chat-list-unread-dot" aria-label="Unread notifications" />}
        </button>
      </nav>

      {/* Keeping the panel outside the scrolling links lets it span the full sidebar height. */}
      <NotificationPanel preferences={preferences} preferencesError={error} open={open} bell={bell} onClose={() => setOpen(false)} />
    </div>
  );
};

export default LeftSideBar;

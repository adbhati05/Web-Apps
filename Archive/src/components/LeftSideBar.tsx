import "./LeftSideBar.css";
import { useRef, useState } from "react";
import { useSignedInUser } from "../auth/UserAuthContext";
import { isUnread, useChats } from "../utils/useChats";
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

  // The unread indicator works independently of browser notification permission.
  const unread = chats.filter(chat => isUnread(chat, uid));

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
        <Link to="/chat" className="left-side-bar-button" aria-label="Chat">
          <BsChatFill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Chat</span>
        </Link>
        <hr className="left-side-bar-line" />
        <button type="button" ref={bell} className="left-side-bar-button" aria-label="Notifications"
          aria-expanded={open} aria-controls="notifications" onClick={() => setOpen(!open)}>
          <BsBellFill className="left-side-bar-icon" />
          <span className="left-side-bar-label">Notifications</span>
          {unread.length > 0 && <span className="chat-list-unread-dot" aria-label="Unread messages" />}
        </button>
      </nav>

      {/* Keeping the panel outside the scrolling links lets it span the full sidebar height. */}
      <NotificationPanel open={open} chats={unread} bell={bell} onClose={() => setOpen(false)} />
    </div>
  );
};

export default LeftSideBar;

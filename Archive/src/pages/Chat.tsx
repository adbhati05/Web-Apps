import TopBar from "../components/TopBar";
import LeftSideBar from "../components/LeftSideBar";
import ChatList from "../components/ChatList";
import ChatThread from "../components/ChatThread";
import LoadingSpinner from "../components/LoadingSpinner";
import { useState, useEffect } from "react";
import { useParams, Navigate, useSearchParams } from "react-router-dom";
import { useSignedInUser } from "../auth/UserAuthContext";
import { chatService } from "../services/chat.service";
import { followService } from "../services/follow.service";
import { profileService } from "../services/profile.service";
import { useChats } from "../utils/useChats";
import type { UserInfo } from "../types";
import "./Chat.css";
import { logError } from "../utils/logger";

// This page handles both /chat (just the list of people to message) and /chat/:username (an open chat with that user).
// The middle is the open chat (ChatThread), and the right side bar is everyone you can message (ChatList): your existing chats first, then people you follow that you haven't messaged yet.
const Chat = () => {
  // Same useParams idea as the Profile page: :username is whoever the open chat is with, undefined on plain /chat.
  const { username } = useParams<{ username: string }>();
  const userInfo = useSignedInUser();
  const myUid = userInfo.uid;

  const { chats, chatsLoading, chatsError } = useChats();

  // A message push supplies a chat ID. The usual /chat/:username link already has the name we need.
  const [params] = useSearchParams();
  const conversation = params.get("conversation");

  // UIDs of everyone you follow, used for the "start a chat" part of the list.
  const [followingUids, setFollowingUids] = useState<string[]>([]);

  // Profiles of everyone shown in the list (uid -> profile), since chats and follow docs only store UIDs.
  const [profiles, setProfiles] = useState<Record<string, UserInfo>>({});

  // The profile of whoever the open chat is with, looked up from :username.
  const [otherProfile, setOtherProfile] = useState<UserInfo | null>(null);
  const [otherLoading, setOtherLoading] = useState(false);
  const [otherNotFound, setOtherNotFound] = useState(false);

  // Fetches who you follow once. It's a one-time read rather than a listener, so following someone new shows up here after a reload (or the next visit to this page).
  // Only the first page (the FOLLOW_PAGE_SIZE people you followed most recently): this part of the list is just suggestions of who to message, so it doesn't need everyone, and each one costs a profile lookup.
  useEffect(() => {
    followService.getFollowing(myUid)
      .then((page) => setFollowingUids(page.follows.map(({ uid }) => uid)))
      .catch((error) => logError("Failed to load following:", error));
  }, [myUid]);

  // Looks up the profile of everyone in the list. getProfilesByUids is cached, so people who are already loaded aren't fetched again every time a new message updates the chat list.
  useEffect(() => {
    const otherUids = chats.map((chat) => chat.participantIds.find((uid) => uid !== myUid)!);
    const uids = [...otherUids, ...followingUids];
    if (uids.length === 0) return;

    let cancelled = false;
    profileService.getProfilesByUids(uids).then((found) => {
      if (!cancelled) setProfiles(found);
    });

    return () => {
      cancelled = true;
    };
  }, [chats, followingUids, myUid]);

  // Resolves :username to a profile whenever the open chat changes. Same cancelled flag as the Profile page, so clicking quickly between chats can't show the wrong person.
  useEffect(() => {
    if (!username) {
      setOtherProfile(null);
      setOtherNotFound(false);
      return;
    }

    let cancelled = false;
    setOtherLoading(true);
    setOtherNotFound(false);

    profileService.getProfileByUsername(username)
      .then((found) => {
        if (cancelled) return;
        setOtherProfile(found);
        setOtherNotFound(!found);
      })
      .catch((error) => {
        logError("Failed to load chat user:", error);
        if (!cancelled) setOtherNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setOtherLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [username]);

  // Resolve a browser or drawer link against this account's chats before opening the current username.
  if (conversation && !chatsLoading) {
    const chat = chats.find(item => item.id === conversation);
    const other = chat?.participantIds.find(uid => uid !== myUid);

    // The chat may have been deleted or the browser may now be signed into a different account.
    if (!other) return <Navigate to="/chat" replace />;
    if (profiles[other]) return <Navigate to={`/chat/${profiles[other].username}`} replace />;
  }

  // You can't chat with yourself (the rules block it too), so /chat/<your own username> just goes back to the list.
  if (username && username.toLowerCase() === userInfo.username) {
    return <Navigate to="/chat" replace />;
  }

  // The open chat's doc, if the two of you have messaged before. It's undefined for a brand-new chat, which ChatThread handles (the doc gets created with the first message).
  const activeChat = myUid && otherProfile
    ? chats.find((chat) => chat.id === chatService.getChatId(myUid, otherProfile.uid))
    : undefined;

  return (
    <div>
      <TopBar />
      {/* chat-thread-open tells the CSS that a chat is open. At smaller screen sizes only one of the two panes fits, so it decides whether the chat or the list is the one showing (same idea as the Settings page). */}
      <div className={`chat-main-layout${username ? " chat-thread-open" : ""}`}>
        <LeftSideBar />
        <div className="chat-container">
          {!username ? (
            <div className="chat-empty-state">
              <h2 className="chat-empty-state-title">Your messages</h2>
              <p className="chat-empty-state-text">Pick someone from the list to start chatting, or use the Message button on anyone's profile.</p>
            </div>
          ) : otherLoading ? (
            <LoadingSpinner label="Loading chat..." />
          ) : otherNotFound || !otherProfile ? (
            <p className="chat-message">This user doesn't exist.</p>
          ) : (
            // key resets the thread (draft, messages, listener) when switching from one chat to another.
            <ChatThread key={otherProfile.uid} myUid={myUid} otherProfile={otherProfile} chat={activeChat} />
          )}
        </div>
        <div className="chat-right-side-bar">
          <ChatList
            myUid={myUid}
            chats={chats}
            followingUids={followingUids}
            profiles={profiles}
            activeUid={otherProfile?.uid}
            loading={chatsLoading}
            error={chatsError}
          />
        </div>
      </div>
    </div>
  );
};

export default Chat;

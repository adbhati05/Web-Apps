import TopBar from "../components/TopBar";
import LeftSideBar from "../components/LeftSideBar";
import ProfileHeader from "../components/ProfileHeader";
import ProfilePostGrid from "../components/ProfilePostGrid";
import PostOverlay from "../components/PostOverlay";
import LoadingSpinner from "../components/LoadingSpinner";
import { useAlert } from "../alerts/AlertContext";
import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useSignedInUser, useUserAuth } from "../auth/UserAuthContext";
import { profileService } from "../services/profile.service";
import { postService, type PostCursor } from "../services/post.service";
import { followService } from "../services/follow.service";
import type { Post, UserInfo } from "../types";
import "./Profile.css";
import { logError } from "../utils/logger";

// This page handles both /profile (your own) and /profile/:username (anyone's). It fetches the profile and that user's posts, then hands them to ProfileHeader and ProfilePostGrid.
const Profile = () => {
  // useParams reads the :username part of the URL defined in routes.tsx. On plain /profile there's no parameter, so it comes back undefined.
  const { username } = useParams<{ username: string }>();
  const userInfo = useSignedInUser();
  const { requireVerification } = useUserAuth();
  const { showAlert } = useAlert();
  const navigate = useNavigate();

  // It's your own profile either on plain /profile or when the URL happens to be your own username.
  const isOwnProfile = !username || username.toLowerCase() === userInfo.username;
  const ownUid = userInfo.uid;

  // Only other users' profiles are stored here. Your own comes straight from the auth context, which listens to your user doc, so it's already up to date after an edit in Settings or a follow.
  const [otherProfile, setOtherProfile] = useState<UserInfo | null>(null);
  const profile = isOwnProfile ? userInfo : otherProfile;

  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  // The same pagination state as the feed (see PostFeed): where the last loaded page of the grid ended, whether there's another page, whether one is loading, and whether the last attempt failed.
  const [cursor, setCursor] = useState<PostCursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadMore, setLoadMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);

  // The box under the grid. Scrolling near it loads the next page.
  const gridEndRef = useRef<HTMLDivElement>(null);

  // Whose posts are in the grid right now. A later page that finishes loading after you've clicked through to another profile is thrown away instead of being added to the wrong grid (same idea as the cancelled flag below).
  const gridUidRef = useRef<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(false);

  // Which post (if any) is open in the PostOverlay.
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);

  // Whether you follow the profile being viewed. Only used on other users' profiles.
  const [following, setFollowing] = useState(false);

  // Mirrors PostCard.handleLike: the button and the follower count change immediately, then get reconciled with (or rolled back to) what the server says.
  const handleFollow = async () => {
    if (!following && !requireVerification("follow people")) return;

    if (!otherProfile) return;

    const wasFollowing = following;
    const adjustFollowerCount = (delta: number) =>
      setOtherProfile(prev => prev && { ...prev, followerCount: (prev.followerCount ?? 0) + delta });

    setFollowing(!wasFollowing);
    adjustFollowerCount(wasFollowing ? -1 : 1);

    try {
      // toggleFollow checks the server, so its return value is the true new state, in case this page's initial state was stale.
      const nowFollowing = await followService.toggleFollow(ownUid, otherProfile.uid);
      if (nowFollowing !== !wasFollowing) {
        setFollowing(nowFollowing);
        adjustFollowerCount(nowFollowing ? 1 : -1);
      }
    } catch (error) {
      logError("Failed to toggle follow:", error);
      setFollowing(wasFollowing);
      adjustFollowerCount(wasFollowing ? 1 : -1);

      // The rollback above puts the button back, and the alert says why, so it doesn't just look like the click didn't register.
      showAlert("error", wasFollowing ? "Couldn't unfollow. Try again." : "Couldn't follow. Try again.");
    }
  };

  useEffect(() => {
    // If the URL changes mid-fetch (clicking from one profile to another), the old fetch can finish after the new one started.
    // The cleanup at the bottom flips this flag for the old fetch, so its results are thrown away instead of overwriting the new profile.
    let cancelled = false;

    const fetchProfile = async () => {
      setLoading(true);
      setNotFound(false);
      setError(false);

      // Closing the post overlay if it's open, since this effect also runs when a username link inside it takes you to another profile.
      setSelectedPost(null);

      try {
        let uid = ownUid;

        if (!isOwnProfile) {
          // fresh = true skips the profile cache, so the counts and bio on the page are always current.
          const fetched = await profileService.getProfileByUsername(username!, true);
          if (cancelled) return;

          if (!fetched) {
            setOtherProfile(null);
            setNotFound(true);
            return;
          }

          // Fetched alongside the profile so the Follow button shows the right label as soon as the page renders.
          const isFollowingThem = await followService.isFollowing(ownUid, fetched.uid);
          if (cancelled) return;

          setOtherProfile(fetched);
          setFollowing(isFollowingThem);
          uid = fetched.uid;
        }

        // Only the first page of the grid; the rest loads on scroll (loadMorePosts below).
        const page = await postService.getPostsByUser(uid);
        if (!cancelled) {
          gridUidRef.current = uid;
          setPosts(page.posts);
          setCursor(page.cursor);
          setHasMore(page.hasMore);
          setLoadMoreFailed(false);
        }
      } catch (error) {
        logError("Failed to load profile:", error);
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchProfile();

    return () => {
      cancelled = true;
    };
  }, [username, isOwnProfile, ownUid]);

  // Fetches the next page of the grid and adds it to the end, the same way loadMorePosts works in the feed (duplicates skipped, a failure shows an alert and leaves the Load more button as the retry).
  const loadMorePosts = useCallback(async () => {
    const uid = gridUidRef.current;
    if (loadMore || !hasMore || !cursor || !uid) return;

    setLoadMore(true);
    setLoadMoreFailed(false);
    try {
      const page = await postService.getPostsByUser(uid, cursor);
      if (gridUidRef.current !== uid) return; // The profile changed while this page was loading.

      setPosts(prev => {
        const loadedIds = new Set(prev.map(post => post.id));
        return [...prev, ...page.posts.filter(post => !loadedIds.has(post.id))];
      });
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } catch (error) {
      logError("Failed to load more posts:", error, { uid });
      showAlert("error", "Couldn't load more posts. Try again.");
      setLoadMoreFailed(true);
    } finally {
      setLoadMore(false);
    }
  }, [loadMore, hasMore, cursor, showAlert]);

  // Loads the next page when the end of the grid is within 400px of view, the same IntersectionObserver setup as the feed.
  // root is the profile's own scroll box (.profile-container, see Profile.css), since the page scrolls inside it rather than with the window.
  useEffect(() => {
    const gridEnd = gridEndRef.current;
    if (!gridEnd || !hasMore || loadMore || loadMoreFailed) return;

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      loadMorePosts();
    }, { root: gridEnd.closest(".profile-container"), rootMargin: "0px 0px 400px 0px" });

    observer.observe(gridEnd);
    return () => observer.disconnect();
  }, [hasMore, loadMore, loadMoreFailed, loadMorePosts, loading]);

  // Keeping the grid in sync when you edit or delete one of your posts from the overlay. Same subscription as the feed's. The post count in the header comes from postCount on the user doc, which deletePost lowers in the same batch.
  // Changes to posts that aren't on this profile don't match any post here, so they're ignored.
  useEffect(() => {
    return postService.subscribeToPostChanges((change) => {
      if (change.type === "updated") {
        setPosts(prev => prev.map(post => post.id === change.post.id ? change.post : post));
      } else {
        setPosts(prev => prev.filter(post => post.id !== change.postId));
      }
    });
  }, []);

  return (
    <div>
      <TopBar />
      <div className="profile-main-layout">
        <div className="profile-left-side-bar">
          <LeftSideBar />
        </div>
        <div className="profile-container">
          {loading ? (
            <LoadingSpinner label="Loading profile..." />
          ) : error ? (
            <p className="profile-message">Couldn't load this profile.</p>
          ) : notFound || !profile ? (
            <p className="profile-message">This profile doesn't exist.</p>
          ) : (
            <div className="profile-content">
              <ProfileHeader
                profile={profile}
                // postCount is the real total (the grid only holds the pages loaded so far). User docs from before postCount existed fall back to the loaded posts until they're backfilled.
                postCount={profile.postCount ?? posts.length}
                isOwnProfile={isOwnProfile}
                onEditClick={() => navigate("/settings/edit-profile")}
                onStyleBoardClick={() => navigate("/styleboard")}
                isFollowing={following}
                onFollowClick={handleFollow}
                // Opens your chat with this user. Nothing is written until the first message is sent, so just looking at the chat doesn't add an empty one to their list.
                onMessageClick={() => navigate(`/chat/${profile.username}`)}
              />
              <ProfilePostGrid posts={posts} hasMore={hasMore} onPostClick={(post) => setSelectedPost(post)} />

              {/* Only shown while there's another page, same as the feed's end box. The button is the fallback for when loading on scroll fails. */}
              {hasMore && (
                <div className="profile-grid-end" ref={gridEndRef}>
                  {loadMore ? (
                    <LoadingSpinner size="sm" label="Loading more posts..." />
                  ) : (
                    <button className="profile-load-more" onClick={loadMorePosts}>Load more</button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* The overlay sits outside the layout box, same as on Home, since its backdrop is fixed to the viewport. */}
      {selectedPost && (
        <PostOverlay post={selectedPost} onClose={() => setSelectedPost(null)} />
      )}
    </div>
  );
};

export default Profile;

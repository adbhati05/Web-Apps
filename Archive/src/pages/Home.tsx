import TopBar from "../components/TopBar";
import LeftSideBar from "../components/LeftSideBar";
import RightSideBar from "../components/RightSideBar";
import PostFeed from "../components/PostFeed";
import PostOverlay from "../components/PostOverlay";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSignedInUser } from "../auth/UserAuthContext";
import { useAlert } from "../alerts/AlertContext";
import { notificationService } from "../services/notification.service";
import { profileService } from "../services/profile.service";
import { postService } from "../services/post.service";
import { logError } from "../utils/logger";
import type { Post } from "../types";
import "./Home.css";

const Home = () => {
  const { uid } = useSignedInUser();
  const { showAlert } = useAlert();
  const [params] = useSearchParams();
  const activityId = params.get("activity");
  const navigate = useNavigate();

  // The IDs tell PostOverlay which row to bring to the top, even when it's past the first page.
  const [focus, setFocus] = useState<{ commentId?: string, replyId?: string }>({});
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);

  // Which of the selected post's pieces the comment box starts attached to, when the overlay was opened from a piece's Comment option. undefined for a regular comment.
  const [selectedPieceIndex, setSelectedPieceIndex] = useState<number | undefined>(undefined);

  // A browser alert and a drawer row use the same private activity ID.
  // Resolve the current profile or post before navigating, since either may have been deleted.
  useEffect(() => {
    if (!activityId) return;
    let cancelled = false;

    const openActivity = async () => {
      const item = await notificationService.openActivity(uid, activityId);
      if (cancelled) return;

      if (item?.type === "follow") {
        // Looking up the current username in case the follower has renamed their account.
        const profile = await profileService.getProfileByUid(item.actorId, true);
        if (cancelled) return;
        if (profile) return navigate(`/profile/${profile.username}`, { replace: true });
      } else if (item?.postId) {
        const post = await postService.getPost(item.postId);
        if (cancelled) return;
        if (post) {
          setFocus({ commentId: item.commentId, replyId: item.replyId });
          setSelectedPieceIndex(undefined);
          setSelectedPost(post);

          // Remove the activity ID from the URL so refreshing Home doesn't reopen this post.
          return navigate("/", { replace: true });
        }
      }

      showAlert("info", "That activity is no longer available.");
      navigate("/", { replace: true });
    };

    openActivity().catch(error => {
      if (cancelled) return;
      logError("Couldn't open notification", error);
      showAlert("error", "Couldn't open this notification. Try again.");
      navigate("/", { replace: true });
    });

    return () => { cancelled = true; };
  }, [activityId, uid, navigate, showAlert]);

  // Opening a post from the feed clears any thread we previously opened from Notifications.
  const openOverlay = (post: Post, pieceIndex?: number) => {
    setFocus({});
    setSelectedPost(post);
    setSelectedPieceIndex(pieceIndex);
  };

  return (
    <div>
      <TopBar />
      <div className="home-main-layout">
        <LeftSideBar />
        <div className="post-feed">
          <PostFeed onCommentClick={(post) => openOverlay(post)} onPieceCommentClick={(post, pieceIndex) => openOverlay(post, pieceIndex)} />
        </div>
        <div className="home-right-side-bar">
          <RightSideBar />
        </div>
      </div>
      {/* The overlay sits outside the layout box now, since its backdrop is fixed to the viewport and covers the top bar as well. */}
      {selectedPost && (
        <PostOverlay key={selectedPost.id} post={selectedPost} {...focus} initialPieceIndex={selectedPieceIndex} onClose={() => setSelectedPost(null)} />
      )}
    </div>
  );
};

export default Home;
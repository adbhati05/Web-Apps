import "./PostDescription.css";
import { useState } from "react";
import PostFields from "./PostFields";
import { postService } from "../services/post.service";
import { useSignedInUser } from "../auth/UserAuthContext";
import { ImageProcessingError } from "../services/storage.service";
import { logError } from "../utils/logger";
import { cleanPieces, getPiecesProblem } from "../utils/pieces";
import type { PostPiece } from "../types";

interface PostDescriptionProps {
  imagePreview: string | null;
  onSuccess: () => void;
  onError: (error: string | null) => void;
}

const PostDescription = ({ imagePreview, onSuccess, onError }: PostDescriptionProps) => {
  // The signed-in user's profile, which createPost stores the author's username from. It comes from the auth context, so there's nothing to fetch here.
  const userInfo = useSignedInUser();

  // Everything typed into PostFields, plus a loading state for when the post is being created. Posts start without piece details.
  const [caption, setCaption] = useState<string>("");
  const [pieces, setPieces] = useState<PostPiece[]>([]);
  const [detailsEnabled, setDetailsEnabled] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  // The first thing still missing, shown next to the Post button. The button stays disabled until there's nothing left.
  const missing = !imagePreview ? "Add a photo to post"
    : !caption.trim() ? "Add a caption to post"
    : getPiecesProblem(pieces, detailsEnabled);

  // This function will take all the data entered by the user and leverage postService's functions to register that data into the database and storage bucket.
  const handleCreatePost = async () => {
    if (!imagePreview || missing || loading) return;

    setLoading(true);
    onError(null);

    try {
      // The new post isn't needed here (the feed fetches posts itself), so the return value is ignored.
      await postService.createPost(
        caption.trim(),
        cleanPieces(pieces, detailsEnabled),
        detailsEnabled && pieces.length > 0, // hasDetails covers the whole post, so it needs at least one piece to describe.
        imagePreview, // postService.createPost expects a URL
        userInfo
      );

      // Reset form on success, throw an error otherwise
      setCaption("");
      setPieces([]);
      setDetailsEnabled(false);
      onSuccess(); // The Post page shows the "Post created!" alert.
    } catch (error) {
      logError("Error creating post:", error);
      onError(error instanceof ImageProcessingError ? error.message : "Couldn't create your post. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="post-description-container">
      {/* Only this part scrolls on wide screens, so the photo and the Post bar stay put. */}
      <div className="post-description-fields">
        <PostFields
          caption={caption}
          onCaptionChange={setCaption}
          pieces={pieces}
          onPiecesChange={setPieces}
          detailsEnabled={detailsEnabled}
          onDetailsEnabledChange={setDetailsEnabled}
        />
      </div>

      {/* Always in view, with whatever is still missing next to the button. */}
      <div className="create-post-button-container">
        <span className="post-status" role="status">{missing ?? "Ready to post"}</span>
        <button type="button" className="create-post-button" onClick={handleCreatePost} disabled={!!missing || loading}>
          {loading ? "Posting..." : "Post"}
        </button>
      </div>
    </div>
  );
};

export default PostDescription;

import TopBar from "../components/TopBar";
import LeftSideBar from "../components/LeftSideBar";
import PieceThumbnail, { type RenderThumbnail } from "../components/PieceThumbnail";
import PostOverlay from "../components/PostOverlay";
import FitBoard from "../components/FitBoard";
import ArchiveSideBar from "../components/ArchiveSideBar";
import AddPieceOverlay from "../components/AddPieceOverlay";
import FitFormOverlay from "../components/FitFormOverlay";
import { useState, useEffect, useMemo } from "react";
import { useSignedInUser, useUserAuth } from "../auth/UserAuthContext";
import { useAlert } from "../alerts/AlertContext";
import { archiveService } from "../services/archive.service";
import { FIT_SECTIONS, fitService, getFitLabel } from "../services/fit.service";
import type { ArchivedPiece, Fit, FitPiece, PieceDetail, Post } from "../types";
import "./StyleBoard.css";
import { logError } from "../utils/logger";
import { getCurrentPiece } from "../utils/pieces";
import { useLiveDocuments } from "../utils/useLiveDocuments";

// This page is the user's style board: the planned fits in the middle (FitBoard) and their archive of pieces in the right side bar (ArchiveSideBar).
// Pieces get into the archive by favoriting them from posts on the feed or adding your own, and fits are planned from the archive's pieces.
// Both lists are private and come from onSnapshot listeners, so adding, editing, or removing anything shows up here on its own.
const StyleBoard = () => {
  const userInfo = useSignedInUser();
  const { requireVerification } = useUserAuth();
  const { showAlert } = useAlert();
  const myUid = userInfo.uid;

  // The archive feeds both the sidebar and the piece picker in the fit form.
  const [archive, setArchive] = useState<ArchivedPiece[]>([]);
  const [archiveLoading, setArchiveLoading] = useState(true);
  const [archiveError, setArchiveError] = useState(false);

  // Fits load separately so you can still browse the archive if the board fails to load.
  const [fits, setFits] = useState<Fit[]>([]);
  const [fitsLoading, setFitsLoading] = useState(true);
  const [fitsError, setFitsError] = useState(false);

  // Which overlay is open: the add-piece one, or the fit form ("new" for planning a new fit, or the fit being edited).
  const [addPieceOpen, setAddPieceOpen] = useState(false);
  const [fitFormTarget, setFitFormTarget] = useState<Fit | "new" | null>(null);

  // Opening the original post leaves the fit draft in place underneath it.
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);

  // Older fits only saved the archive ID. Use the matching favorite while it's still in the archive.
  const favoritePosts = useMemo(() => new Map(archive
    .filter(piece => piece.source === "favorite")
    .map(piece => [piece.id, piece.postId])), [archive]);

  // Newer fits keep the post ID on the piece itself, so removing the favorite doesn't take the photo out of the fit.
  const getSourceId = (piece: ArchivedPiece | FitPiece) => {
    const postId = "archiveId" in piece
      ? piece.postId ?? favoritePosts.get(piece.archiveId)
      : favoritePosts.get(piece.id);

    // Only a single post ID can be used here. Personal pieces have no source to look up.
    return typeof postId === "string" && postId && !postId.includes("/") ? postId : null;
  };

  // The original posts by ID. These share their listeners with the thumbnails, so the names and photos come from the same reads.
  const [sourcePosts, setSourcePosts] = useState<Record<string, Post | null>>({});
  const savedPieces = [...archive, ...fits.flatMap((fit) => Object.values(fit.sections).flat())];
  const sourceIds = savedPieces.map(getSourceId).filter((id) => id !== null);

  useLiveDocuments(sourceIds, archiveService.subscribeToSource, (postId, post) => {
    setSourcePosts((prev) => ({ ...prev, [postId]: post }));
  });

  // Swap in each piece's current name and details before anything renders. The sidebar, picker, cards and fit form all read from these.
  const showCurrent = <T extends ArchivedPiece | FitPiece>(piece: T) => getCurrentPiece(piece, sourcePosts[getSourceId(piece) ?? ""]);
  const currentArchive = archive.map(showCurrent);
  const currentFits = fits.map((fit) => {
    const sections = { ...fit.sections };
    for (const { key } of FIT_SECTIONS) {
      if (sections[key]) sections[key] = sections[key].map(showCurrent);
    }

    return { ...fit, sections };
  });

  const renderThumbnail: RenderThumbnail = (piece) => {
    const postId = getSourceId(piece);
    if (!postId) return null;

    return <PieceThumbnail key={postId} postId={postId} name={piece.name} onOpen={setSelectedPost} />;
  };

  // Below 900px only one of the two lists fits next to the nav, so tabs at the top switch between them (see StyleBoard.css). Above that, both always show and the tabs are hidden.
  const [activeTab, setActiveTab] = useState<"fits" | "archive">("fits");

  // Starts both listeners when the page opens. The cleanup unsubscribes them when leaving the page, same as the chat listeners.
  useEffect(() => {
    const unsubscribeArchive = archiveService.subscribeToArchive(
      myUid,
      (pieces) => {
        setArchive(pieces);
        setArchiveLoading(false);
      },
      (error) => {
        logError("Failed to load archive:", error);
        setArchiveError(true);
        setArchiveLoading(false);
      }
    );

    const unsubscribeFits = fitService.subscribeToFits(
      myUid,
      (updatedFits) => {
        setFits(updatedFits);
        setFitsLoading(false);
      },
      (error) => {
        logError("Failed to load fits:", error);
        setFitsError(true);
        setFitsLoading(false);
      }
    );

    // Both lists belong to this account. Stop listening before loading another user's board.
    return () => {
      unsubscribeArchive();
      unsubscribeFits();
    };
  }, [myUid]);

  // The handlers below are what the overlays call. Each one shows a success alert when it works. When it fails, it shows an error alert and re-throws, so the overlay knows to stay open with the form filled in.
  const handleAddPiece = async (piece: PieceDetail, hasDetails: boolean) => {
    try {
      await archiveService.addOwnPiece(userInfo.uid, userInfo.username, piece, hasDetails);
      showAlert("success", "Added to your collection.");
    } catch (error) {
      logError("Failed to add piece:", error);
      showAlert("error", "Couldn't add that piece. Try again.");
      throw error;
    }
  };

  const handleRemovePiece = async (piece: ArchivedPiece) => {
    try {
      await archiveService.removePiece(myUid, piece.id);
      showAlert("success", `Removed ${piece.name} from your collection.`);
    } catch (error) {
      logError("Failed to remove piece:", error);
      showAlert("error", "Couldn't remove that piece. Try again.");
    }
  };

  const handleSaveFit = async (name: string, sections: Fit["sections"]) => {
    if (!fitFormTarget) return;
    try {
      if (fitFormTarget === "new") {
        await fitService.createFit(myUid, name, sections);
        showAlert("success", "Fit added to your board.");
      } else {
        await fitService.updateFit(myUid, fitFormTarget, name, sections);
        showAlert("success", "Fit updated.");
      }
    } catch (error) {
      logError("Failed to save fit:", error);
      showAlert("error", "Couldn't save your fit. Try again.");
      throw error;
    }
  };

  const handleDeleteFit = async () => {
    if (!fitFormTarget || fitFormTarget === "new") return;
    try {
      await fitService.deleteFit(myUid, fitFormTarget.id);
      showAlert("success", "Fit deleted.");
    } catch (error) {
      logError("Failed to delete fit:", error);
      showAlert("error", "Couldn't delete your fit. Try again.");
      throw error;
    }
  };

  // What the fit in the form is called without a name: its own spot on the board when editing, or the next spot when planning a new one.
  const editingIndex = fitFormTarget && fitFormTarget !== "new" ? fits.findIndex((fit) => fit.id === fitFormTarget.id) : -1;
  const fitFormLabel = editingIndex >= 0 ? getFitLabel({ ...fits[editingIndex], name: undefined }, editingIndex) : `Fit #${fits.length + 1}`;

  // The Fits/Collection tabs, rendered at the top of both panes (only one pane shows at a time below 900px, and the tabs are hidden above that).
  const tabs = (
    <div className="style-board-tabs" role="tablist">
      <button role="tab" aria-selected={activeTab === "fits"} className={`style-board-tab${activeTab === "fits" ? " style-board-tab-active" : ""}`} onClick={() => setActiveTab("fits")}>
        Fits
      </button>
      <button role="tab" aria-selected={activeTab === "archive"} className={`style-board-tab${activeTab === "archive" ? " style-board-tab-active" : ""}`} onClick={() => setActiveTab("archive")}>
        Collection
      </button>
    </div>
  );

  return (
    <div>
      <TopBar />
      {/* style-board-archive-open tells the CSS which pane the tabs picked, same idea as the chat page's chat-thread-open class. */}
      <div className={`style-board-main-layout${activeTab === "archive" ? " style-board-archive-open" : ""}`}>
        <LeftSideBar />
        <div className="style-board-container">
          {tabs}
          <FitBoard
            renderThumbnail={renderThumbnail}
            fits={currentFits}
            loading={fitsLoading}
            error={fitsError}
            onAddClick={() => requireVerification("create a fit") && setFitFormTarget("new")}
            onFitClick={(fit) => setFitFormTarget(fit)}
          />
        </div>
        <div className="style-board-right-side-bar">
          {tabs}
          <ArchiveSideBar
            renderThumbnail={renderThumbnail}
            pieces={currentArchive}
            loading={archiveLoading}
            error={archiveError}
            onAddClick={() => requireVerification("add a piece") && setAddPieceOpen(true)}
            onRemove={handleRemovePiece}
          />
        </div>
      </div>

      {/* The overlays sit outside the layout box, same as the post overlay, since their backdrops cover the whole viewport. */}
      {addPieceOpen && (
        <AddPieceOverlay onClose={() => setAddPieceOpen(false)} onAdd={handleAddPiece} />
      )}

      {fitFormTarget && (
        <FitFormOverlay
          // key resets the form's drafts when switching straight from one fit to another.
          key={fitFormTarget === "new" ? "new" : fitFormTarget.id}
          archive={currentArchive}
          renderThumbnail={renderThumbnail}
          viewingPost={!!selectedPost}
          fit={fitFormTarget === "new" ? undefined : fitFormTarget}
          defaultLabel={fitFormLabel}
          onClose={() => setFitFormTarget(null)}
          onSave={handleSaveFit}
          onDelete={fitFormTarget === "new" ? undefined : handleDeleteFit}
        />
      )}

      {/* The original outfit stays visible on phones too, since the board only shows a thumbnail. */}
      {selectedPost && (
        <PostOverlay post={selectedPost} showMobilePhoto onClose={() => setSelectedPost(null)} />
      )}
    </div>
  );
};

export default StyleBoard;

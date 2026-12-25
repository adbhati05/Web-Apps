import "./PostFields.css";
import { useId, useState } from "react";
import { BsCheckSquare, BsChevronDown, BsDashCircle, BsPlusLg, BsSquare } from "react-icons/bs";
import { CAPTION_MAX, PIECES_MAX, PIECE_FIELD_MAX } from "../utils/limits";
import { emptyPiece, getFilledDetails } from "../utils/pieces";
import type { PieceDetail, PostPiece } from "../types";

// The caption and pieces of a post, shared by the Post page (PostDescription) and the Edit post form (EditPostOverlay) so the two always look and work the same.
// Each form keeps the values itself, since it decides when they can be saved.
interface PostFieldsProps {
  caption: string;
  onCaptionChange: (caption: string) => void;
  pieces: PostPiece[];
  onPiecesChange: (pieces: PostPiece[]) => void;
  detailsEnabled: boolean; // Details are all or nothing: either every piece on the post has some, or none do.
  onDetailsEnabledChange: (enabled: boolean) => void;
}

// The rows in each piece's dropdown, in the order PieceItem lists them. The fields have no border, so the placeholders are what shows they can be typed in.
const detailFields: { key: Exclude<keyof PieceDetail, "name">; label: string; placeholder: string }[] = [
  { key: "price", label: "Price", placeholder: "Add price" },
  { key: "size", label: "Size", placeholder: "Add size" },
  { key: "materials", label: "Materials", placeholder: "Add materials" },
  { key: "dateAcquired", label: "Date acquired", placeholder: "mm/dd/yyyy" },
];

const PostFields = ({ caption, onCaptionChange, pieces, onPiecesChange, detailsEnabled, onDetailsEnabledChange }: PostFieldsProps) => {
  const captionId = useId();

  // Which piece's details are showing. Only one is open at a time, which keeps a full outfit short enough to scan.
  const [openPieceId, setOpenPieceId] = useState<string | null>(null);

  // A new piece starts with its name focused (see autoFocus below). If the post has details, its fields open too and the last piece folds up.
  const handleAddPiece = () => {
    if (pieces.length >= PIECES_MAX) return;

    const piece = emptyPiece();
    onPiecesChange([...pieces, piece]);
    setOpenPieceId(piece.id!);
  };

  const handleRemovePiece = (pieceId?: string) => {
    onPiecesChange(pieces.filter(({ id }) => id !== pieceId));
  };

  const handlePieceChange = (pieceId: string | undefined, field: keyof PieceDetail, value: string) => {
    onPiecesChange(pieces.map((piece) => (piece.id === pieceId ? { ...piece, [field]: value } : piece)));
  };

  // Unchecking only hides what was typed, so checking it again brings it back. cleanPieces leaves the hidden details out when saving.
  // Checking it opens the first piece that still needs a detail.
  const handleDetailsToggle = () => {
    onDetailsEnabledChange(!detailsEnabled);
    if (!detailsEnabled) setOpenPieceId(pieces.find((piece) => !getFilledDetails(piece).length)?.id ?? null);
  };

  return (
    <>
      <div className="post-description-header">
        <label className="post-description-label" htmlFor={captionId}>Caption</label>
        <span className="post-description-count">{caption.length}/{CAPTION_MAX}</span>
      </div>
      <textarea
        className="post-caption-input"
        id={captionId}
        placeholder="Write a caption..."
        maxLength={CAPTION_MAX} // Same cap as the rules (see src/utils/limits.ts).
        value={caption}
        onChange={(e) => onCaptionChange(e.target.value)}
      ></textarea>

      <div className="post-description-header post-pieces-header">
        <h2 className="post-description-label">Pieces</h2>
        <span className="post-description-count">{pieces.length} of {PIECES_MAX}</span>
        {/* One choice for the whole post. */}
        <button type="button" role="checkbox" aria-checked={detailsEnabled} className="details-toggle" onClick={handleDetailsToggle}>
          {detailsEnabled ? <BsCheckSquare /> : <BsSquare />}
          Include details
        </button>
      </div>
      {pieces.length === 0 && (
        <p className="post-pieces-hint">Name what you're wearing so people can save it to their own collection.</p>
      )}

      {pieces.map((piece, index) => {
        const open = detailsEnabled && piece.id === openPieceId;
        const name = piece.name.trim() || `Piece ${index + 1}`;

        return (
          <div key={piece.id} className="piece-container">
            {/* The name is always there to edit. The chevron next to it only shows up when the post has details. */}
            <div className="piece-card">
              <div className="piece-row">
                <input
                  className="piece-input-field"
                  type="text"
                  aria-label={`Piece ${index + 1} name`}
                  placeholder="Name this piece"
                  value={piece.name}
                  maxLength={PIECE_FIELD_MAX}
                  autoFocus={piece.id === openPieceId} // Only checked when a piece first appears, so it's true for one you just added but not for the ones a post already had.
                  onChange={(e) => handlePieceChange(piece.id, "name", e.target.value)}
                />
                {detailsEnabled && (
                  <button
                    type="button"
                    className="piece-toggle"
                    aria-expanded={open}
                    aria-label={`${open ? "Hide" : "Show"} details for ${name}`}
                    onClick={() => setOpenPieceId(open ? null : piece.id!)}
                  >
                    <BsChevronDown />
                  </button>
                )}
              </div>

              {/* While folded, this line shows what's filled in, or that the piece still needs something. */}
              {detailsEnabled && !open && (
                <p className="piece-details-summary">{getFilledDetails(piece).join(" · ") || <strong>Needs at least one detail</strong>}</p>
              )}

              {open && (
                <div className="details-container">
                  {detailFields.map(({ key, label, placeholder }) => (
                    <label key={key} className="detail-input-container">
                      <span className="detail-input-label">{label}</span>
                      <input
                        className="detail-input-field"
                        type="text"
                        placeholder={placeholder}
                        value={piece[key] ?? ""}
                        maxLength={PIECE_FIELD_MAX}
                        onChange={(e) => handlePieceChange(piece.id, key, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>

            <button type="button" className="remove-piece-button" onClick={() => handleRemovePiece(piece.id)} aria-label={`Remove ${name}`}>
              <BsDashCircle />
            </button>
          </div>
        );
      })}

      {/* Hidden once the post has the most pieces the rules allow. */}
      {pieces.length < PIECES_MAX && (
        <button type="button" className="add-piece-button" onClick={handleAddPiece}>
          <BsPlusLg /> Add a piece
        </button>
      )}
    </>
  );
};

export default PostFields;

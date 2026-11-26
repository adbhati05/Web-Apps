import "./PostDescription.css";
import { useState } from "react";
import { BsSquare, BsCheckSquare, BsDashCircle } from "react-icons/bs";
import { postService } from "../services/post.service";
import { useSignedInUser } from "../auth/UserAuthContext";
import { ImageProcessingError } from "../services/storage.service";
import { logError } from "../utils/logger";
import { CAPTION_MAX, PIECES_MAX, PIECE_FIELD_MAX } from "../utils/limits";
import { newPieceId } from "../utils/pieces";

// TO-DO: SET UP TWO REACT COMPONENTS THAT WILL BE ERROR AND SUCCESS MESSAGES THAT WILL BE DISPLAYED WHENEVER THE USER ATTEMPTS AN OPERATION SUCH AS CREATING A POST.

interface PostDescriptionProps {
  imagePreview: string | null;
  onSuccess: () => void;
  onError: (error: string | null) => void;
}

const PostDescription = ({ imagePreview, onSuccess, onError }: PostDescriptionProps) => {
  // The signed-in user's profile, which createPost stores the author's username from. It comes from the auth context, so there's nothing to fetch here.
  const userInfo = useSignedInUser();

  // Setting up states that will be used to hold information inputted by user for caption, pieces, and piece details (price, size, materials, date acquired), plus a loading state for when the post is being created.
  // Details are optional, hence the detailsEnabled state to track whether the user has chosen to enter details or not.
  const [caption, setCaption] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [pieces, setPieces] = useState<string[]>([]);
  const [piecesDetails, setPiecesDetails] = useState<string[][]>([]);
  const [detailsEnabled, setDetailsEnabled] = useState<boolean>(false);

  // This function is essentially the push operation, adding a new piece to the top (or end) of the array. If the user chooses to add details for each piece, the corresponding details array will be initialized.
  const handleAddPiece = () => {
    if (pieces.length < PIECES_MAX) {
      setPieces([...pieces, ""]);

      if (detailsEnabled) {
        setPiecesDetails([...piecesDetails, ["", "", "", ""]]); // Initialize with empty strings for: price, size, materials, date acquired
      }
    }
  };

  // This function is essentially the pop operation, removing the most recently added piece from the array.
  const handleRemovePiece = () => {
    if (pieces.length > 0) {
      // Essentially, what slice does here is create a shallow copy of a portion of pieces (the portion in this case being the entire array w/o the last element) and returns it as a new array.
      setPieces(pieces.slice(0, pieces.length - 1));

      // This ensures that if the user toggled the details checkbox and deleted a piece, that piece's corresponding details are also removed.
      if (detailsEnabled && piecesDetails.length > 0) {
        setPiecesDetails(piecesDetails.slice(0, piecesDetails.length - 1));
      }
    }
  };

  // This function populates the specific piece within the array that the user chose with the value they inputted.
  const handlePieceChange = (pieceIndex: number, value: string) => {
    const populatedPieces = [...pieces];
    populatedPieces[pieceIndex] = value;
    setPieces(populatedPieces);
  };

  // This function will be called when the user toggles the details checkbox.
  const handleDetailsToggle = () => {
    // Accessing the next state of detailsEnabled above to ensure React can properly re-render the page depending on if the user toggles the checkbox or not.
    const nextDetailsEnabledState = !detailsEnabled;
    setDetailsEnabled(nextDetailsEnabledState);

    // Here, if the user chooses to enable details and pieces exist (for each piece that exists) an array of 4 empty strings is generated, populating a larger encompassing array (which will then be passed into setPiecesDetails).
    if (
      nextDetailsEnabledState &&
      pieces.length > 0 &&
      piecesDetails.length === 0
    ) {
      const initialDetails = pieces.map(() => ["", "", "", ""]);
      setPiecesDetails(initialDetails);
    }

    // If the user chooses to disable details, the piecesDetails array is cleared.
    if (!nextDetailsEnabledState) {
      setPiecesDetails([]);
    }
  };

  // Similar to the logic above with handlePieceChange, this function will be called below when the user enters info in each of the detail input fields so that each array in the piecesDetails can be populated.
  const handleDetailsChange = (
    pieceIndex: number,
    detailIndex: number,
    value: string
  ) => {
    const populatedDetails = [...piecesDetails];
    populatedDetails[pieceIndex][detailIndex] = value;
    setPiecesDetails(populatedDetails);
  };

  // This function will take all the data entered by the user and leverage postService's functions to register that data into the database and storage bucket.
  const handleCreatePost = async () => {
    // Basic error handling ensuring a photo has been selected and a caption has been entered before allowing the user to create a post (being signed in is guaranteed by ProtectedRoutes).
    if (!imagePreview) {
      onError("Please select a photo for your post.");
      return;
    }

    if (!caption.trim()) {
      onError("Please enter a caption for your post.");
      return;
    }

    if (pieces.some((piece) => !piece.trim())) {
      onError("Please enter a name for every piece.");
      return;
    }

    setLoading(true);
    onError(null);

    // Setting up a const that will hold the pieces info in the format that postService.createPost expects (an array of objects with name, price, size, materials, date acquired properties). 
    // This is generated by mapping over the pieces array and using the current index to access the corresponding details array for each piece in piecesDetails. Default state is just an array with the piece name and 4 empty strings for its details.
    const piecesInfo = pieces.map((piece, index) => {
      const details = piecesDetails[index] || ["", "", "", ""];
      return {
        id: newPieceId(), // Each piece gets its own id, which favorites and comments about the piece point at (see PostPiece in src/types.ts).
        name: piece,
        price: details[0],
        size: details[1],
        materials: details[2],
        dateAcquired: details[3],
      };
    });

    // Leveraging createPost from postService, but doing so in a try-catch block to handle any errors that might arise during post creation.
    try {
      // The new post isn't needed here (the feed fetches posts itself), so the return value is ignored.
      await postService.createPost(
        caption,
        piecesInfo,
        detailsEnabled, // Using detailsEnabled to populate the hasDetails field for each Post object.
        imagePreview, // postService.createPost expects a URL
        userInfo
      );

      // Reset form on success, throw an error otherwise
      setCaption("");
      setPieces([]);
      setPiecesDetails([]);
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
      <label className="post-description-label" htmlFor="post-caption">
        Enter caption:
      </label>
      <textarea
        className="post-caption-input"
        id="post-caption"
        placeholder="Write a caption..."
        maxLength={CAPTION_MAX} // Same cap as the rules (see src/utils/limits.ts).
        rows={4} // Setting the number of rows to four for now.
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
      ></textarea>
      <div className="add-piece-container">
        <hr className="post-description-line" />
        <button className="add-piece-button" onClick={handleAddPiece}>
          Add Piece
        </button>
        <label className="details-label" onClick={handleDetailsToggle}>
          {/* Set it up so that the label is clickable and toggles the details (this ensures the bootstrap icon svgs show). */}
          {detailsEnabled ? <BsCheckSquare /> : <BsSquare />}
          Include details about pieces
        </label>
        <hr className="post-description-line" />
      </div>

      {/* Creating a dynamic list (since pieces can be added or removed) of input fields (accompanied by a remove button) via the map method. */}
      {pieces.map((piece, index) => (
        <div key={index} className="piece-container">
          {/* Here, a new piece input field is created and is identified via the key attribute (React prop that helps with tracking items in a list during re-renders). */}
          <div className="piece-input-container">
            <input
              className="piece-input-field"
              id={`piece-${index}`} // For certain attribute values that need to embed an expression, a template literal is used (set up via a backtick: ``) accompanied by a ${} when embedding.
              type="text"
              value={piece} // Ensuring that the current piece in pieces to be the user's input.
              placeholder={`Enter piece ${index + 1} name...`}
              maxLength={PIECE_FIELD_MAX} // Limiting piece name length to 100 chars (piece details will also be limited to 100 chars per field below).
              onChange={(e) => handlePieceChange(index, e.target.value)} // Creating an event handler to handle populating the array with the inputted value.
            />

            <BsDashCircle className="remove-piece-button" onClick={handleRemovePiece} />
          </div>

          {/* Here 4 detail input fields (price, size, materials, date acquired) are rendered if detailsEnabled is true. */}
          {detailsEnabled && piecesDetails[index] && (
            <div className="details-container">
              <div className="detail-input-container">
                <input
                  className="detail-input-field"
                  type="text"
                  placeholder="Enter price..."
                  maxLength={PIECE_FIELD_MAX}
                  value={piecesDetails[index][0] || ""} // Ensuring that the first element in each array of piecesDetail is set to be the value of the price input.
                  onChange={(e) =>
                    handleDetailsChange(index, 0, e.target.value)
                  }
                />
              </div>

              <div className="detail-input-container">
                <input
                  className="detail-input-field"
                  type="text"
                  placeholder="Enter size..."
                  maxLength={PIECE_FIELD_MAX}
                  value={piecesDetails[index][1] || ""} // Ensuring that the second element in each array of piecesDetail is set to be the value of the size input.
                  onChange={(e) =>
                    handleDetailsChange(index, 1, e.target.value)
                  }
                />
              </div>

              <div className="detail-input-container">
                <input
                  className="detail-input-field"
                  type="text"
                  placeholder="Enter materials..."
                  maxLength={PIECE_FIELD_MAX}
                  value={piecesDetails[index][2] || ""} // Ensuring that the third element in each array of piecesDetail is set to be the value of the materials input.
                  onChange={(e) =>
                    handleDetailsChange(index, 2, e.target.value)
                  }
                />
              </div>

              <div className="detail-input-container">
                <input
                  className="detail-input-field"
                  type="text"
                  placeholder="Enter date acquired... (mm/dd/yyyy)"
                  maxLength={PIECE_FIELD_MAX}
                  value={piecesDetails[index][3] || ""} // Ensuring that the fourth element in each array of piecesDetail is set to be the value of the date acquired input.
                  onChange={(e) =>
                    handleDetailsChange(index, 3, e.target.value)
                  }
                />
              </div>
            </div>
          )}
        </div>
      ))}
      <div className="create-post-button-container">
        <hr className="post-description-line" />
        <button
          className="create-post-button"
          onClick={handleCreatePost} // Invoking the function above when the button is clicked
          disabled={loading} // Set up loading state so that the button is disabled while the post is being created
        >
          {loading ? "Creating..." : "Create Post"}
        </button>
        <hr className="post-description-line" />
      </div>
    </div>
  );
};

export default PostDescription;
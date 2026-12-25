import "./UploadPhotoField.css";
import { BsImage } from "react-icons/bs";
import { useRef } from "react";
import { PHOTO_MAX_MB } from "../utils/limits";

// These props will be used to pass data from the this component to the parent component leveraging it (PostDescription).
interface UploadPhotoFieldProps {
  imagePreview: string | null; // The current image preview, a temporary URL for the picked file (the Post page releases it).
  onImageChange: (previewUrl: string | null) => void; // A callback function that's used to update the image preview in the parent component.
  onRemoveImage: () => void; // A callback function that's used to remove the image preview in the parent component.
  onError: (error: string | null) => void; // A callback function that's used to update the error message in the parent component.
}

const UploadPhotoField = ({
  imagePreview,
  onImageChange,
  onRemoveImage,
  onError
}: UploadPhotoFieldProps) => {
  // Setting up a ref to hold the file input element.
  const fileInputRef = useRef<HTMLInputElement>(null);

  // This function is called when the user selects a file. It checks the file's size, then passes a temporary URL for it to the parent component.
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Extracting the file from the event.
    const file = e.target.files?.[0];

    // Clearing the input right away so picking the same file again (after removing it, for instance) still fires onChange.
    e.target.value = "";
    if (file) {
      // Reported through onError, which the Post page shows as an alert.
      if (file.size > PHOTO_MAX_MB * 1024 * 1024) {
        onError(`That photo is too large (max ${PHOTO_MAX_MB}MB).`);
        return;
      }

      // An object URL points at the file instead of copying all of it into a string, which matters for large phone photos.
      onImageChange(URL.createObjectURL(file));
      onError(null);
    }
  };

  const handleClick = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className="upload-photo-container">
      {/* The input sits outside the field. handleClick clicks it, and inside the field that click would bubble back up and run handleClick again. */}
      <input
        ref={fileInputRef}
        className="upload-photo-input"
        type="file"
        accept="image/*"
        onChange={handleFileChange} // Calling the handleFileChange function when the user selects a file.
        style={{ display: "none" }}
      />
      {imagePreview ? (
        <>
          {/* The whole photo shows, the same as when the post is opened. Replace opens the same picker, and backing out of it keeps the current photo. */}
          <img src={imagePreview} alt="Preview" className="image-preview" />
          <div className="photo-actions">
            <button type="button" className="photo-action-button" onClick={handleClick}>
              Replace
            </button>
            <button type="button" className="photo-action-button" onClick={onRemoveImage}>
              Remove
            </button>
          </div>
        </>
      ) : (
        <div className="upload-photo-field" onClick={handleClick}>
          <BsImage className="upload-photo-icon" />
          {/* A real button so the keyboard can reach it. It has no onClick of its own, since its click bubbles up to the field and opens the picker once. */}
          <button type="button" className="upload-photo-label">
            Choose Photo
          </button>
          <p className="upload-photo-instruction">
            Max file size: {PHOTO_MAX_MB}MB | Accepted formats: JPEG, PNG
          </p>
        </div>
      )}
    </div>
  );
};

export default UploadPhotoField;

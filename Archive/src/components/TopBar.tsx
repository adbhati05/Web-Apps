import "./TopBar.css";
import { BsSearch } from "react-icons/bs";
import pfp_placeholder from "../assets/pfp_placeholder.png";
import { useMenu } from "../utils/useMenu";
import { Link } from "react-router-dom";
import { useUserAuth, useSignedInUser } from "../auth/UserAuthContext";
import { useAlert } from "../alerts/AlertContext";
import { useNavigate } from "react-router-dom";
import { logError } from "../utils/logger";

const TopBar = () => {
  // Home and Settings are links, but the arrow keys move through them and Log out together.
  const { menuOpen, closeMenu, triggerProps, menuContainer } = useMenu();

  // Setting up the log out functionality by leveraging signOut from UserAuthContext.
  const { signOut } = useUserAuth();
  const { showAlert } = useAlert();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    try {
      await signOut();
      navigate("/login"); // Redirect to login page ONLY after logOut() is successful in execution.
    } catch (error) {
      logError("An error occurred while logging out:", error);
      showAlert("error", "Couldn't log you out. Try again.");
    }
  };

  // Retrieving the current user's info to acquire their displayName and profile picture so that both can be displayed in the pfp dropdown button.
  const userInfo = useSignedInUser();
  const displayName = userInfo.displayName || userInfo.username; // Falls back to the username, which every profile has, in case the display name is ever empty.

  return (
    <div className="top-bar-content">
      Archive

      {/* Search has its own shortcut so you can open it without expanding the profile menu. */}
      <Link to="/search" className="pfp-button top-search-button" aria-label="Search">
        <BsSearch />
      </Link>

      {/* This is the code for the profile picture button that, when clicked, will expand a dropdown that will allow the user to access Settings or Log out. */}
      <div className="mt-auto profile-dropdown" {...menuContainer}>
        <button
          className="pfp-button"
          aria-label="Profile menu"
          {...triggerProps}
        >
          {/* Falls back to the placeholder until the user uploads a picture (or if they removed theirs). */}
          <img src={userInfo.profilePicURL || pfp_placeholder} alt="Profile" className="pfp" />
          <span className="username">{displayName}</span>{" "}
        </button>

        {/* Here the dropdown's content will conditionally render if open is set to true. */}
        {menuOpen && (
          <div className="dropdown-content" role="menu" aria-label="Profile">
            <Link role="menuitem" onClick={closeMenu} to="/">Home</Link>
            <Link role="menuitem" onClick={closeMenu} to="/settings">Settings</Link>
            <button role="menuitem" onClick={() => { closeMenu(); handleSignOut(); }}>Log out</button>
          </div>
        )}
      </div>
    </div>
  );
};

export default TopBar;
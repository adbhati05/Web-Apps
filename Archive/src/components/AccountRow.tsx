import './AccountRow.css';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSignedInUser, useUserAuth } from '../auth/UserAuthContext';
import { useAlert } from '../alerts/AlertContext';
import { followService } from '../services/follow.service';
import { logError } from '../utils/logger';
import pfp_placeholder from '../assets/pfp_placeholder.png';
import type { UserInfo } from '../types';

// Search, the follow lists and Suggested for you all use this row. Each list decides what to do after a follow.
interface AccountRowProps {
    profile: UserInfo,
    following: boolean,
    onFollowChange?: (uid: string, following: boolean) => void,
    onNavigate?: () => void
}

const AccountRow = ({ profile, following, onFollowChange, onNavigate }: AccountRowProps) => {
    const { uid } = useSignedInUser();
    const { requireVerification } = useUserAuth();
    const { showAlert } = useAlert();

    // Only disable the button on the row that's waiting on Firestore.
    const [saving, setSaving] = useState(false);

    // As on the profile page, you can still unfollow if your email needs verification.
    const handleFollow = async () => {
        if (saving || (!following && !requireVerification("follow people"))) return;

        setSaving(true);
        try {
            // Wait for both counters and the mirrored follow docs before removing a row.
            const nowFollowing = await followService.toggleFollow(uid, profile.uid);
            onFollowChange?.(profile.uid, nowFollowing);
        } catch (error) {
            logError("Failed to toggle follow:", error);
            showAlert("error", following ? "Couldn't unfollow. Try again." : "Couldn't follow. Try again.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className='account-row'>
            {/* The photo and both names share a link. The button beside them stays on this list. */}
            <Link className='account-row-profile' to={`/profile/${profile.username}`} onClick={onNavigate}>
                <img src={profile.profilePicURL || pfp_placeholder} alt="" className='account-row-pfp' />
                <div className='account-row-names'>
                    <strong>{profile.username}</strong>
                    {profile.displayName && <span>{profile.displayName}</span>}
                </div>
            </Link>

            {/* Your own profile can show up in someone else's list, so leave off the Follow button there. */}
            {uid !== profile.uid && (
                <button className='modal-button modal-button-primary' disabled={saving} onClick={handleFollow}
                    aria-label={`${following ? 'Unfollow' : 'Follow'} @${profile.username}`}>
                    {following ? 'Following' : 'Follow'}
                </button>
            )}
        </div>
    );
};

export default AccountRow;

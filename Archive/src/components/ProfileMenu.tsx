import { useEffect, useState } from 'react';
import { useAlert } from '../alerts/AlertContext';
import { useSignedInUser } from '../auth/UserAuthContext';
import { followService } from '../services/follow.service';
import { logError } from '../utils/logger';
import type { UserInfo } from '../types';
import Modal from './Modal';
import OptionsMenu from './OptionsMenu';

const ProfileMenu = ({ profile }: { profile: UserInfo }) => {
    const { uid } = useSignedInUser();
    const { showAlert } = useAlert();
    const [blocked, setBlocked] = useState<boolean | null>(null);
    const [confirming, setConfirming] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        followService.isBlocked(uid, profile.uid)
            .then(value => { if (!cancelled) setBlocked(value); })
            .catch(error => {
                logError("Couldn't check block status", error);
                if (!cancelled) showAlert('error', "Couldn't load block status. Refresh to try again.");
            });

        return () => { cancelled = true; };
    }, [uid, profile.uid, showAlert]);

    const handleChange = async () => {
        setSaving(true);
        try {
            if (blocked) await followService.unblock(uid, profile.uid);
            else await followService.block(uid, profile.uid);

            setBlocked(!blocked);
            setConfirming(false);
            showAlert('success', blocked ? "Account unblocked." : "Account blocked.");
        } catch (error) {
            logError("Couldn't update block", error);
            showAlert('error', "Couldn't update your blocked accounts. Try again.");
        } finally {
            setSaving(false);
        }
    };

    const close = () => { if (!saving) setConfirming(false); };

    return (
        <>
            <OptionsMenu
                label="Profile options"
                disabled={blocked === null || saving}
                actions={blocked
                    ? [{ label: 'Unblock', onClick: handleChange }]
                    : [{ label: 'Block', danger: true, onClick: () => setConfirming(true) }]
                }
            />

            {confirming && (
                <Modal
                    title={`Block @${profile.username}?`}
                    size="sm"
                    showCloseButton={false}
                    onClose={close}
                    footer={
                        <>
                            <button className='modal-button' onClick={close} disabled={saving}>Cancel</button>
                            <button className='modal-button modal-button-danger' onClick={handleChange} disabled={saving}>Block</button>
                        </>
                    }
                >
                    <p className='modal-confirm-text'>They won’t be able to message you or comment on your posts. Your follows and existing conversations will stay in place.</p>
                </Modal>
            )}
        </>
    );
};

export default ProfileMenu;

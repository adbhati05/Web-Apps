import { useEffect, useState } from 'react';
import { notificationService } from '../services/notification.service';
import type { NotificationPreferences } from '../types';
import { logError } from './logger';

// The sidebar and Settings both follow changes made on other devices.
export const useNotificationPreferences = (uid: string) => {
    const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
    const [error, setError] = useState(false);

    useEffect(() => {
        // Returning the listener's cleanup keeps the previous account's switches from updating the next session.
        return notificationService.subscribeToPreferences(uid, setPreferences, error => {
            logError("Couldn't load notification preferences", error);
            setError(true);
        });
    }, [uid]);

    return { preferences, error };
};

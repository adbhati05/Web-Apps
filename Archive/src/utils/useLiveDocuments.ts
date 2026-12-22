import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { profileService } from '../services/profile.service';
import type { UserInfo } from '../types';
import { logError } from './logger';

type Subscribe<T> = (id: string, onChange: (value: T | null) => void, onError: (error: Error) => void) => () => void;

// Keep one listener per ID. Loading another page shouldn't start the first page's listeners over.
export const useLiveDocuments = <T>(ids: string[], subscribe: Subscribe<T>, onChange: (id: string, value: T | null) => void) => {
    const listeners = useRef(new Map<string, () => void>());

    // A post edit should check the current filter and draft, even if the overlay opened several edits ago.
    const handleChange = useRef(onChange);
    useLayoutEffect(() => {
        handleChange.current = onChange;
    }, [onChange]);

    useEffect(() => {
        const current = new Set(ids);

        // Switching comment filters or closing a thread can take several authors off the screen.
        for (const [id, stop] of listeners.current) {
            if (current.has(id)) continue;
            stop();
            listeners.current.delete(id);
        }

        for (const id of current) {
            if (listeners.current.has(id)) continue;

            const stop = subscribe(id, value => handleChange.current(id, value), error => {
                logError("Couldn't keep the document up to date:", error);
            });
            listeners.current.set(id, stop);
        }
    }, [ids, subscribe]);

    // Release the remaining listeners when the view closes.
    useEffect(() => {
        const active = listeners.current;
        return () => {
            active.forEach(stop => stop());
            active.clear();
        };
    }, [subscribe]);
};

// The UID stays the same when someone changes their username. Update their name and profile link together.
export const useProfiles = (uids: string[]) => {
    const [profiles, setProfiles] = useState<Record<string, UserInfo | undefined>>({});

    useLiveDocuments(uids, profileService.subscribeToUserInfo, (uid, profile) => {
        setProfiles(prev => ({ ...prev, [uid]: profile ?? undefined }));
    });

    return profiles;
};

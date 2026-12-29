/**
 * Asset classes ranked by the best and worst performer cards (TGLA-297), kept in the user's preferences.
 * A click shows at once: the choice is held locally while the profile saves (the data layer keeps its
 * simulated latency, which made each pill lag by about a third of a second).
 */
import { useCallback, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import type { UserPreferences } from '../types/domain';
import { resolvePerformerClasses } from '../services/portfolio/performerClasses';

export const usePerformerClasses = (): [readonly string[], (classes: string[]) => Promise<void>] => {
    const { user, updateProfile } = useAuth();
    const stored = user?.preferences?.performerAssetClasses;
    const [pending, setPending] = useState<string[] | null>(null);
    const classes = useMemo(() => resolvePerformerClasses(pending ?? stored), [pending, stored]);

    const setClasses = useCallback(async (next: string[]) => {
        if (!user?.preferences) return;
        setPending(next);
        const preferences: UserPreferences = { ...user.preferences, performerAssetClasses: next };
        try {
            await updateProfile({ preferences });
        } finally {
            setPending(current => (current === next ? null : current));
        }
    }, [user?.preferences, updateProfile]);

    return [classes, setClasses];
};

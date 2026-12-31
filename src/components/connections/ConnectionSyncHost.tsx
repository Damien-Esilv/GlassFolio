import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { vaultService } from '../../services/security/vaultService';
import { isDemoAccount } from '../../services/security/demoAccount';
import { hasConnections } from '../../services/connectors/storedConnections';
import { loadAhead } from '../../services/storage/chunkReload';

/** Waits a little after unlocking, so the first screen renders before any sync starts. */
const FIRST_RUN_DELAY_MS = 10_000;
const CHECK_INTERVAL_MS = 60 * 1000;

/**
 * Runs the automatic syncs (TGLA-221) while this tab is signed in and its vault is unlocked: the
 * credentials live in the vault, so nothing can sync anywhere else. What talks to the sources is
 * loaded only when one is connected. Due connections run one after
 * the other on unlock, then a check every minute finds the ones that have become due (a long wallet
 * history is read a part at a time); the positions refresh when a sync changed something.
 */
export const ConnectionSyncHost: React.FC = () => {
    const { user } = useAuth();
    const { refreshData } = useData();
    const [unlocked, setUnlocked] = useState<boolean>(() => vaultService.isUnlocked());
    const active = Boolean(user) && unlocked && !isDemoAccount(user);

    useEffect(() => vaultService.subscribeStatus(status => setUnlocked(status === 'unlocked')), []);

    useEffect(() => {
        if (!active) return undefined;
        let cancelled = false;

        const runDue = async (): Promise<void> => {
            if (document.visibilityState === 'hidden' || !hasConnections()) return;
            const [{ changedJournal, connectionService, syncEngine }, { notifySyncOutcome }] = await loadAhead(() => Promise.all([
                import('../../services/connectors'),
                import('../../services/connectors/syncNotifications'),
            ]));
            const due = (await connectionService.listConnections()).filter(connection => syncEngine.isDue(connection));
            let changed = false;
            for (const connection of due) {
                if (cancelled || !vaultService.isUnlocked()) return;
                const report = await syncEngine.runSync(connection.id);
                notifySyncOutcome(connection, report);
                changed ||= changedJournal(report);
            }
            if (changed && !cancelled) await refreshData();
        };

        // The next check waits for the end of this one: a sync can take longer than the interval
        let timer = 0;
        const checkIn = (ms: number): void => {
            timer = window.setTimeout(() => void runDue().catch(() => undefined).then(() => {
                if (!cancelled) checkIn(CHECK_INTERVAL_MS);
            }), ms);
        };
        checkIn(FIRST_RUN_DELAY_MS);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [active, refreshData]);

    return null;
};

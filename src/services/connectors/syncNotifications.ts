/**
 * Notifications for automatic syncs (TGLA-221): one alert per connection and reason (failure,
 * credentials refused, account to map again, holdings that differ from the journal), replaced on
 * each sync instead of piling up. The same gaps found again leave the alert as the user left it, and a history
 * still being read has none yet. Texts are i18n keys under `settings:connections.notifications`.
 */
import type { Alert } from '../../types/domain';
import type { SafeConnection, SyncReport } from '../../types/connections';
import { db } from '../db';

type Reason = 'error' | 'auth_failed' | 'needs_mapping' | 'reauth_required' | 'drift';

/** Assets the operations do not explain, on the accounts whose history was read whole. */
const gapsOf = (report: SyncReport): number =>
    report.accounts.reduce((total, account) => total + (account.historyWarnings?.length ? 0 : account.drift.length), 0);

const reasonOf = (report: SyncReport): Reason | null => {
    if (report.status === 'auth_failed') return 'auth_failed';
    if (report.status === 'needs_mapping') return 'needs_mapping';
    if (report.status === 'reauth_required') return 'reauth_required';
    if (report.status === 'error' || report.status === 'rate_limited') return 'error';
    if (gapsOf(report) > 0) return 'drift';
    return null;
};

const dedupPrefix = (connectionId: string): string => `sync:${connectionId}:`;

/** Replaces the connection's sync alert with the one this report calls for (or none when all is well). */
export function notifySyncOutcome(connection: Pick<SafeConnection, 'id' | 'label'>, report: SyncReport): void {
    const reason = reasonOf(report);
    const isOurs = (alert: Alert): boolean => !alert.archived && Boolean(alert.dedupKey?.startsWith(dedupPrefix(connection.id)));
    const stored = db.getAlerts();
    const others = stored.filter(alert => !isOurs(alert));
    const driftCount = gapsOf(report);
    const same = reason === 'drift' && stored.find(alert => isOurs(alert) && alert.message === reason && alert.params?.count === driftCount);
    if (!reason || same) {
        db.saveAlerts(same ? [same, ...others] : others);
        return;
    }
    const alert: Alert = {
        id: `alert-sync-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
        type: reason === 'drift' ? 'info' : 'warning',
        category: 'portfolio',
        title: `Sync: ${connection.label}`,
        message: reason,
        date: report.finishedAt,
        read: false,
        actionUrl: '/settings?tab=connections',
        actionLabelKey: 'settings:connections.notifications.action',
        dedupKey: `${dedupPrefix(connection.id)}${reason}`,
        titleKey: `settings:connections.notifications.${reason}.title`,
        messageKey: `settings:connections.notifications.${reason}.message`,
        params: { label: connection.label, count: driftCount },
    };
    db.saveAlerts([alert, ...others]);
}

/**
 * New version announcement (Epic E44 — TGLA-324): after the data loads, the newest changelog entry is compared
 * with the last one this vault has seen (`glassfolio_last_seen_release`). The first time nothing is shown, the
 * entry is only recorded; afterwards each new version becomes one "system" notification linking to the
 * changelog. Works in every mode, offline included: the changelog ships with the app.
 */
import type { Alert, UserPreferences } from '../types/domain';
import { CHANGELOG, type ChangelogEntry } from '../constants/changelog';
import { db } from './db';

export const RELEASE_DEDUP_PREFIX = 'release-';

/** False when the user turned notifications, or the "system" category, off. */
export function releaseNotificationsEnabled(preferences?: UserPreferences): boolean {
    if (preferences?.notifications === false) return false;
    const prefs = preferences?.notificationPreferences;
    if (prefs && (prefs.masterEnabled === false || prefs.categories?.system === false)) return false;
    return true;
}

export function buildReleaseAlert(entry: ChangelogEntry, now: string = new Date().toISOString()): Alert {
    return {
        id: `alert-release-${entry.id}`,
        type: 'info',
        category: 'system',
        title: `GlassFolio ${entry.version} is out`,
        message: `See what changed in version ${entry.version}.`,
        date: now,
        read: false,
        actionUrl: `/changelog#${entry.id}`,
        actionLabelKey: 'notifications:release.action',
        dedupKey: `${RELEASE_DEDUP_PREFIX}${entry.id}`,
        titleKey: 'notifications:release.title',
        messageKey: 'notifications:release.message',
        params: { version: entry.version, count: entry.highlights.length },
    };
}

export const releaseAnnouncementService = {
    /**
     * Records the newest version and, when it is new to this vault, adds its notification (unless the user
     * turned such notifications off). Returns the alert added, or null.
     */
    checkForNewRelease(preferences?: UserPreferences, changelog: readonly ChangelogEntry[] = CHANGELOG): Alert | null {
        const latest = changelog[0];
        if (!latest) return null;
        const seen = db.getLastSeenRelease();
        if (seen === latest.id) return null;
        db.saveLastSeenRelease(latest.id);
        if (seen === null || !releaseNotificationsEnabled(preferences)) return null;
        const alerts = db.getAlerts();
        if (alerts.some(alert => alert.dedupKey === `${RELEASE_DEDUP_PREFIX}${latest.id}`)) return null;
        // An older version's notice is replaced, not piled up
        const others = alerts.filter(alert => alert.archived || !alert.dedupKey?.startsWith(RELEASE_DEDUP_PREFIX));
        const alert = buildReleaseAlert(latest);
        db.saveAlerts([alert, ...others]);
        return alert;
    },
};

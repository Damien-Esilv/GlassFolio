import { describe, it, expect, beforeEach } from 'vitest';
import { releaseAnnouncementService, releaseNotificationsEnabled } from '../../../src/services/releaseAnnouncementService';
import { db } from '../../../src/services/db';
import { appStorage } from '../../../src/services/storage/appStorage';
import { isServerPersistedKey, isVaultScopedKey } from '../../../src/services/storage/storageKeys';
import type { ChangelogEntry } from '../../../src/constants/changelog';
import type { UserPreferences } from '../../../src/types/domain';

const entry = (id: string, version: string): ChangelogEntry => ({ id, version, date: '2026-12-18', highlights: [{ key: 'a', kind: 'new' }, { key: 'b', kind: 'improved' }] });
const V11 = [entry('v1-1', '1.1')];
const V12 = [entry('v1-2', '1.2'), ...V11];
const V13 = [entry('v1-3', '1.3'), ...V12];
const releaseAlerts = () => db.getAlerts().filter(alert => alert.dedupKey?.startsWith('release-'));

describe('release announcement in the app (E44, TGLA-324)', () => {
    beforeEach(() => {
        appStorage.clear();
        db.saveAlerts([]);
    });

    it('records the version silently the first time', () => {
        expect(releaseAnnouncementService.checkForNewRelease(undefined, V11)).toBeNull();
        expect(db.getLastSeenRelease()).toBe('v1-1');
        expect(releaseAlerts()).toHaveLength(0);
        expect(isVaultScopedKey('glassfolio_last_seen_release')).toBe(true);
        expect(isServerPersistedKey('glassfolio_last_seen_release')).toBe(true);
    });

    it('adds one system notification for a new version, linking to its changelog entry, only once', () => {
        releaseAnnouncementService.checkForNewRelease(undefined, V11);
        const alert = releaseAnnouncementService.checkForNewRelease(undefined, V12);
        expect(alert).toMatchObject({
            category: 'system', type: 'info', dedupKey: 'release-v1-2', actionUrl: '/changelog#v1-2',
            titleKey: 'notifications:release.title', params: { version: '1.2', count: 2 },
        });
        expect(releaseAnnouncementService.checkForNewRelease(undefined, V12)).toBeNull();
        expect(releaseAlerts()).toHaveLength(1);
    });

    it('replaces the previous version\'s notice instead of piling them up', () => {
        releaseAnnouncementService.checkForNewRelease(undefined, V11);
        releaseAnnouncementService.checkForNewRelease(undefined, V12);
        releaseAnnouncementService.checkForNewRelease(undefined, V13);
        expect(releaseAlerts().map(alert => alert.dedupKey)).toEqual(['release-v1-3']);
    });

    it('stays quiet when notifications or the system category are off, but still records the version', () => {
        const off = { notifications: true, notificationPreferences: { masterEnabled: true, inAppToasts: true, categories: { portfolio: true, fiscal: true, goals: true, security: true, system: false }, dormantCashThresholdPercent: 20, volatilityThresholdPercent: 5 } } as unknown as UserPreferences;
        expect(releaseNotificationsEnabled(off)).toBe(false);
        expect(releaseNotificationsEnabled({ notifications: false } as UserPreferences)).toBe(false);
        expect(releaseNotificationsEnabled(undefined)).toBe(true);
        releaseAnnouncementService.checkForNewRelease(off, V11);
        expect(releaseAnnouncementService.checkForNewRelease(off, V12)).toBeNull();
        expect(db.getLastSeenRelease()).toBe('v1-2');
        expect(releaseAlerts()).toHaveLength(0);
    });
});

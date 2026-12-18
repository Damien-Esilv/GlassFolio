import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { auditLogService } from '../../../../src/services/security/auditLogService';
import {
    ALERTS_CHANGED_EVENT,
    SECURITY_ALERT_EVENTS,
    SECURITY_ALERTS_ACTION_URL,
    NOT_ME_ACTION_PATH,
    notifySecurityEvents,
    securityNotificationsEnabled,
} from '../../../../src/services/security/securityAlerts';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { VaultLockedError } from '../../../../src/services/security/vaultTypes';
import { db } from '../../../../src/services/db';
import type { UserPreferences } from '../../../../src/types/domain';
import enNotifications from '../../../../locales/en/notifications.json';
import frNotifications from '../../../../locales/fr/notifications.json';

const securityAlerts = () => db.getAlerts().filter(alert => alert.category === 'security');

describe('security events in the notification center (E27, TGLA-307)', () => {
    beforeEach(async () => {
        appStorage.clear();
        await auditLogService.clear();
        db.saveAlerts([]); // the mock database ships sample alerts
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('turns a listed security event into a security notification linking to Settings > Security', async () => {
        await auditLogService.record('password_changed', 'Master password changed', 'info');

        const [alert] = securityAlerts();
        expect(alert).toMatchObject({
            category: 'security',
            type: 'info',
            read: false,
            actionUrl: SECURITY_ALERTS_ACTION_URL,
            titleKey: 'notifications:security.password_changed.title',
            messageKey: 'notifications:security.password_changed.message',
        });
        // technical details stay in the audit log
        expect(JSON.stringify(alert)).not.toContain('Master password changed');
    });

    it('opens the "It wasn\'t me?" dialog from a new-device notification (E36, TGLA-316)', async () => {
        await auditLogService.record('new_device_sign_in', 'Sign-in from Firefox on Linux', 'warning');

        const [alert] = securityAlerts();
        expect(alert).toMatchObject({
            type: 'warning',
            actionUrl: NOT_ME_ACTION_PATH,
            actionLabelKey: 'notifications:security.notMeAction',
        });
        expect(NOT_ME_ACTION_PATH).toBe('/settings?tab=security&notMe=1');
        expect(enNotifications.security.notMeAction).toBeTruthy();
        expect(frNotifications.security.notMeAction).toBeTruthy();
    });

    it('leaves routine events (sign-in, unlock, secrets) in the audit log only', async () => {
        await auditLogService.record('auth_login', 'ok');
        await auditLogService.record('secret_created', 'key');
        expect(securityAlerts()).toHaveLength(0);
        expect(await auditLogService.getEntries()).toHaveLength(2);
    });

    it('groups failed sign-ins into one unread notification that counts them', async () => {
        await auditLogService.record('login_failed', 'Failed attempt 1', 'warning');
        await auditLogService.record('login_failed', 'Failed attempt 2', 'warning');
        await auditLogService.record('login_failed', 'Failed attempt 3', 'warning');

        const alerts = securityAlerts();
        expect(alerts).toHaveLength(1);
        expect(alerts[0].params).toEqual({ count: 3 });

        // once read, the next failure opens a new notification
        db.saveAlerts(db.getAlerts().map(alert => ({ ...alert, read: true })));
        await auditLogService.record('login_failed', 'Failed attempt 4', 'warning');
        const unread = securityAlerts().filter(alert => !alert.read);
        expect(unread).toHaveLength(1);
        expect(unread[0].params).toEqual({ count: 1 });
    });

    it('keeps events recorded while the vault is locked in memory and writes them at the next unlock', async () => {
        const realSetItem = appStorage.setItem.bind(appStorage);
        const locked = vi.spyOn(appStorage, 'setItem').mockImplementation((key: string) => {
            throw new VaultLockedError(key);
        });

        await auditLogService.record('login_failed', 'Failed attempt 1', 'warning');
        await auditLogService.record('login_failed', 'Failed attempt 2', 'warning');
        await auditLogService.record('lockout_triggered', 'Locked 30 s', 'critical');
        expect(auditLogService.pendingCount()).toBe(3);
        expect(securityAlerts()).toHaveLength(0);

        locked.mockImplementation(realSetItem);
        await auditLogService.record('auth_login', 'Signed in');

        expect(auditLogService.pendingCount()).toBe(0);
        const events = (await auditLogService.getEntries()).map(entry => entry.event);
        expect(events).toEqual(['auth_login', 'lockout_triggered', 'login_failed', 'login_failed']);
        const alerts = securityAlerts();
        expect(alerts.find(alert => alert.dedupKey === 'security:login_failed')?.params).toEqual({ count: 2 });
        expect(alerts.some(alert => alert.titleKey === 'notifications:security.lockout_triggered.title' && alert.type === 'error')).toBe(true);
    });

    it('respects the security category switch and the master switch, and keeps logging', () => {
        const entry = { id: 'a1', timestamp: '2026-12-18T10:00:00.000Z', event: 'totp_disabled' as const, severity: 'warning' as const };
        const off: UserPreferences = { notificationPreferences: { masterEnabled: true, inAppToasts: true, categories: { portfolio: true, fiscal: true, goals: true, security: false, cashflow: true } } } as UserPreferences;
        expect(securityNotificationsEnabled(off)).toBe(false);
        expect(securityNotificationsEnabled({ notifications: false } as UserPreferences)).toBe(false);
        expect(securityNotificationsEnabled(undefined)).toBe(true);
        expect(notifySecurityEvents([entry], off)).toEqual([]);
        expect(notifySecurityEvents([entry], undefined)).toHaveLength(1);
        // the same entry never makes two notifications
        expect(notifySecurityEvents([entry], undefined)).toEqual([]);
    });

    it('tells the open page that notifications changed', async () => {
        const listener = vi.fn();
        window.addEventListener(ALERTS_CHANGED_EVENT, listener);
        await auditLogService.record('data_exported', 'Export: gdpr_archive');
        window.removeEventListener(ALERTS_CHANGED_EVENT, listener);
        expect(listener).toHaveBeenCalledTimes(1);
        const detail = (listener.mock.calls[0][0] as CustomEvent).detail;
        expect(detail.created[0].titleKey).toBe('notifications:security.data_exported.title');
    });

    it('has a title and a message in English and French for every notified event', () => {
        for (const event of Object.keys(SECURITY_ALERT_EVENTS)) {
            for (const locale of [enNotifications, frNotifications]) {
                const texts = (locale.security as unknown as Record<string, Record<string, string> | undefined>)[event];
                expect(texts?.title, `${event} title`).toBeTruthy();
                expect(texts?.message ?? texts?.message_other, `${event} message`).toBeTruthy();
            }
        }
    });
});

/**
 * Security events in the notification center (Epic E27, TGLA-307).
 *
 * The audit log (auditLogService) is the single entry point for security events. The events of the list below
 * also become a notification of category `security`, so the user sees them without opening Settings > Security:
 * failed sign-ins and lockouts, changes of password, two-factor authentication, passkeys, recovery key or email,
 * data exports, signed-out devices. Texts are i18n keys under `notifications:security.<event>`; the entry's free
 * `details` never reach the notification (they are technical and English-only).
 *
 * Failed sign-ins are grouped: one unread notification counts them until the user reads it.
 * The category switch of the notification settings is respected; the audit log keeps every event anyway.
 */
import type { Alert, NotificationCategoryPreferences, UserPreferences } from '../../types/domain';
import { db } from '../db';
import type { AuditEventType, AuditLogEntry } from './auditLogService';

/** Window event telling the open page that alerts changed in this tab (DataContext reloads them). */
export const ALERTS_CHANGED_EVENT = 'glassfolio:alerts-changed';

export interface AlertsChangedDetail {
    /** Notifications created by this change, for the in-app toast */
    created: Alert[];
}

/** Security events that become a notification, with how serious each one looks. */
export const SECURITY_ALERT_EVENTS: Readonly<Partial<Record<AuditEventType, Alert['type']>>> = Object.freeze({
    login_failed: 'warning',
    lockout_triggered: 'error',
    password_changed: 'info',
    password_reset_requested: 'warning',
    totp_enabled: 'info',
    totp_disabled: 'warning',
    passkey_registered: 'info',
    passkey_deleted: 'warning',
    recovery_key_used: 'warning',
    recovery_key_rotated: 'info',
    email_change_requested: 'info',
    email_change_completed: 'info',
    dek_rotated: 'info',
    account_conflict_blocked: 'warning',
    data_exported: 'info',
    sessions_revoked: 'warning',
    new_device_sign_in: 'warning',
});

/** English fallback titles (the UI shows the i18n key). */
const FALLBACK_TITLES: Readonly<Partial<Record<AuditEventType, string>>> = Object.freeze({
    login_failed: 'Failed sign-in attempts',
    lockout_triggered: 'Sign-in locked after too many attempts',
    password_changed: 'Password changed',
    password_reset_requested: 'Password reset requested',
    totp_enabled: 'Two-factor authentication turned on',
    totp_disabled: 'Two-factor authentication turned off',
    passkey_registered: 'Passkey added',
    passkey_deleted: 'Passkey removed',
    recovery_key_used: 'Recovery key used',
    recovery_key_rotated: 'New recovery key',
    email_change_requested: 'Email change requested',
    email_change_completed: 'Email address changed',
    dek_rotated: 'Encryption key renewed',
    account_conflict_blocked: 'Sign-in to another account blocked',
    data_exported: 'Data exported',
    sessions_revoked: 'Other devices signed out',
    new_device_sign_in: 'Sign-in from a new device',
});

export const SECURITY_ALERTS_ACTION_URL = '/settings?tab=security';
/** Query parameter of Settings > Security that opens the "It wasn't me?" dialog (E36, TGLA-316). */
export const NOT_ME_PARAM = 'notMe';
/** Where the new-device notification and the new-device email lead: the security tab with that dialog open. */
export const NOT_ME_ACTION_PATH = `${SECURITY_ALERTS_ACTION_URL}&${NOT_ME_PARAM}=1`;
const LOGIN_FAILED_DEDUP = 'security:login_failed';

/** Whether the user wants security notifications (master switch and category, both on by default). */
export function securityNotificationsEnabled(preferences: UserPreferences | undefined): boolean {
    if (preferences?.notifications === false) return false;
    const notif: NotificationCategoryPreferences | undefined = preferences?.notificationPreferences;
    if (notif?.masterEnabled === false) return false;
    return notif?.categories?.security !== false;
}

function emitAlertsChanged(created: Alert[]): void {
    if (typeof window === 'undefined' || created.length === 0) return;
    window.dispatchEvent(new CustomEvent<AlertsChangedDetail>(ALERTS_CHANGED_EVENT, { detail: { created } }));
}

function alertFor(entry: AuditLogEntry, type: Alert['type'], count?: number): Alert {
    const key = `notifications:security.${entry.event}`;
    return {
        id: `alert-security-${entry.id}`,
        type,
        category: 'security',
        title: FALLBACK_TITLES[entry.event] ?? 'Security event',
        message: entry.event,
        date: entry.timestamp,
        read: false,
        actionUrl: entry.event === 'new_device_sign_in' ? NOT_ME_ACTION_PATH : SECURITY_ALERTS_ACTION_URL,
        actionLabelKey: entry.event === 'new_device_sign_in' ? 'notifications:security.notMeAction' : 'notifications:security.action',
        dedupKey: entry.event === 'login_failed' ? LOGIN_FAILED_DEDUP : `security:${entry.event}:${entry.id}`,
        titleKey: `${key}.title`,
        messageKey: `${key}.message`,
        params: count !== undefined ? { count } : {},
    };
}

/**
 * Turns recorded audit entries into notifications. Called by auditLogService once the entries are written;
 * returns the notifications it created or updated. Never throws: a notification must not break the event.
 */
export function notifySecurityEvents(entries: AuditLogEntry[], preferences: UserPreferences | undefined): Alert[] {
    const relevant = entries.filter(entry => SECURITY_ALERT_EVENTS[entry.event] !== undefined);
    if (relevant.length === 0 || !securityNotificationsEnabled(preferences)) return [];
    try {
        let alerts = db.getAlerts();
        const created: Alert[] = [];
        // oldest first, so the grouped count and the newest date end up right
        for (const entry of [...relevant].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
            const type = SECURITY_ALERT_EVENTS[entry.event] as Alert['type'];
            if (entry.event === 'login_failed') {
                const open = alerts.find(alert => alert.dedupKey === LOGIN_FAILED_DEDUP && !alert.read && !alert.archived);
                const count = (Number(open?.params?.count) || 0) + 1;
                const grouped = { ...alertFor(entry, type, count), ...(open ? { id: open.id } : {}) };
                alerts = [grouped, ...alerts.filter(alert => alert !== open)];
                created.push(grouped);
                continue;
            }
            const alert = alertFor(entry, type);
            if (alerts.some(existing => existing.dedupKey === alert.dedupKey)) continue;
            alerts = [alert, ...alerts];
            created.push(alert);
        }
        if (created.length === 0) return [];
        db.saveAlerts(alerts);
        emitAlertsChanged(created);
        return created;
    } catch {
        return [];
    }
}

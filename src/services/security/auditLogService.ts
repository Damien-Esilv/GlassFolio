/**
 * Security Audit Log Service (TGLA-043).
 *
 * Implements an append-only rolling security event log (max 500 entries)
 * persisted in encrypted appStorage (`glassfolio_security_audit_log`).
 *
 * Events that happen while the vault is locked (failed sign-ins, lockouts) cannot be written to the encrypted
 * store: they wait in memory, never in clear text, and are written at the first event recorded after unlocking.
 * The security events listed in securityAlerts.ts also become notifications (Epic E27, TGLA-307).
 */

import { appStorage } from '../storage/appStorage';
import { userRepository } from '../repositories';
import { VaultLockedError } from './vaultTypes';
import { notifySecurityEvents } from './securityAlerts';

const AUDIT_STORAGE_KEY = 'glassfolio_security_audit_log';
const MAX_AUDIT_ENTRIES = 500;

export type AuditSeverity = 'info' | 'warning' | 'critical';

export type AuditEventType =
    | 'auth_login'
    | 'vault_unlocked'
    | 'vault_locked'
    | 'vault_created'
    | 'vault_migrated'
    | 'password_changed'
    | 'dek_rotated'
    | 'vault_reset'
    | 'totp_enabled'
    | 'totp_disabled'
    | 'passkey_registered'
    | 'passkey_deleted'
    | 'secret_created'
    | 'secret_deleted'
    | 'login_failed'
    | 'lockout_triggered'
    | 'oauth_google_login'
    | 'email_verified'
    | 'email_change_requested'
    | 'email_change_completed'
    | 'recovery_key_used'
    | 'recovery_key_rotated'
    | 'password_reset_requested'
    | 'account_conflict_blocked'
    | 'antibot_blocked'
    | 'totp_verified'
    | 'passkey_authenticated'
    | 'connection_created'
    | 'connection_deleted'
    | 'data_exported'
    | 'sessions_revoked'
    | 'new_device_sign_in';

export interface AuditLogEntry {
    id: string;
    timestamp: string;
    event: AuditEventType;
    details?: string;
    severity: AuditSeverity;
}

/** Entries recorded while the vault was locked, oldest last (memory only, capped). */
const MAX_PENDING_ENTRIES = 50;
let pendingWhileLocked: AuditLogEntry[] = [];

function readEntries(): AuditLogEntry[] {
    const raw = appStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as AuditLogEntry[]) : [];
    } catch {
        return [];
    }
}

async function notify(entries: AuditLogEntry[]): Promise<void> {
    try {
        const user = await userRepository.getUser();
        notifySecurityEvents(entries, user?.preferences);
    } catch {
        // a notification never blocks the security event itself
    }
}

export const auditLogService = {
    async getEntries(limit = 100, filterEvent?: AuditEventType): Promise<AuditLogEntry[]> {
        const raw = appStorage.getItem(AUDIT_STORAGE_KEY);
        if (!raw) return [];
        try {
            let entries: AuditLogEntry[] = JSON.parse(raw);
            if (filterEvent) {
                entries = entries.filter(e => e.event === filterEvent);
            }
            return entries.slice(0, limit);
        } catch {
            return [];
        }
    },

    async record(
        event: AuditEventType,
        details?: string,
        severity: AuditSeverity = 'info'
    ): Promise<AuditLogEntry> {
        const entry: AuditLogEntry = {
            id: `audit-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            event,
            details,
            severity,
        };

        // Newest first: this entry, then the ones that waited for the vault to open
        const fresh = [entry, ...pendingWhileLocked];
        const entries = [...fresh, ...readEntries()].slice(0, MAX_AUDIT_ENTRIES);
        try {
            appStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(entries));
        } catch (err) {
            if (!(err instanceof VaultLockedError)) throw err;
            pendingWhileLocked = fresh.slice(0, MAX_PENDING_ENTRIES);
            return entry;
        }
        pendingWhileLocked = [];
        await notify(fresh);
        return entry;
    },

    /** Number of events waiting for the vault to open (tests and diagnostics). */
    pendingCount(): number {
        return pendingWhileLocked.length;
    },

    async clear(): Promise<void> {
        pendingWhileLocked = [];
        appStorage.removeItem(AUDIT_STORAGE_KEY);
    },
};

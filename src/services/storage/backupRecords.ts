/**
 * Records kept whole in a backup (TGLA-399): the ones that are not a list of `db.ts`. They hold what the user typed
 * and nothing else can give back: household, income, rents, tax declarations, answers and settings.
 *
 * A backup is an untrusted file: only the keys named here can be written from it, and only with an object. The service
 * that owns a record checks its content each time it reads it.
 */
import { appStorage } from './appStorage';

type JsonObject = Record<string, unknown>;

export interface BackupRecord {
    key: string;
    value: JsonObject;
}

export const BACKUP_RECORD_KEYS: readonly string[] = [
    'glassfolio_household',
    'glassfolio_earned_income',
    'glassfolio_rental_income',
    'glassfolio_business_income',
    'glassfolio_windfalls',
    'glassfolio_estate',
    'glassfolio_tax_reminders',
    'glassfolio_tax_declarations',
    'glassfolio_tax_documents',
    'glassfolio_tax_rates',
    'glassfolio_tax_manual_prices',
    'glassfolio_rent_decisions',
    'glassfolio_holding_statements',
    'glassfolio_liability_settings',
    'glassfolio_projection_settings',
];

/** Keys a backup never carries, and why. A key found in neither list fails `backupComplete.test.ts`. */
export const KEYS_LEFT_OUT_OF_BACKUPS: Readonly<Record<string, string>> = {
    glassfolio_connections: 'holds bank and exchange credentials',
    glassfolio_security_secrets: 'secret',
    glassfolio_security_totp: 'secret',
    glassfolio_security_passkeys: 'secret',
    glassfolio_wallet_tokens: 'found again at the next sync',
    glassfolio_tax_fx: 'public rates, downloaded again',
    glassfolio_tax_prices: 'public prices, downloaded again',
    glassfolio_price_cache: 'public prices, downloaded again',
    glassfolio_manual_price_history: 'former place of the dated values, now in valuationPoints',
    glassfolio_ai_settings: 'former place of the AI settings',
    glassfolio_last_seen_release: 'says which news this vault has shown',
    glassfolio_auth_channel: 'name of a channel between tabs',
    glassfolio_local_vault: 'name of a channel between tabs',
    glassfolio_device_keys: 'name of the database of this device',
};

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

function readRecord(key: string): JsonObject | null {
    try {
        const value: unknown = JSON.parse(appStorage.getItem(key) ?? 'null');
        return isObject(value) ? value : null;
    } catch {
        return null;
    }
}

export const readBackupRecords = (): BackupRecord[] =>
    BACKUP_RECORD_KEYS.flatMap(key => {
        const value = readRecord(key);
        return value ? [{ key, value }] : [];
    });

/** The records of a backup file that may be written */
const accepted = (rows: readonly unknown[]): BackupRecord[] =>
    rows.filter((row): row is BackupRecord => isObject(row) && typeof row.key === 'string' && BACKUP_RECORD_KEYS.includes(row.key) && isObject(row.value));

/** Puts the records exactly as the backup has them: one it does not have goes away. */
export function replaceBackupRecords(rows: readonly unknown[]): void {
    const incoming = new Map(accepted(rows).map(({ key, value }) => [key, value]));
    for (const key of BACKUP_RECORD_KEYS) {
        const value = incoming.get(key);
        if (value) appStorage.setItem(key, JSON.stringify(value));
        else appStorage.removeItem(key);
    }
}

/** What makes two entries of a list the same one */
function identity(entry: unknown): string {
    if (!isObject(entry)) return JSON.stringify(entry);
    if (typeof entry.id === 'string') return entry.id;
    if (typeof entry.instrumentId === 'string') return `${entry.instrumentId}|${String(entry.month)}`;
    if (typeof entry.connectionId === 'string') return `${entry.connectionId}|${String(entry.from)}`;
    return JSON.stringify(entry);
}

/** What is there stays as it is; only what is missing is taken */
function complete(current: unknown, incoming: unknown): unknown {
    if (Array.isArray(current) && Array.isArray(incoming)) {
        const known = new Set(current.map(identity));
        return [...current, ...incoming.filter(entry => !known.has(identity(entry)))];
    }
    if (isObject(current) && isObject(incoming)) {
        const added = Object.entries(incoming).map(([name, value]) => [name, Object.hasOwn(current, name) ? complete(current[name], value) : value]);
        return { ...current, ...Object.fromEntries(added) as JsonObject };
    }
    return current;
}

/** Adds what the account lacks; returns how many records changed. */
export function mergeBackupRecords(rows: readonly unknown[]): number {
    let changed = 0;
    for (const { key, value } of accepted(rows)) {
        const current = readRecord(key);
        const next = JSON.stringify(current ? complete(current, value) : value);
        if (next === JSON.stringify(current)) continue;
        appStorage.setItem(key, next);
        changed++;
    }
    return changed;
}

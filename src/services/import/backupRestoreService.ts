import { db, delay } from '../db';
import { appStorage } from '../storage/appStorage';
import { BACKUP_RECORD_KEYS, mergeBackupRecords, replaceBackupRecords } from '../storage/backupRecords';
import { portfolioService } from '../portfolioService';
import { verifyBackupChecksum } from './backupIntegrity';

/**
 * Backup Import & Restore Service (JSON)
 * Handles JSON backup validation, anti-corruption sanitization,
 * prototype pollution protection and non-destructive merges.
 */

/** Machine-readable validation errors; the UI translates them (settings:backupWizard.errors.*). */
export type BackupErrorCode =
    | 'unreadable'
    | 'not_an_object'
    | 'missing_data'
    | 'prototype_pollution'
    | 'invalid_collection'
    | 'checksum_mismatch'
    | 'unsupported_version'
    | 'empty_backup';

/** Highest backup format version (major) this build can restore. Exports write "1.0". */
export const SUPPORTED_BACKUP_MAJOR = 1;

export interface BackupValidationResult {
    valid: boolean;
    error?: BackupErrorCode;
    /** Interpolation values for the translated message (e.g. the offending collection). */
    errorParams?: { collection?: string; version?: string };
    /** True only when a checksum was present AND matches the data (see `validateBackup`). */
    checksumVerified?: boolean;
    payload?: {
        version: string;
        exportedAt: string;
        schema: string;
        checksum?: string;
        data: Record<string, any[]>;
    };
}

/**
 * Recursively cleans an imported payload to prevent prototype pollution
 * (__proto__, constructor, prototype) and drops non-serializable or corrupt structures.
 */
export function sanitizeObject<T>(input: T): T {
    if (input === null || typeof input !== 'object') {
        return input;
    }

    if (Array.isArray(input)) {
        return input.map((item) => sanitizeObject(item)) as unknown as T;
    }

    const clean: Record<string, any> = {};
    for (const [key, value] of Object.entries(input)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
            continue;
        }
        if (typeof key !== 'string' || key.length > 128) {
            continue;
        }
        clean[key] = sanitizeObject(value);
    }
    return clean as T;
}

export function validateBackupContent(fileText: string): BackupValidationResult {
    try {
        const json = JSON.parse(fileText);
        if (!json || typeof json !== 'object') {
            return { valid: false, error: 'not_an_object' };
        }
        if (!json.data || typeof json.data !== 'object' || Array.isArray(json.data)) {
            return { valid: false, error: 'missing_data' };
        }

        // A backup from a newer format may carry collections this build would silently drop.
        // An export with no version is an old one (1.x) and stays accepted.
        if (json.version !== undefined) {
            const version = String(json.version);
            const major = /^\d+(\.\d+)*$/.test(version) ? parseInt(version, 10) : NaN;
            if (!(major <= SUPPORTED_BACKUP_MAJOR)) {
                return { valid: false, error: 'unsupported_version', errorParams: { version } };
            }
        }

        // Validate each data collection is an array
        for (const [key, val] of Object.entries(json.data)) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
                return { valid: false, error: 'prototype_pollution' };
            }
            if (!Array.isArray(val)) {
                return { valid: false, error: 'invalid_collection', errorParams: { collection: key } };
            }
        }

        // A file without a single row would only wipe the account in "reset" mode
        if (!Object.values(json.data as Record<string, unknown[]>).some((rows) => rows.length > 0)) {
            return { valid: false, error: 'empty_backup' };
        }

        // Sanitize payload against prototype pollution and corruption
        const sanitizedData = sanitizeObject(json.data);

        return {
            valid: true,
            checksumVerified: false,
            payload: {
                version: String(json.version || '1.0.0'),
                exportedAt: String(json.exportedAt || new Date().toISOString()),
                schema: String(json.schema || 'glassfolio-backup'),
                checksum: json.checksum ? String(json.checksum) : undefined,
                data: sanitizedData
            }
        };
    } catch {
        return { valid: false, error: 'unreadable' };
    }
}

/**
 * Full validation: structure, then integrity. A backup whose checksum does not match its data is
 * rejected; a backup without checksum (older exports) is accepted but not marked as verified.
 */
export async function validateBackup(fileText: string): Promise<BackupValidationResult> {
    const result = validateBackupContent(fileText);
    if (!result.valid) return result;
    const status = await verifyBackupChecksum(JSON.parse(fileText));
    if (status === 'mismatch') return { valid: false, error: 'checksum_mismatch' };
    return { ...result, checksumVerified: status === 'verified' };
}

/** Collections that make up the transactions of an account (ledger plus what its rows reference). */
export const TRANSACTION_ENTITY_KEYS = [
    'unifiedTransactions',
    'transactions',
    'accounts',
    'institutes',
    'instruments',
    'importBatches',
] as const;

/** Keeps only the transaction-related collections of a backup. */
export function pickTransactionEntities(data: Record<string, any[]>): Record<string, any[]> {
    return Object.fromEntries(
        Object.entries(data).filter(([key, rows]) => (TRANSACTION_ENTITY_KEYS as readonly string[]).includes(key) && rows.length > 0)
    );
}

/** Merges only the transactions (and their accounts, institutes, instruments, batches) of a backup. */
export async function mergeTransactionsOnly(data: Record<string, any[]>): Promise<{ importedCount: number }> {
    return mergeBackupData(pickTransactionEntities(data));
}

/**
 * Restores AI settings from a backup WITHOUT letting the file steer where data goes. A backup is
 * untrusted input: only harmless preferences (execution mode, thinking) are taken from it.
 * The provider, models, endpoints and every API key always stay what this device already has,
 * otherwise a crafted backup could plant its own key/provider and receive the assistant's prompts.
 */
function mergeAiSettingsKeepingKeys(incoming: Record<string, any>): Record<string, any> {
    let current: Record<string, any> = {};
    try {
        current = JSON.parse(appStorage.getItem('glassfolio_ai_settings_v1') || '{}') as Record<string, any>;
    } catch {
        current = {};
    }
    const next = { ...current };
    if (incoming.executionMode === 'supervised' || incoming.executionMode === 'read_only') {
        next.executionMode = incoming.executionMode;
    }
    if (typeof incoming.enableThinking === 'boolean') {
        next.enableThinking = incoming.enableThinking;
    }
    return next;
}

/** Every vault record a reset restore may touch, so a failure can put them back as they were. */
const RESTORE_SCOPED_KEYS = (): string[] =>
    appStorage.keys().filter((key) => key.startsWith('glassfolio_'));

export async function restoreBackupReset(backupData: Record<string, any[]>): Promise<void> {
    await delay(300);

    // An empty collection means "nothing stored" (GDPR archives only carry persisted data): skip it so
    // built-in reference data (mapping presets, instruments, achievement levels) is not wiped.
    const data: Record<string, any[]> = Object.fromEntries(
        Object.entries(backupData).filter(([, rows]) => !Array.isArray(rows) || rows.length > 0)
    );
    if (Object.keys(data).length === 0) {
        // Never wipe the account for a backup that holds nothing
        throw new Error('This backup holds no data to restore.');
    }

    const snapshot = new Map(RESTORE_SCOPED_KEYS().map((key) => [key, appStorage.getItem(key)]));
    try {
        db.clearAll();
        writeResetData(data);
        if (Array.isArray(backupData.savedRecords)) {
            replaceBackupRecords(backupData.savedRecords);
        } else {
            // A backup made before these records existed says nothing about them: they stay
            for (const key of BACKUP_RECORD_KEYS) {
                const value = snapshot.get(key);
                if (value) appStorage.setItem(key, value);
            }
        }
    } catch (err) {
        // Put the account back exactly as it was rather than leave it half restored
        for (const key of RESTORE_SCOPED_KEYS()) {
            if (!snapshot.has(key)) appStorage.removeItem(key);
        }
        for (const [key, value] of snapshot) {
            if (value !== null) appStorage.setItem(key, value);
        }
        throw err;
    }
    // Positions are derived from the journal: rebuild them from it (older backups only carry positions)
    if (data.unifiedTransactions) await portfolioService.recalculatePositions();
}

function writeResetData(data: Record<string, any[]>): void {
    if (data.transactions) db.saveTransactions(data.transactions);
    if (data.positions) db.savePositions(data.positions);
    if (data.goals) db.saveGoals(data.goals);
    if (data.achievements) db.saveAchievements(data.achievements);
    if (data.alerts) db.saveAlerts(data.alerts);
    if (data.alertRules && typeof (db as any).saveAlertRules === 'function') {
        (db as any).saveAlertRules(data.alertRules);
    }
    if (data.assetGroups) db.saveAssetGroups(data.assetGroups);
    if (data.institutes) db.saveInstitutes(data.institutes);
    if (data.accounts) db.saveAccounts(data.accounts);
    if (data.importBatches) db.saveImportBatches(data.importBatches);
    if (data.unifiedTransactions) db.saveUnifiedTransactions(data.unifiedTransactions);
    if (data.mappingTemplates) db.saveMappingTemplates(data.mappingTemplates);
    if (data.assetPositions) db.saveAssetPositions(data.assetPositions);
    if (data.instruments) db.saveInstruments(data.instruments);
    if (data.valuationPoints) db.saveValuationPoints(data.valuationPoints);
    if (data.liabilities) db.saveLiabilities(data.liabilities);
    if (data.cashflowCategories) db.saveCashflowCategories(data.cashflowCategories);
    if (data.cashflowRules) db.saveCashflowRules(data.cashflowRules);
    if (data.cashflowAnnotations) db.saveCashflowAnnotations(data.cashflowAnnotations);
    if (data.cashflowTombstones) db.saveCashflowTombstones(data.cashflowTombstones);
    if (data.cashflowUpcoming) db.saveCashflowUpcoming(data.cashflowUpcoming);
    if (data.cashflowRecurring) db.saveCashflowRecurring(data.cashflowRecurring);
    if (data.cashflowBudgets) db.saveCashflowBudgets(data.cashflowBudgets);
    if (data.cashflowSettings?.[0]) db.saveCashflowSettings(data.cashflowSettings[0]);
    if (data.quests && typeof (db as any).saveQuests === 'function') {
        (db as any).saveQuests(data.quests);
    }
    if (data.xpEvents) db.saveXpEvents(data.xpEvents);
    if (data.pinnedBadges && typeof (db as any).savePinnedBadges === 'function') {
        const ids = data.pinnedBadges.map((b: any) => typeof b === 'string' ? b : b?.id).filter(Boolean);
        (db as any).savePinnedBadges(ids);
    }
    if (data.userProfile && data.userProfile.length > 0) {
        const incomingUser = data.userProfile[0];
        const storedCurrentUser = appStorage.getItem('glassfolio_user');
        if (storedCurrentUser) {
            try {
                const currentUser = JSON.parse(storedCurrentUser);
                const mergedUser = {
                    ...currentUser,
                    preferences: incomingUser.preferences || currentUser.preferences,
                    fiscalProfile: incomingUser.fiscalProfile || currentUser.fiscalProfile,
                };
                appStorage.setItem('glassfolio_user', JSON.stringify(mergedUser));
            } catch {
                // Ignore parse errors
            }
        }
    }
    if (data.gamification && data.gamification.length > 0) {
        appStorage.setItem('glassfolio_gamification_v1', JSON.stringify(data.gamification[0]));
    }
    if (data.aiSettings && data.aiSettings.length > 0) {
        appStorage.setItem('glassfolio_ai_settings_v1', JSON.stringify(mergeAiSettingsKeepingKeys(data.aiSettings[0])));
    }
    if (data.aiConversations && data.aiConversations.length > 0) {
        appStorage.setItem('glassfolio_ai_chats_v1', JSON.stringify(data.aiConversations));
    }
    if (data.securityAuditLogs && data.securityAuditLogs.length > 0) {
        appStorage.setItem('glassfolio_security_audit_log', JSON.stringify(data.securityAuditLogs));
    }
}

export async function mergeBackupData(data: Record<string, any[]>): Promise<{ importedCount: number }> {
    await delay(300);
    let importedCount = 0;

    const mergeEntityList = <T extends { id: string }>(current: T[], incoming: T[] = [], keyOf: (item: T) => string = item => item.id): T[] => {
        const map = new Map<string, T>();
        current.forEach(item => map.set(keyOf(item), item));
        incoming.forEach(item => {
            if (!map.has(keyOf(item))) {
                map.set(keyOf(item), item);
                importedCount++;
            }
        });
        return Array.from(map.values());
    };

    if (data.transactions) db.saveTransactions(mergeEntityList(db.getTransactions(), data.transactions));
    if (data.positions) db.savePositions(mergeEntityList(db.getPositions(), data.positions));
    if (data.goals) db.saveGoals(mergeEntityList(db.getGoals(), data.goals));
    if (data.achievements) db.saveAchievements(mergeEntityList(db.getAchievements(), data.achievements));
    if (data.alerts) db.saveAlerts(mergeEntityList(db.getAlerts(), data.alerts));
    if (data.alertRules && typeof (db as any).saveAlertRules === 'function' && typeof (db as any).getAlertRules === 'function') {
        (db as any).saveAlertRules(mergeEntityList((db as any).getAlertRules(), data.alertRules));
    }
    if (data.assetGroups) db.saveAssetGroups(mergeEntityList(db.getAssetGroups(), data.assetGroups));
    if (data.institutes) db.saveInstitutes(mergeEntityList(db.getInstitutes(), data.institutes));
    if (data.accounts) db.saveAccounts(mergeEntityList(db.getAccounts(), data.accounts));
    if (data.importBatches) db.saveImportBatches(mergeEntityList(db.getImportBatches(), data.importBatches));
    if (data.unifiedTransactions) db.saveUnifiedTransactions(mergeEntityList(db.getUnifiedTransactions(), data.unifiedTransactions));
    if (data.mappingTemplates) db.saveMappingTemplates(mergeEntityList(db.getMappingTemplates(), data.mappingTemplates));
    if (data.assetPositions) db.saveAssetPositions(mergeEntityList(db.getAssetPositions(), data.assetPositions));
    if (data.instruments) db.saveInstruments(mergeEntityList(db.getInstruments(), data.instruments));
    if (data.valuationPoints) db.saveValuationPoints(mergeEntityList(db.getValuationPoints(), data.valuationPoints));
    if (data.liabilities) db.saveLiabilities(mergeEntityList(db.getLiabilities(), data.liabilities));
    if (data.cashflowCategories) db.saveCashflowCategories(mergeEntityList(db.getCashflowCategories(), data.cashflowCategories));
    if (data.cashflowRules) db.saveCashflowRules(mergeEntityList(db.getCashflowRules(), data.cashflowRules));
    if (data.cashflowAnnotations) db.saveCashflowAnnotations(mergeEntityList(db.getCashflowAnnotations(), data.cashflowAnnotations, item => item.transactionId));
    if (data.cashflowTombstones) db.saveCashflowTombstones(mergeEntityList(db.getCashflowTombstones(), data.cashflowTombstones));
    if (data.cashflowUpcoming) db.saveCashflowUpcoming(mergeEntityList(db.getCashflowUpcoming(), data.cashflowUpcoming));
    if (data.cashflowRecurring) db.saveCashflowRecurring(mergeEntityList(db.getCashflowRecurring(), data.cashflowRecurring, item => item.key));
    if (data.cashflowBudgets) db.saveCashflowBudgets(mergeEntityList(db.getCashflowBudgets(), data.cashflowBudgets, item => item.categoryId));
    if (data.savedRecords) importedCount += mergeBackupRecords(data.savedRecords);
    if (data.quests && typeof (db as any).saveQuests === 'function' && typeof (db as any).getQuests === 'function') {
        (db as any).saveQuests(mergeEntityList((db as any).getQuests(), data.quests));
    }
    if (data.xpEvents) db.saveXpEvents(mergeEntityList(db.getXpEvents(), data.xpEvents));
    if (data.gamification && data.gamification.length > 0) {
        const currentGamificationStr = appStorage.getItem('glassfolio_gamification_v1');
        if (!currentGamificationStr) {
            appStorage.setItem('glassfolio_gamification_v1', JSON.stringify(data.gamification[0]));
            importedCount++;
        }
    }
    if (data.aiConversations && data.aiConversations.length > 0) {
        const currentChatsStr = appStorage.getItem('glassfolio_ai_chats_v1');
        let currentChats: any[] = [];
        try {
            currentChats = currentChatsStr ? JSON.parse(currentChatsStr) : [];
        } catch {
            currentChats = [];
        }
        const mergedChats = mergeEntityList(currentChats, data.aiConversations);
        appStorage.setItem('glassfolio_ai_chats_v1', JSON.stringify(mergedChats));
    }

    if (importedCount > 0 && (data.unifiedTransactions || data.accounts || data.instruments)) {
        await portfolioService.recalculatePositions();
    }

    return { importedCount };
}

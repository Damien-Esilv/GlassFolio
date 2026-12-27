/**
 * Institutions and accounts management (Settings → Accounts): what each account holds, what feeds it, rename,
 * and delete with everything recorded in it.
 *
 * An account fed by an automatic sync (bank, broker keys, watch-only wallet) is deleted from its connection in
 * Settings → Connections, which removes what the sync imported: deleting it here would leave a connection that
 * recreates it, or a mapping that points nowhere. Unless the sync of that one account is stopped first, in the same
 * gesture (`stopSync`, TGLA-254): the other accounts of the connection keep syncing.
 */
import { db, delay } from './db';
import { accountService, instituteService } from './instituteService';
import { connectionService } from './connectors/connectionService';
import { rollbackBatches } from './import/importManager';
import { portfolioService } from './portfolioService';
import { localDay } from './portfolio/valuationHistory';
import type { SourceId } from '../types/connections';
import type { Account, Institute, WrapperType } from '../types/types.backend';
import { isInstitutionCountry } from '../constants/institutionCountries';
import { heldKindOf, knownCompanyOf, type KnownCompany } from '../config/institutionDirectory';
import { SELF_ID } from './tax/household/household';
import { numberEndingOf } from '../utils/accountNumber';

/** What a declaration asks about an account (form 3916, age of a PEA or of a life insurance contract). */
export interface AccountDetails {
    openedAt?: string;
    closedAt?: string;
    /** The last characters of its number: the whole number is never kept */
    numberEnding?: string;
    /** Household member it belongs to, or `joint` (Epic E58); the user when absent */
    holderId?: string;
}

/** What a declaration asks about the institution that holds an account. */
export interface InstitutionDetails {
    legalName?: string;
    address?: string;
    website?: string;
}

export interface ManagedAccount extends AccountDetails {
    id: string;
    name: string;
    type: string;
    wrapperType?: string;
    currency: string;
    /** Journal rows recorded in the account (imports, syncs, manual entries). */
    operations: number;
    /** The automatic sync that feeds it, if any. */
    syncedBy: { connectionId: string; label: string; sourceId: SourceId } | null;
}

export interface ManagedInstitution extends InstitutionDetails {
    id: string;
    name: string;
    type: string;
    /** ISO code of the country it is in (or OTHER); absent when unknown, which the tax report flags. */
    country?: string;
    /** What the app knows of the company holding its accounts, when it is the same for all (TGLA-392): proposals */
    known?: KnownCompany;
    accounts: ManagedAccount[];
}

export type ManagementError = 'not_found' | 'synced' | 'empty_name' | 'not_cash_account' | 'not_investment_account' | 'invalid_country'
    | 'invalid_website' | 'invalid_date' | 'closed_before_opened';

/** A checking account, a regulated tax-free livret, or a taxed savings account. */
export type CashAccountKind = 'checking' | 'livret' | 'savings';

export interface ManagementResult {
    success: boolean;
    error?: ManagementError;
    /** Journal rows deleted with the account(s). */
    operations?: number;
}

const MAX_NAME_LENGTH = 80;
const MAX_DETAIL_LENGTH = 200;

/** A record with the details given; one given empty is removed, so that an unknown detail is always absent. */
function withDetails<T extends object>(record: T, details: Partial<T>): T {
    const given = Object.entries(details);
    const removed = new Set(given.filter(([, value]) => value === '' || value === undefined).map(([key]) => key));
    return Object.fromEntries(Object.entries({ ...record, ...details }).filter(([key]) => !removed.has(key))) as T;
}

/** A web address with its protocol, or null when the text is not one. */
function websiteOf(value: string): string | null {
    try {
        const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
        return /^https?:$/.test(url.protocol) && url.hostname.includes('.') ? url.href.replace(/\/$/, '') : null;
    } catch {
        return null;
    }
}

/** A day of the calendar, today at the latest. */
function isPastDay(value: string): boolean {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    return parsed !== null && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) && value <= localDay();
}

async function syncedAccounts(): Promise<Map<string, ManagedAccount['syncedBy']>> {
    const fed = new Map<string, ManagedAccount['syncedBy']>();
    for (const connection of await connectionService.listConnections()) {
        for (const accountId of Object.values(connection.accountMap)) {
            fed.set(accountId, { connectionId: connection.id, label: connection.label, sourceId: connection.sourceId });
        }
    }
    return fed;
}

/** Deletes an account's rows (rolled back batch by batch, then any row outside a batch) without recalculating. */
async function dropAccountRows(accountId: string): Promise<number> {
    const batches = db.getImportBatchesByAccount(accountId).filter(batch => batch.status !== 'rolled_back').map(batch => batch.id);
    const before = db.getUnifiedTransactions().length;
    const rolledBack = await rollbackBatches(batches);
    if (!rolledBack.success) throw new Error(rolledBack.error ?? 'Rollback failed');
    // Rows recorded by hand or by an older import carry no batch of this account
    const rows = db.getUnifiedTransactions();
    const kept = rows.filter(row => row.accountId !== accountId);
    if (kept.length !== rows.length) db.saveUnifiedTransactions(kept);
    return before - kept.length;
}

/** The company the directory gives for every account of an institution; nothing when they are not all with the same one. */
function knownTo(institute: Institute, accounts: readonly Account[]): { known?: KnownCompany } {
    const companies = new Set((accounts.length > 0 ? accounts.map(account => heldKindOf(account, institute)) : ['cash' as const]).map(kind => knownCompanyOf(institute, kind)));
    const [known] = companies;
    return companies.size === 1 && known ? { known } : {};
}

export const accountManagementService = {
    /** Every institution with its accounts, the number of operations of each and the sync that feeds it. */
    async listInstitutions(): Promise<ManagedInstitution[]> {
        await delay(100);
        const [institutes, accounts, fed] = await Promise.all([instituteService.getInstitutes(), accountService.getAccounts(), syncedAccounts()]);
        const operations = new Map<string, number>();
        for (const row of db.getUnifiedTransactions()) operations.set(row.accountId, (operations.get(row.accountId) ?? 0) + 1);
        return institutes
            .map(institute => ({
                id: institute.id,
                name: institute.name,
                type: institute.type,
                ...withDetails({}, { country: institute.country, legalName: institute.legalName, address: institute.address, website: institute.website }),
                ...knownTo(institute, accounts.filter(account => account.instituteId === institute.id)),
                accounts: accounts
                    .filter(account => account.instituteId === institute.id)
                    .map(account => ({
                        id: account.id,
                        name: account.name,
                        type: account.type,
                        wrapperType: account.wrapperType,
                        currency: account.defaultCurrency,
                        operations: operations.get(account.id) ?? 0,
                        syncedBy: fed.get(account.id) ?? null,
                        ...withDetails({}, { openedAt: account.openedAt, closedAt: account.closedAt, numberEnding: account.numberEnding, holderId: account.holderId }),
                    }))
                    .sort((a, b) => a.name.localeCompare(b.name)),
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
    },

    /**
     * Sets the country an institution is in (Epic E55): it decides whether its accounts are held abroad and must be
     * declared on form 3916 / 3916-bis.
     */
    async setInstitutionCountry(id: string, country: string): Promise<ManagementResult> {
        const code = country.trim().toUpperCase();
        if (!isInstitutionCountry(code)) return { success: false, error: 'invalid_country' };
        if (!(await instituteService.updateInstitute(id, { country: code }))) return { success: false, error: 'not_found' };
        return { success: true };
    },

    /**
     * Records the registered name, address and website of an institution, which form 3916 asks for an account abroad.
     * Only the details given change; an empty text removes one.
     */
    async setInstitutionDetails(id: string, details: InstitutionDetails): Promise<ManagementResult> {
        await delay(150);
        const given = Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined).map(([key, value]) => [key, value.trim().slice(0, MAX_DETAIL_LENGTH)])) as InstitutionDetails;
        if (given.website) {
            const website = websiteOf(given.website);
            if (!website) return { success: false, error: 'invalid_website' };
            given.website = website;
        }
        const institutes = db.getInstitutes();
        if (!institutes.some(institute => institute.id === id)) return { success: false, error: 'not_found' };
        db.saveInstitutes(institutes.map(institute => (institute.id === id ? withDetails(institute, { ...given, updatedAt: new Date().toISOString() }) : institute)));
        return { success: true };
    },

    /**
     * Records when an account was opened and closed, and the end of its number. Only the details given change; an empty
     * text removes one. A closed account keeps its operations but is no longer offered for new ones.
     */
    async setAccountDetails(id: string, details: AccountDetails): Promise<ManagementResult> {
        await delay(150);
        const accounts = db.getAccounts();
        const current = accounts.find(account => account.id === id);
        if (!current) return { success: false, error: 'not_found' };
        const dates = [details.openedAt, details.closedAt].filter((day): day is string => Boolean(day));
        if (!dates.every(isPastDay)) return { success: false, error: 'invalid_date' };
        const updated = withDetails(current, {
            ...(details.openedAt !== undefined ? { openedAt: details.openedAt } : {}),
            ...(details.closedAt !== undefined ? { closedAt: details.closedAt, isActive: details.closedAt === '' } : {}),
            ...(details.numberEnding !== undefined ? { numberEnding: numberEndingOf(details.numberEnding) } : {}),
            // The user's own account carries no holder: that is the default
            ...(details.holderId !== undefined ? { holderId: details.holderId === SELF_ID ? '' : details.holderId } : {}),
            updatedAt: new Date().toISOString(),
        });
        if (updated.openedAt && updated.closedAt && updated.closedAt < updated.openedAt.slice(0, 10)) return { success: false, error: 'closed_before_opened' };
        db.saveAccounts(accounts.map(account => (account.id === id ? updated : account)));
        return { success: true };
    },

    async renameInstitution(id: string, name: string): Promise<ManagementResult> {
        const clean = name.trim().slice(0, MAX_NAME_LENGTH);
        if (!clean) return { success: false, error: 'empty_name' };
        if (!(await instituteService.updateInstitute(id, { name: clean }))) return { success: false, error: 'not_found' };
        // Positions keep the bank and account names they were built with: rebuild them so every screen shows the new one
        await portfolioService.recalculatePositions();
        return { success: true };
    },

    async renameAccount(id: string, name: string): Promise<ManagementResult> {
        const clean = name.trim().slice(0, MAX_NAME_LENGTH);
        if (!clean) return { success: false, error: 'empty_name' };
        if (!(await accountService.updateAccount(id, { name: clean }))) return { success: false, error: 'not_found' };
        await portfolioService.recalculatePositions();
        return { success: true };
    },

    /**
     * Makes a checking account a savings account or the other way round. Only between these two: an investment account
     * keeps its type (its tax wrapper and positions depend on it). Its operations stay as they are.
     */
    async setCashAccountKind(id: string, kind: CashAccountKind): Promise<ManagementResult> {
        const account = await accountService.getAccountById(id);
        if (!account) return { success: false, error: 'not_found' };
        if (account.type !== 'checking' && account.type !== 'savings') return { success: false, error: 'not_cash_account' };
        const type = kind === 'checking' ? 'checking' : 'savings';
        const wrapperType = kind === 'livret' ? 'LIVRET' : account.wrapperType === 'LIVRET' || !account.wrapperType ? 'OTHER' : account.wrapperType;
        if (account.type === type && account.wrapperType === wrapperType) return { success: true };
        if (!(await accountService.updateAccount(id, { type, wrapperType }))) return { success: false, error: 'not_found' };
        await portfolioService.recalculatePositions();
        return { success: true };
    },

    /**
     * Sets the tax wrapper of an investment account (Epic E55): a GIA that is really an ISA, a CTO that is a PEA… The
     * tax report reads it to decide what is taxed.
     */
    async setAccountWrapper(id: string, wrapperType: WrapperType): Promise<ManagementResult> {
        const account = await accountService.getAccountById(id);
        if (!account) return { success: false, error: 'not_found' };
        if (account.type !== 'investment') return { success: false, error: 'not_investment_account' };
        if (account.wrapperType === wrapperType) return { success: true };
        if (!(await accountService.updateAccount(id, { wrapperType }))) return { success: false, error: 'not_found' };
        await portfolioService.recalculatePositions();
        return { success: true };
    },

    /**
     * Deletes an account and every operation recorded in it, then recalculates the positions. An account a sync
     * feeds is refused, unless `stopSync`: its connection stops syncing it first, nothing else of the connection.
     */
    async deleteAccount(id: string, options: { stopSync?: boolean } = {}): Promise<ManagementResult> {
        if (!(await accountService.getAccountById(id))) return { success: false, error: 'not_found' };
        if ((await syncedAccounts()).has(id)) {
            if (!options.stopSync) return { success: false, error: 'synced' };
            await connectionService.detachAccount(id);
        }
        db.saveCashflowUpcoming(db.getCashflowUpcoming().filter(item => item.accountId !== id));
        const operations = await dropAccountRows(id);
        await accountService.deleteAccount(id);
        await portfolioService.recalculatePositions();
        return { success: true, operations };
    },

    /** Deletes an institution with all its accounts and their operations (refused while a sync feeds one of them). */
    async deleteInstitution(id: string): Promise<ManagementResult> {
        if (!(await instituteService.getInstituteById(id))) return { success: false, error: 'not_found' };
        const accounts = await accountService.getAccountsByInstitute(id);
        const fed = await syncedAccounts();
        if (accounts.some(account => fed.has(account.id))) return { success: false, error: 'synced' };
        let operations = 0;
        for (const account of accounts) operations += await dropAccountRows(account.id);
        await instituteService.deleteInstitute(id);
        await portfolioService.recalculatePositions();
        return { success: true, operations };
    },
};

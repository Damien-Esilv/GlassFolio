/**
 * French banks through the local Woob worker (TGLA-237): PEA, CTO, life insurance and PER positions
 * (ISIN, quantity, unit cost), cash lines, euro funds, and the balance of checking and savings accounts.
 *
 * Holdings mode: each sync reconciles the bank's current picture as a snapshot. The bank is the source
 * of truth of the accounts it is mapped to (`ownsAsset` is always true). The sync never asks for a
 * two-factor code: when the bank wants one, it ends in `reauth_required` and the user reconnects.
 *
 * Checking and savings accounts (TGLA-254): with the connection's `cashHistory`, the same bank read also brings
 * their operations and the coming ones, for the cash flow. Securities accounts and PEA (TGLA-360): their purchases,
 * sales, dividends and payments, read by `bankMarketOperations.ts`.
 */
import type { ExternalAccount, NormalizedActivity, NormalizedHolding } from '../../../types/connections';
import type { AccountType, WrapperType } from '../../../types/types.backend';
import { recordProviderQuotes } from '../../priceService';
import { ensureUnitValueBySymbol } from '../../portfolio/valuationHistory';
import { ConnectorError, type AdapterContext, type CashOperationsRead, type MarketOperationsRead, type SourceAdapter } from '../types';
import { isEtfName, readMarketOperations } from './bankMarketOperations';
import {
    woobClient,
    type WoobAccount,
    type WoobAccountHoldings,
    type WoobHolding,
    type WoobOperation,
    type WoobSessionRequest,
} from '../woobClient';

/**
 * One worker call per sync for all the accounts of a bank, shared by the per-account reads of the run. Kept for the
 * run only (`endRun`), and never more than a minute: a year of operations does not stay in memory.
 */
const RUN_CACHE_MS = 60_000;
const runCache = new Map<string, { at: number; accounts: Promise<WoobAccountHoldings[]> }>();

export const clearWoobRunCache = (): void => runCache.clear();

const cacheKey = (ctx: AdapterContext): string => `${ctx.connectionId}|${ctx.operationsSince ?? ''}`;

export function sessionRequest(ctx: AdapterContext): WoobSessionRequest {
    const module = ctx.publicParams.module;
    if (!module) throw new ConnectorError('unknown', 'Bank module missing');
    return { key: ctx.connectionId, module, credentials: ctx.credentials };
}

function bankAccounts(ctx: AdapterContext): Promise<WoobAccountHoldings[]> {
    const key = cacheKey(ctx);
    const cached = runCache.get(key);
    if (cached && Date.now() - cached.at < RUN_CACHE_MS) return cached.accounts;
    const read = woobClient.holdingsAndLoans(sessionRequest(ctx), ctx.operationsSince ? { since: ctx.operationsSince } : undefined);
    const accounts = read.then(result => result.accounts);
    // Loans and credits read in the same bank session update the loans section (TGLA-288); never fails the sync
    void read.then(result => (result.loans.length
        ? import('../../liabilities/bankLoans').then(module => module.applyBankLoans(ctx.connectionId, result.loans))
        : undefined)).catch(() => undefined);
    runCache.set(key, { at: Date.now(), accounts });
    accounts.catch(() => runCache.delete(key));
    return accounts;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A bank operation as a journal activity: money in or out by its sign (a transfer keeps its direction as sub-type),
 * dated at midnight UTC of its day like a statement imported from a file, so the same operation imported both
 * ways is recognised. The bank's category and operation type go to the bank hints of the cash flow.
 *
 * A deferred-debit card payment (`card`) is spending (or a refund) that does not move the account's balance: the bank
 * debits the card's monthly total, which the cash flow then counts as an internal transfer.
 */
export function toCashActivity(operation: WoobOperation, externalAccountId: string, currency: string, card = false): NormalizedActivity | null {
    const amount = Number(operation.amount);
    if (operation.amount === null || !ISO_DAY.test(operation.date) || !Number.isFinite(amount) || amount === 0 || !operation.id) return null;
    const incoming = amount > 0;
    const label = (operation.label || operation.raw || '').trim();
    return {
        externalAccountId,
        externalId: operation.id,
        date: `${operation.date}T00:00:00.000Z`,
        type: card ? (incoming ? 'INCOME' : 'EXPENSE') : incoming ? 'DEPOSIT' : 'WITHDRAW',
        subType: !card && operation.type === 'transfer' ? (incoming ? 'TRANSFER_IN' : 'TRANSFER_OUT') : undefined,
        rawType: operation.type || 'unknown',
        label: label || undefined,
        rawLabel: (operation.raw || label).trim() || undefined,
        amount: operation.amount,
        quantity: operation.amount.replace(/^-/, ''),
        price: '1',
        currency,
        bankHints: { category: operation.category ?? undefined, txType: operation.type || undefined },
    };
}

const toActivities = (operations: WoobOperation[] | undefined, externalAccountId: string, currency: string, card = false): NormalizedActivity[] =>
    (operations ?? [])
        .map(operation => toCashActivity(operation, externalAccountId, currency, card))
        .filter((activity): activity is NormalizedActivity => activity !== null);

/** Ticker-like name of a euro fund (it has no market price: valued at 1 per unit, its quantity is its value). */
export function euroFundSymbol(code: string | null, name: string): string {
    const clean = (code ?? '').toUpperCase().replace(/[^A-Z0-9.-]/g, '');
    if (clean.length >= 3) return clean.slice(0, 24);
    const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    return `FDE-${slug}`.slice(0, 24);
}

/** A euro fund is valued by hand at 1 per unit: recorded once in its valuation history, not at every sync. */
function ensureUnitPrice(symbol: string, currency: string): void {
    ensureUnitValueBySymbol(symbol, 1, currency);
}

/** The bank's last quote of each line, kept as the price fallback when the market source refuses (TGLA-242). */
export function recordBankQuotes(holdings: WoobHolding[]): void {
    recordProviderQuotes(holdings.flatMap(holding => {
        if (holding.kind !== 'security' || !holding.unitValue) return [];
        const key = holding.isin ?? holding.symbol ?? holding.code;
        return key ? [{ key, price: Number(holding.unitValue), currency: holding.currency }] : [];
    }));
}

export function toNormalizedHolding(holding: WoobHolding, externalAccountId: string): NormalizedHolding | null {
    switch (holding.kind) {
        case 'cash':
            return {
                externalAccountId, symbol: holding.currency, name: holding.name, instrumentType: 'cash',
                quantity: holding.quantity, avgCost: '1', currency: holding.currency,
            };
        case 'euro_fund': {
            const symbol = euroFundSymbol(holding.code, holding.name);
            ensureUnitPrice(symbol, holding.currency);
            return {
                externalAccountId, symbol, name: holding.name, instrumentType: 'other',
                quantity: holding.quantity, avgCost: '1', currency: holding.currency,
            };
        }
        case 'security':
            if (!holding.isin && !holding.symbol && !holding.code) return null;
            return {
                externalAccountId,
                isin: holding.isin ?? undefined,
                // Without an ISIN, the bank's own code identifies the line (prices then come from the ISIN resolver or by hand)
                symbol: holding.isin ? holding.symbol ?? undefined : holding.symbol ?? holding.code ?? undefined,
                name: holding.name,
                instrumentType: isEtfName(holding.name) ? 'etf' : undefined,
                quantity: holding.quantity,
                avgCost: holding.avgCost ?? undefined,
                currency: holding.currency,
            };
        default:
            return null;
    }
}

const WRAPPERS: readonly WrapperType[] = ['CTO', 'PEA', 'PEA_PME', 'ASSURANCE_VIE', 'PER', 'LIVRET', 'OTHER'];
const ACCOUNT_TYPES: readonly AccountType[] = ['checking', 'savings', 'investment', 'other'];

/** A bank account as the account-mapping step shows it, with the type and wrapper to create it with. */
export function toExternalAccount(account: WoobAccount): ExternalAccount {
    return {
        externalId: account.id,
        name: account.label,
        currency: account.currency,
        accountType: ACCOUNT_TYPES.includes(account.type as AccountType) ? account.type as AccountType : 'other',
        wrapperType: WRAPPERS.includes(account.wrapper as WrapperType) ? account.wrapper as WrapperType : undefined,
        balance: account.balance ?? undefined,
    };
}

export const woobSource: SourceAdapter = {
    id: 'woob',
    transport: 'local_companion',
    capabilities: { holdings: true, history: false, cashHistory: true },
    credentialFields: ['login', 'password', 'birthdate'],

    // The bank is the source of truth of the account it is mapped to
    ownsAsset: () => true,

    async listExternalAccounts(ctx: AdapterContext): Promise<ExternalAccount[]> {
        return (await woobClient.accounts(sessionRequest(ctx))).map(toExternalAccount);
    },

    async fetchHoldings(ctx: AdapterContext, externalAccountId: string): Promise<NormalizedHolding[]> {
        const account = (await bankAccounts(ctx)).find(item => item.id === externalAccountId);
        if (!account) throw new ConnectorError('account_missing');
        recordBankQuotes(account.holdings);
        return account.holdings
            .map(holding => toNormalizedHolding(holding, externalAccountId))
            .filter((holding): holding is NormalizedHolding => holding !== null);
    },

    async fetchCashOperations(ctx: AdapterContext, externalAccountId: string): Promise<CashOperationsRead> {
        if (!ctx.operationsSince) return { operations: null, upcoming: [], warnings: [] };
        const account = (await bankAccounts(ctx)).find(item => item.id === externalAccountId);
        if (!account) throw new ConnectorError('account_missing');
        const warnings = [...(account.historyWarnings ?? [])];
        // An older worker reads no history at all: say so instead of reading it as "no operation"
        if (account.transactions === undefined && warnings.length === 0) warnings.push('history_unavailable');
        return {
            operations: Array.isArray(account.transactions)
                ? [...toActivities(account.transactions, externalAccountId, account.currency), ...toActivities(account.cardTransactions, externalAccountId, account.currency, true)]
                : null,
            upcoming: toActivities(account.coming, externalAccountId, account.currency),
            warnings,
        };
    },

    async fetchMarketOperations(ctx: AdapterContext, externalAccountId: string): Promise<MarketOperationsRead> {
        if (!ctx.operationsSince) return { operations: null, warnings: [] };
        const account = (await bankAccounts(ctx)).find(item => item.id === externalAccountId);
        if (!account) throw new ConnectorError('account_missing');
        const known = account.holdings.flatMap(holding => toNormalizedHolding(holding, externalAccountId) ?? [])
            .filter(holding => holding.instrumentType !== 'cash');
        return {
            operations: Array.isArray(account.transactions) ? readMarketOperations(account.transactions, { externalAccountId, currency: account.currency, known }) : null,
            // Not given at all is not the same as not given this time
            warnings: (account.historyWarnings ?? []).map(code => (code === 'history_unavailable' ? 'market_history_unavailable' : code)),
        };
    },

    endRun(connectionId: string): void {
        for (const key of [...runCache.keys()]) if (key.startsWith(`${connectionId}|`)) runCache.delete(key);
    },
};

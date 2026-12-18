/**
 * Manual entry of an investment operation (Epic E35, TGLA-268).
 *
 * A form entry is turned into one staged import row and committed with the import engine, so it gets
 * the same checks and the same life as a file line: validation, duplicate detection, oversell warning,
 * its own batch (undone from the import history), atomic write and position recalculation.
 */

import type { ImportBatch, Instrument, TransactionSubType, TransactionType, UnifiedTransaction, FieldError } from '../../types/types.backend';
import { db, delay } from '../db';
import { computeRowHash, getExistingRowHashCounts } from '../core/transactionManager';
import { instrumentService } from '../instrumentService';
import { getAccountContext } from './accountContext';
import { isStagedInstrument, stageInstrument } from './instrumentDrafts';
import {
    StagedTransaction,
    commitBatch,
    flagDuplicates,
    flagOversells,
    revalidateStagedRow,
} from './importManager';

/** What the user records by hand on an investment account. */
export const MANUAL_ENTRY_KINDS = ['buy', 'sell', 'dividend', 'interest', 'fee', 'deposit', 'withdrawal'] as const;
export type ManualEntryKind = typeof MANUAL_ENTRY_KINDS[number];

/** Kinds that concern an asset (the others move the account's cash). */
export const ASSET_ENTRY_KINDS: ReadonlySet<ManualEntryKind> = new Set(['buy', 'sell', 'dividend']);
/** Kinds entered as a quantity and a unit price (the others as an amount). */
export const TRADE_ENTRY_KINDS: ReadonlySet<ManualEntryKind> = new Set(['buy', 'sell']);

/** File name of the batch a manual entry creates, shown translated in the import history. */
export const MANUAL_ENTRY_FILE_NAME = 'manual-entry';

export interface ManualEntryInput {
    accountId: string;
    kind: ManualEntryKind;
    /** YYYY-MM-DD or ISO 8601 */
    date: string;
    /** Asset ticker (buy, sell, dividend); an ISIN alone is accepted */
    symbol?: string;
    isin?: string;
    /** Asset name, used when the asset is new */
    name?: string;
    /** Buy and sell */
    quantity?: number;
    price?: number;
    /** Dividend, interest, fee, deposit, withdrawal: the cash amount, always positive */
    amount?: number;
    /** Broker fees, positive */
    fees?: number;
    /** Tax withheld on a dividend, positive */
    tax?: number;
    /** Currency of the price or amount; defaults to the account currency */
    currency?: string;
    /** Free note shown as the operation label */
    label?: string;
}

/** Why an entry was refused (translated by the form, returned as is to AI tools). */
export type ManualEntryError =
    | 'account_not_found'
    | 'invalid_kind'
    | 'invalid_date'
    | 'future_date'
    | 'missing_asset'
    | 'invalid_quantity'
    | 'invalid_price'
    | 'invalid_amount'
    | 'invalid_fees'
    | 'invalid_tax'
    | 'invalid_currency'
    | 'invalid_row'
    | 'duplicate'
    | 'commit_failed'
    /** Editing a stored operation (TGLA-271): it is gone, or the form cannot express it */
    | 'not_found'
    | 'not_editable';

export interface ManualEntryCheck {
    /** Same operation already recorded on the account (same date, amount, asset, type and fees) */
    duplicate: boolean;
    /** Non-blocking warnings, e.g. a sell larger than the holding at that date */
    warnings: FieldError[];
    /** Cash value of the operation, fees included (buy: paid; sell: received) */
    total: number;
    currency: string;
    /** The asset is not in the portfolio yet and will be created */
    newAsset: boolean;
}

export type ManualEntryPreview =
    | ({ success: true } & ManualEntryCheck)
    | { success: false; error: ManualEntryError; errors?: FieldError[] };

export type ManualEntryResult =
    | ({ success: true; transactionId: string; batchId: string } & ManualEntryCheck)
    | { success: false; error: ManualEntryError; errors?: FieldError[] };

export interface RecordManualEntryOptions {
    /** Record it even if the same operation is already there (two identical trades on one day are real) */
    allowDuplicate?: boolean;
    userId?: string;
}

const TYPE_BY_KIND: Record<ManualEntryKind, { type: TransactionType; subType?: TransactionSubType; rawType: string }> = {
    buy: { type: 'BUY', rawType: 'Manual entry: buy' },
    sell: { type: 'SELL', rawType: 'Manual entry: sell' },
    dividend: { type: 'INCOME', subType: 'DIVIDEND', rawType: 'Manual entry: dividend' },
    interest: { type: 'INCOME', subType: 'INTEREST', rawType: 'Manual entry: interest' },
    fee: { type: 'EXPENSE', rawType: 'Manual entry: fee' },
    deposit: { type: 'DEPOSIT', rawType: 'Manual entry: deposit' },
    withdrawal: { type: 'WITHDRAW', rawType: 'Manual entry: withdrawal' },
};

const MAX_LABEL = 140;
const CURRENCY_PATTERN = /^[A-Z]{3,5}$/;

/** A positive finite number, or undefined when the field is empty. */
const positive = (value: number | undefined): number | undefined | null => {
    if (value === undefined || value === null) return undefined;
    return Number.isFinite(value) && value > 0 ? value : null;
};

/** Up to 10 decimals, no exponent: the journal stores decimal strings. */
const decimal = (value: number): string => {
    const fixed = value.toFixed(10);
    return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The day as an ISO instant at noon UTC (no time zone shifts the date), or null when unreadable. */
const toIsoDay = (date: string): string | null => {
    const day = date.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const parsed = new Date(`${day}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) return null;
    return parsed.toISOString();
};

export interface BuiltEntry {
    staged: StagedTransaction;
    instrument: Instrument;
    total: number;
    currency: string;
    newAsset: boolean;
}

export interface BuildEntryOptions {
    /** The stored operation this entry replaces (an edit): left out of the duplicate and oversell checks, and its asset is kept while the symbol is unchanged */
    replacing?: UnifiedTransaction;
}

/** The asset of the operation being edited, when the entry still names it. */
function keptInstrument(replacing: UnifiedTransaction | undefined, symbol: string | undefined, isin: string | undefined): Instrument | undefined {
    if (!replacing?.instrumentId) return undefined;
    const instrument = db.getInstrumentById(replacing.instrumentId);
    if (!instrument || instrument.type === 'cash') return undefined;
    const names = [instrument.marketIdentifier.symbol, instrument.marketIdentifier.isin, replacing.assetSymbol, replacing.assetIsin]
        .filter((value): value is string => Boolean(value))
        .map(value => value.toUpperCase());
    return (symbol && names.includes(symbol)) || (!symbol && isin && names.includes(isin)) ? instrument : undefined;
}

/** Checks the input and builds the staged row (with its asset, a draft when new). */
export async function buildEntry(input: ManualEntryInput, options: BuildEntryOptions = {}): Promise<{ ok: true; entry: BuiltEntry } | { ok: false; error: ManualEntryError; errors?: FieldError[] }> {
    const account = db.getAccountById(input.accountId);
    if (!account) return { ok: false, error: 'account_not_found' };
    if (!(MANUAL_ENTRY_KINDS as readonly string[]).includes(input.kind)) return { ok: false, error: 'invalid_kind' };

    const transactionDate = toIsoDay(input.date);
    if (!transactionDate) return { ok: false, error: 'invalid_date' };
    if (new Date(transactionDate).getTime() > Date.now() + 24 * 3600 * 1000) return { ok: false, error: 'future_date' };

    const accountCurrency = (account.defaultCurrency || 'EUR').toUpperCase();
    const currency = (input.currency?.trim() || accountCurrency).toUpperCase();
    if (!CURRENCY_PATTERN.test(currency)) return { ok: false, error: 'invalid_currency' };

    const fees = positive(input.fees);
    if (fees === null) return { ok: false, error: 'invalid_fees' };
    const tax = positive(input.tax);
    if (tax === null) return { ok: false, error: 'invalid_tax' };

    const isTrade = TRADE_ENTRY_KINDS.has(input.kind);
    const quantity = isTrade ? positive(input.quantity) : undefined;
    if (isTrade && !quantity) return { ok: false, error: 'invalid_quantity' };
    // A price of zero is allowed: free shares, gifts
    const price = isTrade ? input.price : undefined;
    if (isTrade && (price === undefined || !Number.isFinite(price) || price < 0)) return { ok: false, error: 'invalid_price' };
    const amount = isTrade ? undefined : positive(input.amount);
    if (!isTrade && !amount) return { ok: false, error: 'invalid_amount' };

    const symbol = input.symbol?.trim().toUpperCase();
    const isin = input.isin?.trim().toUpperCase() || undefined;
    const concernsAsset = ASSET_ENTRY_KINDS.has(input.kind);
    if (concernsAsset && !symbol && !isin) return { ok: false, error: 'missing_asset' };

    // The asset: the security for a trade or dividend, the currency's cash line otherwise
    const context = getAccountContext(account.id);
    const cashCurrency = concernsAsset ? undefined : currency;
    const kept = concernsAsset ? keptInstrument(options.replacing, symbol, isin) : undefined;
    const instrument = kept ?? await instrumentService.findOrCreateInstrument(
        cashCurrency
            ? { symbol: cashCurrency, name: cashCurrency, currencyCode: cashCurrency, denominationCurrency: cashCurrency }
            : {
                symbol: (symbol || isin) as string,
                isin,
                name: input.name?.trim() || undefined,
                exchange: context.exchange,
                accountType: context.accountType,
                instituteType: context.instituteType,
                denominationCurrency: currency,
            },
        { persist: false }
    );
    const newAsset = !db.getInstrumentById(instrument.id);
    if (newAsset && !isStagedInstrument(instrument.id)) stageInstrument(instrument);
    const assetSymbol = cashCurrency ?? (symbol || instrument.marketIdentifier.symbol);

    // Amounts: a trade is quantity × price; money in is positive, money out negative
    const { type, subType, rawType } = TYPE_BY_KIND[input.kind];
    const gross = isTrade ? (quantity as number) * (price as number) : (amount as number);
    const outflow = input.kind === 'sell' || input.kind === 'fee' || input.kind === 'withdrawal';
    const amountPrimary = decimal(outflow ? -gross : gross);
    const total = input.kind === 'buy'
        ? round2(gross + (fees ?? 0))
        : input.kind === 'sell' || input.kind === 'dividend'
            ? round2(gross - (fees ?? 0) - (tax ?? 0))
            : round2(gross);

    const label = (input.label?.trim() || input.name?.trim() || assetSymbol).slice(0, MAX_LABEL);
    const parsed: Partial<UnifiedTransaction> = {
        transactionDate,
        type,
        ...(subType ? { subType } : {}),
        rawType,
        label,
        rawLabel: label,
        amountPrimary,
        assetSymbol,
        ...(isin && concernsAsset ? { assetIsin: isin } : {}),
        instrumentId: instrument.id,
        // A trade carries its quantity and price; a deposit or withdrawal moves that many currency units
        ...(isTrade ? { quantity: decimal(quantity as number), priceUnit: decimal(price as number) } : {}),
        ...(input.kind === 'deposit' || input.kind === 'withdrawal' ? { quantity: decimal(amount as number), priceUnit: '1' } : {}),
        ...(fees ? { feeAmount: decimal(fees) } : {}),
        ...(tax ? { taxAmount: decimal(tax) } : {}),
        ...(currency !== accountCurrency ? { originalCurrency: currency } : {}),
    };

    const rowHash = await computeRowHash(transactionDate, amountPrimary, assetSymbol, type, parsed.feeAmount);
    parsed.rowHash = rowHash;
    const staged = revalidateStagedRow({
        id: 'manual-0',
        rowIndex: 0,
        originalRow: {},
        originalRowArray: [],
        parsed,
        rowHash,
        status: 'valid',
        errors: [],
        resolution: 'pending',
    }, 'history');
    if (staged.status === 'error') return { ok: false, error: 'invalid_row', errors: staged.errors };

    const rows = [staged];
    const counts = getExistingRowHashCounts(account.id);
    const { replacing } = options;
    if (replacing && replacing.accountId === account.id && replacing.rowHash) {
        // The operation being edited does not count as its own duplicate
        const stored = counts.get(replacing.rowHash) ?? 0;
        if (stored > 1) counts.set(replacing.rowHash, stored - 1);
        else counts.delete(replacing.rowHash);
    }
    flagDuplicates(rows, counts);
    flagOversells(rows, account.id, replacing ? new Set([replacing.id]) : undefined);
    return { ok: true, entry: { staged: rows[0], instrument, total, currency, newAsset } };
}

export const checkOf = (entry: BuiltEntry): ManualEntryCheck => ({
    duplicate: entry.staged.status === 'duplicate',
    warnings: entry.staged.errors.filter(e => e.severity === 'warning'),
    total: entry.total,
    currency: entry.currency,
    newAsset: entry.newAsset,
});

/** Checks an entry without saving it: errors, duplicate, oversell warning, total. */
export async function previewManualEntry(input: ManualEntryInput): Promise<ManualEntryPreview> {
    await delay(50);
    const built = await buildEntry(input);
    if (built.ok === false) return { success: false, error: built.error, ...(built.errors ? { errors: built.errors } : {}) };
    return { success: true, ...checkOf(built.entry) };
}

/** Records an entry as its own import batch (undone from the import history). */
export async function recordManualEntry(input: ManualEntryInput, options: RecordManualEntryOptions = {}): Promise<ManualEntryResult> {
    await delay(100);
    const built = await buildEntry(input);
    if (built.ok === false) return { success: false, error: built.error, ...(built.errors ? { errors: built.errors } : {}) };
    const { entry } = built;
    const check = checkOf(entry);
    if (check.duplicate && !options.allowDuplicate) return { success: false, error: 'duplicate' };

    const staged: StagedTransaction = { ...entry.staged, resolution: 'import' };
    const id = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
    const result = await commitBatch(
        [staged],
        input.accountId,
        'history',
        MANUAL_ENTRY_FILE_NAME,
        `manual-${id}`,
        options.userId ?? db.getAccountById(input.accountId)?.ownerId ?? 'default-user',
        undefined,
        ',',
        { sourceOrigin: 'MANUAL' }
    );
    if (!result.success || !result.batch) return { success: false, error: 'commit_failed' };

    const batchId = result.batch.id;
    const recorded = db.getUnifiedTransactions().find(tx => tx.batchId === batchId);
    return { success: true, transactionId: recorded?.id ?? '', batchId, ...check };
}

/** True for the batch of a manual entry (shown as such in the import history). */
export const isManualEntryBatch = (batch: Pick<ImportBatch, 'fileName'>): boolean => batch.fileName === MANUAL_ENTRY_FILE_NAME;

export const manualEntryService = {
    preview: previewManualEntry,
    record: recordManualEntry,
};

/**
 * Import Manager - Production-Grade Import Engine
 * 
 * Complete rewrite of the import service with:
 * - ACID transactions via TransactionManager
 * - Row-level deduplication via hash
 * - File-level idempotence via fileHash
 * - Instrument resolution during parsing
 * - Proper validation
 * - Synthetic transaction handling for snapshot mode
 */

import {
    UnifiedTransaction,
    ImportBatch,
    ImportMode,
    TransactionType,
    TransactionSubType,
    SourceOrigin,
    MappingTemplate,
    ENGINE_VERSION,
    FieldError,
    Instrument,
    VALID_FIAT_CURRENCIES
} from '../../types/types.backend';
import { db, delay } from '../db';
import {
    transactionManager,
    computeFileHash,
    computeRowHash,
    isFileAlreadyImported,
    getExistingRowHashCounts,
    CommitResult
} from '../core/transactionManager';
import { validationService, RowData } from '../core/validationService';
import { instrumentService } from '../instrumentService';
import { getAccountContext } from './accountContext';
import {
    clearStagedInstruments,
    commitStagedInstruments,
    findInstrument,
    isStagedInstrument,
    removeInstruments,
    resolveInstrumentId,
    stageInstrument,
} from './instrumentDrafts';
import { portfolioService } from '../portfolioService';
import { connectionService } from '../connectors/connectionService';
import { hashKey } from '../connectors/walletPlan';
import { decimalText } from '../../utils/decimal';
import { buildLedger, quantityDelta, sortChronologically, STABLECOINS } from '../portfolio/positionLedger';
import { validateCSVRow } from '../../types/schemas';
import { readLines } from './coinStatement';
import { isCurrency } from './exchangeTrades';
import { buildRowContext } from './rowNormalizer';
import { attachLegacyManualRows } from './legacyManualRows';
import { withPositionRates } from './positionRates';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Field mapping configuration - maps CSV columns to UnifiedTransaction fields
 */
export interface FieldMappings {
    transactionDate: string | number;
    /** Signed amount; may be empty when the file has separate Debit / Credit columns */
    amountPrimary: string | number;
    assetSymbol?: string | number;
    assetIsin?: string | number;
    type?: string | number;
    rawType?: string | number;
    label?: string | number;
    rawLabel?: string | number;
    priceUnit?: string | number;
    quantity?: string | number;
    feeAmount?: string | number;
    feeAsset?: string | number;
    taxAmount?: string | number;
    valueDate?: string | number;
    balanceAfter?: string | number;
    externalId?: string | number;
    /** Exchange MIC or crypto exchange name (e.g. XNAS, Binance) */
    exchange?: string | number;
    /** Blockchain network for crypto (e.g. ethereum, solana) */
    network?: string | number;
    /** Contract address for ERC-20 tokens */
    contractAddress?: string | number;
    /** Asset name from CSV (e.g. "Apple Inc.") */
    assetName?: string | number;
    /** Currency of the row's amounts (ISO 4217); also the asset of a bank statement line */
    currency?: string | number;
    /** Bank statements with two amount columns: money out (Debit) and money in (Credit) — Epic E52 */
    debitAmount?: string | number;
    creditAmount?: string | number;
    /** Category given by the bank, and its parent when it has two levels (kept as bank hints) */
    category?: string | number;
    categoryParent?: string | number;
    /** Merchant or counterparty named by the bank apart from the label */
    counterparty?: string | number;
    /** Bank operation type code (OFX TRNTYPE: POS, ATM, FEE, INT…) */
    bankTxType?: string | number;
    /** What the lines of one operation share in a file that writes a line per asset (Kraken ledgers: `refid`) */
    operationId?: string | number;
    /** Exact nature of the operation (DIVIDEND, STAKING_REWARD…), as GlassFolio's own export writes it */
    subType?: string | number;
}

/**
 * Import configuration
 */
export interface ImportConfig {
    accountId: string;
    mode: ImportMode;
    mappingTemplateId?: string;
    customMappings?: FieldMappings;
    dateFormat?: string;
    delimiter?: string;
    referenceDate?: string; // For snapshot imports
    userId?: string;
}

/**
 * Staged transaction ready for review
 */
export interface StagedTransaction {
    id: string;
    rowIndex: number;
    originalRow: Record<string, string>;
    originalRowArray: string[];
    parsed: Partial<UnifiedTransaction>;
    /**
     * What the same line also moves, imported or skipped with it: the other coin of an exchange, the money that paid for
     * a purchase, the coins spent on the fee (TGLA-360). Empty for an exchange whose other half is not in the file.
     */
    also?: Partial<UnifiedTransaction>[];
    rowHash: string;
    /** Hash an older version gave this row (see hashParts.legacySymbol), for duplicate detection only */
    legacyRowHash?: string;
    status: 'valid' | 'error' | 'duplicate' | 'warning';
    errors: FieldError[];
    resolution: 'pending' | 'import' | 'skip';
}

/**
 * Parse result
 */
export interface ParseResult {
    candidates: StagedTransaction[];
    stats: {
        total: number;
        valid: number;
        errors: number;
        duplicates: number;
        warnings: number;
    };
    headers: string[];
    fileHash: string;
    existingBatch: ImportBatch | null;
    detectedPreset?: string;
    detectedDelimiter: string;
    /** The assets the rows point at: new ones are drafts, persisted only when the import is confirmed. */
    instruments: ImportInstrumentSummary[];
}

/** An asset used by the rows of an import in review. */
export interface ImportInstrumentSummary {
    instrument: Instrument;
    /** New in this import (a draft) rather than already in the portfolio. */
    isNew: boolean;
    rowCount: number;
}

/**
 * Parsed CSV structure
 */
interface ParsedCSV {
    headers: string[];
    rows: string[][];
    delimiter: string;
}

// Re-export modular components for 100% backward compatibility
export {
    PRESET_PATTERNS,
    detectPreset,
    getPresetMappings
} from './presetDetector';
import { detectPreset } from './presetDetector';

export {
    normalizeTransactionType,
    inferTransactionSubType,
    parseDate,
    parseDecimal,
    detectDateFormat
} from './typeNormalizer';
import {
    normalizeTransactionType,
    parseDate,
    parseDecimal
} from './typeNormalizer';

export { parseCSVText } from './csvParser';
import { parseCSVText } from './csvParser';

// ============================================================================
// CORE PARSING
// ============================================================================

/**
 * Parse a CSV file into staged transactions
 */
export async function parseFile(
    csvText: string,
    config: ImportConfig
): Promise<ParseResult> {
    await delay(200);

    // A new analysis replaces the drafts of the previous one (nothing was persisted for them)
    clearStagedInstruments();

    // Compute file hash for idempotence
    const fileHash = await computeFileHash(csvText);

    // Check if file was already imported
    const existingBatch = await isFileAlreadyImported(fileHash);

    // Parse CSV
    const { headers, rows, delimiter } = parseCSVText(csvText, config.delimiter);

    // Get mappings
    let mappings = config.customMappings;
    let detectedPreset: string | undefined;

    if (!mappings) {
        if (config.mappingTemplateId) {
            const template = db.getMappingTemplateById(config.mappingTemplateId);
            if (template) {
                mappings = template.mappings as unknown as FieldMappings;
            }
        }

        if (!mappings) {
            const detected = detectPreset(headers);
            if (detected) {
                mappings = detected.mappings;
                detectedPreset = detected.presetName;
            }
        }
    }

    if (!mappings) {
        return {
            candidates: [],
            stats: { total: rows.length, valid: 0, errors: rows.length, duplicates: 0, warnings: 0 },
            headers,
            fileHash,
            existingBatch,
            detectedDelimiter: delimiter,
            instruments: []
        };
    }

    // Row hashes already stored for this account (a trade can legitimately appear twice in a file)
    const existingHashCounts = getExistingRowHashCounts(config.accountId);

    // Resolve each distinct asset once (rows run concurrently; without this every
    // row re-reads and re-parses the whole instrument store)
    const instrumentCache = new Map<string, Promise<Instrument>>();
    const resolveInstrument = (hint: Parameters<typeof instrumentService.findOrCreateInstrument>[0]): Promise<Instrument> => {
        const key = [hint.symbol, hint.isin, hint.exchange, hint.network, hint.contractAddress, hint.denominationCurrency, hint.type].join('|');
        let pending = instrumentCache.get(key);
        if (!pending) {
            pending = instrumentService.findOrCreateInstrument(hint, { persist: false })
                .then(instrument => (db.getInstrumentById(instrument.id) ? instrument : stageInstrument(instrument)));
            instrumentCache.set(key, pending);
        }
        return pending;
    };
    const instrumentsById = new Map<string, Instrument>();
    // New instruments are denominated in the target account currency (EUR for a PEA, not USD)
    const accountCurrency = db.getAccountById(config.accountId)?.defaultCurrency;
    // Where the assets are held steers their class; a crypto institution is also their exchange
    const { accountType, instituteType, exchange: exchangeAccountName, holdsCrypto } = getAccountContext(config.accountId);
    // File-wide conventions (day/month order, decimal separator, amount signs), read once
    const rowContext = buildRowContext(headers, rows, mappings, {
        mode: config.mode,
        dateFormat: config.dateFormat,
        delimiter,
        referenceDate: config.referenceDate,
        accountCurrency,
        accountType,
        cryptoAccount: holdsCrypto
    });

    // One line of the review per operation of the file
    const candidates: StagedTransaction[] = await Promise.all(readLines(rows, rowContext).map(async ({ row, rowIndex, normalized }) => {
        const rawRowObj: Record<string, string> = {};
        headers.forEach((h, i) => { rawRowObj[h] = row[i] || ''; });
        const { sanitized: originalRow } = validateCSVRow(rawRowObj);

        const { parsed, hashParts } = normalized;
        // The reference two rows share holds in this file and this account only
        if (parsed.metadata?.swapId) parsed.metadata = { ...parsed.metadata, swapId: `${config.accountId}:${fileHash.slice(0, 12)}:${parsed.metadata.swapId}` };

        const rowHash = await computeRowHash(
            hashParts.date,
            hashParts.amount,
            hashParts.symbol,
            hashParts.type,
            hashParts.fee
        );
        parsed.rowHash = rowHash;
        const legacyRowHash = hashParts.legacySymbol === undefined
            ? undefined
            : await computeRowHash(hashParts.date, hashParts.amount, hashParts.legacySymbol, hashParts.type, hashParts.fee);

        // Resolve the instrument from the symbol or, failing that, the ISIN
        const { exchange, network, contractAddress, assetName } = normalized.instrumentHints;
        const identifier = parsed.assetSymbol || parsed.assetIsin;
        let instrumentId: string | undefined;
        if (identifier) {
            try {
                const instrument = await resolveInstrument({
                    denominationCurrency: normalized.isCashAsset ? parsed.assetSymbol : (normalized.currencyCode ?? accountCurrency),
                    symbol: identifier,
                    isin: parsed.assetIsin,
                    name: assetName,
                    exchange: exchange ?? exchangeAccountName,
                    network,
                    contractAddress,
                    accountType,
                    instituteType,
                    ...(normalized.isCoin ? { type: 'crypto' as const } : {})
                });
                instrumentId = instrument.id;
                parsed.instrumentId = instrumentId;
                instrumentsById.set(instrument.id, instrument);
            } catch {
                // Instrument resolution failed — will be caught by validation
            }
        }

        // What the line also moves has its own asset: another coin, or the currency that paid
        const also = normalized.also && await Promise.all(normalized.also.map(async row => {
            const symbol = row.assetSymbol ?? '';
            const instrument = await resolveInstrument({
                symbol,
                denominationCurrency: isCurrency(symbol) ? symbol : accountCurrency,
                exchange: exchangeAccountName,
                accountType,
                instituteType,
                ...(isCurrency(symbol) ? {} : { type: 'crypto' as const })
            }).catch(() => undefined);
            return { ...row, instrumentId: instrument?.id };
        }));

        // Store raw row in metadata
        // A bank statement line keeps only its bank hints: a checking account adds hundreds of rows a
        // month and the vault caps each record (Epic E52); the raw row stays in the staged preview
        parsed.metadata = rowContext.cashAccount ? parsed.metadata : { ...originalRow, ...parsed.metadata };

        // Resolve instrument type for validation context
        const resolvedInstrument = instrumentId ? instrumentsById.get(instrumentId) : undefined;

        // Validate with instrument context
        const rowData: RowData = {
            transactionDate: parsed.transactionDate || (normalized.rawDate.trim() ? normalized.rawDate : undefined),
            valueDate: parsed.valueDate,
            type: parsed.type,
            amountPrimary: parsed.amountPrimary,
            assetSymbol: parsed.assetSymbol,
            assetIsin: parsed.assetIsin,
            priceUnit: parsed.priceUnit,
            quantity: parsed.quantity,
            feeAmount: parsed.feeAmount,
            rawLabel: parsed.rawLabel,
            label: parsed.label,
            instrumentType: resolvedInstrument?.type,
            exchange: exchange ?? resolvedInstrument?.marketIdentifier.exchange,
            network: network ?? resolvedInstrument?.marketIdentifier.network,
            contractAddress: contractAddress ?? resolvedInstrument?.marketIdentifier.contractAddress
        };
        const validation = validationService.validateRow(rowData, config.mode);

        // An ISIN-only row takes the symbol of its instrument, so every consumer can group it
        if (!parsed.assetSymbol && resolvedInstrument) parsed.assetSymbol = resolvedInstrument.marketIdentifier.symbol;

        const hasErrors = !validation.isValid || normalized.issues.some(issue => issue.severity === 'error');
        const hasWarnings = validation.warnings.length > 0 || normalized.issues.some(issue => issue.severity === 'warning');

        let status: StagedTransaction['status'] = 'valid';
        if (hasErrors) status = 'error';
        else if (hasWarnings) status = 'warning';

        return {
            id: `row-${rowIndex}`,
            rowIndex,
            originalRow,
            originalRowArray: row,
            parsed,
            ...(also ? { also } : {}),
            rowHash,
            ...(legacyRowHash ? { legacyRowHash } : {}),
            status,
            errors: [...normalized.issues, ...validation.errors, ...validation.warnings],
            resolution: 'pending' as const
        };
    }));

    flagDuplicates(candidates, existingHashCounts);
    flagRecordedRows(candidates, config.accountId);
    flagOversells(candidates, config.accountId);

    // Calculate stats
    const stats = {
        total: candidates.length,
        valid: candidates.filter(c => c.status === 'valid').length,
        errors: candidates.filter(c => c.status === 'error').length,
        duplicates: candidates.filter(c => c.status === 'duplicate').length,
        warnings: candidates.filter(c => c.status === 'warning').length
    };

    return {
        candidates,
        stats,
        headers,
        fileHash,
        existingBatch,
        detectedPreset,
        detectedDelimiter: delimiter,
        instruments: describeImportInstruments(candidates)
    };
}

/**
 * A row is a duplicate when the account already stores that many rows with the same hash.
 * Two identical trades in one file are both real; a file overlapping an earlier import only
 * loses the rows that are really already there.
 */
export function flagDuplicates(candidates: StagedTransaction[], storedCounts: Map<string, number>): void {
    const seenInFile = new Map<string, number>();
    for (const candidate of candidates) {
        if (candidate.status === 'error') continue;
        // Rows stored by an older version carry the hash it computed then
        const hash = candidate.legacyRowHash && storedCounts.has(candidate.legacyRowHash) ? candidate.legacyRowHash : candidate.rowHash;
        const occurrence = seenInFile.get(hash) ?? 0;
        seenInFile.set(hash, occurrence + 1);
        if (occurrence < (storedCounts.get(hash) ?? 0)) {
            candidate.status = 'duplicate';
            candidate.resolution = 'skip';
        }
    }
}

/**
 * A row the account already has under another shape is a duplicate too: a transaction a wallet sync read on its
 * blockchain (the file gives its hash), or a row of this account that GlassFolio exported (the file gives its id).
 */
function flagRecordedRows(candidates: StagedTransaction[], accountId: string): void {
    if (!candidates.some(candidate => candidate.parsed.externalId)) return;
    const recorded = new Set<string>();
    for (const row of db.getUnifiedTransactionsByAccount(accountId)) {
        recorded.add(hashKey(row.id));
        if (typeof row.metadata?.txHash === 'string') recorded.add(hashKey(row.metadata.txHash));
    }
    for (const candidate of candidates) {
        if (candidate.status === 'error' || !candidate.parsed.externalId || !recorded.has(hashKey(candidate.parsed.externalId))) continue;
        candidate.status = 'duplicate';
        candidate.resolution = 'skip';
    }
}

/**
 * Warn (never reject) when a sell exceeds what the account holds at that date: earlier imports
 * plus earlier rows of this file. Partial histories are normal, so this stays a warning.
 */
export function flagOversells(candidates: StagedTransaction[], accountId: string, excludeIds?: ReadonlySet<string>): void {
    const held = new Map<string, number>();
    // An operation being edited is left out: the candidate replaces it
    const stored = db.getUnifiedTransactionsByAccount(accountId).filter(tx => !excludeIds?.has(tx.id));
    for (const [key, entry] of buildLedger(stored)) {
        held.set(key, entry.state.quantity);
    }

    const importable = sortChronologically(
        candidates
            .filter(c => c.status !== 'error' && c.status !== 'duplicate' && c.parsed.transactionDate)
            .map(c => ({ candidate: c, transactionDate: c.parsed.transactionDate as string, createdAt: String(c.rowIndex).padStart(9, '0'), type: c.parsed.type }))
    );

    for (const { candidate } of importable) {
        for (const row of journalRowsOf(candidate)) {
            const asset = row.instrumentId || row.assetIsin || row.assetSymbol;
            if (!asset || !row.type) continue;
            const symbol = row.assetSymbol || asset;
            if (symbol && (VALID_FIAT_CURRENCIES as readonly string[]).includes(symbol) && !row.assetIsin) continue;

            const key = `${accountId}:${asset}`;
            const current = held.get(key) ?? 0;
            const change = changeOf(row, candidate);

            if (row.type === 'SELL' || row.type === 'WITHDRAW' || (row.type === 'SWAP' && change < 0)) {
                const problem = validationService.validateSellQuantity(String(-change), String(current), symbol);
                // Stablecoins are the cash of an exchange: a file rarely tells where they come from
                const isCash = row.type === 'SWAP' && STABLECOINS.has(symbol);
                if (problem && !isCash && -change > current + QTY_TOLERANCE) {
                    candidate.errors.push({ ...problem, severity: 'warning' });
                    if (candidate.status === 'valid') candidate.status = 'warning';
                }
            }
            held.set(key, Math.max(0, current + change));
        }
    }
}

/** Float noise margin when comparing a sold quantity with the holdings */
const QTY_TOLERANCE = 1e-9;

// ============================================================================
// BATCH COMMIT
// ============================================================================

/** Units a row of the review will move once it is imported: the legs of an exchange have a direction when they are linked. */
const changeOf = (row: Partial<UnifiedTransaction>, line: Pick<StagedTransaction, 'also'>): number =>
    quantityDelta({ ...row, amountPrimary: row.amountPrimary ?? '0', metadata: line.also ? { ...row.metadata, swapId: 'review' } : row.metadata } as UnifiedTransaction);

/** What a line moves besides its own asset, signed: the other coin of an exchange, the money that paid, the coins of a fee. */
export const movesBeside = (line: Pick<StagedTransaction, 'also'>): { symbol: string; change: string; isFee: boolean }[] =>
    (line.also ?? []).map(row => ({ symbol: row.assetSymbol ?? '', change: decimalText(changeOf(row, line)), isFee: row.type === 'EXPENSE' }));

const isLegGiven = (row: Partial<UnifiedTransaction>): boolean => row.type === 'SWAP' && parseFloat(row.quantity ?? '') < 0;

/** Every row a line writes in the journal: the coin given before the coin received, which takes its cost; the fees last. */
function journalRowsOf(staged: StagedTransaction): Partial<UnifiedTransaction>[] {
    const rank = (row: Partial<UnifiedTransaction>): number => (isLegGiven(row) ? 0 : row.type === 'EXPENSE' ? 2 : 1);
    return staged.also ? [staged.parsed, ...staged.also].sort((a, b) => rank(a) - rank(b)) : [staged.parsed];
}

/**
 * The assets the rows of an import point at (one entry per asset), drafts included. Recomputed after
 * an asset is edited or merged in the review.
 */
export function describeImportInstruments(candidates: StagedTransaction[]): ImportInstrumentSummary[] {
    const counts = new Map<string, number>();
    for (const staged of candidates) {
        // A line counts once for an asset it moves twice (a fee paid in the coin bought)
        const used = new Set(journalRowsOf(staged).flatMap(row => row.instrumentId || []).map(resolveInstrumentId));
        for (const id of used) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const summaries: ImportInstrumentSummary[] = [];
    for (const [id, rowCount] of counts) {
        const instrument = findInstrument(id);
        if (instrument) summaries.push({ instrument, isNew: isStagedInstrument(id), rowCount });
    }
    return summaries.sort((a, b) => b.rowCount - a.rowCount || a.instrument.marketIdentifier.symbol.localeCompare(b.instrument.marketIdentifier.symbol));
}

/** The asset behind a symbol or ISIN typed in the review: an existing one, or a new draft. */
export async function resolveStagedInstrument(
    symbolOrIsin: { symbol?: string; isin?: string; name?: string },
    accountId: string
): Promise<Instrument | undefined> {
    const identifier = symbolOrIsin.symbol?.trim() || symbolOrIsin.isin?.trim();
    if (!identifier) return undefined;
    const context = getAccountContext(accountId);
    const instrument = await instrumentService.findOrCreateInstrument(
        {
            symbol: identifier,
            isin: symbolOrIsin.isin,
            name: symbolOrIsin.name,
            exchange: context.exchange,
            accountType: context.accountType,
            instituteType: context.instituteType,
            denominationCurrency: db.getAccountById(accountId)?.defaultCurrency
        },
        { persist: false }
    );
    return db.getInstrumentById(instrument.id) ? instrument : stageInstrument(instrument);
}

/** Validates a row again after the user edited it or its asset, with the same rules as the parse. */
export function revalidateStagedRow(staged: StagedTransaction, mode: ImportMode): StagedTransaction {
    const instrument = staged.parsed.instrumentId ? findInstrument(staged.parsed.instrumentId) : undefined;
    const parsed = staged.parsed;
    const validation = validationService.validateRow({
        transactionDate: parsed.transactionDate,
        valueDate: parsed.valueDate,
        type: parsed.type,
        amountPrimary: parsed.amountPrimary,
        assetSymbol: parsed.assetSymbol,
        assetIsin: parsed.assetIsin,
        priceUnit: parsed.priceUnit,
        quantity: parsed.quantity,
        feeAmount: parsed.feeAmount,
        rawLabel: parsed.rawLabel,
        label: parsed.label,
        instrumentType: instrument?.type,
        exchange: instrument?.marketIdentifier.exchange,
        network: instrument?.marketIdentifier.network,
        contractAddress: instrument?.marketIdentifier.contractAddress
    }, mode);

    const hasErrors = !validation.isValid;
    const status: StagedTransaction['status'] = hasErrors
        ? 'error'
        : staged.status === 'duplicate'
            ? 'duplicate'
            : validation.warnings.length > 0 ? 'warning' : 'valid';
    return {
        ...staged,
        // One operation, one moment
        ...(staged.also ? { also: staged.also.map(row => ({ ...row, transactionDate: parsed.transactionDate })) } : {}),
        errors: [...validation.errors, ...validation.warnings],
        status,
        resolution: hasErrors ? 'skip' : staged.status === 'error' && staged.resolution === 'skip' ? 'pending' : staged.resolution
    };
}

/** Ties the rows of one line: the coins of an exchange to each other, a fee to what it paid for. */
function linkRows(rows: UnifiedTransaction[], exchangeId: string): UnifiedTransaction[] {
    const paidFor = rows.find(row => isLegGiven(row)) ?? rows.find(row => row.type !== 'EXPENSE');
    return rows.map(row => {
        if (row.type === 'SWAP') return { ...row, metadata: { ...row.metadata, swapId: exchangeId } };
        return row.type === 'EXPENSE' && paidFor ? { ...row, metadata: { ...row.metadata, feeOf: paidFor.id } } : row;
    });
}

/** Where committed rows come from, for batches not produced by a file (TGLA-221). */
export interface CommitBatchOptions {
    /** Defaults to 'FILE'. The sync engine passes 'API'. */
    sourceOrigin?: SourceOrigin;
    /** Extra batch metadata, e.g. the sync source and connection that produced the rows. */
    batchMetadata?: { sourceId?: string; connectionId?: string };
}

/**
 * Commit staged transactions atomically
 */
export async function commitBatch(
    transactions: StagedTransaction[],
    accountId: string,
    mode: ImportMode,
    fileName: string,
    fileHash: string,
    userId: string = 'default-user',
    referenceDate?: string,
    delimiter: string = ',',
    options: CommitBatchOptions = {}
): Promise<CommitResult & { batch?: ImportBatch }> {
    await delay(300);

    const batchId = `batch-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const now = new Date().toISOString();

    // Filter transactions to import: never import error rows
    const toImport = transactions.filter(t =>
        t.status !== 'error' && (
            t.resolution === 'import' ||
            (t.status === 'valid' && t.resolution === 'pending') ||
            (t.status === 'warning' && t.resolution === 'pending')
        )
    );

    if (toImport.length === 0) {
        return {
            success: false,
            transactionCount: 0,
            batchId: null,
            error: 'No valid transactions to import'
        };
    }

    // Defense-in-depth: Ensure no transactions have future dates
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    for (const staged of toImport) {
        if (staged.parsed.transactionDate) {
            const txDate = new Date(staged.parsed.transactionDate);
            if (!isNaN(txDate.getTime()) && txDate > tomorrow) {
                return {
                    success: false,
                    transactionCount: 0,
                    batchId: null,
                    error: 'Cannot import transactions with dates in the future'
                };
            }
        }
    }

    // Instruments created by this import stay drafts until now: persist the ones the rows use
    let addedInstrumentIds: string[] = [];

    // Begin atomic transaction
    try {
        transactionManager.begin();

        // A draft that was lost (another analysis ran meanwhile) is rebuilt from its row, so no row loses its asset
        const withAsset = async (row: Partial<UnifiedTransaction>): Promise<Partial<UnifiedTransaction>> => {
            const id = row.instrumentId ? resolveInstrumentId(row.instrumentId) : '';
            if (!id || isStagedInstrument(id) || db.getInstrumentById(id)) return row;
            const rebuilt = await resolveStagedInstrument({ symbol: row.assetSymbol, isin: row.assetIsin }, accountId);
            return { ...row, instrumentId: rebuilt?.id };
        };
        for (const staged of toImport) {
            staged.parsed = await withAsset(staged.parsed);
            if (staged.also) staged.also = await Promise.all(staged.also.map(withAsset));
        }
        addedInstrumentIds = commitStagedInstruments(toImport.flatMap(journalRowsOf).map(row => row.instrumentId).filter((id): id is string => Boolean(id)));

        // Convert to UnifiedTransaction
        const toUnified = (row: Partial<UnifiedTransaction>, rowHash: string): UnifiedTransaction => ({
            id: `utx-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            ownerId: userId,
            batchId,
            accountId,
            instrumentId: resolveInstrumentId(row.instrumentId || ''),
            rowHash,
            externalId: row.externalId,
            sourceOrigin: options.sourceOrigin ?? ('FILE' as SourceOrigin),
            isSynthetic: false,
            // Bank movements of checking and savings accounts feed the cash flow, not the tax engine (Epic E52)
            isFiscal: row.isFiscal ?? true,
            sourceMode: mode,
            transactionDate: row.transactionDate || now,
            valueDate: row.valueDate,
            type: row.type || 'BUY',
            subType: row.subType,
            rawType: row.rawType || 'Unknown',
            label: row.label,
            rawLabel: row.rawLabel || '',
            amountPrimary: row.amountPrimary || '0',
            assetSymbol: row.assetSymbol || 'UNKNOWN',
            assetIsin: row.assetIsin,
            priceUnit: row.priceUnit,
            quantity: row.quantity,
            feeAmount: row.feeAmount,
            feeAsset: row.feeAsset,
            taxAmount: row.taxAmount,
            originalCurrency: row.originalCurrency,
            fxRate: row.fxRate,
            balanceAfter: row.balanceAfter,
            createdAt: now,
            updatedAt: now,
            version: 1,
            metadata: row.metadata
        });
        const unifiedTxs = await withPositionRates(toImport.flatMap(staged => {
            // Only the row of the line itself is recognised when the file comes back; its others follow it
            const rows = journalRowsOf(staged).map(row => toUnified(row, row === staged.parsed ? staged.rowHash : ''));
            return staged.also ? linkRows(rows, `${batchId}:${staged.id}`) : rows;
        }));

        // Create batch record
        const newBatch: ImportBatch = {
            id: batchId,
            ownerId: userId,
            accountId,
            importMode: mode,
            fileName,
            fileHash,
            transactionCount: unifiedTxs.length,
            skippedCount: transactions.length - toImport.length,
            importedAt: now,
            importedBy: userId,
            status: 'completed',
            engineVersion: ENGINE_VERSION,
            metadata: {
                totalRows: transactions.length,
                delimiter,
                referenceDate,
                ...options.batchMetadata
            }
        };

        // Add to transaction context
        transactionManager.addTransactions(unifiedTxs);
        transactionManager.addBatch(newBatch);

        // Commit atomically
        const result = transactionManager.commit();

        if (result.success) {
            clearStagedInstruments();
            // The import is committed: a failed recalculation must not report it as failed, nor drop
            // the instruments its transactions use. Positions are rebuilt on the next recalculation.
            try {
                await recalculatePositions();
            } catch (recalcError) {
                console.error('[import] Position recalculation failed after a committed import', recalcError);
            }
            return { ...result, batch: newBatch };
        }

        removeInstruments(addedInstrumentIds);
        return result;
    } catch (error) {
        transactionManager.rollback();
        removeInstruments(addedInstrumentIds);
        return {
            success: false,
            transactionCount: 0,
            batchId: null,
            error: error instanceof Error ? error.message : 'Commit failed'
        };
    }
}

// ============================================================================
// ROLLBACK
// ============================================================================

/**
 * Rollback an import batch
 */
export async function rollbackBatch(batchId: string): Promise<{ deleted: number; success: boolean; error?: string }> {
    await delay(200);
    return rollbackBatches([batchId]);
}

/**
 * Rolls back several batches in one transaction with a single position recalculation: everything an automatic
 * sync connection brought, one batch per sync.
 */
export async function rollbackBatches(batchIds: string[]): Promise<{ deleted: number; success: boolean; error?: string }> {
    if (batchIds.length === 0) return { deleted: 0, success: true };
    try {
        transactionManager.begin();
        for (const batchId of batchIds) {
            transactionManager.deleteTransactionsByBatch(batchId);
            transactionManager.updateBatchStatus(batchId, 'rolled_back');
        }
        const result = transactionManager.commit();
        if (!result.success) return { deleted: 0, success: false, error: result.error };
        // A wallet whose rows are gone is read from the start at its next sync
        const undone = db.getImportBatches().filter(batch => batchIds.includes(batch.id));
        await connectionService.readFromStart(undone.flatMap(batch => batch.metadata?.connectionId ?? []));
        await recalculatePositions();
        return { deleted: result.transactionCount, success: true };
    } catch (error) {
        transactionManager.rollback();
        return { deleted: 0, success: false, error: error instanceof Error ? error.message : 'Rollback failed' };
    }
}

// ============================================================================
// POSITION RECALCULATION
// ============================================================================

/**
 * Recalculate all positions from transaction journal
 * THIS IS THE SOURCE OF TRUTH - positions are always derived
 */
async function recalculatePositions(): Promise<void> {
    await portfolioService.recalculatePositions();
}

// ============================================================================
// IMPORT HISTORY
// ============================================================================

/**
 * Get import history
 */
export async function getImportHistory(): Promise<ImportBatch[]> {
    await delay(100);
    // Manual rows of older versions get their own batch, so they show here and can be undone (TGLA-268)
    attachLegacyManualRows();
    return db.getImportBatches();
}

// ============================================================================
// MAPPING TEMPLATES - Delegated to mappingTemplateService
// ============================================================================

export {
    saveMappingTemplate,
    getMappingTemplates,
    deleteMappingTemplate,
    renameMappingTemplate,
    findTemplateForHeaders,
    computeHeaderSignature
} from './mappingTemplateService';
import {
    saveMappingTemplate,
    getMappingTemplates,
    deleteMappingTemplate,
    renameMappingTemplate,
    findTemplateForHeaders
} from './mappingTemplateService';

// ============================================================================
// BACKUP IMPORT & RESTORE (JSON) - Delegated to backupRestoreService
// ============================================================================

export {
    type BackupValidationResult,
    type BackupErrorCode,
    validateBackupContent,
    validateBackup,
    restoreBackupReset,
    mergeBackupData,
    mergeTransactionsOnly,
    pickTransactionEntities,
    TRANSACTION_ENTITY_KEYS
} from './backupRestoreService';
import {
    validateBackupContent,
    restoreBackupReset,
    mergeBackupData
} from './backupRestoreService';

// ============================================================================
// EXPORT
// ============================================================================

export const importManager = {
    parseFile,
    parseCSVText,
    detectPreset,
    normalizeTransactionType,
    parseDate,
    parseDecimal,
    commitBatch,
    rollbackBatch,
    rollbackBatches,
    getImportHistory,
    saveMappingTemplate,
    getMappingTemplates,
    deleteMappingTemplate,
    renameMappingTemplate,
    findTemplateForHeaders,
    validateBackupContent,
    restoreBackupReset,
    mergeBackupData
};


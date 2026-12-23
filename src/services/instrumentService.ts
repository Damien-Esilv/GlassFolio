/**
 * Instrument Service — Manages the Instrument entity lifecycle.
 *
 * Instruments are created dynamically during CSV import from user-provided data.
 * The service validates market-readiness based on InstrumentType rules:
 *   stock/etf/fund  → ISIN OR (symbol + exchange) required
 *   crypto          → symbol + (exchange OR network OR contractAddress) required
 *   cash            → currencyCode ISO 4217 required
 *
 * No hardcoded instrument list — all data comes from user imports.
 */

import {
    AccountType,
    AssetDetails,
    RevaluationReminder,
    Instrument,
    InstrumentType,
    MarketIdentifier,
    ValuationMode,
    VALID_FIAT_CURRENCIES,
    VALID_CRYPTO_SYMBOLS,
    ISIN_REGEX
} from '../types';
import { INSTRUMENT_TYPES, instrumentTypeConfig } from '../constants/instrumentTypes';
import { db, delay, instrumentKind, type InstrumentKind } from './db';
import { validateISIN } from './core/validationService';
import { portfolioService } from './portfolioService';
import { forgetCachedPrices } from './priceService';
import { classifyAsset, defaultTypeForAccount } from './assetClassifier';
import { isMarketValued, isValuationModeAllowed, valuationModeOf } from './portfolio/valuationMode';
import { metalDetailsOf } from './portfolio/metalValuation';
import { moveValuations } from './portfolio/valuationHistory';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Hint data provided during import to find or create an instrument.
 * At least `symbol` must be provided.
 */
export interface AssetHint {
    /** Ticker symbol (AAPL, BTC, EUR) — always required */
    symbol: string;
    /** ISIN code for stocks/ETFs/funds */
    isin?: string;
    /** Human-readable name */
    name?: string;
    /** Instrument type — if not provided, will be inferred */
    type?: InstrumentType;
    /** Exchange MIC or crypto exchange name */
    exchange?: string;
    /** Blockchain network for crypto */
    network?: string;
    /** Smart contract address for tokens */
    contractAddress?: string;
    /** ISO 4217 currency code for cash instruments */
    currencyCode?: string;
    /** Denomination currency (e.g. USD for US stocks) */
    denominationCurrency?: string;
    /** Type of the account the asset is imported into: its default class when nothing else tells. */
    accountType?: AccountType;
    /** Kind of the institution holding that account (an exchange or wallet implies crypto). */
    instituteType?: string;
    /** CoinGecko coin id, when the source knows it (wallet tokens) */
    coingeckoId?: string;
}

/**
 * Result of instrument validation
 */
export interface InstrumentValidationResult {
    isMarketReady: boolean;
    errors: string[];
    warnings: string[];
}

// ============================================================================
// TYPE INFERENCE
// ============================================================================

/**
 * Infer InstrumentType from available data.
 * Priority: explicit type > ISIN presence > known crypto > known fiat > fallback
 */
function inferInstrumentType(hint: AssetHint): InstrumentType {
    if (hint.type) return hint.type;

    const upperSymbol = hint.symbol.toUpperCase();

    // If ISIN is provided, it's a traditional instrument
    if (hint.isin && ISIN_REGEX.test(hint.isin.toUpperCase())) {
        // Could be stock, etf, or fund — default to stock, user can override
        return 'stock';
    }

    // Check if it's a known fiat currency
    if (VALID_FIAT_CURRENCIES.includes(upperSymbol as typeof VALID_FIAT_CURRENCIES[number])) {
        return 'cash';
    }

    // Check if it's a known crypto symbol
    if (VALID_CRYPTO_SYMBOLS.includes(upperSymbol as typeof VALID_CRYPTO_SYMBOLS[number])) {
        return 'crypto';
    }

    // If exchange/network/contractAddress hints present → crypto
    if (hint.network || hint.contractAddress) {
        return 'crypto';
    }

    // Default to stock (most common for CSV imports with unknown symbols)
    return 'stock';
}

/**
 * Whether a hint is about a coin or a listed security, when it tells: the two can share a symbol (an Ethereum fund is
 * listed as ETH). Some brokers number coins with an XF code instead of an ISIN.
 */
function kindOfHint(hint: AssetHint): InstrumentKind | undefined {
    if (hint.type) return instrumentKind(hint.type);
    if (hint.network || hint.contractAddress || hint.coingeckoId) return 'coin';
    if (hint.isin) return hint.isin.toUpperCase().startsWith('XF') ? 'coin' : 'security';
    return instrumentKind(defaultTypeForAccount(hint.accountType, hint.instituteType));
}

/** The instrument a hint is about, among those already known. */
function findKnownInstrument(hint: AssetHint, symbol: string, isin: string | undefined): Instrument | undefined {
    const find = (kind?: InstrumentKind): Instrument | undefined => db.findInstrumentByMarketId({ isin, symbol, currencyCode: hint.currencyCode?.toUpperCase(), kind });
    const kind = kindOfHint(hint);
    // Nothing says which of the two it is: a securities account holds the security, if there is one
    return kind ? find(kind) : (hint.accountType === 'investment' ? find('security') : undefined) ?? find();
}

// ============================================================================
// MARKET-READINESS VALIDATION
// ============================================================================

/**
 * Validate whether an instrument has sufficient identifiers
 * for future market data lookup.
 */
export function validateMarketReadiness(
    type: InstrumentType,
    marketIdentifier: MarketIdentifier
): InstrumentValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Symbol is always required
    if (!marketIdentifier.symbol || marketIdentifier.symbol.trim() === '') {
        errors.push('Symbol is required for all instrument types');
    }

    switch (instrumentTypeConfig(type)?.identifiers) {
        case 'security': {
            // ISIN OR (symbol + exchange) required
            const hasIsin = marketIdentifier.isin && ISIN_REGEX.test(marketIdentifier.isin);
            const hasSymbolAndExchange = marketIdentifier.symbol && marketIdentifier.exchange;

            if (!hasIsin && !hasSymbolAndExchange) {
                errors.push(
                    `${type.toUpperCase()} requires ISIN or (symbol + exchange). ` +
                    `Got: symbol=${marketIdentifier.symbol || 'none'}, ` +
                    `isin=${marketIdentifier.isin || 'none'}, ` +
                    `exchange=${marketIdentifier.exchange || 'none'}`
                );
            }

            if (marketIdentifier.isin && !ISIN_REGEX.test(marketIdentifier.isin)) {
                warnings.push(`ISIN format invalid: ${marketIdentifier.isin}`);
            }
            break;
        }

        case 'crypto': {
            // symbol + (exchange OR network OR contractAddress) required
            const hasContext =
                marketIdentifier.exchange ||
                marketIdentifier.network ||
                marketIdentifier.contractAddress;

            if (!hasContext) {
                errors.push(
                    `Crypto requires symbol + (exchange OR network OR contract_address). ` +
                    `Got only symbol=${marketIdentifier.symbol}`
                );
            }
            break;
        }

        case 'cash': {
            // currencyCode ISO 4217 required
            if (!marketIdentifier.currencyCode) {
                errors.push('Cash instrument requires ISO 4217 currencyCode');
            } else if (!VALID_FIAT_CURRENCIES.includes(
                marketIdentifier.currencyCode.toUpperCase() as typeof VALID_FIAT_CURRENCIES[number]
            )) {
                warnings.push(`Currency code "${marketIdentifier.currencyCode}" not in known ISO 4217 list`);
            }
            break;
        }

        case 'best_effort': {
            // Best-effort — warn but don't error
            if (!marketIdentifier.isin && !marketIdentifier.exchange) {
                warnings.push(`${type} instrument: ISIN or exchange recommended for market data`);
            }
            break;
        }
    }

    return {
        isMarketReady: errors.length === 0,
        errors,
        warnings
    };
}

// ============================================================================
// EDITING: PATCH, INTEGRITY CHECKS, DUPLICATES
// ============================================================================

/** Fields of an instrument the user can change. `null` clears an optional field. */
export interface InstrumentPatch {
    name?: string;
    symbol?: string;
    type?: InstrumentType;
    isin?: string | null;
    exchange?: string | null;
    network?: string | null;
    contractAddress?: string | null;
    denominationCurrency?: string;
    /** How the asset is valued; null goes back to the default of its type (E34, TGLA-275). */
    valuationMode?: ValuationMode | null;
    /** Facts the value is worked out from (metal weight…); null removes them (E34, TGLA-277). */
    details?: AssetDetails | null;
    /** The reminder to update the value; null goes back to the class default (E34, TGLA-282). */
    revaluationReminder?: RevaluationReminder | null;
}

export type InstrumentIssueCode =
    | 'INSTRUMENT_SYMBOL_REQUIRED'
    | 'INSTRUMENT_TYPE_INVALID'
    | 'INSTRUMENT_ISIN_INVALID'
    | 'INSTRUMENT_ISIN_CHECKDIGIT'
    | 'INSTRUMENT_CURRENCY_INVALID'
    | 'INSTRUMENT_DUPLICATE'
    | 'INSTRUMENT_MARKET_DATA_MISSING'
    | 'INSTRUMENT_MANUAL_PRICE_ONLY'
    | 'INSTRUMENT_VALUATION_MODE_INVALID'
    | 'INSTRUMENT_DETAILS_MISMATCH'
    | 'INSTRUMENT_REFERENCE_DETAILS_MISSING';

export interface InstrumentIssue {
    code: InstrumentIssueCode;
    field: 'symbol' | 'type' | 'isin' | 'denominationCurrency' | 'marketData' | 'valuationMode' | 'details';
    severity: 'error' | 'warning' | 'info';
    params?: Record<string, string>;
}

export class InstrumentValidationError extends Error {
    constructor(public readonly issues: InstrumentIssue[]) {
        super(issues.map(i => i.code).join(', '));
        this.name = 'InstrumentValidationError';
    }
}

export interface InstrumentUpdateOptions {
    /** Id of a duplicate this instrument is merged into once saved (its transactions move there). */
    mergeInto?: string;
}

export interface InstrumentUpdateResult {
    instrument: Instrument;
    /** Warnings and infos only: errors throw an InstrumentValidationError. */
    issues: InstrumentIssue[];
}

const CURRENCY_CODE_REGEX = /^[A-Z0-9]{2,10}$/;

const clean = (value: string | null | undefined): string | undefined => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
};

/** Applies a patch to an instrument (pure): normalises symbol/ISIN/currency and drops emptied optionals. */
export function applyInstrumentPatch(current: Instrument, patch: InstrumentPatch): Instrument {
    const identifier = { ...current.marketIdentifier };
    if (patch.symbol !== undefined) identifier.symbol = patch.symbol.trim().toUpperCase();
    if (patch.isin !== undefined) identifier.isin = clean(patch.isin)?.toUpperCase();
    if (patch.exchange !== undefined) identifier.exchange = clean(patch.exchange);
    if (patch.network !== undefined) identifier.network = clean(patch.network);
    if (patch.contractAddress !== undefined) identifier.contractAddress = clean(patch.contractAddress);

    const type = patch.type ?? current.type;
    if (type === 'cash') identifier.currencyCode = identifier.currencyCode || identifier.symbol;

    // The mode: the one asked for (null: back to the type's default); a stored mode the new type does not allow is dropped
    const askedMode = patch.valuationMode === undefined ? current.valuationMode : patch.valuationMode ?? undefined;
    const keepMode = askedMode !== undefined && (patch.valuationMode !== undefined || isValuationModeAllowed(type, askedMode));
    const { valuationMode: _previousMode, details: currentDetails, revaluationReminder: currentReminder, ...rest } = current;
    const reminder = patch.revaluationReminder === undefined ? currentReminder : patch.revaluationReminder ?? undefined;
    // Details belong to one class: changing the type drops those of the old one
    const askedDetails = patch.details === undefined ? currentDetails : patch.details ?? undefined;
    const keepDetails = askedDetails !== undefined && (patch.details !== undefined || detailsFitType(type, askedDetails));

    return {
        ...rest,
        ...(keepMode ? { valuationMode: askedMode } : {}),
        ...(keepDetails ? { details: askedDetails } : {}),
        ...(reminder ? { revaluationReminder: reminder } : {}),
        name: clean(patch.name) ?? (patch.name !== undefined ? identifier.symbol : current.name),
        type,
        marketIdentifier: identifier,
        denominationCurrency: patch.denominationCurrency !== undefined
            ? patch.denominationCurrency.trim().toUpperCase()
            : current.denominationCurrency,
    };
}

/** Other instruments that stand for the same asset: same ISIN, or same symbol. */
export function findDuplicateInstruments(draft: Instrument, others: Instrument[]): Instrument[] {
    const isin = draft.marketIdentifier.isin?.toUpperCase();
    const symbol = draft.marketIdentifier.symbol.toUpperCase();
    return others.filter(o =>
        o.id !== draft.id && (
            (isin && o.marketIdentifier.isin?.toUpperCase() === isin) ||
            (symbol && o.marketIdentifier.symbol.toUpperCase() === symbol)
        )
    );
}

/** Details describe one class of asset: metal details only on a precious metal. */
export const detailsFitType = (type: InstrumentType, details: AssetDetails): boolean => details.kind === type;

/** Integrity checks of an instrument as edited (pure, shown live in the editor). */
export function validateInstrumentDraft(draft: Instrument, others: Instrument[]): InstrumentIssue[] {
    const issues: InstrumentIssue[] = [];
    const { symbol, isin } = draft.marketIdentifier;

    if (!symbol) issues.push({ code: 'INSTRUMENT_SYMBOL_REQUIRED', field: 'symbol', severity: 'error' });
    if (!INSTRUMENT_TYPES.includes(draft.type)) issues.push({ code: 'INSTRUMENT_TYPE_INVALID', field: 'type', severity: 'error' });

    if (isin) {
        for (const err of validateISIN(isin)) {
            issues.push(err.code === 'ISIN_CHECKDIGIT_INVALID'
                ? { code: 'INSTRUMENT_ISIN_CHECKDIGIT', field: 'isin', severity: 'warning', params: { value: isin } }
                : { code: 'INSTRUMENT_ISIN_INVALID', field: 'isin', severity: 'error' });
        }
    }

    if (!CURRENCY_CODE_REGEX.test(draft.denominationCurrency)) {
        issues.push({ code: 'INSTRUMENT_CURRENCY_INVALID', field: 'denominationCurrency', severity: 'error' });
    }

    for (const dup of findDuplicateInstruments(draft, others)) {
        issues.push({
            code: 'INSTRUMENT_DUPLICATE',
            field: dup.marketIdentifier.isin && dup.marketIdentifier.isin === isin ? 'isin' : 'symbol',
            severity: 'error',
            params: { id: dup.id, name: dup.name, symbol: dup.marketIdentifier.symbol }
        });
    }

    if (draft.valuationMode && INSTRUMENT_TYPES.includes(draft.type) && !isValuationModeAllowed(draft.type, draft.valuationMode)) {
        issues.push({ code: 'INSTRUMENT_VALUATION_MODE_INVALID', field: 'valuationMode', severity: 'error', params: { mode: draft.valuationMode } });
    }

    if (draft.details && INSTRUMENT_TYPES.includes(draft.type) && !detailsFitType(draft.type, draft.details)) {
        issues.push({ code: 'INSTRUMENT_DETAILS_MISMATCH', field: 'details', severity: 'error' });
    }
    if (valuationModeOf(draft) === 'reference' && !metalDetailsOf(draft)) {
        issues.push({ code: 'INSTRUMENT_REFERENCE_DETAILS_MISSING', field: 'details', severity: 'warning' });
    }

    const draftMode = valuationModeOf(draft);
    if (draftMode === 'reference' || draftMode === 'estimate') {
        // Valued by a reference price or an estimate: nothing to look up for the asset itself, nothing to type either
    } else if (!isMarketValued(draftMode)) {
        issues.push({ code: 'INSTRUMENT_MANUAL_PRICE_ONLY', field: 'marketData', severity: 'info' });
    } else if (INSTRUMENT_TYPES.includes(draft.type) && symbol && !validateMarketReadiness(draft.type, draft.marketIdentifier).isMarketReady) {
        issues.push({ code: 'INSTRUMENT_MARKET_DATA_MISSING', field: 'marketData', severity: 'warning' });
    }

    return issues;
}

/** An instrument not valued by the market has no market data to look up, so it is always ready. */
export const isInstrumentMarketReady = (instrument: Instrument): boolean =>
    !isMarketValued(valuationModeOf(instrument)) || validateMarketReadiness(instrument.type, instrument.marketIdentifier).isMarketReady;

/** What must be refreshed once an instrument changed (positions, tax summary, stale prices, groups). */
async function afterInstrumentChange(opts: { forgetSymbols: string[]; renamed?: { from: string; to: string } }): Promise<void> {
    forgetCachedPrices(opts.forgetSymbols);
    const renamed = opts.renamed;
    if (renamed && renamed.from.toUpperCase() !== renamed.to.toUpperCase()) {
        const from = renamed.from.toUpperCase();
        const groups = db.getAssetGroups();
        if (groups.some(g => g.symbols.some(sym => sym.toUpperCase() === from))) {
            db.saveAssetGroups(groups.map(g => ({
                ...g,
                symbols: g.symbols.map(sym => (sym.toUpperCase() === from ? renamed.to : sym))
            })));
        }
    }
    await portfolioService.recalculatePositions();
}

/** Moves every transaction of `source` to `target`, completes the target's empty fields, removes `source`. */
function mergeInstrumentRecords(sourceId: string, targetId: string): Instrument {
    const all = db.getInstruments();
    const source = all.find(i => i.id === sourceId);
    const target = all.find(i => i.id === targetId);
    if (!source || !target || source.id === target.id) throw new Error('INSTRUMENT_NOT_FOUND');

    const t = target.marketIdentifier;
    const s = source.marketIdentifier;
    const merged: Instrument = {
        ...target,
        name: target.name && target.name !== t.symbol ? target.name : source.name,
        marketIdentifier: {
            ...t,
            isin: t.isin ?? s.isin,
            exchange: t.exchange ?? s.exchange,
            network: t.network ?? s.network,
            contractAddress: t.contractAddress ?? s.contractAddress,
        },
        updatedAt: new Date().toISOString(),
    };
    merged.isMarketReady = isInstrumentMarketReady(merged);

    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx =>
        tx.instrumentId === source.id
            ? { ...tx, instrumentId: target.id, assetSymbol: merged.marketIdentifier.symbol, assetIsin: merged.marketIdentifier.isin ?? tx.assetIsin }
            : tx
    ));
    db.saveInstruments(all.filter(i => i.id !== source.id).map(i => (i.id === target.id ? merged : i)));
    // Its dated values follow it (TGLA-276)
    moveValuations(source.id, target.id);
    return merged;
}

// ============================================================================
// INSTRUMENT SERVICE
// ============================================================================

export const instrumentService = {
    /**
     * Get all instruments
     */
    getInstruments: async (): Promise<Instrument[]> => {
        await delay(100);
        return db.getInstruments();
    },

    /**
     * Get instrument by ID
     */
    getInstrumentById: async (id: string): Promise<Instrument | undefined> => {
        await delay(50);
        return db.getInstrumentById(id);
    },

    /**
     * Find an existing instrument or create a new one from import hints.
     *
     * Resolution order:
     * 1. Match by ISIN (most specific)
     * 2. Match by currencyCode (for cash)
     * 3. Match by symbol (least specific): a coin and a listed security of the same symbol are two assets
     * 4. If no match → create new instrument
     *
     * No hardcoded lookup — all instruments come from prior imports
     * or are created on the fly.
     */
    findOrCreateInstrument: async (hint: AssetHint, options?: { persist?: boolean }): Promise<Instrument> => {
        await delay(50);

        const rawSymbol = hint.symbol || hint.isin || 'UNKNOWN';
        const upperSymbol = rawSymbol.toUpperCase().trim();
        const upperIsin = hint.isin?.toUpperCase().trim();

        // Try to find existing instrument
        const existing = findKnownInstrument(hint, upperSymbol, upperIsin);

        if (existing) {
            // Optionally enrich existing instrument with new data
            let updated = false;
            const enriched = { ...existing, marketIdentifier: { ...existing.marketIdentifier } };

            if (upperIsin && !enriched.marketIdentifier.isin) {
                enriched.marketIdentifier.isin = upperIsin;
                updated = true;
            }
            if (hint.exchange && !enriched.marketIdentifier.exchange) {
                enriched.marketIdentifier.exchange = hint.exchange;
                updated = true;
            }
            if (hint.network && !enriched.marketIdentifier.network) {
                enriched.marketIdentifier.network = hint.network;
                updated = true;
            }
            if (hint.contractAddress && !enriched.marketIdentifier.contractAddress) {
                enriched.marketIdentifier.contractAddress = hint.contractAddress;
                updated = true;
            }
            if (hint.coingeckoId && !enriched.marketIdentifier.coingeckoId) {
                enriched.marketIdentifier.coingeckoId = hint.coingeckoId;
                updated = true;
            }
            if (hint.name && !enriched.name) {
                enriched.name = hint.name;
                updated = true;
            }

            if (updated) {
                // Re-validate market readiness
                const validation = validateMarketReadiness(enriched.type, enriched.marketIdentifier);
                enriched.isMarketReady = validation.isMarketReady;
                enriched.updatedAt = new Date().toISOString();

                // Save enriched version
                const all = db.getInstruments().map(i => i.id === enriched.id ? enriched : i);
                db.saveInstruments(all);
                return enriched;
            }

            return existing;
        }

        // Create new instrument: the class comes from the file, the currency code, the account and, best
        // effort, a market-data lookup (assetClassifier); the local rules are the offline fallback.
        const classification = await classifyAsset({
            symbol: upperSymbol,
            isin: upperIsin,
            network: hint.network,
            contractAddress: hint.contractAddress,
            accountType: hint.accountType,
            instituteType: hint.instituteType,
            type: hint.type,
        }).catch(() => undefined);
        const type = classification?.type ?? inferInstrumentType(hint);
        const now = new Date().toISOString();

        const marketIdentifier: MarketIdentifier = {
            symbol: upperSymbol,
            isin: upperIsin,
            exchange: hint.exchange ?? classification?.exchange,
            network: hint.network,
            contractAddress: hint.contractAddress,
            currencyCode: type === 'cash' ? (hint.currencyCode || upperSymbol) : hint.currencyCode,
            ...(hint.coingeckoId ? { coingeckoId: hint.coingeckoId } : {})
        };

        const validation = validateMarketReadiness(type, marketIdentifier);

        const newInstrument: Instrument = {
            id: `instr-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
            ownerId: 'default-user',
            name: hint.name || classification?.name || upperSymbol,
            type,
            marketIdentifier,
            isMarketReady: validation.isMarketReady,
            denominationCurrency: hint.denominationCurrency ||
                (type === 'cash' ? (hint.currencyCode || upperSymbol) : 'USD'),
            createdAt: now,
            updatedAt: now
        };

        // Save (an import review keeps new instruments as drafts until the import is confirmed)
        if (options?.persist !== false) {
            const all = db.getInstruments();
            db.saveInstruments([...all, newInstrument]);
        }

        return newInstrument;
    },

    /** The instrument a position was built from (by id, else by ISIN or symbol for positions cached before ids existed). */
    findInstrumentForPosition: (position: { instrumentId?: string; isin?: string; symbol: string }): Instrument | undefined => {
        if (position.instrumentId) {
            const byId = db.getInstrumentById(position.instrumentId);
            if (byId) return byId;
        }
        return db.findInstrumentByMarketId({ isin: position.isin?.toUpperCase(), symbol: position.symbol.toUpperCase() });
    },

    /** Live integrity checks for an edit in progress (nothing is saved). */
    previewInstrumentIssues: (id: string, patch: InstrumentPatch): InstrumentIssue[] => {
        const all = db.getInstruments();
        const current = all.find(i => i.id === id);
        if (!current) return [];
        return validateInstrumentDraft(applyInstrumentPatch(current, patch), all.filter(i => i.id !== id));
    },

    /**
     * Edit any field of an instrument. Errors (empty symbol, malformed ISIN, invalid currency, a duplicate
     * without `mergeInto`) throw an InstrumentValidationError and change nothing. On success the positions,
     * the tax summary and the stale prices are refreshed. With `mergeInto`, the edited instrument is merged
     * into that duplicate: its transactions move there and it disappears.
     */
    updateInstrument: async (
        id: string,
        patch: InstrumentPatch,
        options?: InstrumentUpdateOptions
    ): Promise<InstrumentUpdateResult> => {
        await delay(100);
        const all = db.getInstruments();
        const current = all.find(i => i.id === id);
        if (!current) throw new Error('INSTRUMENT_NOT_FOUND');

        const others = all.filter(i => i.id !== id);
        const draft = applyInstrumentPatch(current, patch);
        const issues = validateInstrumentDraft(draft, others);

        const duplicates = findDuplicateInstruments(draft, others);
        const mergeTarget = options?.mergeInto ? duplicates.find(d => d.id === options.mergeInto) : undefined;
        if (options?.mergeInto && !mergeTarget) throw new Error('INSTRUMENT_MERGE_TARGET_INVALID');
        const blocking = issues.filter(i => i.severity === 'error' && !(mergeTarget && i.code === 'INSTRUMENT_DUPLICATE'));
        if (blocking.length > 0) throw new InstrumentValidationError(issues);

        const saved: Instrument = { ...draft, isMarketReady: isInstrumentMarketReady(draft), updatedAt: new Date().toISOString() };
        db.saveInstruments(all.map(i => (i.id === id ? saved : i)));

        let result = saved;
        if (mergeTarget) result = mergeInstrumentRecords(saved.id, mergeTarget.id);

        await afterInstrumentChange({
            forgetSymbols: [current.marketIdentifier.symbol, saved.marketIdentifier.symbol],
            renamed: { from: current.marketIdentifier.symbol, to: result.marketIdentifier.symbol }
        });
        return { instrument: result, issues: issues.filter(i => i.severity !== 'error') };
    },

    /** Merge `sourceId` into `targetId`: transactions move to the target, the source is removed. */
    mergeInstruments: async (sourceId: string, targetId: string): Promise<Instrument> => {
        await delay(100);
        const source = db.getInstrumentById(sourceId);
        const merged = mergeInstrumentRecords(sourceId, targetId);
        await afterInstrumentChange({
            forgetSymbols: [source?.marketIdentifier.symbol ?? '', merged.marketIdentifier.symbol],
            renamed: source ? { from: source.marketIdentifier.symbol, to: merged.marketIdentifier.symbol } : undefined
        });
        return merged;
    },

    /**
     * Validate an instrument's market-readiness
     */
    validateMarketReadiness: (instrument: Instrument): InstrumentValidationResult => {
        return validateMarketReadiness(instrument.type, instrument.marketIdentifier);
    },

    /**
     * Delete an instrument (alpha only)
     */
    deleteInstrument: async (id: string): Promise<boolean> => {
        await delay(100);
        const instruments = db.getInstruments();
        const filtered = instruments.filter(i => i.id !== id);
        if (filtered.length === instruments.length) return false;
        db.saveInstruments(filtered);
        return true;
    },

    /**
     * Remove all non-market-ready instruments and return count.
     * Alpha-only cleanup operation.
     */
    purgeInvalidInstruments: async (): Promise<number> => {
        await delay(200);
        const instruments = db.getInstruments();
        const valid = instruments.filter(i => i.isMarketReady);
        const purged = instruments.length - valid.length;
        db.saveInstruments(valid);
        return purged;
    }
};

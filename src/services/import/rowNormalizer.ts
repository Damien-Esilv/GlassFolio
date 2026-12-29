/**
 * Row Normalizer (TGLA-147)
 *
 * The single, pure path from one CSV row + a column mapping to a UnifiedTransaction draft.
 * It resolves what a row means (type from label and signs, decimal separator, currency,
 * unknown costs) without any I/O: instrument lookup, validation and duplicate detection stay
 * in importManager.parseFile, which is also what the wizard preview can call.
 */

import { ISIN_REGEX, TRANSACTION_SUB_TYPES, VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { ImportMode, TransactionType, UnifiedTransaction } from '../../types/types.backend';
import type { FieldMappings } from './importManager';
import type { FieldError } from './types';
import {
    parseDate,
    parseDecimal,
    detectDateFormat,
    detectDecimalSeparator,
    detectAmountSignConvention,
    resolveTransactionType,
    inferTransactionSubType
} from './typeNormalizer';
import type { DecimalSeparator } from './typeNormalizer';
import { extractTrailingAssetUnit, isPairHeader, isStablecoinPair, krakenAsset, normalizeTradingPair } from './assetPairNormalizer';
import { conversionRows, paymentCoinIn, tradeRows, type RowDraft, type TradeRows } from './exchangeTrades';
import { withBankHints } from '../cashflow/bankHints';

/** Rows read to infer file-wide conventions (decimal separator, amount signs) */
const SAMPLE_ROW_LIMIT = 1000;

type Mapping = string | number | undefined;

/** A file that gives coin units only: neither a cost nor proceeds can be read in it */
export const COST_UNKNOWN: FieldError = {
    field: 'amountPrimary',
    message: 'No price or cash amount in the file: cost basis or proceeds are unknown (set to 0)',
    severity: 'warning',
    code: 'COST_UNKNOWN'
};

/** A statement of a crypto exchange, one line per coin moved: the columns that say how its lines go together (TGLA-360) */
export interface CoinStatement {
    /** Ledger of Kraken: fees on top of the amounts, its own names for assets, lines without an id while they are not final */
    kraken: boolean;
    id?: number;
    operation?: number;
    subtype?: number;
    wallet?: number;
}

export interface RowContext {
    mappings: FieldMappings;
    mode: ImportMode;
    /** Header name → column index (first occurrence wins) */
    columnIndex: Map<string, number>;
    dateHint?: string;
    decimalHint?: DecimalSeparator;
    /** The amount column mixes negative and positive cash flows */
    amountSigned: boolean;
    /** Amount and quantity are the same column (Binance statements: "Change" in coin units) */
    amountIsQuantity: boolean;
    /** The file is a statement of a crypto exchange: its lines are read together (see coinStatement) */
    statement?: CoinStatement;
    referenceDate?: string;
    /** Currency of the target account: a row currency equal to it is not "original" */
    accountCurrency?: string;
    /** Target is a checking or savings account: the sign of a currency line decides its direction (Epic E52) */
    cashAccount: boolean;
    /** The file has separate Debit / Credit columns */
    debitCredit: boolean;
    /** Target is held at a crypto exchange or in a wallet */
    cryptoAccount: boolean;
    /** The coin the header of the amount column names ("Total_USDT") */
    paymentCoin?: string;
}

export interface RowContextOptions {
    mode: ImportMode;
    dateFormat?: string;
    delimiter?: string;
    referenceDate?: string;
    accountCurrency?: string;
    /** Type of the target account (checking, savings, investment…) */
    accountType?: string;
    /** The target account is held at a crypto exchange or in a wallet */
    cryptoAccount?: boolean;
}

export interface NormalizedRow {
    parsed: Partial<UnifiedTransaction>;
    /** What the same line also moves: the other coin of an exchange, the coins of a fee (TGLA-360) */
    also?: RowDraft[];
    /** Text of the date cell, for the "unreadable date" message */
    rawDate: string;
    /** Problems found while reading the row (type guessing, unsupported corporate action, unknown cost) */
    issues: FieldError[];
    /** Inputs of the row hash, unchanged from the pre-normalizer engine so stored rows still match */
    hashParts: {
        date: string;
        amount: string;
        /** The symbol, or the ISIN when the file has no symbol (two ETFs bought the same day differ) */
        symbol: string;
        type: TransactionType;
        fee: string | undefined;
        /** Symbol the hash used before the ISIN counted: recognises rows imported by older versions */
        legacySymbol?: string;
    };
    /** Valid ISO 4217 code found in the currency column */
    currencyCode?: string;
    /** The row is about a currency (bank statement line), not a security */
    isCashAsset: boolean;
    /** The asset is traded in pairs on an exchange: a coin, even when a share has the same symbol */
    isCoin: boolean;
    /** Raw instrument hints for the instrument lookup */
    instrumentHints: { exchange?: string; network?: string; contractAddress?: string; assetName?: string };
}

const sameColumn = (a: Mapping, b: Mapping): boolean =>
    a !== undefined && a !== '' && a === b;

function cell(row: string[], mapping: Mapping, ctx: Pick<RowContext, 'columnIndex'>): string | undefined {
    if (mapping === undefined || mapping === '') return undefined;
    if (typeof mapping === 'number') return row[mapping];
    const index = ctx.columnIndex.get(mapping);
    return index !== undefined ? row[index] : undefined;
}

const absString = (value: string | null): string | undefined => {
    if (value === null) return undefined;
    return value.startsWith('-') ? value.slice(1) : value;
};

/** Signed amount of a Debit / Credit pair: credit − |debit|; null when both cells are empty. */
function debitCreditAmount(debit: string | undefined, credit: string | undefined, decimalHint?: DecimalSeparator): string | null {
    const out = parseDecimal(debit, decimalHint);
    const inn = parseDecimal(credit, decimalHint);
    if (out === null && inn === null) return null;
    const value = (inn !== null ? Math.abs(parseFloat(inn)) : 0) - (out !== null ? Math.abs(parseFloat(out)) : 0);
    if (!Number.isFinite(value)) return null;
    return String(Math.round(value * 1e8) / 1e8);
}

const isFiat = (symbol: string | undefined): boolean =>
    !!symbol && (VALID_FIAT_CURRENCIES as readonly string[]).includes(symbol);

/**
 * Read the file-wide conventions once: date order, decimal separator, amount signs.
 */
export function buildRowContext(
    headers: string[],
    rows: string[][],
    mappings: FieldMappings,
    options: RowContextOptions
): RowContext {
    const columnIndex = new Map<string, number>();
    headers.forEach((header, index) => {
        if (!columnIndex.has(header)) columnIndex.set(header, index);
    });

    const samples = (mapping: Mapping): string[] => {
        const values: string[] = [];
        for (const row of rows.slice(0, SAMPLE_ROW_LIMIT)) {
            const value = cell(row, mapping, { columnIndex });
            if (value !== undefined && value !== '') values.push(value);
        }
        return values;
    };

    const amountIsQuantity = sameColumn(mappings.amountPrimary, mappings.quantity);
    const dateHint = options.dateFormat
        || detectDateFormat(rows.map(row => cell(row, mappings.transactionDate, { columnIndex }) || ''));
    const debitCredit = Boolean(mappings.debitAmount || mappings.creditAmount);
    const cashAccount = options.accountType === 'checking' || options.accountType === 'savings';
    const columnOf = (mapping: Mapping): number | undefined => (typeof mapping === 'string' ? columnIndex.get(mapping) : mapping);
    const columnNamed = (name: string): number | undefined => columnOf(headers.find(header => header.trim().toLowerCase() === name));
    const statement: CoinStatement | undefined = amountIsQuantity && options.mode === 'history' && !cashAccount
        ? {
            kraken: columnNamed('refid') !== undefined && columnNamed('aclass') !== undefined,
            id: columnOf(mappings.externalId),
            operation: columnOf(mappings.operationId),
            subtype: columnNamed('subtype'),
            wallet: columnNamed('account')
        }
        : undefined;
    const decimalHint = detectDecimalSeparator([
        ...samples(mappings.quantity),
        ...samples(mappings.priceUnit),
        ...samples(mappings.amountPrimary),
        ...samples(mappings.debitAmount),
        ...samples(mappings.creditAmount),
        ...samples(mappings.feeAmount)
    ], options.delimiter);

    return {
        mappings,
        mode: options.mode,
        columnIndex,
        dateHint,
        decimalHint,
        amountIsQuantity,
        ...(statement ? { statement } : {}),
        amountSigned: debitCredit || (!amountIsQuantity && detectAmountSignConvention(samples(mappings.amountPrimary)) === 'signed'),
        referenceDate: options.referenceDate,
        accountCurrency: options.accountCurrency?.toUpperCase(),
        cashAccount,
        debitCredit,
        cryptoAccount: options.cryptoAccount === true,
        paymentCoin: typeof mappings.amountPrimary === 'string' ? paymentCoinIn(mappings.amountPrimary) : undefined
    };
}

/**
 * Turn one CSV row into a transaction draft. Pure: no storage, no network, no clock
 * (except the snapshot-mode fallback date).
 */
export function normalizeRow(row: string[], ctx: RowContext): NormalizedRow {
    const { mappings, decimalHint } = ctx;
    const get = (mapping: Mapping): string | undefined => cell(row, mapping, ctx);
    const issues: FieldError[] = [];

    const rawDate = get(mappings.transactionDate) || '';
    const rawType = get(mappings.type || mappings.rawType) || '';
    const rawSymbol = get(mappings.assetSymbol) || '';
    const rawAmount = get(mappings.amountPrimary) || '';
    const rawFees = get(mappings.feeAmount);

    const transactionDate = parseDate(rawDate, ctx.dateHint)
        || (ctx.mode === 'snapshot' ? (ctx.referenceDate || new Date().toISOString()) : undefined);

    // Numbers keep their sign here: it carries the direction of the trade
    const quantitySigned = parseDecimal(get(mappings.quantity), decimalHint);
    const priceParsed = parseDecimal(get(mappings.priceUnit), decimalHint);
    // Debit / Credit columns: money in minus money out (a debit cell is money out whatever its sign)
    const amountParsed = parseDecimal(rawAmount, decimalHint) ?? (ctx.debitCredit ? debitCreditAmount(get(mappings.debitAmount), get(mappings.creditAmount), decimalHint) : null);
    const feeSigned = parseDecimal(rawFees, decimalHint);

    // Cash amount: explicit column, otherwise quantity × unit price. A column shared with the
    // quantity holds coin units, not money.
    const cashAmount = ctx.amountIsQuantity ? null : amountParsed;
    let derivedAmount: string | null = null;
    if (!cashAmount && quantitySigned && priceParsed) {
        derivedAmount = (Math.abs(parseFloat(quantitySigned)) * parseFloat(priceParsed)).toString();
    }
    let amountValue = cashAmount || derivedAmount;

    const signs = { rawType, quantity: quantitySigned, amount: ctx.amountIsQuantity ? null : amountParsed, amountSigned: ctx.amountSigned };
    // What the row does to an asset, currencies included: a pair can start with one (EURUSDT)
    const trade = resolveTransactionType({ ...signs, isCashAsset: false });
    const isTrade = ctx.mode === 'history' && !ctx.amountIsQuantity && !trade.corporateAction && (trade.type === 'BUY' || trade.type === 'SELL');

    // Identity
    let assetIsin = get(mappings.assetIsin)?.trim().toUpperCase() || undefined;
    const currencyRaw = get(mappings.currency)?.trim().toUpperCase();
    let currencyCode = currencyRaw && /^[A-Z]{3}$/.test(currencyRaw) ? currencyRaw : undefined;
    const assetName = (code: string): string => (ctx.statement?.kraken ? krakenAsset(code) : code.toUpperCase().trim());
    let assetSymbol = assetName(rawSymbol) || undefined;

    let quote: string | undefined;
    if (assetSymbol && (isPairHeader(mappings.assetSymbol) || (isTrade && isStablecoinPair(assetSymbol)))) {
        const pair = normalizeTradingPair(assetSymbol);
        assetSymbol = pair.base || undefined;
        quote = pair.quote;
        if (!currencyCode && pair.quote && isFiat(pair.quote)) currencyCode = pair.quote;
    }

    // Trade Republic 2025 export puts the ISIN in the `symbol` column
    if (!assetIsin && assetSymbol && ISIN_REGEX.test(assetSymbol)) {
        assetIsin = assetSymbol;
        assetSymbol = undefined;
    }

    // Trailing fiat unit embedded in numeric cells (e.g. "9,94 CHF" in Revolut-Crypto)
    if (!currencyCode) {
        const amountUnit = extractTrailingAssetUnit(rawAmount);
        if (amountUnit && isFiat(amountUnit)) currencyCode = amountUnit;
    }

    // No symbol and no ISIN: the currency column is the only identity (a bank statement line)
    if (!assetSymbol && !assetIsin && currencyCode) assetSymbol = currencyCode;
    // Real bank statements (e.g. BoursoBank) often omit a currency column: inherit account currency
    if (
        !assetSymbol
        && !assetIsin
        && !currencyCode
        && ctx.accountCurrency
        && get(mappings.rawLabel)
        && !get(mappings.quantity)
        && !get(mappings.priceUnit)
    ) {
        assetSymbol = ctx.accountCurrency;
    }
    const isCashAsset = !assetIsin && isFiat(assetSymbol);

    const resolution = resolveTransactionType({ ...signs, isCashAsset });
    let type = resolution.type;
    let bankSubType: UnifiedTransaction['subType'];
    // A checking or savings account: the sign of the amount says money in or out. A type column only
    // refines it (interest, fees); "Virement" or "Crédit" never flips the direction (Epic E52)
    const signedCash = ctx.cashAccount && isCashAsset && amountParsed !== null && parseFloat(amountParsed) !== 0;
    if (signedCash) {
        const incoming = parseFloat(amountParsed as string) > 0;
        if (type === 'TRANSFER') bankSubType = incoming ? 'TRANSFER_IN' : 'TRANSFER_OUT';
        const keepsType = (type === 'INCOME' && incoming) || (type === 'EXPENSE' && !incoming);
        if (!keepsType) type = incoming ? 'DEPOSIT' : 'WITHDRAW';
    }

    if (resolution.corporateAction) {
        issues.push({
            field: 'type',
            message: 'Splits and spin-offs are not supported as journal rows',
            severity: 'error',
            code: 'CORPORATE_ACTION_UNSUPPORTED'
        });
    } else if (rawType && !resolution.recognized && !signedCash) {
        issues.push({
            field: 'type',
            message: `Unknown transaction type: ${rawType}`,
            severity: resolution.source === 'default' ? 'error' : 'warning',
            code: 'TYPE_UNRECOGNIZED',
            params: { label: rawType, type }
        });
    } else if (!rawType && resolution.source === 'sign' && !isCashAsset && type !== 'BUY') {
        // Reading a row as a purchase is the standard assumption and stays silent; a sale read from
        // a sign is worth a look. On a currency line the sign is the convention (money in / out).
        issues.push({
            field: 'type',
            message: `No type in the file: read as ${type} from the sign of the quantity or amount`,
            severity: 'warning',
            code: 'TYPE_INFERRED',
            params: { type }
        });
    }

    const parsed: Partial<UnifiedTransaction> = {
        transactionDate,
        type,
        subType: bankSubType ?? TRANSACTION_SUB_TYPES.find(known => known === get(mappings.subType)?.trim().toUpperCase()) ?? inferTransactionSubType(rawType),
        rawType: rawType || 'Unknown',
        assetSymbol,
        sourceOrigin: 'FILE',
        isSynthetic: false,
        // Bank movements feed the cash flow, not the tax engine
        isFiscal: !signedCash,
        sourceMode: ctx.mode
    };

    const hints = withBankHints(undefined, {
        category: get(mappings.category),
        categoryParent: get(mappings.categoryParent),
        counterparty: get(mappings.counterparty),
        txType: get(mappings.bankTxType),
    });
    if (hints) parsed.metadata = hints;

    if (assetIsin) parsed.assetIsin = assetIsin;

    const rawLabel = get(mappings.rawLabel);
    if (rawLabel) parsed.rawLabel = rawLabel;
    const label = get(mappings.label);
    if (label) parsed.label = label;

    const valueDate = get(mappings.valueDate);
    if (valueDate) parsed.valueDate = parseDate(valueDate, ctx.dateHint) || undefined;

    if (priceParsed) parsed.priceUnit = priceParsed;

    // Quantity and fees are magnitudes: the type says the direction
    if (quantitySigned) parsed.quantity = absString(quantitySigned);
    // Except for an exchange that names its other side: only the sign tells the coin given from the one received
    const exchangeId = type === 'SWAP' && !ctx.statement ? get(mappings.operationId)?.trim() : undefined;
    if (exchangeId && quantitySigned) {
        parsed.quantity = quantitySigned;
        parsed.metadata = { ...parsed.metadata, swapId: exchangeId };
    }
    // No quantity column but amount and unit price: quantity = |amount| / price
    if (!parsed.quantity && amountValue && parsed.priceUnit && parseFloat(parsed.priceUnit) > 0) {
        parsed.quantity = (Math.abs(parseFloat(amountValue)) / parseFloat(parsed.priceUnit)).toString();
    }
    if (feeSigned) parsed.feeAmount = absString(feeSigned);

    // The file gives coin units only: no price, so no cost or proceeds
    if (ctx.amountIsQuantity && !amountValue) {
        amountValue = '0';
        const pricedType = !isCashAsset && (type === 'BUY' || type === 'DEPOSIT' || type === 'SELL');
        if (pricedType && parsed.quantity) {
            parsed.metadata = { ...parsed.metadata, costBasisUnknown: true };
            issues.push({ ...COST_UNKNOWN });
        }
    }
    if (amountValue) parsed.amountPrimary = amountValue;
    // There are no dividends on coins: what an exchange pays or takes is in the coin itself
    if (ctx.cryptoAccount && !isCashAsset && !assetIsin && parsed.quantity && (type === 'INCOME' || type === 'EXPENSE')) {
        parsed.metadata = { ...parsed.metadata, inKind: true };
    }

    const feeAssetRaw = get(mappings.feeAsset)?.trim() || extractTrailingAssetUnit(rawFees);
    if (feeAssetRaw) parsed.feeAsset = assetName(feeAssetRaw);

    const taxAmount = get(mappings.taxAmount);
    if (taxAmount) parsed.taxAmount = parseDecimal(taxAmount, decimalHint) || undefined;

    const balanceAfter = get(mappings.balanceAfter);
    if (balanceAfter) parsed.balanceAfter = parseDecimal(balanceAfter, decimalHint) || undefined;

    const externalId = get(mappings.externalId);
    if (externalId) parsed.externalId = externalId.trim();

    if (currencyCode && currencyCode !== ctx.accountCurrency) parsed.originalCurrency = currencyCode;

    // Snapshot mode: invested amount from quantity × price
    if (ctx.mode === 'snapshot' && parsed.quantity && parsed.priceUnit) {
        const qty = parseFloat(parsed.quantity);
        const price = parseFloat(parsed.priceUnit);
        if (!isNaN(qty) && !isNaN(price)) {
            parsed.amountPrimary = (qty * price).toString();
            parsed.type = 'BUY';
            type = 'BUY';
        }
    }

    // The coin a trade is paid in: named by the pair, else by the currency column, the amount or its header
    const payment = quote ?? paymentCoinIn(currencyRaw) ?? (currencyCode ? undefined : paymentCoinIn(extractTrailingAssetUnit(rawAmount)) ?? ctx.paymentCoin);
    const isConversion = ctx.mode === 'history' && !ctx.amountIsQuantity && type === 'SWAP' && /^convert$/i.test(rawType.trim());
    const rows: TradeRows | undefined = isConversion ? conversionRows(parsed, ctx.accountCurrency) : isTrade && !signedCash
        ? tradeRows({
            parsed,
            side: trade.type === 'SELL' ? 'SELL' : 'BUY',
            payment,
            amount: amountParsed === null ? null : parseFloat(amountParsed),
            cryptoAccount: ctx.cryptoAccount,
            accountCurrency: ctx.accountCurrency
        })
        : undefined;
    const line = rows?.parsed ?? parsed;
    const isExchange = rows !== undefined && line.type === 'SWAP';
    // A pair that starts with a currency is a trade of the other coin, priced in that currency
    const tradesOther = line.assetSymbol !== parsed.assetSymbol;

    return {
        parsed: line,
        ...(rows && (isExchange || rows.also.length > 0) ? { also: rows.also } : {}),
        rawDate,
        issues,
        hashParts: {
            date: transactionDate || '',
            amount: amountParsed || derivedAmount || '0',
            symbol: rawSymbol || parsed.assetIsin || '',
            type,
            fee: feeSigned ?? undefined,
            ...(!rawSymbol && parsed.assetIsin ? { legacySymbol: '' } : {})
        },
        currencyCode: isExchange ? undefined : tradesOther ? parsed.assetSymbol : currencyCode,
        isCashAsset: isCashAsset && !tradesOther,
        isCoin: isExchange || tradesOther || (quote !== undefined && !isCashAsset),
        instrumentHints: {
            exchange: get(mappings.exchange)?.trim(),
            network: get(mappings.network)?.trim(),
            contractAddress: get(mappings.contractAddress)?.trim(),
            assetName: tradesOther ? undefined : get(mappings.assetName)?.trim()
        }
    };
}

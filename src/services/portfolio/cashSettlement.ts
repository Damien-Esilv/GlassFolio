/**
 * Money moved by the operations of a brokerage account (TGLA-375).
 *
 * A file lists the money paid in and the shares it bought, but the row of a purchase only moves its own position: the cash
 * line would keep the whole deposit next to the shares, and the net worth would count it twice. The rows added here move
 * the cash line. They are worked out each time the journal is replayed into positions and never stored: the journal keeps
 * what the source said, and the tax engine, the realized gains and the lists of operations read it as it is.
 *
 * - An account is followed from the day money is first paid into it: without a deposit, nobody knows what it holds in
 *   cash, and nothing changes. A purchase larger than the money known leaves zero (the ledger never goes below).
 * - What already moves the cash line is left alone: checking and savings accounts, bank syncs, which write a settlement a
 *   day (`marketHistory.ts`), exchange statements, whose trades come with their line of money, gains paid in kind.
 * - A balance said by a snapshot is read as a balance: the difference stored with it was worked out from the cash line of
 *   the time, which may have been wrong.
 *
 * Pure: no storage, no network.
 */
import { VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { Account, ImportBatch, Instrument, UnifiedTransaction } from '../../types/types.backend';
import { decimalText } from '../../utils/decimal';
import { getFallbackExchangeRate } from '../currencyService';
import { isStablecoinPair } from '../import/assetPairNormalizer';
import { isBalanceStatement, quantityDelta, resolveFee, resolveGrossValue, resolveQuantity } from './positionLedger';

/** What the journal does not say about its rows. */
export interface CashContext {
    accounts: ReadonlyArray<Pick<Account, 'id' | 'type' | 'defaultCurrency'>>;
    batches: ReadonlyArray<Pick<ImportBatch, 'id' | 'metadata'>>;
    instruments: ReadonlyArray<Pick<Instrument, 'id' | 'type'>>;
}

/** An operation in a currency its account holds no cash in: it moves the line of another one, at the rate of its day. */
export interface UnratedMove {
    id: string;
    from: string;
    to: string;
    day: string;
}

/** The cash of an account in one currency, from the day the journal first knows of it. */
interface CashLine {
    currency: string;
    since: string;
    /** First row of the line: the rows added take its identity, so they join the same position */
    row: UnifiedTransaction;
}

interface CashMove {
    row: UnifiedTransaction;
    line: CashLine;
    currency: string;
    /** Signed, in the currency of the row */
    amount: number;
    /** Worth of one unit of that currency in the one of the line, when it is known */
    rate: number | undefined;
}

/** Sync sources that write the money of their operations themselves. */
export const SELF_SETTLED_SOURCES: ReadonlySet<string> = new Set(['woob']);

/** Every movement of these accounts is a row of its own. */
const CASH_ACCOUNT_TYPES: ReadonlySet<string> = new Set(['checking', 'savings']);
const TRADE_TYPES: ReadonlySet<string> = new Set(['BUY', 'SELL']);
const SETTLED_TYPES: ReadonlySet<string> = new Set([...TRADE_TYPES, 'INCOME', 'EXPENSE']);

const isCurrency = (code: string): boolean => (VALID_FIAT_CURRENCIES as readonly string[]).includes(code);
const symbolOf = (row: UnifiedTransaction): string => (row.assetSymbol ?? '').toUpperCase();
const isMoney = (row: UnifiedTransaction): boolean => !row.assetIsin && isCurrency(symbolOf(row));
const dayOf = (row: UnifiedTransaction): string => row.transactionDate.slice(0, 10);
const toNumber = (value: unknown): number => {
    const parsed = parseFloat(String(value ?? ''));
    return Number.isFinite(parsed) ? parsed : 0;
};
/** Brokers settle in cents. */
const cents = (value: number): number => Math.round(value * 100) / 100;

/** The cash lines of each account money was paid into, in the order they appear. */
function cashLinesOf(journal: readonly UnifiedTransaction[], context: CashContext): Map<string, CashLine[]> {
    const followed = new Set(context.accounts.filter(account => !CASH_ACCOUNT_TYPES.has(account.type)).map(account => account.id));
    const opened = new Map<string, Map<string, CashLine>>();
    const paidInto = new Set<string>();
    for (const row of journal) {
        // A currency can also be bought with another one: the account then holds both
        if ((row.type !== 'DEPOSIT' && row.type !== 'BUY') || !isMoney(row) || !followed.has(row.accountId)) continue;
        if (row.type === 'DEPOSIT') paidInto.add(row.accountId);
        const lines = opened.get(row.accountId) ?? new Map<string, CashLine>();
        const currency = symbolOf(row);
        const line = lines.get(currency);
        if (!line || dayOf(row) < line.since) lines.set(currency, { currency, since: dayOf(row), row });
        opened.set(row.accountId, lines);
    }
    return new Map([...opened].filter(([accountId]) => paidInto.has(accountId))
        .map(([accountId, lines]) => [accountId, [...lines.values()].sort((a, b) => a.since.localeCompare(b.since))]));
}

/** Batches whose rows already move the cash line: a bank sync, or a statement where a trade is written with its line of money (which has no hash of its own). */
function selfSettledBatches(journal: readonly UnifiedTransaction[], context: CashContext): Set<string> {
    const settled = new Set(context.batches.filter(batch => SELF_SETTLED_SOURCES.has(String(batch.metadata?.sourceId ?? ''))).map(batch => batch.id));
    for (const row of journal) {
        if ((row.type === 'DEPOSIT' || row.type === 'WITHDRAW') && row.rowHash === '' && isMoney(row)) settled.add(row.batchId);
    }
    return settled;
}

/** Whether a trade says what it was worth: older imports kept some with a number of coins and no price. */
function hasValue(row: UnifiedTransaction): boolean {
    if (toNumber(row.priceUnit) > 0) return true;
    const quantity = Math.abs(toNumber(row.quantity));
    return quantity > 0 && quantity !== Math.abs(toNumber(row.amountPrimary));
}

/** The money an operation brings (positive) or takes, in its own currency; 0 when it moves none, or when its row already does. */
function moneyOf(row: UnifiedTransaction, isCoin: boolean): number {
    const fee = resolveFee(row);
    const tax = Math.abs(toNumber(row.taxAmount));
    if (TRADE_TYPES.has(row.type)) {
        // Older imports: coins paid in a stablecoin, known by the pair kept with the row
        const isPaidInCoins = isCoin && Object.values(row.metadata ?? {}).some(value => typeof value === 'string' && isStablecoinPair(value));
        if (isPaidInCoins || !hasValue(row)) return 0;
        const gross = resolveGrossValue(row, resolveQuantity(row));
        return row.type === 'BUY' ? -(gross + fee + tax) : gross - fee - tax;
    }
    // What an exchange pays or takes on a coin is in the coin itself
    if (isCoin || quantityDelta(row) !== 0) return 0;
    const amount = toNumber(row.amountPrimary);
    if (row.type === 'INCOME') return amount === 0 ? 0 : amount - fee - tax;
    return amount === 0 ? -(fee + tax) : -Math.abs(amount);
}

const rateOf = (row: UnifiedTransaction, from: string, to: string): number | undefined => {
    if (from === to) return 1;
    const kept = row.metadata?.cashRate as { currency?: unknown; rate?: unknown } | undefined;
    return kept?.currency === to && typeof kept.rate === 'number' && kept.rate > 0 ? kept.rate : undefined;
};

function cashMovesOf(journal: readonly UnifiedTransaction[], context: CashContext): CashMove[] {
    const linesByAccount = cashLinesOf(journal, context);
    if (linesByAccount.size === 0) return [];
    const settled = selfSettledBatches(journal, context);
    const accountCurrencies = new Map(context.accounts.map(account => [account.id, (account.defaultCurrency || 'EUR').toUpperCase()]));
    const coins = new Set(context.instruments.filter(instrument => instrument.type === 'crypto').map(instrument => instrument.id));
    const paidInSince = new Map<string, string>();
    for (const row of journal) {
        if (row.type !== 'DEPOSIT' || !isMoney(row)) continue;
        const since = paidInSince.get(row.accountId);
        if (since === undefined || dayOf(row) < since) paidInSince.set(row.accountId, dayOf(row));
    }

    const moves: CashMove[] = [];
    for (const row of journal) {
        const lines = linesByAccount.get(row.accountId);
        if (!lines || !SETTLED_TYPES.has(row.type) || settled.has(row.batchId)) continue;
        const day = dayOf(row);
        if (day < (paidInSince.get(row.accountId) ?? day)) continue;
        const accountCurrency = accountCurrencies.get(row.accountId) ?? 'EUR';
        const isTrade = TRADE_TYPES.has(row.type);
        const currency = !isTrade && isMoney(row) ? symbolOf(row) : (row.originalCurrency || accountCurrency).toUpperCase();
        if (!isCurrency(currency) || (isTrade && isMoney(row) && symbolOf(row) === currency)) continue;
        const amount = moneyOf(row, coins.has(row.instrumentId));
        if (amount === 0) continue;
        const open = lines.filter(line => line.since <= day);
        const line = open.find(item => item.currency === currency) ?? open.find(item => item.currency === accountCurrency) ?? open[0];
        if (line) moves.push({ row, line, currency, amount, rate: rateOf(row, currency, line.currency) });
    }
    return moves;
}

/** The balance a snapshot gave for a cash line, or undefined for any other row. */
function snapshotBalance(row: UnifiedTransaction): number | undefined {
    if ((row.type !== 'BALANCE_ADJUSTMENT' && row.type !== 'SNAPSHOT_ADJUSTMENT') || !row.isSynthetic || !isMoney(row)) return undefined;
    const { newQty, snapshotImport } = row.metadata ?? {};
    const balance = parseFloat(String(newQty ?? (snapshotImport === true ? row.quantity : '')));
    return Number.isFinite(balance) ? balance : undefined;
}

function settlementRow({ row, line, currency, amount, rate }: CashMove): UnifiedTransaction | null {
    const moved = cents(amount * (rate ?? getFallbackExchangeRate(currency, line.currency)));
    if (moved === 0) return null;
    const size = decimalText(Math.abs(moved));
    return {
        id: `cash-${row.id}`,
        ownerId: row.ownerId,
        accountId: row.accountId,
        instrumentId: line.row.instrumentId,
        batchId: row.batchId,
        rowHash: '',
        sourceOrigin: 'SYNTHETIC',
        isSynthetic: true,
        isFiscal: false,
        sourceMode: row.sourceMode,
        transactionDate: row.transactionDate,
        type: 'BALANCE_ADJUSTMENT',
        rawType: 'Cash settlement',
        label: line.row.label,
        rawLabel: line.row.rawLabel,
        amountPrimary: size,
        assetSymbol: line.row.assetSymbol,
        priceUnit: '1',
        quantity: size,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        version: 1,
        metadata: { cashSettlement: true, reconciliationType: moved > 0 ? 'increase' : 'decrease' },
    };
}

/** The operations whose money is converted and whose rate is not known yet. */
export const unratedMoves = (journal: readonly UnifiedTransaction[], context: CashContext): UnratedMove[] =>
    cashMovesOf(journal, context).filter(move => move.rate === undefined)
        .map(({ row, line, currency }) => ({ id: row.id, from: currency, to: line.currency, day: dayOf(row) }));

/**
 * The journal with the rows that move the cash lines, to replay into positions. The same array when no operation moves
 * any: nothing changes for an account without a deposit, or whose source already does it.
 */
export function withCashSettlements(journal: readonly UnifiedTransaction[], context: CashContext): readonly UnifiedTransaction[] {
    const moves = cashMovesOf(journal, context);
    if (moves.length === 0) return journal;

    const accounts = new Set(moves.map(move => move.row.accountId));
    const lineKey = (accountId: string, currency: string): string => `${accountId}|${currency}`;
    /** Days whose evening balance is known: what the operations of the day moved is in it */
    const closedDays = new Set<string>();
    const readSnapshots = new Set<string>();
    const rows = journal.map(row => {
        if (!accounts.has(row.accountId)) return row;
        let read = row;
        const balance = snapshotBalance(row);
        const snapshotKey = `${row.batchId}|${lineKey(row.accountId, symbolOf(row))}`;
        // A second line of the same snapshot comes on top of the first
        if (balance !== undefined && !readSnapshots.has(snapshotKey)) {
            readSnapshots.add(snapshotKey);
            read = { ...row, type: 'BALANCE_ADJUSTMENT', amountPrimary: decimalText(balance), metadata: { ...row.metadata, balanceStatement: true } };
        }
        // A balance without a time of day is the one of the evening
        const isDated = !row.transactionDate.slice(10) || row.transactionDate.slice(11, 19) === '00:00:00';
        if (isDated && isMoney(row) && isBalanceStatement(read)) closedDays.add(`${lineKey(row.accountId, symbolOf(row))}|${dayOf(row)}`);
        return read;
    });

    const settlements = moves
        .filter(({ row, line }) => !closedDays.has(`${lineKey(row.accountId, line.currency)}|${dayOf(row)}`))
        .flatMap(move => settlementRow(move) ?? []);
    return [...rows, ...settlements];
}

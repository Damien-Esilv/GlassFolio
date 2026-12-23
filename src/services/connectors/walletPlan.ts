/**
 * What a wallet sync changes in the journal (Epic E55 — TGLA-359). Pure functions: `walletSync.ts` reads the chains,
 * finds the instruments and the prices, and writes what is planned here.
 *
 * - The last days are read again at every sync: a transaction that reads the same changes nothing, one that reads
 *   differently (a token looked up since, a transfer the indexer listed late) has its rows replaced. What the user edited
 *   or deleted, and what a file already brought, stays as it is.
 * - The position always ends up equal to what the blockchain holds. What the operations do not explain (a history cut
 *   short, coins a contract paid without a transaction of the wallet) is one adjustment, never counted for tax, that goes
 *   away once the operations explain it.
 * - Some tokens (stETH, the deposits of a lending market) pay their rewards by making the balance grow, with no
 *   transaction: that growth is an income, recorded once a month.
 */
import type { UnifiedTransaction } from '../../types/types.backend';
import type { NormalizedActivity, SyncAccountReport } from '../../types/connections';
import { chainOf, isFeeRefund, isPlacement } from '../portfolio/ownTransfers';
import { buildLedger, QTY_EPSILON, quantityDelta, ROUNDING_SHARE, sortChronologically, swapIdOf } from '../portfolio/positionLedger';

/** A transaction read on a blockchain, with the journal rows it gives (none when nothing followed moved). */
export interface ReadTransaction {
    chain: string;
    hash: string;
    /** ISO 8601 date-time of the block */
    date: string;
    activities: readonly NormalizedActivity[];
}

export interface PlannedRow {
    activity: NormalizedActivity;
    /** Id of the row it replaces: what refers to it still does */
    id?: string;
}

export interface TransactionPlan {
    add: PlannedRow[];
    remove: UnifiedTransaction[];
    /** Rows read that are already in the journal, or that the user does not want there */
    known: number;
}

export interface TransactionPlanInput {
    transactions: readonly ReadTransaction[];
    /** Rows of the account */
    rows: readonly UnifiedTransaction[];
    /** Rows written by this connection */
    isMine: (row: UnifiedTransaction) => boolean;
    /** Ids of the rows the user deleted */
    deletedIds: ReadonlySet<string>;
    /** First day (YYYY-MM-DD) to record */
    since?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A transaction hash however it is written: with or without `0x`, in any case. */
export const hashKey = (hash: string): string => hash.trim().toLowerCase().replace(/^0x/, '');
const hashOf = (row: UnifiedTransaction): string => (typeof row.metadata?.txHash === 'string' ? row.metadata.txHash : '');
/** The same transaction, whoever wrote its hash. */
export const transactionKey = (chain: string, hash: string): string => `${chain}|${hashKey(hash)}`;

const isEdited = (row: UnifiedTransaction): boolean => (row.version ?? 1) > 1;

const readsTheSame = (row: UnifiedTransaction, activity: NormalizedActivity): boolean =>
    row.externalId === activity.externalId
    && row.transactionDate === activity.date
    && row.type === activity.type
    && row.subType === activity.subType
    && row.quantity === activity.quantity
    && swapIdOf(row) === (activity.onChain?.swapId ?? null)
    && isPlacement(row) === (activity.onChain?.placement === true)
    && isFeeRefund(row) === (activity.onChain?.feeRefund === true);

export function planTransactions({ transactions, rows, isMine, deletedIds, since }: TransactionPlanInput): TransactionPlan {
    const stored = new Map<string, UnifiedTransaction[]>();
    const elsewhere = new Set<string>();
    for (const row of rows) {
        const chain = chainOf(row);
        if (isMine(row)) {
            if (chain && hashOf(row)) stored.set(transactionKey(chain, hashOf(row)), [...(stored.get(transactionKey(chain, hashOf(row))) ?? []), row]);
        } else if (row.externalId) {
            // A file gives the hash of the transaction, another wallet the ids of its rows
            elsewhere.add(chain ? row.externalId : hashKey(row.externalId));
        }
    }

    const isBeforeStart = (date: string): boolean => since !== undefined && date.slice(0, 10) < since;
    const plan: TransactionPlan = { add: [], remove: [], known: 0 };
    // Recorded before the user chose a later first day
    for (const before of stored.values()) if (!before.some(isEdited)) plan.remove.push(...before.filter(row => isBeforeStart(row.transactionDate)));
    for (const { chain, hash, date, activities } of transactions) {
        if (isBeforeStart(date)) continue;
        const before = stored.get(transactionKey(chain, hash)) ?? [];
        const imported = before.length === 0 && elsewhere.has(hashKey(hash));
        const wanted = imported ? [] : activities.filter(activity => !deletedIds.has(activity.externalId) && !elsewhere.has(activity.externalId));
        const same = before.length === wanted.length && wanted.every(activity => before.some(row => readsTheSame(row, activity)));
        if (same || before.some(isEdited)) {
            plan.known += activities.length;
            continue;
        }
        const idOf = new Map(before.map(row => [row.externalId, row.id]));
        plan.known += activities.length - wanted.length;
        plan.remove.push(...before);
        plan.add.push(...wanted.map(activity => ({ activity, ...(idOf.has(activity.externalId) ? { id: idOf.get(activity.externalId) } : {}) })));
    }
    return plan;
}

/** What the account should hold of one asset. */
export interface AssetBalance {
    /** Key of the asset in the journal, as `assetOf` gives it */
    asset: string;
    /** Absent while the asset has none yet */
    instrumentId?: string;
    symbol: string;
    quantity: number;
    /** Smallest quantity worth a row */
    dust: number;
    /** The history of the asset was not read whole: what is missing may come with the next sync */
    provisional?: boolean;
}

export interface PlannedAdjustment {
    asset: string;
    /** The one of the asset for coins added; those taken out leave the one they are recorded under, if any */
    instrumentId?: string;
    symbol: string;
    /** ISO 8601 date-time */
    date: string;
    /** Quantity to add (or to take out, when negative) */
    delta: number;
    /** Cost of the coins added; those taken out leave at the average cost of the position */
    cost?: number;
    provisional?: boolean;
    /** What the wallet held before the first day the user chose */
    opening?: boolean;
}

export interface BalancePlan {
    /** Adjustments that no longer hold */
    remove: UnifiedTransaction[];
    adjust: PlannedAdjustment[];
    /** Assets whose balance the operations alone do not explain: their sum (below zero when coins were sent that never came in) */
    drift: SyncAccountReport['drift'];
}

export interface BalancePlanInput {
    /** Rows of the account, the adjustments below left out */
    rows: readonly UnifiedTransaction[];
    /** Adjustments of the assets below this sync may write again */
    adjustments: readonly UnifiedTransaction[];
    assets: readonly AssetBalance[];
    assetOf: (row: UnifiedTransaction) => string | undefined;
    /** Unit cost on a day (YYYY-MM-DD) of coins that came from nowhere, when the position has no cost of its own */
    unitCost: (asset: string, day: string) => number;
    /** First day (YYYY-MM-DD) recorded, when the user chose one: what the wallet held before it is dated there */
    openingDay?: string;
    now: string;
}

/** An adjustment written this recently is written again with today's difference; an older one stays where it is. */
const SETTLED_AFTER_MS = 10 * DAY_MS;
const RELATIVE_TOLERANCE = 1e-6;
const ABSOLUTE_TOLERANCE = 1e-8;
/** A difference under this share of what is held is stray amounts, not a gap in the history */
const GAP_SHARE = 1e-3;

/**
 * Whether an adjustment brought the journal to the balance for good. Only those written here do (`metadata.walletBalance`):
 * the snapshots of a wallet read by its balances alone counted the same coins as its operations.
 */
const isFinal = (row: UnifiedTransaction): boolean => row.metadata?.walletBalance === true && row.metadata.provisional !== true;
const isOpening = (row: UnifiedTransaction): boolean => row.metadata?.opening === true;

interface Held {
    quantity: number;
    cost: number;
    /** What each position of the asset holds, with its last row. An account can hold an asset under two instruments. */
    positions: Array<{ quantity: number; row: UnifiedTransaction }>;
}

/** Quantity and cost of each asset, its positions added up. */
function holdingsOf(rows: readonly UnifiedTransaction[], assetOf: (row: UnifiedTransaction) => string | undefined): Map<string, Held> {
    const totals = new Map<string, Held>();
    for (const { state, lastTx } of buildLedger([...rows]).values()) {
        const asset = assetOf(lastTx);
        if (!asset) continue;
        const total = totals.get(asset) ?? { quantity: 0, cost: 0, positions: [] };
        totals.set(asset, {
            quantity: total.quantity + state.quantity,
            cost: total.cost + state.costBasis,
            positions: [...total.positions, { quantity: state.quantity, row: lastTx }],
        });
    }
    return totals;
}

const toleranceOf = ({ quantity, dust }: Pick<AssetBalance, 'quantity' | 'dust'>): number =>
    Math.max(ABSOLUTE_TOLERANCE, Math.abs(quantity) * RELATIVE_TOLERANCE, dust);

/** Whether a journal quantity is the balance of the chain: to the last crumb when nothing is left. */
function matches(quantity: number, balance: AssetBalance): boolean {
    return balance.quantity === 0 ? quantity <= QTY_EPSILON : Math.abs(quantity - balance.quantity) <= toleranceOf(balance);
}

/** What the rows of one asset add up to, coins sent before they came in included. */
function sumOf(rows: readonly UnifiedTransaction[]): { total: number; moved: number; lowest: number } {
    const sum = { total: 0, moved: 0, lowest: 0 };
    for (const row of sortChronologically([...rows])) {
        const delta = quantityDelta(row);
        sum.total += delta;
        sum.moved += Math.abs(delta);
        sum.lowest = Math.min(sum.lowest, sum.total);
    }
    return sum;
}

/** The balance on the first day recorded: today's, less all that moved since. Null when the rows contradict it. */
function openingBalance(rows: readonly UnifiedTransaction[], balance: AssetBalance, openingDate: string): number | null {
    if (rows.some(row => row.transactionDate < openingDate)) return null;
    const { total, lowest } = sumOf(rows);
    const opening = balance.quantity - total;
    return opening > toleranceOf(balance) && opening + lowest >= -toleranceOf(balance) ? opening : null;
}

/** Coins taken out of the positions that hold them, the largest first. */
function takeOut(quantity: number, { positions }: Held, base: Omit<PlannedAdjustment, 'delta' | 'instrumentId'>): PlannedAdjustment[] {
    const taken: PlannedAdjustment[] = [];
    let left = quantity;
    for (const position of [...positions].sort((a, b) => b.quantity - a.quantity)) {
        const part = Math.min(left, position.quantity);
        if (part <= QTY_EPSILON) continue;
        taken.push({ ...base, ...(position.row.instrumentId ? { instrumentId: position.row.instrumentId } : {}), delta: -part });
        left -= part;
    }
    return taken;
}

export function planBalances({ rows, adjustments, assets, assetOf, unitCost, openingDay, now }: BalancePlanInput): BalancePlan {
    const plan: BalancePlan = { remove: [], adjust: [], drift: [] };
    const byAsset = new Map<string, UnifiedTransaction[]>();
    for (const row of rows) {
        const asset = assetOf(row);
        if (!asset) continue;
        const list = byAsset.get(asset);
        if (list) list.push(row);
        else byAsset.set(asset, [row]);
    }
    const openingDate = openingDay ? `${openingDay}T00:00:00.000Z` : undefined;
    // What the wallet held before a first day no longer the one chosen is counted again
    const settled = adjustments.filter(row => isFinal(row) && Date.parse(now) - Date.parse(row.createdAt) > SETTLED_AFTER_MS
        && (!isOpening(row) || row.transactionDate === openingDate));
    const explained = holdingsOf(rows, assetOf);
    const adjusted = holdingsOf([...rows, ...adjustments], assetOf);
    const kept = holdingsOf([...rows, ...settled], assetOf);

    for (const balance of assets) {
        const { asset } = balance;
        const operations = byAsset.get(asset) ?? [];
        const { total, moved } = sumOf(operations);
        const gap = Math.max(toleranceOf(balance), 10 * balance.dust, Math.max(Math.abs(total), balance.quantity) * GAP_SHARE, moved * ROUNDING_SHARE);
        if (Math.abs(total - balance.quantity) > gap) {
            plan.drift.push({ asset, providerQuantity: String(balance.quantity), journalQuantity: String(total) });
        }

        const mine = adjustments.filter(row => assetOf(row) === asset);
        if (matches(explained.get(asset)?.quantity ?? 0, balance)) {
            plan.remove.push(...mine);
            continue;
        }
        const waiting = !balance.provisional && mine.some(row => !isFinal(row));
        if (!waiting && matches(adjusted.get(asset)?.quantity ?? 0, balance)) continue;

        const stays = mine.filter(row => settled.includes(row));
        plan.remove.push(...mine.filter(row => !stays.includes(row)));
        const position = kept.get(asset) ?? { quantity: 0, cost: 0, positions: [] };
        if (matches(position.quantity, balance)) continue;
        const opening = openingDate && !stays.some(isOpening) ? openingBalance([...operations, ...stays], balance, openingDate) : null;
        const date = opening !== null && openingDate ? openingDate : now;
        const delta = opening ?? balance.quantity - position.quantity;
        const base = { asset, symbol: balance.symbol, date, ...(balance.provisional ? { provisional: true } : {}), ...(opening === null ? {} : { opening: true }) };
        if (delta < 0) {
            plan.adjust.push(...takeOut(-delta, position, base));
            continue;
        }
        const averageCost = opening === null && position.quantity > QTY_EPSILON && position.cost > 0 ? position.cost / position.quantity : undefined;
        plan.adjust.push({
            ...base,
            ...(balance.instrumentId ? { instrumentId: balance.instrumentId } : {}),
            delta,
            cost: delta * (averageCost ?? unitCost(asset, date.slice(0, 10))),
        });
    }
    return plan;
}

export interface GrowthPlanInput {
    /** Rows of the token in the account, the incomes already recorded included */
    rows: readonly UnifiedTransaction[];
    /** Its adjustments */
    adjustments: readonly UnifiedTransaction[];
    symbol: string;
    /** Current balance */
    quantity: number;
    dust: number;
    /** Ids of the rows the user deleted */
    deletedIds: ReadonlySet<string>;
    now: string;
}

/** The income of one month: a new one, or the one already recorded (`row`) with its new quantity, 0 when nothing is left of it. */
export interface PlannedGrowth {
    externalId: string;
    date: string;
    quantity: number;
    row?: UnifiedTransaction;
}

const GROWTH_PREFIX = 'growth:';
const growthId = (symbol: string, month: string): string => `${GROWTH_PREFIX}${symbol}:${month}`;
const isGrowth = (row: UnifiedTransaction): boolean => row.externalId?.startsWith(GROWTH_PREFIX) === true;

/** No staking or lending reward grows a balance faster than this in a year: coins that did came from elsewhere. */
const MAX_YEARLY_GROWTH = 0.3;
const YEAR_MS = 365.25 * DAY_MS;
/** Rewards come once a day at most: between two close syncs, the balance can move as much as in a day or two */
const PAYMENT_MS = 2 * DAY_MS;

const timeOf = (row: UnifiedTransaction): number => Date.parse(row.transactionDate);
const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
const nextMonthMs = (ms: number): number => Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth() + 1, 1);

/** How much of the token was held, for how long, in each month since `from` (quantity × milliseconds). */
function heldByMonth(ordered: readonly UnifiedTransaction[], from: number, now: number): Map<string, number> {
    const months = new Map<string, number>();
    let balance = 0;
    let at = from;
    const holdUntil = (end: number): void => {
        while (at < end) {
            const stop = Math.min(end, nextMonthMs(at));
            if (balance > 0) months.set(monthOf(at), (months.get(monthOf(at)) ?? 0) + balance * (stop - at));
            at = stop;
        }
    };
    for (const row of ordered) {
        holdUntil(Math.min(timeOf(row), now));
        balance += quantityDelta(row);
    }
    holdUntil(now);
    return months;
}

/**
 * Shares a growth between the months the token was held, in proportion to what was held; null when it is too fast to be
 * a reward. Each income is dated at the end of its month, or just before the coins it was sent with.
 */
function spreadGrowth(journal: readonly UnifiedTransaction[], gain: number, { rows, symbol, quantity, deletedIds, now }: GrowthPlanInput): PlannedGrowth[] | null {
    const ordered = sortChronologically([...journal]);
    if (ordered.length === 0) return null;
    const nowMs = Date.parse(now);
    // An adjustment brought the journal to the balance the day it was written, whatever the day it is dated
    const marks = ordered.filter(row => isGrowth(row) || !rows.includes(row)).map(row => (isGrowth(row) ? timeOf(row) : Date.parse(row.createdAt)));
    // At least an instant: the clock of the device may have been set back since
    const from = Math.min(marks.length > 0 ? Math.max(...marks) : timeOf(ordered[0]), nowMs - 1);
    const held = heldByMonth(ordered, from, nowMs);
    const total = [...held.values()].reduce((sum, weight) => sum + weight, 0);
    if (total <= 0 || gain > MAX_YEARLY_GROWTH * (Math.max(total, (quantity - gain) * PAYMENT_MS) / YEAR_MS)) return null;

    const recorded = new Map(rows.filter(isGrowth).map(row => [row.externalId, row]));
    const incomes = new Map<string, PlannedGrowth>();
    for (const [month, weight] of held) {
        const externalId = growthId(symbol, month);
        const row = recorded.get(externalId);
        // The user's word on that month is final
        if (deletedIds.has(externalId) || (row && isEdited(row))) continue;
        const end = nextMonthMs(Date.parse(`${month}-01T00:00:00Z`)) - 1000;
        incomes.set(month, {
            externalId,
            date: new Date(Math.min(end, nowMs)).toISOString(),
            quantity: gain * (weight / total) + (row ? quantityDelta(row) : 0),
            ...(row ? { row } : {}),
        });
    }

    const moved = new Set([...incomes.values()].map(income => income.row));
    let balance = 0;
    for (const row of ordered) {
        if (moved.has(row)) continue;
        balance += quantityDelta(row);
        const received = [...incomes.values()].filter(income => income.date <= row.transactionDate).reduce((sum, income) => sum + income.quantity, 0);
        const income = incomes.get(monthOf(timeOf(row)));
        if (income && balance + received < -QTY_EPSILON && income.date > row.transactionDate) income.date = row.transactionDate;
    }
    return [...incomes.values()];
}

export function planGrowth(input: GrowthPlanInput): PlannedGrowth[] {
    const { rows, quantity } = input;
    const settled = input.adjustments.filter(isFinal);
    // Since the journal was last brought to the balance; then as if the adjustments were explained by what was listed since
    const journals = settled.length > 0 ? [[...rows, ...settled], rows] : [rows];
    const excesses: number[] = [];
    for (const journal of journals) {
        const gain = quantity - journal.reduce((sum, row) => sum + quantityDelta(row), 0);
        if (Math.abs(gain) <= toleranceOf(input)) return [];
        if (gain < 0) excesses.push(gain);
        const incomes = gain > 0 ? spreadGrowth(journal, gain, input) : null;
        if (incomes) return incomes;
    }
    // Less than the journal says: a transfer listed late had been taken for a reward
    const last = sortChronologically(rows.filter(isGrowth)).pop();
    if (excesses.length === 0 || !last?.externalId || isEdited(last)) return [];
    return [{ externalId: last.externalId, date: last.transactionDate, quantity: Math.max(0, quantityDelta(last) + Math.max(...excesses)), row: last }];
}

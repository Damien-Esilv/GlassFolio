/**
 * Position Ledger (E28 — TGLA-102)
 *
 * Single, pure source of truth for turning a transaction journal into
 * positions. Used by portfolio recalculation, snapshot reconciliation and the
 * dashboard chart, so every screen agrees on quantities and cost basis.
 *
 * Conventions:
 * - BUY / DEPOSIT add quantity; cost = qty × unit price (or |amount|) + fees.
 * - SELL / WITHDRAW remove quantity; cost removed per method (WAC or FIFO);
 *   realized P&L = proceeds − removed cost − fees (SELL only).
 * - BALANCE_ADJUSTMENT / SNAPSHOT_ADJUSTMENT are non-fiscal reconciliations:
 *   quantity moves by the signed delta and cost basis moves by
 *   metadata.costDelta, so the resulting position matches the snapshot exactly.
 *   Legacy adjustments without metadata are treated as increases at |amount|.
 * - Shares divided or grouped (a BALANCE_ADJUSTMENT of subtype SPLIT, TGLA-360): every share held changes alike, so each
 *   lot keeps what it cost, spread over its new number of shares.
 * - An exchange of one coin for another (SWAP rows sharing a `metadata.swapId`, TGLA-359) moves both positions: the
 *   coin given leaves with its cost, and that cost follows into the coin received. Nothing is realized. A network fee
 *   (EXPENSE / NETWORK_FEE) takes its coins out of the position. SWAP rows without a `swapId` (older file imports) keep
 *   moving nothing: the snapshots recorded since already account for them.
 */

import { VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { UnifiedTransaction, CostBasisMethod } from '../../types/types.backend';
import { compareIsoDates } from '../../utils/date';
import { chainOf, isPlacement, matchOwnTransfers } from './ownTransfers';

export type { CostBasisMethod };

/** Units bought together. Never changed: a state shares the lots it did not touch with the one before it. */
export interface Lot {
    readonly quantity: number;
    readonly unitCost: number;
    readonly date: string;
}

export interface LedgerState {
    quantity: number;
    costBasis: number;
    realizedPL: number;
    /** Oldest first */
    lots: readonly Lot[];
}

export type AdjustmentDirection = 'increase' | 'decrease' | 'none';

export const QTY_EPSILON = 1e-9;
/** Under this share of a quantity, a difference is the rounding of the additions (billions of a token), not coins. */
export const ROUNDING_SHARE = 1e-12;
/** Difference under which two quantities of this size are the same. */
export const quantityTolerance = (quantity: number): number => Math.max(QTY_EPSILON, Math.abs(quantity) * ROUNDING_SHARE);

const INCREASE_TYPES = new Set(['BUY', 'DEPOSIT']);
const DECREASE_TYPES = new Set(['SELL', 'WITHDRAW']);
const ADJUSTMENT_TYPES = new Set(['BALANCE_ADJUSTMENT', 'SNAPSHOT_ADJUSTMENT']);
const REWARD_SUBTYPES = new Set(['STAKING_REWARD', 'AIRDROP', 'MINING_REWARD']);

export const emptyLedgerState = (): LedgerState => ({ quantity: 0, costBasis: 0, realizedPL: 0, lots: [] });

function toNumber(value: string | undefined): number | null {
    if (value === undefined || value === null || value === '') return null;
    const num = parseFloat(value);
    return Number.isFinite(num) ? num : null;
}

/**
 * Quantity carried by a transaction (always positive).
 * Explicit quantity first, then |amount| / unit price, then |amount|
 * (crypto statements where the amount column is the coin quantity).
 */
export function resolveQuantity(tx: Pick<UnifiedTransaction, 'quantity' | 'amountPrimary' | 'priceUnit'>): number {
    const qty = toNumber(tx.quantity);
    if (qty !== null && qty !== 0) return Math.abs(qty);

    const amount = toNumber(tx.amountPrimary);
    const price = toNumber(tx.priceUnit);
    if (amount !== null && price !== null && price > 0) return Math.abs(amount) / price;
    return amount !== null ? Math.abs(amount) : 0;
}

/**
 * Gross cash value of a trade, excluding fees.
 * qty × unit price when both are known (broker "total" columns sometimes
 * include fees), otherwise |amount|.
 */
export function resolveGrossValue(tx: Pick<UnifiedTransaction, 'quantity' | 'amountPrimary' | 'priceUnit'>, quantity: number): number {
    const price = toNumber(tx.priceUnit);
    if (price !== null && price > 0 && quantity > 0 && toNumber(tx.quantity) !== null) return quantity * price;
    const amount = toNumber(tx.amountPrimary);
    return amount !== null ? Math.abs(amount) : 0;
}

/** Stablecoins: a fee paid in one is a cash cost, like a fee in a currency */
export const STABLECOINS: ReadonlySet<string> = new Set(['USDT', 'USDC', 'DAI', 'BUSD', 'TUSD', 'USDP', 'FDUSD', 'PYUSD', 'EURC', 'EURT']);

const isCashLikeAsset = (asset: string): boolean => {
    const code = asset.toUpperCase();
    return STABLECOINS.has(code) || (VALID_FIAT_CURRENCIES as readonly string[]).includes(code);
};

/**
 * Fee expressed in cash. A fee with no asset, or paid in a currency or a stablecoin, is a cash
 * cost. A fee paid in the traded coin itself (Binance BTC fee on a BTC buy) or in another
 * crypto (BNB) has no cash value in the journal, so it never enters the cost basis.
 */
export function resolveFee(tx: Pick<UnifiedTransaction, 'feeAmount' | 'feeAsset' | 'assetSymbol'>): number {
    const fee = toNumber(tx.feeAmount);
    if (fee === null) return 0;
    if (tx.feeAsset && !isCashLikeAsset(tx.feeAsset)) return 0;
    return Math.abs(fee);
}

/** Raw types written by the cash statement wizard before E28 (quantity '1' @ balance) */
const LEGACY_BALANCE_STATEMENT_TYPES = new Set(['Manual Cash Statement', 'CSV Cash Statement']);

/**
 * A balance statement declares the absolute balance of a cash line at a date
 * (it replaces the previous balance instead of adding to it).
 */
export function isBalanceStatement(tx: Pick<UnifiedTransaction, 'type' | 'rawType' | 'metadata'>): boolean {
    if (tx.type !== 'BALANCE_ADJUSTMENT') return false;
    return tx.metadata?.balanceStatement === true || LEGACY_BALANCE_STATEMENT_TYPES.has(tx.rawType);
}

/** Shares divided or grouped: their number changes, what they cost does not. */
export const isSplit = (tx: Pick<UnifiedTransaction, 'type' | 'subType'>): boolean => ADJUSTMENT_TYPES.has(tx.type) && tx.subType === 'SPLIT';

export function getAdjustmentDirection(tx: Pick<UnifiedTransaction, 'metadata'>): AdjustmentDirection {
    const raw = tx.metadata?.reconciliationType;
    if (raw === 'decrease' || raw === 'none') return raw;
    return 'increase';
}

export function getCostDelta(tx: Pick<UnifiedTransaction, 'metadata'>): number | null {
    const raw = tx.metadata?.costDelta;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && raw !== '' && Number.isFinite(parseFloat(raw))) return parseFloat(raw);
    return null;
}

/** The exchange a SWAP row belongs to: its legs share it (`metadata.swapId`). */
export function swapIdOf(tx: Pick<UnifiedTransaction, 'type' | 'metadata'>): string | null {
    const id = tx.type === 'SWAP' ? tx.metadata?.swapId : undefined;
    return typeof id === 'string' && id !== '' ? id : null;
}

/** Signed quantity of a leg of an exchange (negative = the coin given), 0 for any other row. */
function swapDelta(tx: Pick<UnifiedTransaction, 'type' | 'metadata' | 'quantity'>): number {
    return swapIdOf(tx) ? toNumber(tx.quantity) ?? 0 : 0;
}

/**
 * Paid in the asset itself, coins or money (`metadata.inKind`, written by the import): the quantity of the row joins the
 * position or leaves it. Without it, the quantity of an income is what it was paid on (the shares of a dividend).
 */
const isInKind = (tx: Pick<UnifiedTransaction, 'metadata'>): boolean => tx.metadata?.inKind === true;

/** Units spent on a fee or lost: they leave the position without a sale. */
const isSpentInKind = (tx: Pick<UnifiedTransaction, 'type' | 'subType' | 'quantity' | 'metadata'>): boolean =>
    tx.type === 'EXPENSE' && (tx.subType === 'NETWORK_FEE' || isInKind(tx)) && toNumber(tx.quantity) !== null;

/** What an income costs: nothing when it is paid in coins or shares (all of it is a gain), its amount when it is money. */
const incomeCost = (tx: UnifiedTransaction, quantity: number): number =>
    ((VALID_FIAT_CURRENCIES as readonly string[]).includes(tx.assetSymbol ?? '') ? resolveGrossValue(tx, quantity) * positionRateOf(tx) : 0);

/**
 * What one unit of the row's currency was worth in the currency of its position, that day (`metadata.positionRate`,
 * written by the import when they differ): bitcoins paid in dollars, in an account in euros. 1 for every other row.
 */
export function positionRateOf(tx: Pick<UnifiedTransaction, 'metadata'>): number {
    const rate = tx.metadata?.positionRate;
    return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 1;
}

/**
 * Cost of what a row brings in: the value written on a row read on-chain (only the user writes one there), else the cost
 * carried from another position, else the row's own value, else the unit cost assumed when the coins came with no price
 * at all (`metadata.assumedUnitCost`: for the display; the tax engine finds its own, and says it is an estimate).
 */
function arrivalCost(tx: UnifiedTransaction, quantity: number, carriedCost?: number): number {
    const gross = resolveGrossValue(tx, quantity) * positionRateOf(tx);
    if (gross > 0 && (carriedCost === undefined || chainOf(tx))) return gross;
    if (carriedCost !== undefined) return carriedCost;
    const unitCost = tx.metadata?.assumedUnitCost;
    return typeof unitCost === 'number' && Number.isFinite(unitCost) && unitCost > 0 ? unitCost * quantity : 0;
}

/**
 * Signed quantity change of a transaction on its position.
 */
export function quantityDelta(tx: UnifiedTransaction): number {
    if (INCREASE_TYPES.has(tx.type)) return resolveQuantity(tx);
    if (DECREASE_TYPES.has(tx.type)) return -resolveQuantity(tx);
    if (tx.type === 'SWAP') return swapDelta(tx);
    if (isSpentInKind(tx)) return -resolveQuantity(tx);
    if (ADJUSTMENT_TYPES.has(tx.type)) {
        if (isBalanceStatement(tx)) return 0; // absolute value, not a delta — see applyTransaction
        const direction = getAdjustmentDirection(tx);
        if (direction === 'none') return 0;
        return direction === 'decrease' ? -resolveQuantity(tx) : resolveQuantity(tx);
    }
    if (tx.type === 'INCOME' && (isInKind(tx) || REWARD_SUBTYPES.has(tx.subType ?? '')) && toNumber(tx.quantity) !== null) {
        return resolveQuantity(tx);
    }
    return 0;
}

function lotsCost(lots: readonly Lot[]): number {
    return lots.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0);
}

/** Takes a quantity out of the oldest lots first: the lots left, and the cost removed. */
function consumeLots(lots: readonly Lot[], quantity: number): { left: readonly Lot[]; removed: number } {
    let remaining = quantity;
    let removed = 0;
    let used = 0;
    while (remaining > QTY_EPSILON && used < lots.length) {
        const lot = lots[used];
        const take = Math.min(lot.quantity, remaining);
        removed += take * lot.unitCost;
        remaining -= take;
        used += 1;
        if (lot.quantity - take > QTY_EPSILON) return { left: [{ ...lot, quantity: lot.quantity - take }, ...lots.slice(used)], removed };
    }
    return { left: lots.slice(used), removed };
}

/** The lots scaled so that their total cost equals targetCost (snapshot cost basis). */
function rescaleLots(lots: readonly Lot[], targetCost: number): readonly Lot[] {
    const current = lotsCost(lots);
    const totalQty = lots.reduce((sum, lot) => sum + lot.quantity, 0);
    if (totalQty <= QTY_EPSILON) return lots;
    const factor = targetCost / current;
    return lots.map(lot => ({ ...lot, unitCost: current > 0 ? lot.unitCost * factor : targetCost / totalQty }));
}

function removeQuantity(state: LedgerState, quantity: number, method: CostBasisMethod): number {
    const qty = state.quantity - quantity <= state.quantity * ROUNDING_SHARE ? state.quantity : quantity;
    if (qty <= 0) return 0;
    const { left, removed } = consumeLots(state.lots, qty);
    const averageCost = state.quantity > 0 ? (state.costBasis / state.quantity) * qty : 0;
    const removedCost = method === 'FIFO' ? removed : averageCost;
    state.lots = left;
    state.quantity -= qty;
    state.costBasis -= removedCost;
    return removedCost;
}

function normalize(state: LedgerState): LedgerState {
    if (state.quantity <= QTY_EPSILON) {
        state.quantity = 0;
        state.costBasis = 0;
        state.lots = [];
    }
    // A cost basis can be zero (rewards, unknown cost) but never negative
    if (state.costBasis < 1e-9) state.costBasis = 0;
    return state;
}

/** Unit cost of what a row took out of its position; undefined when it took nothing (an account whose history is incomplete). */
function unitCostRemoved(before: LedgerState, after: LedgerState): number | undefined {
    const quantity = before.quantity - after.quantity;
    return quantity > QTY_EPSILON ? (before.costBasis - after.costBasis) / quantity : undefined;
}

/** The asset of a row, whatever its account. */
const assetOf = (tx: UnifiedTransaction): string => tx.instrumentId || (tx.assetSymbol ?? '').toUpperCase();

const isMove = (tx: UnifiedTransaction): boolean => tx.type === 'DEPOSIT' || tx.type === 'WITHDRAW';

/**
 * Costs that follow coins from one position to another. One instance per replay, fed in chronological order:
 * - an exchange (SWAP rows sharing a `swapId`, whatever their account): what the coins given had cost is what the coins
 *   received cost, shared equally between them when there are several;
 * - a move between the user's own accounts, one side at least read on a blockchain: the coins keep their cost, whatever
 *   the deposit says (a file often gives the quantity of coins as its amount);
 * - coins placed in a staking or lending contract: they come back with what they had cost, what comes on top (their
 *   rewards) costs nothing.
 */
class CarriedCosts {
    /** Rows an exchange brings in, by exchange */
    private readonly arriving = new Map<string, number>();
    /** Cost of what an exchange gave; undefined once the cost of one of the coins given is not known */
    private readonly given = new Map<string, number | undefined>();
    /** Deposit → the withdrawal its coins come from */
    private readonly origins: ReadonlyMap<string, UnifiedTransaction>;
    private readonly matched: ReadonlySet<string>;
    /** Unit cost taken out by each withdrawal replayed */
    private readonly unitCosts = new Map<string, number | undefined>();
    /** What the user has in contracts, by asset */
    private readonly placed = new Map<string, { quantity: number; cost: number }>();

    constructor(transactions: readonly UnifiedTransaction[]) {
        for (const tx of transactions) {
            const id = swapIdOf(tx);
            if (id && swapDelta(tx) > 0) this.arriving.set(id, (this.arriving.get(id) ?? 0) + 1);
        }
        this.origins = CarriedCosts.ownMoves(transactions);
        this.matched = new Set([...this.origins].flatMap(([deposit, withdrawal]) => [deposit, withdrawal.id]));
    }

    /** Only the assets with a row read on-chain are looked at: the operations of a bank account never are. */
    private static ownMoves(transactions: readonly UnifiedTransaction[]): Map<string, UnifiedTransaction> {
        const onChain = new Set(transactions.filter(tx => isMove(tx) && chainOf(tx)).map(assetOf));
        if (onChain.size === 0) return new Map();
        const moves = new Map(transactions.filter(tx => isMove(tx) && onChain.has(assetOf(tx))).map(tx => [tx.id, tx]));
        const origins = new Map<string, UnifiedTransaction>();
        for (const [depositId, withdrawalId] of matchOwnTransfers(sortChronologically([...moves.values()]), assetOf, resolveQuantity)) {
            const deposit = moves.get(depositId);
            const withdrawal = moves.get(withdrawalId);
            if (deposit && withdrawal && (chainOf(deposit) || chainOf(withdrawal))) origins.set(depositId, withdrawal);
        }
        return origins;
    }

    /** Coins going to, or coming back from, a contract (a move already matched with another account is not one). */
    private isPlaced(tx: UnifiedTransaction, type: 'DEPOSIT' | 'WITHDRAW'): boolean {
        return tx.type === type && isPlacement(tx) && !this.matched.has(tx.id);
    }

    /**
     * Cost the coins of this row arrive with, or undefined when nothing carries one to it. `preview` gives the unit cost
     * a withdrawal still to be replayed would take out: some sources date it after the deposit it made.
     */
    costOf(tx: UnifiedTransaction, preview: (withdrawal: UnifiedTransaction) => number | undefined): number | undefined {
        const swapId = swapIdOf(tx);
        if (swapId) {
            const cost = swapDelta(tx) > 0 ? this.given.get(swapId) : undefined;
            return cost === undefined ? undefined : cost / (this.arriving.get(swapId) ?? 1);
        }
        const quantity = resolveQuantity(tx);
        if (this.isPlaced(tx, 'DEPOSIT')) {
            const held = this.placed.get(assetOf(tx));
            return held && held.quantity > QTY_EPSILON ? held.cost * Math.min(1, quantity / held.quantity) : undefined;
        }
        const origin = this.origins.get(tx.id);
        if (!origin) return undefined;
        const unitCost = this.unitCosts.has(origin.id) ? this.unitCosts.get(origin.id) : preview(origin);
        return unitCost === undefined ? undefined : unitCost * quantity;
    }

    /** Remembers the cost a row took out of its position. */
    note(tx: UnifiedTransaction, before: LedgerState, after: LedgerState): void {
        const swapId = swapIdOf(tx);
        if (swapId) {
            if (swapDelta(tx) >= 0) return;
            // Coins the journal does not all know cost what the known ones did
            const unitCost = unitCostRemoved(before, after);
            const already = this.given.has(swapId) ? this.given.get(swapId) : 0;
            this.given.set(swapId, unitCost === undefined || already === undefined ? undefined : already + unitCost * resolveQuantity(tx));
            return;
        }
        if (tx.type === 'WITHDRAW') this.unitCosts.set(tx.id, unitCostRemoved(before, after));
        const asset = assetOf(tx);
        const held = this.placed.get(asset) ?? { quantity: 0, cost: 0 };
        if (this.isPlaced(tx, 'WITHDRAW')) {
            this.placed.set(asset, { quantity: held.quantity + resolveQuantity(tx), cost: held.cost + before.costBasis - after.costBasis });
        } else if (this.isPlaced(tx, 'DEPOSIT') && held.quantity > QTY_EPSILON) {
            const share = Math.min(1, resolveQuantity(tx) / held.quantity);
            this.placed.set(asset, { quantity: held.quantity * (1 - share), cost: held.cost * (1 - share) });
        }
    }
}

/**
 * Apply one transaction to a position state (returns a new state). `carriedCost`: the cost the coins bring from another
 * position (see `CarriedCosts`); without it, the row's own value is their cost.
 */
export function applyTransaction(
    previous: LedgerState,
    tx: UnifiedTransaction,
    method: CostBasisMethod = 'WAC',
    overdraft = false,
    carriedCost?: number,
): LedgerState {
    if (overdraft) return applyCashMovement(previous, tx);
    const state: LedgerState = { ...previous };
    const addLot = (quantity: number, unitCost: number): void => {
        state.lots = [...state.lots, { quantity, unitCost, date: tx.transactionDate }];
    };

    if (INCREASE_TYPES.has(tx.type) || (tx.type === 'INCOME' && quantityDelta(tx) > 0)) {
        const qty = resolveQuantity(tx);
        if (qty <= 0) return state;
        const cost = tx.type === 'INCOME' ? incomeCost(tx, qty) : arrivalCost(tx, qty, carriedCost) + resolveFee(tx) * positionRateOf(tx);
        state.quantity += qty;
        state.costBasis += cost;
        addLot(qty, cost / qty);
        return normalize(state);
    }

    if (tx.type === 'SWAP' || isSpentInKind(tx)) {
        const delta = quantityDelta(tx);
        if (delta > 0) {
            const cost = carriedCost ?? arrivalCost(tx, delta);
            state.quantity += delta;
            state.costBasis += cost;
            addLot(delta, cost / delta);
        } else if (delta < 0) {
            removeQuantity(state, -delta, method);
        }
        return normalize(state);
    }

    if (DECREASE_TYPES.has(tx.type)) {
        const requested = resolveQuantity(tx);
        const qty = Math.min(requested, state.quantity);
        const removedCost = removeQuantity(state, qty, method);
        if (tx.type === 'SELL' && qty > 0) {
            // Fee and proceeds are scaled together when the sell is larger than the holding
            const share = requested > 0 ? qty / requested : 0;
            state.realizedPL += (resolveGrossValue(tx, requested) - resolveFee(tx)) * share * positionRateOf(tx) - removedCost;
        }
        return normalize(state);
    }

    if (isBalanceStatement(tx)) {
        const balance = Math.max(toNumber(tx.amountPrimary) ?? 0, 0);
        return normalize({
            quantity: balance,
            costBasis: balance,
            realizedPL: state.realizedPL,
            lots: balance > 0 ? [{ quantity: balance, unitCost: 1, date: tx.transactionDate }] : []
        });
    }

    if (ADJUSTMENT_TYPES.has(tx.type)) {
        const delta = quantityDelta(tx);
        // With no holding to divide, it counts as any other difference
        if (isSplit(tx) && state.quantity > QTY_EPSILON && state.quantity + delta > QTY_EPSILON) {
            const ratio = (state.quantity + delta) / state.quantity;
            state.quantity += delta;
            state.lots = state.lots.map(lot => ({ ...lot, quantity: lot.quantity * ratio, unitCost: lot.unitCost / ratio }));
            return state;
        }
        const explicitCostDelta = getCostDelta(tx);
        const previousCost = state.costBasis;

        if (delta > 0) {
            const costIn = explicitCostDelta ?? Math.abs(toNumber(tx.amountPrimary) ?? 0);
            state.quantity += delta;
            addLot(delta, Math.max(costIn, 0) / delta);
            state.costBasis = previousCost + costIn;
        } else if (delta < 0) {
            const removedCost = removeQuantity(state, -delta, method);
            state.costBasis = explicitCostDelta !== null ? previousCost + explicitCostDelta : previousCost - removedCost;
        } else if (explicitCostDelta !== null) {
            state.costBasis = previousCost + explicitCostDelta;
        }

        normalize(state);
        if (state.quantity > 0 && Math.abs(lotsCost(state.lots) - state.costBasis) > 1e-6) {
            state.lots = rescaleLots(state.lots, state.costBasis);
        }
        return state;
    }

    return state;
}

/**
 * Order of the rows that share a timestamp: a split (what is traded that day is in new shares), coins in, then exchanges
 * (their legs in the order they were written), then coins out.
 */
const sameTimeRank = (tx: { type?: string; subType?: string; metadata?: UnifiedTransaction['metadata'] }): number => {
    if (tx.subType === 'SPLIT') return -1;
    // Money spent by an operation goes after the money paid in at the same moment
    if (tx.metadata?.cashSettlement === true) return tx.metadata.reconciliationType === 'decrease' ? 2 : 0;
    if (tx.type === 'SELL' || tx.type === 'WITHDRAW' || tx.type === 'EXPENSE') return 2;
    return tx.type === 'SWAP' ? 1 : 0;
};

/**
 * Chronological order used everywhere: date, then acquisitions before disposals for rows that share
 * a timestamp (date-only broker files, entries typed by hand in any order), so a same-day buy and
 * sell never read as an oversell; then creation time.
 */
export function sortChronologically<T extends Pick<UnifiedTransaction, 'transactionDate' | 'createdAt'> & { type?: string; subType?: string; metadata?: UnifiedTransaction['metadata'] }>(txs: readonly T[]): T[] {
    if (txs.length <= 1) return [...txs];
    const decorated = txs.map(tx => ({
        tx,
        time: Date.parse(tx.transactionDate),
        rank: sameTimeRank(tx),
        createdAt: tx.createdAt || ''
    }));
    decorated.sort((a, b) =>
        a.time - b.time
        || a.rank - b.rank
        || compareIsoDates(a.createdAt, b.createdAt)
    );
    return decorated.map(d => d.tx);
}

export interface LedgerEntry {
    key: string;
    state: LedgerState;
    /** Last transaction applied (for display metadata) */
    lastTx: UnifiedTransaction;
    /** First transaction applied */
    firstTx: UnifiedTransaction;
}

export interface BuildLedgerOptions {
    /** Grouping key, default `${accountId}:${instrumentId || assetIsin || assetSymbol}` */
    keyOf?: (tx: UnifiedTransaction) => string | null;
    /** Cost basis method per account (default WAC) */
    methodFor?: (accountId: string) => CostBasisMethod;
    /** Rows whose balance may go below zero (the currency of a checking or savings account: an overdraft) */
    allowsOverdraft?: (tx: UnifiedTransaction) => boolean;
}

/**
 * The currency of a checking or savings account may go below zero (an overdraft, Epic E52); everything else (shares,
 * crypto, the cash of an investment account) never does.
 */
export function overdraftRule(accounts: ReadonlyArray<{ id: string; type: string }>): (tx: UnifiedTransaction) => boolean {
    const cashAccounts = new Set(accounts.filter(account => account.type === 'checking' || account.type === 'savings').map(account => account.id));
    return tx => cashAccounts.has(tx.accountId) && !tx.assetIsin && isCashLikeAsset(tx.assetSymbol ?? '') && !STABLECOINS.has((tx.assetSymbol ?? '').toUpperCase());
}

/** How the positions of these accounts are worked out: the way each one counts the cost of its sales, and its overdraft. */
export function accountRules(accounts: ReadonlyArray<{ id: string; type: string; costBasisMethod?: CostBasisMethod }>): Required<Pick<BuildLedgerOptions, 'methodFor' | 'allowsOverdraft'>> {
    const methods = new Map(accounts.map(account => [account.id, account.costBasisMethod]));
    return { methodFor: accountId => methods.get(accountId) ?? 'WAC', allowsOverdraft: overdraftRule(accounts) };
}

/** A currency line that may be overdrawn: its quantity is its balance, its cost the balance when positive. */
function applyCashMovement(previous: LedgerState, tx: UnifiedTransaction): LedgerState {
    let quantity = previous.quantity;
    if (isBalanceStatement(tx)) quantity = toNumber(tx.amountPrimary) ?? 0;
    else if (INCREASE_TYPES.has(tx.type)) quantity += resolveQuantity(tx);
    else if (DECREASE_TYPES.has(tx.type)) quantity -= resolveQuantity(tx);
    else quantity += quantityDelta(tx);
    if (Math.abs(quantity) <= QTY_EPSILON) quantity = 0;
    const held = Math.max(quantity, 0);
    return { quantity, costBasis: held, realizedPL: previous.realizedPL, lots: held > 0 ? [{ quantity: held, unitCost: 1, date: tx.transactionDate }] : [] };
}

/** Placeholder symbol written by older imports when a row had no usable identity */
const UNKNOWN_SYMBOL = 'UNKNOWN';

/** Display symbol of a row: its own symbol, else its ISIN (never the UNKNOWN placeholder) */
export const rowSymbol = (tx: Pick<UnifiedTransaction, 'assetSymbol' | 'assetIsin'>): string | undefined =>
    (tx.assetSymbol && tx.assetSymbol !== UNKNOWN_SYMBOL ? tx.assetSymbol : undefined) || tx.assetIsin || undefined;

export const defaultLedgerKey = (tx: UnifiedTransaction): string | null => {
    const asset = tx.instrumentId || tx.assetIsin || rowSymbol(tx);
    return asset ? `${tx.accountId}:${asset}` : null;
};

export interface RealizedEvent {
    txId: string;
    accountId: string;
    /** Ledger key of the position the sale came from */
    key: string;
    date: string;
    /** Gain (or loss) of this sale alone: proceeds − removed cost − fees */
    realizedPL: number;
    /** Quantity actually removed (an oversell is clamped to the holding) */
    quantity: number;
    /** Cash proceeds of that quantity, fees excluded */
    proceeds: number;
    /** Cost basis removed from the position */
    costRemoved: number;
    /** Cash fees charged to this sale */
    fees: number;
}

/**
 * Replays a journal row by row, in chronological order (`sortChronologically`). The journal is given whole first: an
 * exchange has several rows, and coins moved between two accounts keep their cost.
 */
export class LedgerReplay {
    private readonly states = new Map<string, LedgerState>();
    private readonly costs: CarriedCosts;
    private readonly keyOf: (tx: UnifiedTransaction) => string | null;
    private readonly methodFor: (accountId: string) => CostBasisMethod;
    private readonly allowsOverdraft: (tx: UnifiedTransaction) => boolean;

    constructor(transactions: readonly UnifiedTransaction[], options: BuildLedgerOptions = {}) {
        this.costs = new CarriedCosts(transactions);
        this.keyOf = options.keyOf ?? defaultLedgerKey;
        this.methodFor = options.methodFor ?? (() => 'WAC');
        this.allowsOverdraft = options.allowsOverdraft ?? (() => false);
    }

    /** Applies a row to its position; null when the row belongs to none. */
    apply(tx: UnifiedTransaction): { key: string; before: LedgerState; after: LedgerState } | null {
        const key = this.keyOf(tx);
        if (!key) return null;
        const before = this.states.get(key) ?? emptyLedgerState();
        const carried = this.costs.costOf(tx, withdrawal => this.previewUnitCost(withdrawal));
        const after = applyTransaction(before, tx, this.methodFor(tx.accountId), this.allowsOverdraft(tx), carried);
        this.costs.note(tx, before, after);
        this.states.set(key, after);
        return { key, before, after };
    }

    private previewUnitCost(withdrawal: UnifiedTransaction): number | undefined {
        const key = this.keyOf(withdrawal);
        const state = key ? this.states.get(key) : undefined;
        return state && unitCostRemoved(state, applyTransaction(state, withdrawal, this.methodFor(withdrawal.accountId)));
    }
}

type ReplayStep = (tx: UnifiedTransaction, key: string, before: LedgerState, after: LedgerState) => void;

function replayJournal(transactions: readonly UnifiedTransaction[], options: BuildLedgerOptions, onStep?: ReplayStep): Map<string, LedgerEntry> {
    const entries = new Map<string, LedgerEntry>();
    const replay = new LedgerReplay(transactions, options);

    for (const tx of sortChronologically(transactions)) {
        const step = replay.apply(tx);
        if (!step) continue;
        entries.set(step.key, {
            key: step.key,
            state: step.after,
            lastTx: tx,
            firstTx: entries.get(step.key)?.firstTx ?? tx
        });
        onStep?.(tx, step.key, step.before, step.after);
    }

    return entries;
}

/**
 * Replay a journal into positions, grouped by key.
 */
export function buildLedger(transactions: readonly UnifiedTransaction[], options: BuildLedgerOptions = {}): Map<string, LedgerEntry> {
    return replayJournal(transactions, options);
}

/**
 * One dated event per sale, in chronological order. The events of a position add up to the
 * `realizedPL` of its ledger entry, so a screen can show gains per month or per year without
 * recomputing cost basis.
 */
export function buildRealizedEvents(transactions: readonly UnifiedTransaction[], options: BuildLedgerOptions = {}): RealizedEvent[] {
    const events: RealizedEvent[] = [];
    replayJournal(transactions, options, (tx, key, before, after) => {
        if (tx.type !== 'SELL') return;
        const requested = resolveQuantity(tx);
        const quantity = before.quantity - after.quantity;
        const costRemoved = before.costBasis - after.costBasis;
        const fees = requested > 0 ? resolveFee(tx) * (quantity / requested) : 0;
        const realizedPL = after.realizedPL - before.realizedPL;
        events.push({
            txId: tx.id,
            accountId: tx.accountId,
            key,
            date: tx.transactionDate,
            realizedPL,
            quantity,
            proceeds: realizedPL + costRemoved + fees,
            costRemoved,
            fees
        });
    });
    return events;
}

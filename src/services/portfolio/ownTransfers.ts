/**
 * Coins or shares moved between the user's own accounts (Epic E55 — TGLA-354, TGLA-359): the withdrawal from one and the
 * deposit in the other are a single move, neither a disposal nor an acquisition. The tax engines leave both out, and the
 * ledger carries the cost from one position to the other. Pure functions.
 */
import type { UnifiedTransaction } from '../../types/types.backend';

export type TransferRow = Pick<UnifiedTransaction, 'id' | 'type' | 'accountId' | 'transactionDate' | 'metadata'>;

export interface TransferMatching {
    windowDays: number;
    /** Largest share of the quantity the network fee may take */
    feeTolerance: number;
}

/** A deposit matches a withdrawal of the same asset within a week, the network fee taking at most 2 % of it. */
export const OWN_TRANSFER_MATCHING: TransferMatching = { windowDays: 7, feeTolerance: 0.02 };

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Some files give local times as if they were UTC: a deposit may then be dated before the withdrawal it comes from. */
const LOCAL_TIME_MS = 14 * HOUR_MS;

const metadataText = (tx: Pick<UnifiedTransaction, 'metadata'>, key: 'chain' | 'txHash' | 'feeOf'): string | undefined => {
    const value = tx.metadata?.[key];
    return typeof value === 'string' && value !== '' ? value : undefined;
};

/** Blockchain a row was read from (`metadata.chain`), undefined for every other row. */
export const chainOf = (tx: Pick<UnifiedTransaction, 'metadata'>): string | undefined => metadataText(tx, 'chain');

/** Transaction of the blockchain a row belongs to (`metadata.txHash`), undefined for every other row. */
export const txHashOf = (tx: Pick<UnifiedTransaction, 'metadata'>): string | undefined => metadataText(tx, 'txHash');

/** Operation a fee taken in another coin pays for (`metadata.feeOf`, written by the import of a file), by its id. */
export const feeOf = (tx: Pick<UnifiedTransaction, 'metadata'>): string | undefined => metadataText(tx, 'feeOf');

/** Coins placed in a staking or lending contract, or taken back from it (`metadata.placement`): still the user's. */
export const isPlacement = (tx: Pick<UnifiedTransaction, 'metadata'>): boolean => tx.metadata?.placement === true;

/** Coins an account of the user gave back when it closed (`metadata.feeRefund`): they had been counted as a network fee. */
export const isFeeRefund = (tx: Pick<UnifiedTransaction, 'metadata'>): boolean => tx.metadata?.feeRefund === true;

/**
 * Within one account, a withdrawal and a deposit are one move only when both were read on-chain: two chains (a bridge),
 * or two wallets of the account in the same transaction.
 */
function canBeOneMove(withdrawal: TransferRow, deposit: TransferRow): boolean {
    if (isFeeRefund(deposit)) return false;
    if (deposit.accountId !== withdrawal.accountId) return true;
    const from = chainOf(withdrawal);
    const to = chainOf(deposit);
    if (!from || !to) return false;
    return from !== to || txHashOf(withdrawal) === txHashOf(deposit);
}

interface TimedMove<T> {
    tx: T;
    time: number;
    quantity: number;
}

/** Index of the first move at or after `time`, in a list sorted by time. */
function firstFrom<T>(moves: readonly TimedMove<T>[], time: number): number {
    let low = 0;
    let high = moves.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (moves[middle].time < time) low = middle + 1;
        else high = middle;
    }
    return low;
}

/**
 * The withdrawal each deposit comes from (deposit id → withdrawal id): same asset, same quantity less the network fee,
 * received within the window. A file that gives days without times, or local times, may date the deposit before the
 * withdrawal: the same day is accepted in any order, and a deposit up to 14 hours earlier. When several moves could go
 * together, the closest in time do, a deposit dated first counting as twice as far.
 */
export function matchOwnTransfers<T extends TransferRow>(
    txs: readonly T[],
    keyOf: (tx: T) => string,
    quantityOf: (tx: T) => number,
    options: TransferMatching = OWN_TRANSFER_MATCHING,
): Map<string, string> {
    const depositsByAsset = new Map<string, TimedMove<T>[]>();
    for (const tx of txs) {
        if (tx.type !== 'DEPOSIT') continue;
        const move = { tx, time: Date.parse(tx.transactionDate), quantity: quantityOf(tx) };
        const list = depositsByAsset.get(keyOf(tx));
        if (list) list.push(move);
        else depositsByAsset.set(keyOf(tx), [move]);
    }
    for (const list of depositsByAsset.values()) list.sort((a, b) => a.time - b.time);

    const pairs: Array<{ deposit: string; withdrawal: string; distance: number }> = [];
    for (const withdrawal of txs) {
        const deposits = withdrawal.type === 'WITHDRAW' ? depositsByAsset.get(keyOf(withdrawal)) : undefined;
        const sent = deposits ? quantityOf(withdrawal) : 0;
        if (!deposits || sent <= 0) continue;
        const sentAt = Date.parse(withdrawal.transactionDate);
        for (let index = firstFrom(deposits, sentAt - DAY_MS); index < deposits.length; index++) {
            const { tx, time, quantity: received } = deposits[index];
            const delay = time - sentAt;
            if (delay > options.windowDays * DAY_MS) break;
            const sameDay = tx.transactionDate.slice(0, 10) === withdrawal.transactionDate.slice(0, 10);
            if (delay < -LOCAL_TIME_MS && !sameDay) continue;
            if (received > sent + 1e-9 || received < sent * (1 - options.feeTolerance) || !canBeOneMove(withdrawal, tx)) continue;
            pairs.push({ deposit: tx.id, withdrawal: withdrawal.id, distance: delay < 0 ? -2 * delay : delay });
        }
    }
    pairs.sort((a, b) => a.distance - b.distance);

    const origins = new Map<string, string>();
    const used = new Set<string>();
    for (const { deposit, withdrawal } of pairs) {
        if (origins.has(deposit) || used.has(withdrawal)) continue;
        origins.set(deposit, withdrawal);
        used.add(withdrawal);
    }
    return origins;
}

/** What the tax rules of every country leave out of the disposals and acquisitions. */
export interface OwnMoves {
    /** Rows that are neither: both sides of a transfer between the user's accounts, coins placed in a contract or taken back */
    neutral: ReadonlySet<string>;
    /** Withdrawal → what the fees took on the way to the other account: those coins are gone, like a fee paid in coins */
    lost: ReadonlyMap<string, number>;
    /** Deposit that takes coins back from a contract → what came back on top of what was placed: rewards */
    rewards: ReadonlyMap<string, number>;
}

const QUANTITY_EPSILON = 1e-9;

/**
 * Reads the moves of the user's own coins in the rows of a journal, in chronological order. Coins a contract returns
 * without any known placement are not listed: they are an ordinary deposit, whose cost is not known.
 */
export function readOwnMoves<T extends TransferRow>(rows: readonly T[], keyOf: (tx: T) => string, quantityOf: (tx: T) => number): OwnMoves {
    const byId = new Map(rows.map(tx => [tx.id, tx]));
    const neutral = new Set<string>();
    const lost = new Map<string, number>();
    const rewards = new Map<string, number>();
    for (const [depositId, withdrawalId] of matchOwnTransfers(rows, keyOf, quantityOf)) {
        neutral.add(depositId);
        neutral.add(withdrawalId);
        const deposit = byId.get(depositId);
        const withdrawal = byId.get(withdrawalId);
        const fee = deposit && withdrawal ? quantityOf(withdrawal) - quantityOf(deposit) : 0;
        if (fee > QUANTITY_EPSILON) lost.set(withdrawalId, fee);
    }
    const placed = new Map<string, number>();
    for (const tx of rows) {
        if (!isPlacement(tx) || neutral.has(tx.id)) continue;
        const key = keyOf(tx);
        const held = placed.get(key) ?? 0;
        const quantity = quantityOf(tx);
        if (tx.type === 'WITHDRAW') {
            placed.set(key, held + quantity);
            neutral.add(tx.id);
        } else if (tx.type === 'DEPOSIT' && held > QUANTITY_EPSILON) {
            placed.set(key, Math.max(0, held - quantity));
            neutral.add(tx.id);
            if (quantity - held > QUANTITY_EPSILON) rewards.set(tx.id, quantity - held);
        }
    }
    return { neutral, lost, rewards };
}

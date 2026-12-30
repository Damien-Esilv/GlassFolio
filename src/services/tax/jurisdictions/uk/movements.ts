/**
 * Reads the journal for the UK share identification rules (Epic E55 — TGLA-356): what each row acquires, disposes of or
 * takes away, what it is worth and what is not certain about it. Pure functions, amounts in pounds.
 *
 * Cryptoassets (HMRC, Cryptoassets Manual), one pool per coin whatever the account or the wallet:
 * - a row read on a blockchain carries quantities only: it is worth the market price of its day;
 * - moving coins between one's own accounts is no disposal, exchanging them is one (CRYPTO22100), worth the coins
 *   received; those cost what was given (CRYPTO61620);
 * - spending coins on a fee is a disposal at their value, and a cost of what the fee pays for (CRYPTO22280);
 * - rewards are an income at their value of the day, which is then their cost (CRYPTO21200, CRYPTO21250).
 * A price is only asked for where the report of the year needs it.
 */
import { feeOf, isFeeRefund, isPlacement, readOwnMoves, txHashOf } from '../../../portfolio/ownTransfers';
import { getCostDelta, isSplit, quantityDelta, resolveFee, resolveGrossValue, resolveQuantity, sortChronologically, STABLECOINS } from '../../../portfolio/positionLedger';
import type { RewardReceipt } from '../../engine/cryptoRewards';
import { adjustmentOf, coinSymbol, explicitQuantity, halfToldSwaps, isGiven, isStatedCost, statedValue, swapLegs, type CryptoPriceLookup, type MissingPrice } from '../../engine/cryptoRows';
import { addDays } from '../../engine/levers';
import { assetKey, dayOf, fxMissing, taxClassOf, type EnrichedTransaction } from '../../engine/transactions';
import type { PoolMovement } from './shareMatching';

/** Coins at the market price of a day */
export interface MarketValue {
    symbol: string;
    quantity: number;
    value: number;
}

/** What a row is worth, and what that figure rests on */
interface Worth {
    value: number;
    /** What is not certain about it: keys under `tax:report.missing` */
    doubts: readonly string[];
    /** Market prices it comes from */
    market?: readonly MarketValue[];
    /** Set when nobody gives a price: those that would settle it */
    wanted?: readonly MissingPrice[];
}

/** The row behind a movement, and what its value rests on */
export interface MovementSource extends Omit<Worth, 'value'> {
    tx: EnrichedTransaction;
    /** Coins spent on a fee, neither sold nor exchanged */
    fee?: true;
}

export interface UkMovements {
    byPool: ReadonlyMap<string, readonly PoolMovement[]>;
    /** By movement id, which is the id of its row */
    sources: ReadonlyMap<string, MovementSource>;
    /** Coins received as rewards over the year */
    rewards: readonly RewardReceipt[];
    /** Rows of the year the report has something to say about */
    unmatchedWithdrawals: readonly EnrichedTransaction[];
    placements: readonly EnrichedTransaction[];
    unpricedFees: readonly EnrichedTransaction[];
}

export interface ReadingOptions {
    inYear: (date: string) => boolean;
    /** Days after a disposal during which an acquisition can still be matched with it */
    windowDays: number;
    priceAt?: CryptoPriceLookup;
}

const REWARD_SUBTYPES = new Set(['STAKING_REWARD', 'AIRDROP', 'MINING_REWARD']);
const HISTORY_DOUBT = 'crypto_history_incomplete';
/** The report of the year does not depend on this figure */
const NOT_USED: Worth = { value: 0, doubts: [] };

export const isCoin = (tx: EnrichedTransaction): boolean => taxClassOf(tx.instrument) === 'crypto';

/** One pool per coin, whatever the entry of the portfolio it was recorded under; one per asset for the rest. */
const poolKey = (tx: EnrichedTransaction): string => (isCoin(tx) && coinSymbol(tx) ? `coin:${coinSymbol(tx)}` : assetKey(tx));

const doubted = (worth: Worth, ...doubts: string[]): Worth => ({ ...worth, doubts: [...doubts, ...worth.doubts] });

/** The value written on a row. */
function writtenWorth(tx: EnrichedTransaction): Worth | undefined {
    const value = statedValue(tx);
    return value === undefined ? undefined : { value, doubts: fxMissing(tx) };
}

const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

/** Share of each coin in its side of an exchange, at market prices; equal shares when nobody quotes one of them. */
function sharesOf(side: readonly EnrichedTransaction[], atMarket: (tx: EnrichedTransaction) => Worth): number[] {
    if (side.length === 1) return [1];
    const values = side.map(tx => atMarket(tx).value);
    return values.every(value => value > 0) ? values.map(value => value / total(values)) : values.map(() => 1 / side.length);
}

/**
 * What each leg of an exchange is worth (CRYPTO61620). A value written on one side serves both. Else the first side that
 * can be priced gives it: the one made of stablecoins, the coins received, the coins given.
 */
function valueExchange(legs: readonly EnrichedTransaction[], atMarket: (tx: EnrichedTransaction) => Worth): Map<string, Worth> {
    const sides = [legs.filter(tx => !isGiven(tx)), legs.filter(isGiven)].filter(side => side.length > 0);
    // Undefined for a side where a coin has no value written
    const written = sides.map((side): readonly Worth[] | undefined => {
        const worths = side.map(writtenWorth).filter(worth => worth !== undefined);
        return worths.length === side.length ? worths : undefined;
    });
    let reference = written.find(side => side !== undefined);
    let wanted: readonly MissingPrice[] | undefined;
    if (!reference) {
        const stable = sides.filter(side => side.every(tx => STABLECOINS.has(coinSymbol(tx))));
        for (const side of [...stable, ...sides]) {
            const worths = side.map(tx => atMarket(tx));
            if (worths.every(worth => !worth.wanted)) {
                reference = worths;
                break;
            }
            wanted ??= worths.flatMap(worth => worth.wanted ?? []);
        }
    }
    const result = new Map<string, Worth>();
    sides.forEach((side, index) => {
        const own = written[index];
        const shares = own || !reference ? [] : sharesOf(side, atMarket);
        side.forEach((tx, leg) => {
            if (own) result.set(tx.id, own[leg]);
            else if (!reference) result.set(tx.id, { value: 0, doubts: ['swap_value_missing'], wanted });
            else {
                result.set(tx.id, {
                    value: total(reference.map(worth => worth.value)) * shares[leg],
                    doubts: [...new Set(reference.flatMap(worth => worth.doubts))],
                    market: reference.flatMap(worth => worth.market ?? []),
                });
            }
        });
    });
    return result;
}

export function readUkMovements(rows: readonly EnrichedTransaction[], { inYear, windowDays, priceAt }: ReadingOptions): UkMovements {
    const journal = sortChronologically([...rows]);
    const moves = readOwnMoves(journal, poolKey, resolveQuantity);
    const { unreadable, oneSided } = halfToldSwaps(journal);
    const byPool = new Map<string, PoolMovement[]>();
    const sources = new Map<string, MovementSource>();
    const written = new Map<string, PoolMovement>();
    const rewards: RewardReceipt[] = [];
    const unmatchedWithdrawals: EnrichedTransaction[] = [];
    const placements: EnrichedTransaction[] = [];
    const unpricedFees: EnrichedTransaction[] = [];

    const write = <M extends PoolMovement>(tx: EnrichedTransaction, movement: M, { doubts, market, wanted }: Omit<Worth, 'value'>, fee?: true): M => {
        const pool = byPool.get(poolKey(tx));
        if (pool) pool.push(movement);
        else byPool.set(poolKey(tx), [movement]);
        sources.set(tx.id, { tx, doubts, market, wanted, fee });
        written.set(tx.id, movement);
        return movement;
    };
    const acquire = (tx: EnrichedTransaction, quantity: number, worth: Worth, fees = 0): void => {
        write(tx, { kind: 'acquisition', id: tx.id, date: tx.transactionDate, quantity, cost: worth.value + fees, doubtful: worth.doubts.length > 0 }, worth);
    };
    const dispose = (tx: EnrichedTransaction, quantity: number, worth: Worth, fees = 0, fee?: true): PoolMovement =>
        write(tx, { kind: 'disposal', id: tx.id, date: tx.transactionDate, quantity, proceeds: worth.value, fees }, worth, fee);
    const remove = (tx: EnrichedTransaction, quantity: number, ...doubts: string[]): void => {
        write(tx, { kind: 'removal', id: tx.id, date: tx.transactionDate, quantity, doubtful: doubts.length > 0 }, { doubts });
    };

    /** The coins a row takes out of a pool as a disposal, sold, exchanged or spent on a fee */
    const disposes = (tx: EnrichedTransaction): boolean => {
        if (moves.neutral.has(tx.id)) return moves.lost.has(tx.id);
        if (tx.type === 'SWAP') return isGiven(tx) && !unreadable.has(tx.id);
        return tx.type === 'SELL' || (tx.type === 'EXPENSE' && explicitQuantity(tx) > 0);
    };
    // In date order, so the last day stays
    const lastDisposal = new Map(journal.filter(tx => inYear(tx.transactionDate) && disposes(tx)).map(tx => [poolKey(tx), dayOf(tx.transactionDate)]));
    /** Whether what a row acquires can be part of the cost of a disposal of the year */
    const mayBeMatched = (tx: EnrichedTransaction): boolean => {
        const last = lastDisposal.get(poolKey(tx));
        return last !== undefined && dayOf(tx.transactionDate) <= addDays(last, windowDays);
    };

    const atMarket = (tx: EnrichedTransaction, quantity = resolveQuantity(tx)): Worth => {
        if (!isCoin(tx)) return { value: 0, doubts: [], wanted: [] };
        const symbol = coinSymbol(tx);
        const day = dayOf(tx.transactionDate);
        const price = priceAt?.(symbol, day);
        return price !== undefined && price > 0
            ? { value: price * quantity, doubts: [], market: [{ symbol, quantity, value: price * quantity }] }
            : { value: 0, doubts: [], wanted: [{ symbol, day }] };
    };
    const exchanges = new Map(swapLegs(journal).flatMap(legs => legs.map(tx => [tx.id, legs] as const)));
    const valued = new Map<readonly EnrichedTransaction[], Map<string, Worth>>();
    const exchangeWorth = (tx: EnrichedTransaction): Worth => {
        const legs = exchanges.get(tx.id) ?? [tx];
        const worths = valued.get(legs) ?? valueExchange(legs, leg => atMarket(leg));
        valued.set(legs, worths);
        return worths.get(tx.id) ?? NOT_USED;
    };

    /** Cost of coins that arrive: the price paid, else what they were worth that day */
    const costOf = (tx: EnrichedTransaction, quantity: number): Worth => {
        const written = writtenWorth(tx);
        if (written) return isStatedCost(tx) ? written : doubted(written, 'acquisition_cost_assumed');
        if (!mayBeMatched(tx)) return NOT_USED;
        const worth = atMarket(tx, quantity);
        return doubted(worth, worth.wanted ? 'acquisition_cost_unknown' : 'acquisition_cost_assumed');
    };
    const salePrice = (tx: EnrichedTransaction, quantity: number): Worth => {
        const written = writtenWorth(tx);
        if (written || !inYear(tx.transactionDate)) return written ?? NOT_USED;
        const worth = atMarket(tx, quantity);
        return doubted(worth, worth.wanted ? 'sale_price_missing' : 'sale_price_assumed');
    };
    const reward = (tx: EnrichedTransaction, quantity: number, written?: Worth): void => {
        const received = inYear(tx.transactionDate);
        const worth = written ?? (received || mayBeMatched(tx) ? atMarket(tx, quantity) : NOT_USED);
        acquire(tx, quantity, worth.wanted ? doubted(worth, 'reward_price_missing') : worth);
        if (received) rewards.push({ tx, quantity, value: worth.wanted ? undefined : worth.value, doubts: worth.doubts });
    };
    /** The disposal a transaction of a blockchain makes, by its hash: its fee is a cost of it */
    const exchangeOf = new Map<string, PoolMovement>();
    const spendOnFee = (tx: EnrichedTransaction, quantity: number, stated?: Worth): void => {
        // Written before the fee: at the same moment, fees come last in the journal
        const paidFor = written.get(feeOf(tx) ?? '') ?? exchangeOf.get(txHashOf(tx) ?? '');
        const bought = paidFor?.kind === 'acquisition' ? sources.get(paidFor.id)?.tx : undefined;
        const counts = inYear(tx.transactionDate) || (bought !== undefined && mayBeMatched(bought));
        const worth = stated ?? (counts ? atMarket(tx, quantity) : NOT_USED);
        if (worth.wanted) {
            // Too small to stop a report: the coins leave without a gain nor a loss
            remove(tx, quantity);
            if (inYear(tx.transactionDate)) unpricedFees.push(tx);
            return;
        }
        dispose(tx, quantity, worth, 0, true);
        if (paidFor?.kind === 'disposal') paidFor.fees += worth.value;
        else if (paidFor?.kind === 'acquisition') paidFor.cost += worth.value;
    };

    const readExchange = (tx: EnrichedTransaction): void => {
        if (unreadable.has(tx.id)) return remove(tx, 0, HISTORY_DOUBT);
        const given = isGiven(tx);
        const worth = (given ? inYear(tx.transactionDate) : mayBeMatched(tx)) ? exchangeWorth(tx) : NOT_USED;
        const told = oneSided.has(tx.id) ? doubted(worth, HISTORY_DOUBT) : worth;
        const quantity = resolveQuantity(tx);
        if (!given) return acquire(tx, quantity, told, resolveFee(tx));
        const disposal = dispose(tx, quantity, told, resolveFee(tx));
        const hash = txHashOf(tx);
        if (hash && !exchangeOf.has(hash)) exchangeOf.set(hash, disposal);
    };

    const readCoin = (tx: EnrichedTransaction): void => {
        const quantity = resolveQuantity(tx);
        const adjustment = adjustmentOf(tx);
        if (moves.neutral.has(tx.id)) {
            const lost = moves.lost.get(tx.id);
            const onTop = moves.rewards.get(tx.id);
            if (lost) spendOnFee(tx, lost);
            if (onTop) reward(tx, onTop);
            if (tx.type === 'WITHDRAW' && isPlacement(tx) && inYear(tx.transactionDate)) placements.push(tx);
        } else if (adjustment === 'decrease') {
            remove(tx, quantity, HISTORY_DOUBT);
        } else if (adjustment === 'increase') {
            const cost = getCostDelta(tx);
            const worth = cost === null ? writtenWorth(tx) ?? costOf(tx, quantity) : { value: Math.max(0, cost), doubts: fxMissing(tx) };
            acquire(tx, quantity, doubted(worth, HISTORY_DOUBT));
        } else if (tx.type === 'BUY' || tx.type === 'DEPOSIT') {
            acquire(tx, quantity, isFeeRefund(tx) ? NOT_USED : costOf(tx, quantity), resolveFee(tx));
        } else if (tx.type === 'SELL') {
            dispose(tx, quantity, salePrice(tx, quantity), resolveFee(tx));
        } else if (tx.type === 'WITHDRAW') {
            remove(tx, quantity);
            if (quantity > 0 && inYear(tx.transactionDate)) unmatchedWithdrawals.push(tx);
        } else if (tx.type === 'INCOME' && explicitQuantity(tx) > 0) {
            reward(tx, explicitQuantity(tx), writtenWorth(tx));
        } else if (tx.type === 'EXPENSE' && explicitQuantity(tx) > 0) {
            spendOnFee(tx, explicitQuantity(tx), writtenWorth(tx));
        }
    };

    /** Shares, funds, objects, property: only what is written counts, nobody is asked for a price */
    const readAsset = (tx: EnrichedTransaction): void => {
        if (moves.neutral.has(tx.id)) return;
        const quantity = resolveQuantity(tx);
        const value = resolveGrossValue(tx, quantity);
        const worth = (assumed?: string): Worth => ({ value, doubts: [...(value > 0 ? (assumed ? [assumed] : []) : ['cost_unknown']), ...fxMissing(tx)] });
        const adjustment = adjustmentOf(tx);
        if (adjustment === 'decrease') {
            remove(tx, quantity, 'cost_from_snapshot');
        } else if (adjustment === 'increase') {
            const cost = Math.max(0, getCostDelta(tx) ?? Math.abs(parseFloat(tx.amountPrimary || '0')));
            acquire(tx, quantity, { value: cost, doubts: [cost > 0 ? 'cost_from_snapshot' : 'cost_unknown', ...fxMissing(tx)] });
        } else if (tx.type === 'BUY') {
            acquire(tx, quantity, worth(), resolveFee(tx));
        } else if (tx.type === 'DEPOSIT') {
            acquire(tx, quantity, worth('deposit_cost_assumed'), resolveFee(tx));
        } else if (tx.type === 'SELL') {
            dispose(tx, quantity, { value, doubts: fxMissing(tx) }, resolveFee(tx));
        } else if (tx.type === 'WITHDRAW') {
            remove(tx, quantity);
            if (quantity > 0 && inYear(tx.transactionDate)) unmatchedWithdrawals.push(tx);
        } else if (tx.type === 'INCOME' && REWARD_SUBTYPES.has(tx.subType ?? '') && explicitQuantity(tx) > 0) {
            acquire(tx, explicitQuantity(tx), worth());
        }
    };

    for (const tx of journal) {
        // The doubt only counts when the holding divided was never seen
        if (isSplit(tx)) write(tx, { kind: 'split', id: tx.id, date: tx.transactionDate, quantity: quantityDelta(tx) }, { doubts: ['cost_unknown'] });
        else if (tx.type === 'SWAP') readExchange(tx);
        else if (isCoin(tx)) readCoin(tx);
        else readAsset(tx);
    }
    return { byPool, sources, rewards, unmatchedWithdrawals, placements, unpricedFees };
}

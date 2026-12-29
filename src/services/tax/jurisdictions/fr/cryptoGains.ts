/**
 * French tax on digital assets (CGI, art. 150 VH bis; BOI-RPPM-PVBMC-30), replayed on the whole journal, on-chain rows
 * included (Epic E55 — TGLA-355). Gain of a cession = price − fees − total acquisition price × price ÷ value of the
 * whole portfolio. Pure functions.
 *
 * - The portfolio is that of the household, every platform and wallet together. The coin sold is valued at the price of
 *   its own sale, the others at the market price of the day.
 * - After a cession, of any year, the total acquisition price loses the fraction used.
 * - Exchanges between cryptoassets, moves between the user's accounts and coins placed in a contract are neutral.
 *   Fees paid in coins take them out, never the acquisition price; those of a sale reduce its price.
 * - Rewards join the portfolio at no cost. Coins that arrive without an explanation cost what they were worth that day,
 *   which the user may have to prove: a price without proof counts for zero (BOI-RPPM-PVBMC-30-20, § 90). So do coins
 *   given in an exchange that the journal never saw arrive.
 * - A doubt on the acquisition price or on a valuation follows the portfolio until it is sold whole.
 */
import type { FiscalConfidence, TaxableEvent } from '../../../../types/types.backend';
import { CGI_ARTICLES } from '../../../../constants/fiscalConstants';
import { eventCurrency, fxFlags } from '../../../fiscal/eventCurrency';
import { feeOf, isFeeRefund, readOwnMoves } from '../../../portfolio/ownTransfers';
import { getCostDelta, quantityTolerance, QTY_EPSILON, resolveFee, resolveQuantity, sortChronologically } from '../../../portfolio/positionLedger';
import type { RewardReceipt } from '../../engine/cryptoRewards';
import { adjustmentOf, coinSymbol, countsForTax, explicitQuantity, halfToldSwaps, isGiven, isStatedCost, statedValue, type CryptoPriceLookup, type MissingPrice } from '../../engine/cryptoRows';
import { dayOf, type EnrichedTransaction } from '../../engine/transactions';

export interface FrCryptoGains {
    /** One event per cession of the year */
    events: TaxableEvent[];
    /**
     * The rows behind each doubt of these events, by `missingData` key; and the coins of the year that left without a
     * word, cession or not, since paying with them is one.
     */
    causes: ReadonlyMap<string, readonly string[]>;
    /** The prices that would settle them */
    missingPrices: MissingPrice[];
}

const WITHDRAWAL_DOUBT = 'crypto_withdrawal_unmatched';
const HISTORY_DOUBT = 'crypto_history_incomplete';

const cryptoRows = (rows: readonly EnrichedTransaction[]): EnrichedTransaction[] =>
    sortChronologically(rows.filter(tx => tx.instrument?.type === 'crypto' && countsForTax(tx)));

export function frCryptoGains(rows: readonly EnrichedTransaction[], fiscalYear: string, priceAt?: CryptoPriceLookup): FrCryptoGains {
    const journal = cryptoRows(rows);
    const inYear = (tx: EnrichedTransaction): boolean => tx.transactionDate.startsWith(fiscalYear);
    const moves = readOwnMoves(journal, coinSymbol, resolveQuantity);
    const swaps = halfToldSwaps(journal);
    const events: TaxableEvent[] = [];
    const causes = new Map<string, Set<string>>();
    const missingPrices = new Map<string, MissingPrice>();
    const blame = (key: string, ids: Iterable<string>): void => {
        causes.set(key, new Set([...(causes.get(key) ?? []), ...ids]));
    };
    for (const tx of journal) {
        if (!inYear(tx) || moves.neutral.has(tx.id)) continue;
        if (tx.type === 'WITHDRAW') blame(WITHDRAWAL_DOUBT, [tx.id]);
        else if (adjustmentOf(tx) === 'decrease') blame(HISTORY_DOUBT, [tx.id]);
    }
    // What is uncertain in the portfolio as it is now
    const doubts = new Map<string, Set<string>>();
    const missing = new Map<string, MissingPrice>();
    const holdings = new Map<string, number>();
    const lastPrice = new Map<string, number>();
    let totalCost = 0;
    // What earlier cessions, gifts and payments took from the acquisition price
    let capitalUsed = 0;

    const consume = (amount: number): void => {
        const used = Math.min(totalCost, Math.max(0, amount));
        totalCost -= used;
        capitalUsed += used;
    };
    const doubt = (key: string, tx: EnrichedTransaction): void => {
        doubts.set(key, (doubts.get(key) ?? new Set()).add(tx.id));
    };
    const held = (symbol: string): number => holdings.get(symbol) ?? 0;
    const move = (symbol: string, delta: number): void => {
        const left = held(symbol) + delta;
        // What the rounding of the machine leaves is not a coin
        holdings.set(symbol, left > quantityTolerance(held(symbol)) ? left : 0);
    };
    const feeRows = new Map<string, EnrichedTransaction[]>();
    for (const tx of journal) {
        const paidFor = feeOf(tx);
        if (paidFor) feeRows.set(paidFor, [...(feeRows.get(paidFor) ?? []), tx]);
    }
    /** What the fees an operation paid in another coin were worth: too small to ask for a price */
    const feesInCoins = (tx: EnrichedTransaction): number => (feeRows.get(tx.id) ?? []).reduce((sum, fee) =>
        sum + (statedValue(fee) ?? (priceAt?.(coinSymbol(fee), dayOf(fee.transactionDate)) ?? 0) * explicitQuantity(fee)), 0);
    const nothingHeld = (): boolean => [...holdings.values()].every(quantity => quantity <= QTY_EPSILON);
    const marketPrice = (symbol: string, day: string): number | undefined => {
        const price = priceAt?.(symbol, day);
        if (price !== undefined && price > 0) return price;
        missing.set(`${symbol}|${day}`, { symbol, day });
        return undefined;
    };
    /** Value of every coin held besides `symbol`, just before `tx` */
    const valueOfOthers = (symbol: string, tx: EnrichedTransaction): number => {
        let value = 0;
        for (const [other, quantity] of holdings) {
            if (other === symbol || quantity <= QTY_EPSILON) continue;
            const price = marketPrice(other, dayOf(tx.transactionDate));
            const used = price ?? lastPrice.get(other);
            if (used === undefined) doubt('portfolio_valuation_incomplete', tx);
            else if (price === undefined) doubt('portfolio_valuation_approximated', tx);
            value += quantity * (used ?? 0);
        }
        return value;
    };
    /** Cost of coins that arrive: the price paid, else what they were worth that day */
    const arrivalCost = (tx: EnrichedTransaction, quantity: number, stated: number | undefined): number => {
        if (stated !== undefined) {
            if (!isStatedCost(tx)) doubt('acquisition_cost_assumed', tx);
            return stated;
        }
        const price = marketPrice(coinSymbol(tx), dayOf(tx.transactionDate));
        doubt(price === undefined ? 'acquisition_cost_unknown' : 'acquisition_cost_assumed', tx);
        return (price ?? 0) * quantity;
    };
    /** Coins gone to somebody else, or that a statement no longer shows: their share of the acquisition price goes with them */
    const leave = (tx: EnrichedTransaction, quantity: number, unitPrice: number | undefined): void => {
        const symbol = coinSymbol(tx);
        const leaving = Math.min(quantity, held(symbol));
        const alone = [...holdings].every(([other, amount]) => other === symbol || amount <= QTY_EPSILON);
        if (alone) {
            if (held(symbol) > QTY_EPSILON) consume(totalCost * (leaving / held(symbol)));
        } else if (leaving > QTY_EPSILON && totalCost > 0) {
            const price = unitPrice ?? marketPrice(symbol, dayOf(tx.transactionDate)) ?? lastPrice.get(symbol);
            const value = valueOfOthers(symbol, tx) + held(symbol) * (price ?? 0);
            if (value > 0) consume(totalCost * ((leaving * (price ?? 0)) / value));
        }
        move(symbol, -quantity);
    };

    // Nothing after the last cession of the year changes its result
    const last = journal.reduce((found, tx, index) => (tx.type === 'SELL' && inYear(tx) ? index : found), -1);
    for (const tx of journal.slice(0, last + 1)) {
        const symbol = coinSymbol(tx);
        const quantity = resolveQuantity(tx);
        const stated = statedValue(tx);
        const fees = resolveFee(tx);
        const unitPrice = stated !== undefined && quantity > 0 ? stated / quantity : undefined;
        if (unitPrice !== undefined) lastPrice.set(symbol, unitPrice);

        if (moves.neutral.has(tx.id)) {
            // The coins changed place; what the fees took on the way is gone
            move(symbol, (moves.rewards.get(tx.id) ?? 0) - (moves.lost.get(tx.id) ?? 0));
            continue;
        }
        const adjustment = adjustmentOf(tx);
        if (adjustment) {
            doubt(HISTORY_DOUBT, tx);
            if (adjustment === 'decrease') leave(tx, quantity, unitPrice);
            else {
                fxFlags(tx).forEach(flag => doubt(flag, tx));
                const cost = getCostDelta(tx) ?? stated;
                totalCost += Math.max(0, cost ?? arrivalCost(tx, quantity, undefined));
                move(symbol, quantity);
            }
        } else if (tx.type === 'BUY' || tx.type === 'DEPOSIT') {
            if (!isFeeRefund(tx)) {
                totalCost += arrivalCost(tx, quantity, stated) + fees;
                fxFlags(tx).forEach(flag => doubt(flag, tx));
            }
            move(symbol, quantity);
        } else if (tx.type === 'INCOME') {
            move(symbol, explicitQuantity(tx));
        } else if (tx.type === 'EXPENSE') {
            move(symbol, -explicitQuantity(tx));
        } else if (tx.type === 'SWAP') {
            const unreadable = swaps.unreadable.has(tx.id);
            if (unreadable || swaps.oneSided.has(tx.id)) doubt(HISTORY_DOUBT, tx);
            if (unreadable) continue;
            const unseen = isGiven(tx) ? quantity - held(symbol) : 0;
            if (unseen > quantityTolerance(quantity)) {
                const price = unitPrice ?? marketPrice(symbol, dayOf(tx.transactionDate));
                if (price === undefined) doubt('acquisition_cost_unknown', tx);
                doubt('exchange_exceeds_holdings', tx);
                totalCost += unseen * (price ?? 0);
            }
            move(symbol, isGiven(tx) ? -quantity : quantity);
        } else if (tx.type === 'WITHDRAW') {
            doubt(WITHDRAWAL_DOUBT, tx);
            leave(tx, quantity, unitPrice);
        } else if (tx.type === 'SELL') {
            const fromNothing = nothingHeld();
            const price = unitPrice ?? marketPrice(symbol, dayOf(tx.transactionDate));
            if (unitPrice === undefined) doubt(price === undefined ? 'sale_price_missing' : 'sale_price_assumed', tx);
            if (quantity - held(symbol) > quantityTolerance(quantity)) doubt('quantity_exceeds_holdings', tx);
            fxFlags(tx).forEach(flag => doubt(flag, tx));

            const proceeds = stated ?? (price ?? 0) * quantity;
            const portfolioValue = valueOfOthers(symbol, tx) + Math.max(quantity, held(symbol)) * (price ?? 0);
            const cost = portfolioValue > 0 ? totalCost * Math.min(1, proceeds / portfolioValue) : 0;
            const costs = fees + feesInCoins(tx);
            const net = proceeds - cost - costs;
            if (inYear(tx)) {
                const missingData = [...doubts.keys()];
                for (const [key, ids] of doubts) blame(key, ids);
                for (const [key, price] of missing) missingPrices.set(key, price);
                const confidence: FiscalConfidence = price === undefined || fromNothing ? 'insufficient_data' : missingData.length > 0 ? 'estimated' : 'determined';
                events.push({
                    transactionIds: [tx.id],
                    fiscalYear,
                    eventType: net >= 0 ? 'crypto_gain' : 'crypto_loss',
                    symbol: tx.assetSymbol || symbol,
                    instrumentName: tx.instrument?.name || symbol,
                    accountId: tx.accountId,
                    wrapperType: tx.resolvedWrapperType,
                    grossAmount: proceeds,
                    acquisitionCost: cost,
                    taxableAmount: net,
                    fees: costs,
                    currency: eventCurrency(tx),
                    eventDate: tx.transactionDate,
                    confidence,
                    explanation: `Art. 150 VH bis: Cession ${proceeds.toFixed(2)} − (${totalCost.toFixed(2)} × ${proceeds.toFixed(2)} / ${portfolioValue.toFixed(2)}) = ${net.toFixed(2)}`,
                    explanationKey: 'crypto',
                    explanationParams: { cession: proceeds, totalCost, capitalUsed, portfolioValue, fees: costs, net },
                    legalReference: CGI_ARTICLES.ART_150_VH_BIS,
                    missingData: missingData.length > 0 ? missingData : undefined,
                });
            }
            consume(cost);
            move(symbol, -quantity);
        }
        // The leg of an exchange or a fee may take the last coins: only a cession or a departure empties the portfolio
        if ((tx.type === 'SELL' || tx.type === 'WITHDRAW' || adjustment === 'decrease') && nothingHeld()) {
            consume(totalCost);
            missing.clear();
            // Coins sent away are not forgotten: they may still be the household's
            for (const key of [...doubts.keys()]) if (key !== WITHDRAWAL_DOUBT) doubts.delete(key);
        }
    }
    const chronological = (ids: ReadonlySet<string>): string[] => journal.filter(tx => ids.has(tx.id)).map(tx => tx.id);
    return { events, causes: new Map([...causes].map(([key, ids]) => [key, chronological(ids)])), missingPrices: [...missingPrices.values()] };
}

/** The coins received as rewards over the year, what contracts gave back on top included. */
export function frCryptoRewards(rows: readonly EnrichedTransaction[], fiscalYear: string, priceAt?: CryptoPriceLookup): RewardReceipt[] {
    const journal = cryptoRows(rows);
    const { rewards: onTop } = readOwnMoves(journal, coinSymbol, resolveQuantity);
    return journal.flatMap(tx => {
        const quantity = tx.type === 'INCOME' ? explicitQuantity(tx) : onTop.get(tx.id) ?? 0;
        if (quantity <= 0 || !tx.transactionDate.startsWith(fiscalYear)) return [];
        const written = tx.type === 'INCOME' ? statedValue(tx) : undefined;
        const price = written === undefined ? priceAt?.(coinSymbol(tx), dayOf(tx.transactionDate)) : undefined;
        return [{ tx, quantity, value: written ?? (price !== undefined && price > 0 ? price * quantity : undefined) }];
    });
}

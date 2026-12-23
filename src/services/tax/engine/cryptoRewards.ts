/**
 * Coins received as rewards — staking, airdrops, mining, what a contract gives back on top of what was placed — as the
 * reports show them (Epic E55 — TGLA-354): a wallet can receive some every day, so one line per coin and per rule.
 */
import type { FiscalConfidence } from '../../../types/types.backend';
import { coinSymbol } from './cryptoRows';
import { round2, roundQuantity, type TaxLine } from './report';
import { dayOf, type EnrichedTransaction } from './transactions';

export interface RewardReceipt {
    tx: EnrichedTransaction;
    quantity: number;
    /** Worth on the day of the receipt, in the currency of the tax; undefined when nobody quotes the coin */
    value?: number;
    /** What is not certain about that value: keys under `tax:report.missing` */
    doubts?: readonly string[];
}

const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

/** The lines of `receipts`, in chronological order: `noteOf` gives the rule a receipt follows, `tax:report.lineNotes.<note>`. */
export function rewardLines(
    receipts: readonly RewardReceipt[],
    noteOf: (tx: EnrichedTransaction) => string,
    confidenceOf: (doubts: readonly string[]) => FiscalConfidence,
): TaxLine[] {
    const groups = new Map<string, RewardReceipt[]>();
    for (const receipt of receipts) {
        const key = `${coinSymbol(receipt.tx)}-${noteOf(receipt.tx)}`;
        const group = groups.get(key);
        if (group) group.push(receipt);
        else groups.set(key, [receipt]);
    }
    return [...groups].map(([key, group]) => {
        const { tx } = group[0];
        const symbol = coinSymbol(tx);
        const value = round2(total(group.map(receipt => receipt.value ?? 0)));
        const quantity = roundQuantity(total(group.map(receipt => receipt.quantity)));
        const missing = [...new Set(group.flatMap(receipt => [...(receipt.value === undefined ? ['reward_price_missing'] : []), ...(receipt.doubts ?? [])]))];
        return {
            id: `reward-${key}`,
            transactionIds: group.map(receipt => receipt.tx.id),
            date: dayOf(group[group.length - 1].tx.transactionDate),
            symbol,
            name: tx.instrument?.name || symbol,
            kind: 'income',
            proceeds: value,
            cost: 0,
            fees: 0,
            result: value,
            quantity,
            confidence: confidenceOf(missing),
            steps: [{ key: 'cryptoRewards', params: { receipts: group.length, quantity, symbol } }],
            missing,
            noteKey: noteOf(tx),
        };
    });
}

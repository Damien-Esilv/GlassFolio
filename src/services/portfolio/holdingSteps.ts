/**
 * What each operation did to what is held, in chronological order: a curve of the past follows these steps, whatever
 * the period it shows.
 */
import type { Transaction } from '../../types';
import { db } from '../db';
import { derived } from '../storage/derived';
import { accountRules, LedgerReplay, positionRateOf, rowSymbol } from './positionLedger';
import { readSettledJournal } from './settledJournal';

export interface HoldingStep {
    time: number;
    symbol: string;
    /** Units that came in, or went out (negative), all accounts together */
    quantity: number;
    /** Change of what they cost; absent when the operation does not say */
    cost?: number;
    /** Value of one unit in this operation, when it gives one */
    price?: number;
    currency?: string;
}

const pricedAt = (price: number): number | undefined => (price > 0 ? price : undefined);

/** The steps of the journal, replayed like the positions: the curve ends on them. */
export const readHoldingSteps = derived((): readonly HoldingStep[] => {
    const accounts = db.getAccounts();
    const accountCurrencies = new Map(accounts.map(account => [account.id, account.defaultCurrency]));
    const instruments = new Map(db.getInstruments().map(instrument => [instrument.id, instrument]));
    const journal = readSettledJournal();
    const replay = new LedgerReplay(journal, accountRules(accounts));
    return journal.flatMap(tx => {
        const step = replay.apply(tx);
        if (!step) return [];
        const instrument = instruments.get(tx.instrumentId);
        return [{
            time: Date.parse(tx.transactionDate),
            symbol: instrument?.marketIdentifier.symbol || rowSymbol(tx) || tx.assetSymbol,
            quantity: step.after.quantity - step.before.quantity,
            cost: step.after.costBasis - step.before.costBasis,
            price: pricedAt(parseFloat(tx.priceUnit || '') * positionRateOf(tx)),
            currency: instrument?.denominationCurrency || accountCurrencies.get(tx.accountId) || undefined,
        }];
    });
});

/** The steps of the operations an old backup holds, for an account without a journal. */
export function legacyHoldingSteps(transactions: readonly Transaction[]): HoldingStep[] {
    const held = new Map<string, number>();
    return transactions.map(tx => ({ tx, time: new Date(tx.date).getTime() })).sort((a, b) => a.time - b.time).map(({ tx, time }) => {
        const before = held.get(tx.symbol) ?? 0;
        const isIn = tx.type === 'Buy' || tx.type === 'Deposit';
        const isOut = tx.type === 'Sell' || tx.type === 'Withdrawal';
        const quantity = isIn ? tx.amount : isOut ? -Math.min(before, tx.amount) : 0;
        held.set(tx.symbol, before + quantity);
        return { time, symbol: tx.symbol, quantity, price: pricedAt(tx.price), currency: tx.currency || undefined };
    });
}

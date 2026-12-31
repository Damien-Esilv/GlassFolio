/**
 * What each account holds of the positions (Epic E60 — TGLA-432). A position can cover several accounts: the journal
 * says how much of it each one has. Its value and its latent result are shared by quantity: an estimate, when the
 * accounts bought at different prices.
 */
import type { Position } from '../../types';
import { VALID_FIAT_CURRENCIES, type UnifiedTransaction } from '../../types/types.backend';
import { buildLedger, QTY_EPSILON } from './positionLedger';

export interface AccountHolding {
    position: Position;
    /** Empty when nothing says which account holds it */
    accountId: string;
    /** Part of the position it holds, from 0 to 1 */
    share: number;
}

/** What each account holds of each asset, once its operations are replayed. */
const heldByAccount = (transactions: readonly UnifiedTransaction[]): { accountId: string; instrumentId: string; symbol: string; quantity: number }[] =>
    [...buildLedger(transactions).values()].filter(({ state }) => state.quantity > QTY_EPSILON)
        .map(({ state, lastTx }) => ({ accountId: lastTx.accountId, instrumentId: lastTx.instrumentId, symbol: (lastTx.assetSymbol ?? '').toUpperCase(), quantity: state.quantity }));

export function accountHoldings(positions: readonly Position[], transactions: readonly UnifiedTransaction[]): AccountHolding[] {
    // Nearly every position names its account: the journal is replayed only for one that does not
    const held = positions.every(({ accountId }) => accountId) ? [] : heldByAccount(transactions);
    return positions.flatMap(position => {
        if (position.accountId) return [{ position, accountId: position.accountId, share: 1 }];
        const parts = held.filter(item => (position.instrumentId ? item.instrumentId === position.instrumentId : item.symbol === position.symbol.toUpperCase()));
        const total = parts.reduce((sum, { quantity }) => sum + quantity, 0);
        return total > 0 ? parts.map(({ accountId, quantity }) => ({ position, accountId, share: quantity / total })) : [{ position, accountId: '', share: 1 }];
    });
}

export interface MoneyPaidIn {
    accountId: string;
    /** YYYY-MM-DD */
    day: string;
    amount: number;
    currency: string;
}

const FIAT: ReadonlySet<string> = new Set(VALID_FIAT_CURRENCIES);

/** Money transferred to each account, in its own currency. */
export const moneyPaidIn = (transactions: readonly UnifiedTransaction[]): MoneyPaidIn[] =>
    transactions.flatMap(({ type, isSynthetic, accountId, transactionDate, assetSymbol, amountPrimary }) => {
        const currency = (assetSymbol ?? '').toUpperCase();
        return type === 'DEPOSIT' && !isSynthetic && FIAT.has(currency) ? [{ accountId, day: transactionDate.slice(0, 10), amount: Math.abs(Number(amountPrimary) || 0), currency }] : [];
    });

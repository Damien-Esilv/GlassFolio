/** Which account holds what (Epic E60 — TGLA-432): the tax advice and the estate both start from it. */
import { describe, expect, it } from 'vitest';
import { accountHoldings, moneyPaidIn } from '../../../../src/services/portfolio/accountHoldings';
import type { Position } from '../../../../src/types';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const position = (over: Partial<Position>): Position => ({ id: 'p', symbol: 'CW8', quantity: 1, marketValue: 100, currency: 'EUR', type: 'ETF', ...over } as Position);
const bought = (accountId: string, quantity: string, over: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
    ({ id: `${accountId}-${quantity}`, accountId, instrumentId: 'cw8', assetSymbol: 'CW8', type: 'BUY', quantity, amountPrimary: '100', transactionDate: '2025-01-10T00:00:00.000Z', ...over } as UnifiedTransaction);
const parts = (positions: Position[], journal: UnifiedTransaction[] = []): Array<[string, number]> => accountHoldings(positions, journal).map(({ accountId, share }) => [accountId, share]);

describe('accountHoldings', () => {
    it('keeps the account a position names', () => {
        expect(parts([position({ accountId: 'pea', instrumentId: 'cw8' })], [bought('cto', '5')])).toEqual([['pea', 1]]);
    });

    it('shares a position held in several accounts by quantity', () => {
        const journal = [bought('pea', '3'), bought('cto', '1'), bought('old', '2'), bought('old', '2', { id: 'sold', type: 'SELL', transactionDate: '2025-02-10T00:00:00.000Z' })];
        expect(parts([position({ instrumentId: 'cw8' })], journal)).toEqual([['pea', 0.75], ['cto', 0.25]]);
        // Older positions only know the symbol
        expect(parts([position({ symbol: 'cw8' })], journal)).toEqual([['pea', 0.75], ['cto', 0.25]]);
    });

    it('does not replay the journal when every position names its account', () => {
        const journal = new Proxy([bought('cto', '5')], { get: () => { throw new Error('read'); } });
        expect(parts([position({ accountId: 'pea' })], journal)).toEqual([['pea', 1]]);
    });

    it('says when no account is known', () => {
        expect(parts([position({ instrumentId: 'other' })])).toEqual([['', 1]]);
    });
});

describe('moneyPaidIn', () => {
    it('is what was transferred to an account, in money', () => {
        const paid = (over: Partial<UnifiedTransaction>): UnifiedTransaction => bought('cto', '1', { type: 'DEPOSIT', assetSymbol: 'eur', amountPrimary: '-250.5', ...over });
        expect(moneyPaidIn([paid({}), paid({ isSynthetic: true }), paid({ type: 'WITHDRAW' }), paid({ assetSymbol: 'BTC' })])).toEqual([{ accountId: 'cto', day: '2025-01-10', amount: 250.5, currency: 'EUR' }]);
    });
});

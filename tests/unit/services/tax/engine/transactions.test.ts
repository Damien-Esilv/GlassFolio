/**
 * What the rules of every country are given (TGLA-354): amounts in the currency of the tax, at the rate of the day.
 */
import { describe, expect, it } from 'vitest';
import type { Account, UnifiedTransaction } from '../../../../../src/types/types.backend';
import { convertToCurrency, type EnrichedTransaction } from '../../../../../src/services/tax/engine/transactions';

const row = (fields: Partial<UnifiedTransaction>, currency = 'USD'): EnrichedTransaction => ({
    id: 't', ownerId: 'u', accountId: 'acc', instrumentId: 'i', batchId: 'b', rowHash: '', sourceOrigin: 'API', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: '2025-03-04T10:00:00Z', type: 'BUY', rawType: '', rawLabel: '', amountPrimary: '0', assetSymbol: 'BTC',
    createdAt: '', updatedAt: '', version: 1, account: { id: 'acc', defaultCurrency: currency } as Account, ...fields,
} as EnrichedTransaction);
const half = () => ({ rate: 0.5, estimated: false });

describe('convertToCurrency', () => {
    it('converts the cost a balance statement gives, like any other amount', () => {
        const [number, text] = convertToCurrency([
            row({ type: 'SNAPSHOT_ADJUSTMENT', quantity: '2', amountPrimary: '-1000', metadata: { reconciliationType: 'increase', costDelta: 1000 } }),
            row({ type: 'SNAPSHOT_ADJUSTMENT', quantity: '2', amountPrimary: '-1000', metadata: { reconciliationType: 'increase', costDelta: '1000' } }),
        ], 'EUR', half);
        expect(number).toMatchObject({ amountPrimary: '-500', metadata: { reconciliationType: 'increase', costDelta: 500 }, fxStatus: 'converted' });
        expect(text.metadata?.costDelta).toBe('500');
    });

    it('asks for no rate when a row carries no amount: a blockchain gives quantities only', () => {
        const asked: string[] = [];
        const [received, bought] = convertToCurrency([
            row({ type: 'DEPOSIT', quantity: '1', amountPrimary: '0', metadata: { chain: 'bitcoin', txHash: 'aa' } }),
            row({ type: 'BUY', quantity: '1', amountPrimary: '0', priceUnit: '30000' }),
        ], 'EUR', currency => { asked.push(currency); return undefined; });
        expect(received.fxStatus).toBe('converted');
        expect(bought.fxStatus).toBe('missing');
        expect(asked).toEqual(['USD']);
    });
});

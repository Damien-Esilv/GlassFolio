/**
 * What the rules of every country are given (TGLA-354): the journal with its accounts and assets, amounts in the currency
 * of the tax, at the rate of the day.
 */
import { describe, expect, it } from 'vitest';
import type { Account, Institute, Instrument, UnifiedTransaction } from '../../../../../src/types/types.backend';
import { taxInput, type RateLookup } from '../../../../../src/services/tax/engine/transactions';

const row = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
    id: 't', ownerId: 'u', accountId: 'acc', instrumentId: 'i', batchId: 'b', rowHash: '', sourceOrigin: 'API', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: '2025-03-04T10:00:00Z', type: 'BUY', rawType: '', rawLabel: '', amountPrimary: '0', assetSymbol: 'BTC',
    createdAt: '', updatedAt: '', version: 1, ...fields,
} as UnifiedTransaction);
const account = (id: string, fields: Partial<Account> = {}): Account => ({ id, defaultCurrency: 'USD', ...fields } as Account);
const rowsOf = (transactions: UnifiedTransaction[], rateLookup?: RateLookup) => taxInput({ transactions, accounts: [account('acc')], institutes: [], instruments: [] }, 'EUR', rateLookup).rows;
const half: RateLookup = () => ({ rate: 0.5, estimated: false });

describe('taxInput', () => {
    it('gives each operation with its account, its institution and its asset', () => {
        const institute = { id: 'bank', name: 'Bank' } as Institute;
        const instrument = { id: 'i', type: 'crypto', denominationCurrency: 'EUR', marketIdentifier: { symbol: 'BTC' } } as Instrument;
        const accounts = [account('acc', { instituteId: 'bank', wrapperType: 'PEA', defaultCurrency: 'EUR' })];
        const transactions = [row({ amountPrimary: '10' }), row({ id: 'orphan', accountId: 'gone', instrumentId: 'gone' })];
        const input = taxInput({ transactions, accounts, institutes: [institute], instruments: [instrument] }, 'eur');
        expect(input.rows).toEqual([
            { ...transactions[0], account: accounts[0], institute, instrument, resolvedWrapperType: 'PEA', fxStatus: 'eur' },
            { ...transactions[1], account: undefined, institute: undefined, instrument: undefined, resolvedWrapperType: undefined, fxStatus: 'eur' },
        ]);
        expect(input.transactions).toBe(transactions);
        expect(transactions[0]).not.toHaveProperty('fxStatus');
    });

    it('converts the cost a balance statement gives, like any other amount', () => {
        const [number, text] = rowsOf([
            row({ type: 'SNAPSHOT_ADJUSTMENT', quantity: '2', amountPrimary: '-1000', metadata: { reconciliationType: 'increase', costDelta: 1000 } }),
            row({ type: 'SNAPSHOT_ADJUSTMENT', quantity: '2', amountPrimary: '-1000', metadata: { reconciliationType: 'increase', costDelta: '1000' } }),
        ], half);
        expect(number).toMatchObject({ amountPrimary: '-500', metadata: { reconciliationType: 'increase', costDelta: 500 }, fxStatus: 'converted' });
        expect(text.metadata?.costDelta).toBe('500');
    });

    it('asks for no rate when a row carries no amount: a blockchain gives quantities only', () => {
        const asked: string[] = [];
        const [received, bought] = rowsOf([
            row({ type: 'DEPOSIT', quantity: '1', amountPrimary: '0', metadata: { chain: 'bitcoin', txHash: 'aa' } }),
            row({ type: 'BUY', quantity: '1', amountPrimary: '0', priceUnit: '30000' }),
        ], currency => { asked.push(currency); return undefined; });
        expect(received.fxStatus).toBe('converted');
        expect(bought.fxStatus).toBe('missing');
        expect(asked).toEqual(['USD']);
    });
});

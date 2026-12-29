/**
 * How a journal row reads on the Transactions page (TGLA-359): an exchange has a side given and a side
 * received, a fee is not a purchase, and a price nobody knows is not a price of zero.
 */
import { describe, it, expect } from 'vitest';
import { convertToLegacyTransaction } from '../../../src/services/transformers';
import type { Account, Institute, Instrument, UnifiedTransaction } from '../../../src/types';

const ACCOUNT = { id: 'acc-1', instituteId: 'inst-1', name: 'Wallet', type: 'crypto_spot', defaultCurrency: 'EUR' } as Account;
const INSTITUTE = { id: 'inst-1', name: 'Ledger' } as Institute;
const ETHER = { id: 'instr-eth', name: 'Ethereum', type: 'crypto', denominationCurrency: 'EUR', marketIdentifier: { symbol: 'ETH' } } as unknown as Instrument;

const read = (row: Partial<UnifiedTransaction>) => convertToLegacyTransaction(
    {
        id: 'tx-1', ownerId: 'u', accountId: ACCOUNT.id, batchId: 'b', rowHash: '', instrumentId: ETHER.id, assetSymbol: 'ETH',
        transactionDate: '2026-03-02T10:15:00.000Z', type: 'BUY', amountPrimary: '0', ...row,
    } as UnifiedTransaction,
    [ACCOUNT],
    [INSTITUTE],
    [ETHER]
);

describe('a journal row as the Transactions page shows it', () => {
    it('shows the coin given in an exchange as a sale, the coin received as a purchase', () => {
        expect(read({ type: 'SWAP', quantity: '-1.5' })).toMatchObject({ type: 'Sell', amount: 1.5 });
        expect(read({ type: 'SWAP', quantity: '1.5' })).toMatchObject({ type: 'Buy', amount: 1.5 });
    });

    it.each([
        ['INCOME', 'Income'],
        ['EXPENSE', 'Fee'],
        ['TRANSFER', 'Transfer'],
        ['ADJUSTMENT', 'Adjustment'],
        ['BALANCE_ADJUSTMENT', 'Adjustment'],
        ['SNAPSHOT_ADJUSTMENT', 'Adjustment'],
        ['DEPOSIT', 'Deposit'],
        ['WITHDRAW', 'Withdrawal'],
    ] as const)('names %s for what it is', (type, shown) => {
        expect(read({ type, quantity: '1' }).type).toBe(shown);
    });

    it('says that a price is unknown when the row gives a quantity and no value', () => {
        expect(read({ type: 'DEPOSIT', quantity: '2' }).unpriced).toBe(true);
    });

    it('keeps a price of zero that was stated: free shares are free', () => {
        expect(read({ type: 'BUY', quantity: '2', priceUnit: '0' }).unpriced).toBeUndefined();
    });

    it('works a price out of the amount when the row has no unit price', () => {
        expect(read({ type: 'DEPOSIT', quantity: '2', amountPrimary: '3000' })).toMatchObject({ price: 1500, total: 3000 });
        expect(read({ type: 'DEPOSIT', quantity: '2', amountPrimary: '3000' }).unpriced).toBeUndefined();
    });

    it('works a total out of the unit price when the row has no amount', () => {
        expect(read({ type: 'DEPOSIT', quantity: '2', priceUnit: '1500' })).toMatchObject({ price: 1500, total: 3000 });
    });
});

/** Compact records of the rows read on a blockchain (TGLA-359): small, and read back exactly as they were written. */
import { describe, expect, it } from 'vitest';
import { packChainRows, unpackChainRows } from '../../../../src/services/storage/chainRecords';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const hash = (index: number): string => `0x${index.toString(16).padStart(64, 'a')}`;
const row = (index: number, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id: `utx-chain-1766400000000-${String(index).padStart(8, '0')}`, ownerId: 'user-1766400000000', accountId: 'acc-1766400000000-1a2b', instrumentId: 'instr-1766400000000-1a2b3c4d',
    batchId: 'batch-wallet-1766400000000-1a2b3c4d', externalId: `ethereum:${hash(index)}:USDC:in`, rowHash: '',
    sourceOrigin: 'API', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: '2025-02-10T08:00:00.000Z', type: 'SWAP', rawType: 'swap', rawLabel: 'execute',
    amountPrimary: '0', assetSymbol: 'USDC', quantity: '1234.567891',
    metadata: { chain: 'ethereum', txHash: hash(index), swapId: `ethereum:${hash(index)}`, assumedUnitCost: 0.92345678 },
    createdAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z', version: 1,
    ...fields,
});

describe('records of the rows read on a blockchain', () => {
    it('gives back every row as it was', () => {
        const rows = [
            row(1),
            row(2, { type: 'DEPOSIT', subType: 'TRANSFER_IN', rawType: 'received', metadata: { chain: 'ethereum', txHash: hash(2) } }),
            // An exchange that goes on elsewhere, coins placed, a growth without a transaction, a row the user edited
            row(3, { metadata: { chain: 'ethereum', txHash: hash(3), swapId: 'thorchain:ABCDEF' } }),
            row(4, { type: 'WITHDRAW', metadata: { chain: 'ethereum', txHash: hash(4), placement: true } }),
            row(5, { externalId: 'growth:STETH:2026-02', type: 'INCOME', subType: 'STAKING_REWARD', metadata: { chain: 'ethereum', estimated: true } }),
            row(6, { version: 3, updatedAt: '2026-12-23T00:00:00.000Z', amountPrimary: '-1200.50', priceUnit: '0.97', feeAmount: '1', feeAsset: 'EUR', label: 'Rent', isFiscal: false }),
            row(7, { externalId: undefined }),
            // Its id says another transaction than its metadata does: both are kept
            row(8, { externalId: `ethereum:${hash(9)}:USDC:in` }),
        ];
        expect(unpackChainRows(packChainRows(rows))).toEqual(rows);
    });

    it('takes less than half the room of the rows written out', () => {
        const rows = Array.from({ length: 500 }, (_, index) => row(index));
        expect(packChainRows(rows).length).toBeLessThan(JSON.stringify(rows).length * 0.45);
    });

    it('reads an unreadable or missing record as empty', () => {
        for (const raw of [null, '', '{', '[]', 'null', '{"rows":3}']) expect(unpackChainRows(raw)).toEqual([]);
    });
});

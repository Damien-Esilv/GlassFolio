/**
 * Rewards in coins as the reports list them (Epic E55 — TGLA-354): one line per coin and per rule, however many days
 * they were received on.
 */
import { describe, expect, it } from 'vitest';
import type { FiscalConfidence } from '../../../../../src/types/types.backend';
import { rewardLines } from '../../../../../src/services/tax/engine/cryptoRewards';
import type { EnrichedTransaction } from '../../../../../src/services/tax/engine/transactions';

const receipt = (id: string, symbol: string, date: string, subType: string): EnrichedTransaction => ({
    id, transactionDate: `${date}T08:00:00Z`, type: 'INCOME', subType, assetSymbol: symbol, instrument: { id: symbol, name: `${symbol} coin`, type: 'crypto', marketIdentifier: { symbol } },
} as EnrichedTransaction);
const noteOf = (tx: EnrichedTransaction): string => (tx.subType === 'MINING_REWARD' ? 'mining' : 'staking');
const confidenceOf = (doubts: readonly string[]): FiscalConfidence => (doubts.length > 0 ? 'estimated' : 'determined');

describe('rewardLines', () => {
    it('gathers the receipts of a coin that follow the same rule, dated of the last one', () => {
        const lines = rewardLines([
            { tx: receipt('a', 'SOL', '2025-02-01', 'STAKING_REWARD'), quantity: 0.1, value: 10.004 }, { tx: receipt('b', 'BTC', '2025-02-02', 'MINING_REWARD'), quantity: 0.01, value: 500 },
            { tx: receipt('c', 'SOL', '2025-03-01', 'STAKING_REWARD'), quantity: 0.2, value: 20.004 }, { tx: receipt('d', 'SOL', '2025-04-01', 'MINING_REWARD'), quantity: 1, value: 1 },
        ], noteOf, confidenceOf);
        expect(lines).toEqual([
            // Added up, then rounded: neither 0.30000000000000004 coins nor two roundings of a cent
            expect.objectContaining({
                symbol: 'SOL', name: 'SOL coin', date: '2025-03-01', transactionIds: ['a', 'c'], kind: 'income', quantity: 0.3, proceeds: 30.01, result: 30.01, cost: 0, fees: 0,
                confidence: 'determined', missing: [], noteKey: 'staking', steps: [{ key: 'cryptoRewards', params: { receipts: 2, quantity: 0.3, symbol: 'SOL' } }],
            }),
            expect.objectContaining({ symbol: 'BTC', noteKey: 'mining' }), expect.objectContaining({ symbol: 'SOL', noteKey: 'mining' }),
        ]);
        expect(new Set(lines.map(line => line.id)).size).toBe(3);
    });

    it('says once that a receipt has no price, with what else is not certain', () => {
        const [line] = rewardLines([
            { tx: receipt('a', 'SOL', '2025-02-01', 'STAKING_REWARD'), quantity: 1 }, { tx: receipt('b', 'SOL', '2025-02-02', 'STAKING_REWARD'), quantity: 1 },
            { tx: receipt('c', 'SOL', '2025-02-03', 'STAKING_REWARD'), quantity: 1, value: 100, doubts: ['fx_rate_estimated'] },
        ], noteOf, confidenceOf);
        expect(line).toMatchObject({ quantity: 3, result: 100, confidence: 'estimated', missing: ['reward_price_missing', 'fx_rate_estimated'] });
    });
});

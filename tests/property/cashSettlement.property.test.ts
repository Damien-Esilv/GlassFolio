import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { withCashSettlements, type CashContext } from '../../src/services/portfolio/cashSettlement';
import { buildLedger, buildRealizedEvents } from '../../src/services/portfolio/positionLedger';
import type { UnifiedTransaction } from '../../src/types/types.backend';

const NUM_RUNS = Number(process.env.FAST_CHECK_RUNS || 200);
const ACCOUNT = 'acc-prop';
const CASH = `${ACCOUNT}:i-eur`;

const context: CashContext = {
  accounts: [{ id: ACCOUNT, type: 'investment', defaultCurrency: 'EUR' }],
  batches: [],
  instruments: [{ id: 'i-eur', type: 'cash' }, { id: 'i-cw8', type: 'etf' }],
};

interface Operation { type: 'DEPOSIT' | 'WITHDRAW' | 'BUY' | 'SELL' | 'INCOME' | 'EXPENSE'; cents: number; quantity: number; fee: number; day: number }

const operation: fc.Arbitrary<Operation> = fc.record({
  type: fc.constantFrom<Operation['type']>('DEPOSIT', 'WITHDRAW', 'BUY', 'SELL', 'INCOME', 'EXPENSE'),
  cents: fc.integer({ min: 1, max: 500_000 }),
  quantity: fc.integer({ min: 1, max: 50 }),
  fee: fc.integer({ min: 0, max: 500 }),
  day: fc.integer({ min: 0, max: 700 }),
});

const toRow = ({ type, cents, quantity, fee, day }: Operation, index: number): UnifiedTransaction => {
  const date = new Date(Date.UTC(2024, 0, 1 + day, 9)).toISOString();
  const isMoney = type === 'DEPOSIT' || type === 'WITHDRAW';
  const isTrade = type === 'BUY' || type === 'SELL';
  const price = cents / 100;
  return {
    id: `tx-${index}`, ownerId: 'u', accountId: ACCOUNT, batchId: 'file', rowHash: `h${index}`, instrumentId: isMoney ? 'i-eur' : 'i-cw8', assetSymbol: isMoney ? 'EUR' : 'CW8',
    sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true, sourceMode: 'history', transactionDate: date, createdAt: date, updatedAt: date, version: 1, type, rawType: type, rawLabel: '',
    amountPrimary: (isTrade ? price * quantity : price).toFixed(2),
    ...(isTrade ? { quantity: String(quantity), priceUnit: price.toFixed(2), feeAmount: (fee / 100).toFixed(2) } : {}),
    ...(isMoney ? { quantity: price.toFixed(2), priceUnit: '1' } : {}),
  } as UnifiedTransaction;
};

/** What an operation does to the money, in cents. */
const moved = ({ type, cents, quantity, fee }: Operation): number => {
  if (type === 'BUY') return -(cents * quantity + fee);
  if (type === 'SELL') return cents * quantity - fee;
  return type === 'DEPOSIT' || type === 'INCOME' ? cents : -cents;
};

describe('money moved by the operations: invariants (TGLA-375)', () => {
  it('never changes a position, its cost or a realized gain, and never goes below zero', async () => {
    await fc.assert(fc.property(fc.array(operation, { minLength: 1, maxLength: 40 }), operations => {
      const rows = operations.map(toRow);
      const settled = withCashSettlements(rows, context);
      const before = buildLedger(rows);
      const after = buildLedger(settled);
      expect(after.get(`${ACCOUNT}:i-cw8`)?.state).toEqual(before.get(`${ACCOUNT}:i-cw8`)?.state);
      expect(buildRealizedEvents(settled)).toEqual(buildRealizedEvents(rows));
      const cash = after.get(CASH)?.state;
      if (cash) {
        expect(cash.quantity).toBeGreaterThanOrEqual(0);
        expect(cash.costBasis).toBeCloseTo(cash.quantity, 4);
      }
      if (!operations.some(item => item.type === 'DEPOSIT')) expect(settled).toBe(rows);
    }), { numRuns: NUM_RUNS });
  });

  it('adds up to the cent when enough was paid in first', async () => {
    await fc.assert(fc.property(fc.array(operation, { minLength: 1, maxLength: 40 }), operations => {
      const all: Operation[] = [{ type: 'DEPOSIT', cents: 2_000_000_000, quantity: 1, fee: 0, day: 0 }, ...operations.map(item => ({ ...item, day: item.day + 1 }))];
      const state = buildLedger(withCashSettlements(all.map(toRow), context)).get(CASH)?.state;
      expect(state?.quantity).toBeCloseTo(all.reduce((sum, item) => sum + moved(item), 0) / 100, 4);
    }), { numRuns: NUM_RUNS });
  });
});

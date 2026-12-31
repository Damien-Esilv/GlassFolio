/**
 * Tests — positionLedger (E28 — TGLA-102)
 * Hand-computed scenarios for weighted average cost (PRU) and FIFO.
 */

import { describe, it, expect } from 'vitest';
import {
  applyTransaction,
  buildLedger,
  buildRealizedEvents,
  emptyLedgerState,
  quantityDelta,
  resolveFee,
  resolveQuantity,
  sortChronologically,
  LedgerState,
} from '../../../../src/services/portfolio/positionLedger';
import type { UnifiedTransaction, CostBasisMethod } from '../../../../src/types/types.backend';

let seq = 0;
const tx = (partial: Partial<UnifiedTransaction>): UnifiedTransaction => {
  seq++;
  return {
    id: `tx-${seq}`,
    ownerId: 'u1',
    batchId: 'b1',
    accountId: 'acc-1',
    instrumentId: 'inst-1',
    rowHash: `h${seq}`,
    sourceOrigin: 'FILE',
    isSynthetic: false,
    isFiscal: true,
    sourceMode: 'history',
    transactionDate: `2024-01-${String(seq % 28 + 1).padStart(2, '0')}T00:00:00.000Z`,
    type: 'BUY',
    rawType: 'Buy',
    rawLabel: '',
    amountPrimary: '0',
    assetSymbol: 'AAPL',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    version: 1,
    ...partial,
  } as UnifiedTransaction;
};

const replay = (txs: UnifiedTransaction[], method: CostBasisMethod = 'WAC'): LedgerState =>
  txs.reduce((state, t) => applyTransaction(state, t, method), emptyLedgerState());

describe('resolveQuantity', () => {
  it('prefers explicit quantity, then amount / price, then amount', () => {
    expect(resolveQuantity({ quantity: '5', amountPrimary: '927.5', priceUnit: '185.5' })).toBe(5);
    expect(resolveQuantity({ quantity: undefined, amountPrimary: '927.5', priceUnit: '185.5' })).toBe(5);
    expect(resolveQuantity({ quantity: undefined, amountPrimary: '-0.025', priceUnit: undefined })).toBe(0.025);
  });
});

describe('rounding of very large quantities', () => {
  it('leaves nothing of a position sold whole', () => {
    // Billions of a token: the last decimals are lost when the quantities are added
    for (const method of ['WAC', 'FIFO'] as const) {
      const state = replay([
        tx({ type: 'BUY', quantity: '5000000000.1', amountPrimary: '-100' }),
        tx({ type: 'BUY', quantity: '0.7', amountPrimary: '-0.5' }),
        tx({ type: 'BUY', quantity: '0.1', amountPrimary: '-0.5' }),
        tx({ type: 'SELL', quantity: '5000000000.9', amountPrimary: '150' }),
      ], method);
      expect(state).toMatchObject({ quantity: 0, costBasis: 0, lots: [] });
      expect(state.realizedPL).toBeCloseTo(49, 6);
    }
  });

  it('keeps the smallest part of a small position', () => {
    expect(replay([tx({ type: 'BUY', quantity: '1', amountPrimary: '-100' }), tx({ type: 'SELL', quantity: '0.99999999', amountPrimary: '100' })]).quantity).toBeCloseTo(1e-8, 12);
  });
});

describe('weighted average cost (PRU)', () => {
  it('buy, buy, partial sell: PRU unchanged by the sale, realized P&L correct', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
      tx({ type: 'BUY', quantity: '10', priceUnit: '200', amountPrimary: '2000' }),
      tx({ type: 'SELL', quantity: '5', priceUnit: '250', amountPrimary: '1250' }),
    ]);
    expect(state.quantity).toBe(15);
    expect(state.costBasis).toBeCloseTo(2250); // PRU 150 × 15
    expect(state.costBasis / state.quantity).toBeCloseTo(150);
    expect(state.realizedPL).toBeCloseTo(500); // 1250 − 5 × 150
  });

  it('adds buy fees to the cost basis and deducts sell fees from realized P&L', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '10', priceUnit: '100', amountPrimary: '1000', feeAmount: '10' }),
      tx({ type: 'SELL', quantity: '10', priceUnit: '120', amountPrimary: '1200', feeAmount: '5' }),
    ]);
    expect(state.quantity).toBe(0);
    expect(state.costBasis).toBe(0);
    expect(state.realizedPL).toBeCloseTo(1200 - 1010 - 5);
  });

  it('uses qty × price rather than a fee-inclusive total column', () => {
    // Bitget: Total_USDT 702.70 already contains the 0.702 fee
    const state = replay([tx({ type: 'BUY', quantity: '0.012', priceUnit: '58500', amountPrimary: '702.70', feeAmount: '0.702' })]);
    expect(state.costBasis).toBeCloseTo(702 + 0.702);
  });

  it('ignores a fee paid in the traded asset itself', () => {
    const state = replay([tx({ type: 'BUY', quantity: '1', priceUnit: '100', amountPrimary: '100', feeAmount: '0.001', feeAsset: 'BTC', assetSymbol: 'BTC' })]);
    expect(state.costBasis).toBe(100);
  });

  it('resets cost after a full exit, then a re-entry starts fresh', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '10', priceUnit: '100' }),
      tx({ type: 'SELL', quantity: '10', priceUnit: '150' }),
      tx({ type: 'BUY', quantity: '2', priceUnit: '300' }),
    ]);
    expect(state.quantity).toBe(2);
    expect(state.costBasis / state.quantity).toBeCloseTo(300);
  });

  it('clamps an oversell to the held quantity', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '1', priceUnit: '100' }),
      tx({ type: 'SELL', quantity: '3', priceUnit: '100' }),
    ]);
    expect(state.quantity).toBe(0);
  });
});

describe('FIFO', () => {
  it('consumes the oldest lots first', () => {
    const txs = [
      tx({ type: 'BUY', quantity: '10', priceUnit: '100' }),
      tx({ type: 'BUY', quantity: '10', priceUnit: '200' }),
      tx({ type: 'SELL', quantity: '15', priceUnit: '250' }),
    ];
    const fifo = replay(txs, 'FIFO');
    expect(fifo.quantity).toBe(5);
    expect(fifo.costBasis).toBeCloseTo(1000); // 5 left from the 200 lot
    expect(fifo.realizedPL).toBeCloseTo(3750 - (1000 + 1000));

    const wac = replay(txs, 'WAC');
    expect(wac.costBasis).toBeCloseTo(750); // 5 × 150
  });

  it('matches WAC when there are no sales', () => {
    const txs = [tx({ type: 'BUY', quantity: '3', priceUnit: '10' }), tx({ type: 'BUY', quantity: '1', priceUnit: '30' })];
    expect(replay(txs, 'FIFO').costBasis).toBeCloseTo(replay(txs, 'WAC').costBasis);
  });
});

describe('snapshot adjustments', () => {
  it('a decrease adjustment reduces the position (regression: used to increase it)', () => {
    const decrease = tx({
      type: 'BALANCE_ADJUSTMENT', quantity: '4', priceUnit: '100', amountPrimary: '400', sourceMode: 'snapshot',
      metadata: { reconciliationType: 'decrease', costDelta: -400 },
    });
    expect(quantityDelta(decrease)).toBe(-4);
    const state = replay([tx({ type: 'BUY', quantity: '10', priceUnit: '100' }), decrease]);
    expect(state.quantity).toBe(6);
    expect(state.costBasis).toBeCloseTo(600);
  });

  it('a cost-only adjustment changes the PRU without touching the quantity', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '10', priceUnit: '100' }),
      tx({ type: 'BALANCE_ADJUSTMENT', quantity: '0', amountPrimary: '50', metadata: { reconciliationType: 'none', costDelta: -50 } }),
    ]);
    expect(state.quantity).toBe(10);
    expect(state.costBasis / state.quantity).toBeCloseTo(95);
  });

  it('keeps legacy increase adjustments (no metadata) working', () => {
    const state = replay([tx({ type: 'SNAPSHOT_ADJUSTMENT', quantity: '3', priceUnit: '50', amountPrimary: '-150' })]);
    expect(state.quantity).toBe(3);
    expect(state.costBasis).toBe(150);
  });

  it('treats cash balance statements as absolute balances (legacy and new format)', () => {
    const state = replay([
      tx({ type: 'BALANCE_ADJUSTMENT', rawType: 'Manual Cash Statement', quantity: '1', priceUnit: '1000', amountPrimary: '1000' }),
      tx({ type: 'BALANCE_ADJUSTMENT', rawType: 'CSV Cash Statement', quantity: '1', priceUnit: '1200', amountPrimary: '1200' }),
    ]);
    expect(state.quantity).toBe(1200);
    const next = applyTransaction(state, tx({ type: 'BALANCE_ADJUSTMENT', rawType: 'Cash Balance', amountPrimary: '800', metadata: { balanceStatement: true } }));
    expect(next.quantity).toBe(800);
  });
});

describe('buildLedger', () => {
  it('replays in chronological order regardless of input order and groups by account', () => {
    const sell = tx({ type: 'SELL', quantity: '5', priceUnit: '120', transactionDate: '2024-03-01T00:00:00.000Z' });
    const buy = tx({ type: 'BUY', quantity: '10', priceUnit: '100', transactionDate: '2024-01-01T00:00:00.000Z' });
    const other = tx({ type: 'BUY', quantity: '1', priceUnit: '10', accountId: 'acc-2' });
    const ledger = buildLedger([sell, buy, other]);
    expect(ledger.get('acc-1:inst-1')?.state.quantity).toBe(5);
    expect(ledger.get('acc-2:inst-1')?.state.quantity).toBe(1);
  });
});

describe('lots of a position', () => {
  const held = (): LedgerState => replay([
    tx({ type: 'BUY', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
    tx({ type: 'BUY', quantity: '5', priceUnit: '120', amountPrimary: '600' }),
  ]);

  it('are kept as they are by a purchase: a long history is not copied at each row', () => {
    const before = held();
    const after = applyTransaction(before, tx({ type: 'BUY', quantity: '1', priceUnit: '130', amountPrimary: '130' }));
    expect(after.lots).toHaveLength(3);
    expect(after.lots[0]).toBe(before.lots[0]);
    expect(after.lots[1]).toBe(before.lots[1]);
  });

  it.each<[string, Partial<UnifiedTransaction>]>([
    ['a sale', { type: 'SELL', quantity: '12', priceUnit: '150', amountPrimary: '1800' }],
    ['a split', { type: 'BALANCE_ADJUSTMENT', subType: 'SPLIT', quantity: '15', amountPrimary: '0' }],
    ['a cost written by a snapshot', { type: 'SNAPSHOT_ADJUSTMENT', quantity: '0', amountPrimary: '0', metadata: { reconciliationType: 'none', costDelta: -400 } }],
  ])('of an earlier state are not changed by %s', (_, change) => {
    for (const method of ['WAC', 'FIFO'] as const) {
      const before = held();
      const asItWas = structuredClone(before);
      const after = applyTransaction(before, tx(change), method);
      expect(after.lots).not.toEqual(asItWas.lots);
      expect(before).toEqual(asItWas);
    }
  });
});

describe('WAC and FIFO on the same lots', () => {
  const lots = () => [
    tx({ type: 'BUY', quantity: '10', priceUnit: '100', amountPrimary: '1000', transactionDate: '2024-01-01T00:00:00.000Z' }),
    tx({ type: 'BUY', quantity: '10', priceUnit: '200', amountPrimary: '2000', transactionDate: '2024-02-01T00:00:00.000Z' }),
    tx({ type: 'SELL', quantity: '10', priceUnit: '250', amountPrimary: '2500', transactionDate: '2024-03-01T00:00:00.000Z' }),
  ];

  it('keeps the same quantity but a different PRU and realized gain', () => {
    const wac = replay(lots(), 'WAC');
    const fifo = replay(lots(), 'FIFO');

    expect(wac.quantity).toBe(10);
    expect(fifo.quantity).toBe(10);
    expect(wac.costBasis / wac.quantity).toBeCloseTo(150);
    expect(fifo.costBasis / fifo.quantity).toBeCloseTo(200);
    expect(wac.realizedPL).toBeCloseTo(1000);
    expect(fifo.realizedPL).toBeCloseTo(1500);
  });
});

describe('ledger hardening', () => {
  it('never lets the cost basis go negative on a cost-only adjustment', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '1', priceUnit: '100', amountPrimary: '100' }),
      tx({ type: 'SNAPSHOT_ADJUSTMENT', quantity: '0', amountPrimary: '150', metadata: { reconciliationType: 'none', costDelta: -150 } }),
    ]);
    expect(state.quantity).toBe(1);
    expect(state.costBasis).toBe(0);
    expect(state.lots.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0)).toBeGreaterThanOrEqual(0);
  });

  it('charges only the part of a sell fee that matches the quantity actually sold', () => {
    const state = replay([
      tx({ type: 'BUY', quantity: '5', priceUnit: '100', amountPrimary: '500' }),
      tx({ type: 'SELL', quantity: '10', priceUnit: '250', amountPrimary: '2500', feeAmount: '10' }),
    ]);
    expect(state.quantity).toBe(0);
    expect(state.realizedPL).toBeCloseTo(1250 - 500 - 5);
  });
});

describe('resolveFee', () => {
  const fee = (feeAmount: string, feeAsset?: string) =>
    resolveFee({ feeAmount, feeAsset, assetSymbol: 'BTC' });

  it('counts a fee with no asset, in a currency or in a stablecoin as a cash cost', () => {
    expect(fee('2')).toBe(2);
    expect(fee('2', 'EUR')).toBe(2);
    expect(fee('0.5', 'USDT')).toBe(0.5);
    expect(fee('-3', 'USDC')).toBe(3);
  });

  it('does not count a fee paid in the traded coin or in another crypto', () => {
    expect(fee('0.001', 'BTC')).toBe(0);
    expect(fee('0.002', 'BNB')).toBe(0);
  });

  it('keeps BNB fees out of the cost basis of a purchase', () => {
    const state = replay([tx({ type: 'BUY', quantity: '1', priceUnit: '100', amountPrimary: '100', assetSymbol: 'BTC', feeAmount: '0.002', feeAsset: 'BNB' })]);
    expect(state.costBasis).toBe(100);
  });
});

describe('buildRealizedEvents', () => {
  const journal = (): UnifiedTransaction[] => [
    tx({ type: 'BUY', quantity: '10', priceUnit: '100', amountPrimary: '1000', transactionDate: '2024-01-01T00:00:00.000Z' }),
    tx({ type: 'SELL', quantity: '4', priceUnit: '150', amountPrimary: '600', transactionDate: '2024-03-10T00:00:00.000Z' }),
    tx({ type: 'SELL', quantity: '6', priceUnit: '90', amountPrimary: '540', transactionDate: '2024-05-02T00:00:00.000Z' }),
    tx({ type: 'BUY', quantity: '1', priceUnit: '10', amountPrimary: '10', accountId: 'acc-2', transactionDate: '2024-02-01T00:00:00.000Z' }),
  ];

  it('returns one dated event per sell with the gain of that sale', () => {
    const events = buildRealizedEvents(journal());

    expect(events.map(e => [e.date.slice(0, 10), e.key, Math.round(e.realizedPL)])).toEqual([
      ['2024-03-10', 'acc-1:inst-1', 200],
      ['2024-05-02', 'acc-1:inst-1', -60],
    ]);
  });

  it('adds up to the realized P&L of the ledger, for both methods', () => {
    (['WAC', 'FIFO'] as const).forEach(method => {
      const options = { methodFor: () => method };
      const total = buildRealizedEvents(journal(), options).reduce((sum, e) => sum + e.realizedPL, 0);
      const ledger = buildLedger(journal(), options).get('acc-1:inst-1');
      expect(total).toBeCloseTo(ledger?.state.realizedPL ?? NaN);
    });
  });

  it('exposes what a tax figure needs: quantity sold, proceeds, removed cost and fees', () => {
    const [event] = buildRealizedEvents([
      tx({ type: 'BUY', quantity: '10', priceUnit: '100', amountPrimary: '1000', feeAmount: '10', transactionDate: '2024-01-01T00:00:00.000Z' }),
      tx({ type: 'SELL', quantity: '4', priceUnit: '150', amountPrimary: '600', feeAmount: '5', transactionDate: '2024-03-10T00:00:00.000Z' }),
    ]);

    expect(event.quantity).toBeCloseTo(4);
    expect(event.proceeds).toBeCloseTo(600);
    expect(event.costRemoved).toBeCloseTo(404); // 4 × 101
    expect(event.fees).toBeCloseTo(5);
    expect(event.realizedPL).toBeCloseTo(600 - 404 - 5);
  });

  it('puts purchases before sales when rows share the same timestamp', () => {
    const sell = tx({ type: 'SELL', quantity: '10', priceUnit: '110', transactionDate: '2024-03-01', createdAt: '2024-03-01T00:00:00.000Z' });
    const buy = tx({ type: 'BUY', quantity: '10', priceUnit: '100', transactionDate: '2024-03-01', createdAt: '2024-03-01T00:00:00.000Z' });

    expect(buildLedger([sell, buy]).get('acc-1:inst-1')?.state.realizedPL).toBeCloseTo(100);
  });
});

describe('sortChronologically (TGLA-188)', () => {
  it('puts a same-day buy before a sell typed earlier, so the sale is not an oversell', () => {
    const day = '2024-05-02T00:00:00.000Z';
    const sell = tx({ type: 'SELL', transactionDate: day, createdAt: '2024-05-02T08:00:00.000Z', quantity: '5', priceUnit: '12' });
    const buy = tx({ type: 'BUY', transactionDate: day, createdAt: '2024-05-02T09:00:00.000Z', quantity: '5', priceUnit: '10' });

    expect(sortChronologically([sell, buy]).map(t => t.type)).toEqual(['BUY', 'SELL']);
    const state = replay(sortChronologically([sell, buy]));
    expect(state.quantity).toBe(0);
    expect(state.realizedPL).toBeCloseTo(10);
  });
});

describe('gains and losses paid in the asset itself (TGLA-360)', () => {
  const state = (rows: UnifiedTransaction[]) => [...buildLedger(rows).values()][0].state;
  const bought = tx({ type: 'BUY', quantity: '100', priceUnit: '1', amountPrimary: '100', transactionDate: '2025-01-01T00:00:00.000Z' });

  it('adds what an exchange pays in coins, at no cost, whatever the income is called', () => {
    for (const subType of ['INTEREST', 'CASHBACK', 'OTHER'] as const) {
      const interest = tx({ type: 'INCOME', subType, quantity: '2', amountPrimary: '0', priceUnit: undefined, metadata: { inKind: true }, transactionDate: '2025-01-02T00:00:00.000Z' });
      expect(state([bought, interest])).toMatchObject({ quantity: 102, costBasis: 100 });
    }
  });

  it('never takes the shares a dividend was paid on for new ones', () => {
    const dividend = tx({ type: 'INCOME', subType: 'DIVIDEND', quantity: '100', amountPrimary: '12', priceUnit: undefined, transactionDate: '2025-01-02T00:00:00.000Z' });
    expect(state([bought, dividend])).toMatchObject({ quantity: 100, costBasis: 100 });
  });

  it('takes out a loss paid in coins, after what came in at the same moment', () => {
    const at = '2025-01-01T00:00:00.000Z';
    const loss = tx({ type: 'EXPENSE', subType: 'OTHER', quantity: '25', amountPrimary: '0', priceUnit: undefined, metadata: { inKind: true }, transactionDate: at });
    expect(state([loss, bought])).toMatchObject({ quantity: 75, costBasis: 75 });
  });

  it('counts interest paid in a currency for what it is worth', () => {
    const euros = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => tx({ assetSymbol: 'EUR', instrumentId: 'eur', priceUnit: '1', ...fields });
    const rows = [
      euros({ type: 'DEPOSIT', quantity: '100', amountPrimary: '100', transactionDate: '2025-01-01T00:00:00.000Z' }),
      euros({ type: 'INCOME', subType: 'INTEREST', quantity: '5', amountPrimary: '5', metadata: { inKind: true }, transactionDate: '2025-01-02T00:00:00.000Z' }),
    ];
    expect(state(rows)).toMatchObject({ quantity: 105, costBasis: 105 });
  });
});

describe('shares divided or grouped (TGLA-360)', () => {
  const split = (units: number, transactionDate: string) => tx({
    type: 'BALANCE_ADJUSTMENT', subType: 'SPLIT', isFiscal: false, transactionDate, quantity: String(Math.abs(units)), amountPrimary: '0',
    metadata: { reconciliationType: units < 0 ? 'decrease' : 'increase', costDelta: 0 },
  });
  const bought = (day: string, quantity: string, priceUnit: string) => tx({ transactionDate: `2024-0${day}T10:00:00.000Z`, quantity, priceUnit, amountPrimary: '0' });
  const sold = (day: string, quantity: string, priceUnit: string) => tx({ type: 'SELL', transactionDate: `2024-0${day}T10:00:00.000Z`, quantity, priceUnit, amountPrimary: '0' });

  it('spreads what the shares had cost over their new number', () => {
    // 10 shares bought for 3,000 become 30: 100 each, whichever method the account uses
    for (const method of ['WAC', 'FIFO'] as const) {
      const state = replay([bought('1-02', '10', '300'), split(20, '2024-02-01T00:00:00.000Z'), sold('3-01', '10', '110')], method);
      expect(state).toMatchObject({ quantity: 20, costBasis: 2000, realizedPL: 100 });
    }
  });

  it('keeps the oldest shares the first to go, each at its own cost', () => {
    // 10 at 100 then 10 at 200 become 20 at 50 and 20 at 100: the 20 sold are the first ones
    const state = replay([bought('1-02', '10', '100'), bought('1-03', '10', '200'), split(20, '2024-02-01T00:00:00.000Z'), sold('3-01', '20', '120')], 'FIFO');
    expect(state).toMatchObject({ quantity: 20, costBasis: 2000, realizedPL: 1400 });
  });

  it('also when shares are grouped into fewer', () => {
    const state = replay([bought('1-02', '100', '5'), split(-90, '2024-02-01T00:00:00.000Z')], 'FIFO');
    expect(state).toMatchObject({ quantity: 10, costBasis: 500 });
    expect(state.lots).toEqual([expect.objectContaining({ quantity: 10, unitCost: 50 })]);
  });

  it('takes effect before what was sold that day', () => {
    const day = '2024-02-01T00:00:00.000Z';
    const journal = [bought('1-02', '10', '300'), tx({ type: 'SELL', transactionDate: day, quantity: '30', priceUnit: '110', amountPrimary: '3300' }), split(20, day)];
    const [sale] = buildRealizedEvents(journal);
    expect(sale).toMatchObject({ quantity: 30, costRemoved: 3000, realizedPL: 300 });
  });
});

describe('coins read on a blockchain (TGLA-359)', () => {
  const at = (day: number, hour = 12): string => `2026-03-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;
  const coin = (symbol: string, partial: Partial<UnifiedTransaction>): UnifiedTransaction =>
    tx({ instrumentId: `inst-${symbol}`, assetSymbol: symbol, ...partial });
  const swap = (symbol: string, quantity: string, id: string, partial: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
    coin(symbol, { type: 'SWAP', quantity, transactionDate: at(5), metadata: { chain: 'ethereum', swapId: id }, ...partial });
  const stateOf = (rows: UnifiedTransaction[], symbol: string, account = 'acc-1'): LedgerState | undefined =>
    buildLedger(rows).get(`${account}:inst-${symbol}`)?.state;

  it('an exchange moves both positions and the cost follows, nothing is realized', () => {
    const rows = [
      coin('ETH', { type: 'BUY', quantity: '2', priceUnit: '1000', transactionDate: at(1) }),
      swap('ETH', '-1', 'ethereum:0x1'),
      swap('USDC', '3000', 'ethereum:0x1'),
    ];
    expect(stateOf(rows, 'ETH')).toMatchObject({ quantity: 1, costBasis: 1000, realizedPL: 0 });
    expect(stateOf(rows, 'USDC')).toMatchObject({ quantity: 3000, costBasis: 1000, realizedPL: 0 });
    expect(buildRealizedEvents(rows)).toEqual([]);
  });

  it('shares the cost between the coins an exchange brings in', () => {
    const rows = [
      coin('ETH', { type: 'BUY', quantity: '1', priceUnit: '900', transactionDate: at(1) }),
      swap('ETH', '-1', 'ethereum:0x2'),
      swap('USDC', '500', 'ethereum:0x2'),
      swap('UNI', '40', 'ethereum:0x2'),
    ];
    expect(stateOf(rows, 'USDC')?.costBasis).toBeCloseTo(450);
    expect(stateOf(rows, 'UNI')?.costBasis).toBeCloseTo(450);
  });

  it('carries the cost of an exchange whose other half arrived on another account', () => {
    const rows = [
      coin('BTC', { type: 'BUY', quantity: '1', priceUnit: '20000', transactionDate: at(1) }),
      swap('BTC', '-0.5', 'thorchain:AB', { metadata: { chain: 'bitcoin', swapId: 'thorchain:AB' } }),
      swap('RUNE', '4000', 'thorchain:AB', { accountId: 'acc-2', transactionDate: at(5, 13), metadata: { chain: 'thorchain', swapId: 'thorchain:AB' } }),
    ];
    expect(stateOf(rows, 'RUNE', 'acc-2')).toMatchObject({ quantity: 4000, costBasis: 10000 });
  });

  it('assumes the price of the day when the coins given were never seen coming', () => {
    const rows = [
      swap('ETH', '-1', 'ethereum:0x3'),
      swap('USDC', '3000', 'ethereum:0x3', { metadata: { chain: 'ethereum', swapId: 'ethereum:0x3', assumedUnitCost: 0.9 } }),
    ];
    expect(stateOf(rows, 'ETH')).toMatchObject({ quantity: 0, costBasis: 0 });
    expect(stateOf(rows, 'USDC')?.costBasis).toBeCloseTo(2700);
  });

  it('leaves the older exchange rows, written without the exchange they belong to, moving nothing', () => {
    const rows = [
      coin('ETH', { type: 'BUY', quantity: '2', priceUnit: '1000', transactionDate: at(1) }),
      coin('ETH', { type: 'SWAP', quantity: '-1', transactionDate: at(5) }),
    ];
    expect(stateOf(rows, 'ETH')).toMatchObject({ quantity: 2, costBasis: 2000 });
  });

  it('takes a network fee out of the position with its cost', () => {
    const rows = [
      coin('ETH', { type: 'BUY', quantity: '1', priceUnit: '1000', transactionDate: at(1) }),
      coin('ETH', { type: 'EXPENSE', subType: 'NETWORK_FEE', quantity: '0.1', transactionDate: at(2) }),
    ];
    expect(stateOf(rows, 'ETH')?.quantity).toBeCloseTo(0.9);
    expect(stateOf(rows, 'ETH')?.costBasis).toBeCloseTo(900);
    expect(quantityDelta(coin('ETH', { type: 'EXPENSE', amountPrimary: '-5' }))).toBe(0);
  });

  it('keeps the cost of coins sent from an exchange to a wallet, whatever amount the deposit carries', () => {
    const rows = [
      coin('BTC', { type: 'BUY', quantity: '1', priceUnit: '30000', transactionDate: at(1) }),
      coin('BTC', { type: 'WITHDRAW', quantity: '0.5', amountPrimary: '-0.5', transactionDate: at(3) }),
      coin('BTC', { type: 'DEPOSIT', quantity: '0.4995', transactionDate: at(3, 14), accountId: 'wallet', metadata: { chain: 'bitcoin', assumedUnitCost: 50000 } }),
    ];
    expect(stateOf(rows, 'BTC', 'wallet')?.costBasis).toBeCloseTo(0.4995 * 30000);
  });

  it('also when the exchange dates its withdrawal later than the deposit, the same day', () => {
    const rows = [
      coin('BTC', { type: 'BUY', quantity: '1', priceUnit: '30000', transactionDate: at(1) }),
      coin('BTC', { type: 'DEPOSIT', quantity: '0.5', transactionDate: at(3, 9), accountId: 'wallet', metadata: { chain: 'bitcoin' } }),
      coin('BTC', { type: 'WITHDRAW', quantity: '0.5', transactionDate: at(3, 11) }),
    ];
    expect(stateOf(rows, 'BTC', 'wallet')).toMatchObject({ quantity: 0.5, costBasis: 15000 });
    expect(stateOf(rows, 'BTC')).toMatchObject({ quantity: 0.5, costBasis: 15000 });
  });

  it('a price the user typed on a deposit wins over the cost it would carry', () => {
    const rows = [
      coin('BTC', { type: 'BUY', quantity: '1', priceUnit: '30000', transactionDate: at(1) }),
      coin('BTC', { type: 'WITHDRAW', quantity: '0.5', transactionDate: at(3) }),
      coin('BTC', { type: 'DEPOSIT', quantity: '0.5', priceUnit: '42000', transactionDate: at(3, 14), accountId: 'wallet', metadata: { chain: 'bitcoin' } }),
    ];
    expect(stateOf(rows, 'BTC', 'wallet')?.costBasis).toBeCloseTo(21000);
  });

  it('never carries a cost between accounts when nothing was read on a blockchain', () => {
    const rows = [
      coin('BTC', { type: 'BUY', quantity: '1', priceUnit: '30000', transactionDate: at(1) }),
      coin('BTC', { type: 'WITHDRAW', quantity: '0.5', transactionDate: at(3) }),
      coin('BTC', { type: 'DEPOSIT', quantity: '0.5', amountPrimary: '20000', transactionDate: at(4), accountId: 'acc-2' }),
    ];
    expect(stateOf(rows, 'BTC', 'acc-2')?.costBasis).toBeCloseTo(20000);
  });

  it('coins placed in a contract come back with their cost, their rewards at none', () => {
    const placed = { chain: 'ethereum', placement: true };
    const rows = [
      coin('ETH', { type: 'BUY', quantity: '10', priceUnit: '1000', transactionDate: at(1) }),
      coin('ETH', { type: 'WITHDRAW', quantity: '10', transactionDate: at(2), metadata: placed }),
      coin('ETH', { type: 'DEPOSIT', quantity: '4', transactionDate: at(20), metadata: { ...placed, assumedUnitCost: 5000 } }),
      coin('ETH', { type: 'DEPOSIT', quantity: '6.5', transactionDate: at(25), metadata: { ...placed, assumedUnitCost: 5000 } }),
    ];
    expect(stateOf(rows.slice(0, 2), 'ETH')?.quantity).toBe(0);
    expect(stateOf(rows.slice(0, 3), 'ETH')).toMatchObject({ quantity: 4, costBasis: 4000 });
    expect(stateOf(rows, 'ETH')?.quantity).toBeCloseTo(10.5);
    expect(stateOf(rows, 'ETH')?.costBasis).toBeCloseTo(10000);
  });

  it('the deposit of an account that closes comes back at no cost, whatever is placed in contracts', () => {
    const rows = [
      coin('SOL', { type: 'BUY', quantity: '10', priceUnit: '100', transactionDate: at(1) }),
      coin('SOL', { type: 'WITHDRAW', quantity: '4', transactionDate: at(2), metadata: { chain: 'solana', placement: true } }),
      coin('SOL', { type: 'DEPOSIT', quantity: '0.002', transactionDate: at(3), metadata: { chain: 'solana', feeRefund: true } }),
      coin('SOL', { type: 'DEPOSIT', quantity: '4', transactionDate: at(4), metadata: { chain: 'solana', placement: true } }),
    ];
    expect(stateOf(rows.slice(0, 3), 'SOL')?.costBasis).toBeCloseTo(600, 6);
    expect(stateOf(rows, 'SOL')?.costBasis).toBeCloseTo(1000, 6);
  });
});

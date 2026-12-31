import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { calculateCTOCapitalGains, comparePFUvsBareme, securitiesNetByYear } from '../../src/services/fiscal/taxEngine';
import { getFiscalRulesOrThrow } from '../../src/services/fiscal/taxRules';
import { taxInput } from '../../src/services/tax/engine/transactions';
import type { Account, FiscalProfile, Instrument, TaxableEvent, UnifiedTransaction } from '../../src/types/types.backend';

const NUM_RUNS = Number(process.env.FAST_CHECK_RUNS || 200);
const rules2025 = getFiscalRulesOrThrow('2025', 'FR');

function makeGainEvent(amount: number, type: TaxableEvent['eventType'] = 'capital_gain'): TaxableEvent {
  return {
    transactionIds: ['tx-prop-1'],
    accountId: 'acc-1',
    eventDate: '2025-06-15',
    fiscalYear: '2025',
    eventType: type,
    symbol: 'CW8',
    instrumentName: 'Amundi MSCI World',
    wrapperType: 'CTO',
    grossAmount: Math.abs(amount),
    acquisitionCost: 1000,
    taxableAmount: amount,
    fees: 0,
    currency: 'EUR',
    confidence: 'determined',
    explanation: 'Property test event',
  };
}

describe('French Fiscal Engine Property-Based Invariants (TGLA-210)', () => {
  it('guarantees zero tax when net capital result is negative or fully offset by loss carryforward', async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: -500_000, max: 0, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 200_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 1, max: 5, noNaN: true, noDefaultInfinity: true }),
        (negativeResult, otherIncome, shares) => {
          const profile: FiscalProfile = {
            taxResidenceCountries: ['FR'],
            fiscalShares: Math.round(shares * 2) / 2,
            otherTaxableIncome: otherIncome,
          };
          const events = [makeGainEvent(negativeResult, 'capital_loss')];
          const res = comparePFUvsBareme(events, profile, rules2025, 0);

          expect(res.pfuTotal).toBe(0);
          expect(res.baremeTotal).toBe(0);
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });

  it('enforces tax monotonicity and upper bounds (0 <= tax <= gain) as capital gains increase', async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: 10, max: 250_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 10, max: 250_000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 300_000, noNaN: true, noDefaultInfinity: true }),
        fc.constantFrom(1, 1.5, 2, 2.5, 3, 4),
        (baseGain, deltaGain, otherIncome, fiscalShares) => {
          const higherGain = baseGain + deltaGain;
          const profile: FiscalProfile = {
            taxResidenceCountries: ['FR'],
            fiscalShares,
            otherTaxableIncome: otherIncome,
          };

          const lowerRes = comparePFUvsBareme([makeGainEvent(baseGain)], profile, rules2025, 0);
          const higherRes = comparePFUvsBareme([makeGainEvent(higherGain)], profile, rules2025, 0);

          // 1. Non-negativity & upper bound (< 100% of gross gain)
          expect(lowerRes.pfuTotal).toBeGreaterThanOrEqual(0);
          expect(lowerRes.pfuTotal).toBeLessThanOrEqual(baseGain);
          expect(lowerRes.baremeTotal).toBeGreaterThanOrEqual(0);
          expect(lowerRes.baremeTotal).toBeLessThanOrEqual(baseGain);

          // 2. Monotonicity: earning more never lowers total tax under either PFU or Barème
          expect(higherRes.pfuTotal).toBeGreaterThanOrEqual(lowerRes.pfuTotal - 1e-6);
          expect(higherRes.baremeTotal).toBeGreaterThanOrEqual(lowerRes.baremeTotal - 1e-6);
        }
      ),
      { numRuns: NUM_RUNS }
    );
  });
});

describe('Gains on shares, several years read at once (TGLA-449)', () => {
  const YEARS = ['2022', '2023', '2024'];
  const DAY = 24 * 60 * 60_000;
  const START = Date.UTC(2022, 0, 1);

  /** Each one at its own time, in no order. Days 364 and 729 are the last of their year. */
  const operations = fc.array(fc.record({
    kind: fc.constantFrom('BUY' as const, 'BUY' as const, 'SELL' as const, 'SELL' as const, 'MOVE' as const),
    day: fc.oneof(fc.integer({ min: 0, max: 3 * 365 }), fc.integer({ min: 360, max: 366 }), fc.integer({ min: 725, max: 731 })),
    asset: fc.constantFrom('ACME', 'ETF'),
    account: fc.constantFrom('a', 'b'),
    quantity: fc.integer({ min: 1, max: 40 }),
    price: fc.integer({ min: 1, max: 300 }),
    /** Days a move takes from one account to the other */
    travel: fc.integer({ min: 1, max: 6 }),
  }), { minLength: 1, maxLength: 40 }).map(list => list.map((operation, index) => ({ ...operation, at: START + operation.day * DAY + index * 60_000 })));
  type Operation = Parameters<Parameters<typeof operations.map>[0]>[0][number];

  const row = (id: string, type: UnifiedTransaction['type'], accountId: string, at: number, { asset, quantity, price }: Pick<Operation, 'asset' | 'quantity' | 'price'>): UnifiedTransaction => ({
    id, ownerId: 'u', accountId, instrumentId: asset, assetSymbol: asset, batchId: 'b', rowHash: id, type, rawType: type, rawLabel: '', sourceOrigin: 'FILE', sourceMode: 'history',
    isFiscal: true, isSynthetic: false, version: 1, transactionDate: new Date(at).toISOString(), createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z',
    quantity: String(quantity), priceUnit: String(price), amountPrimary: String(quantity * price), metadata: {},
  });

  const rowsOf = (list: Operation[]) => taxInput({
    transactions: list.flatMap((operation, index) => {
      if (operation.kind !== 'MOVE') return [row(`r${index}`, operation.kind, operation.account, operation.at, operation)];
      // A quantity of its own, so that each arrival has a single departure
      const moved = { ...operation, quantity: (index + 1) * 10, price: 0 };
      return [row(`out${index}`, 'WITHDRAW', 'a', operation.at, moved), row(`in${index}`, 'DEPOSIT', 'b', operation.at + operation.travel * DAY, moved)];
    }),
    accounts: ['a', 'b'].map(id => ({ id, wrapperType: 'CTO', defaultCurrency: 'EUR' }) as Account),
    institutes: [],
    instruments: ['ACME', 'ETF'].map(id => ({ id, name: id, type: 'stock', denominationCurrency: 'EUR', marketIdentifier: { symbol: id } }) as Instrument),
  }, 'EUR').rows;

  /** The same by hand: average price of each share, what is sold beyond what is held costs nothing, a move changes nothing */
  const byHand = (list: Operation[]): Record<string, number> => {
    const net = Object.fromEntries(YEARS.map(year => [year, 0]));
    const held = new Map<string, { quantity: number; cost: number }>();
    for (const { kind, asset, quantity, price, at } of list.filter(({ kind }) => kind !== 'MOVE').sort((x, y) => x.at - y.at)) {
      const before = held.get(asset) ?? { quantity: 0, cost: 0 };
      if (kind === 'BUY') {
        held.set(asset, { quantity: before.quantity + quantity, cost: before.cost + quantity * price });
        continue;
      }
      const covered = Math.min(quantity, before.quantity);
      const cost = covered > 0 ? before.cost * covered / before.quantity : 0;
      held.set(asset, { quantity: before.quantity - covered, cost: before.cost - cost });
      const year = String(new Date(at).getUTCFullYear());
      if (year in net) net[year] += quantity * price - cost;
    }
    return net;
  };

  it('gives every year the result of its own report, moves over a New Year included', async () => {
    await fc.assert(
      fc.property(operations, list => {
        const rows = rowsOf(list);
        const together = securitiesNetByYear(rows, YEARS);
        const expected = byHand(list);
        for (const year of YEARS) {
          expect(together[year]).toBeCloseTo(expected[year], 6);
          expect(securitiesNetByYear(rows, [year])[year]).toBe(together[year]);
          expect(calculateCTOCapitalGains(rows, year).reduce((sum, { taxableAmount }) => sum + taxableAmount, 0)).toBe(together[year]);
        }
      }),
      { numRuns: NUM_RUNS }
    );
  });
});

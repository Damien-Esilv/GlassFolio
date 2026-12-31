/**
 * Capital gains correctness (TGLA-149)
 * Hand-computed scenarios for CTO (PMP, art. 150-0 D) and crypto (art. 150 VH bis).
 */
import { describe, it, expect } from 'vitest';
import {
  calculateCTOCapitalGains,
  calculateDividendTax,
  securitiesNetByYear,
  EnrichedTransaction,
} from '../../../../src/services/fiscal/taxEngine';
import { getFiscalRulesOrThrow } from '../../../../src/services/fiscal/taxRules';
import { frCryptoGains } from '../../../../src/services/tax/jurisdictions/fr/cryptoGains';
import type { Instrument } from '../../../../src/types/types.backend';

const rules2024 = getFiscalRulesOrThrow('2024', 'FR');

let seq = 0;
const instrument = (symbol: string, type: Instrument['type'], currency = 'EUR'): Instrument => ({
  id: `inst-${symbol}`, ownerId: 'u', name: symbol, type, marketIdentifier: { symbol },
  isMarketReady: true, denominationCurrency: currency,
  createdAt: '2020-01-01T00:00:00Z', updatedAt: '2020-01-01T00:00:00Z',
});

const tx = (symbol: string, type: Instrument['type'], overrides: Partial<EnrichedTransaction>): EnrichedTransaction => {
  seq++;
  const inst = instrument(symbol, type);
  return {
    id: `tx-${seq}`, ownerId: 'u', accountId: 'acc-1', instrumentId: inst.id, batchId: 'b1', rowHash: `h${seq}`,
    sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: '2024-01-01T00:00:00Z', type: 'BUY', rawType: 'BUY', rawLabel: '',
    amountPrimary: '0', assetSymbol: symbol, createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z', version: 1,
    instrument: inst, resolvedWrapperType: 'CTO',
    ...overrides,
  } as EnrichedTransaction;
};

const coin = (symbol: string, overrides: Partial<EnrichedTransaction>) => tx(symbol, 'crypto', overrides);
const stock = (symbol: string, overrides: Partial<EnrichedTransaction>) => tx(symbol, 'stock', overrides);

describe('crypto gains — art. 150 VH bis', () => {
  it('reduces the total acquisition price after each cession', () => {
    const events = frCryptoGains([
      coin('BTC', { type: 'BUY', transactionDate: '2024-01-01T00:00:00Z', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
      coin('BTC', { type: 'SELL', transactionDate: '2024-02-01T00:00:00Z', quantity: '5', priceUnit: '200', amountPrimary: '1000' }),
      coin('BTC', { type: 'SELL', transactionDate: '2024-03-01T00:00:00Z', quantity: '2.5', priceUnit: '200', amountPrimary: '500' }),
    ], '2024').events;

    expect(events.map(e => [e.grossAmount, Math.round(e.acquisitionCost), Math.round(e.taxableAmount)])).toEqual([
      [1000, 500, 500],
      [500, 250, 250],
    ]);
  });

  it('values the whole crypto portfolio, not only the asset that is sold', () => {
    const events = frCryptoGains([
      coin('BTC', { type: 'BUY', transactionDate: '2024-01-01T00:00:00Z', quantity: '1', priceUnit: '10000', amountPrimary: '10000' }),
      coin('ETH', { type: 'BUY', transactionDate: '2024-01-02T00:00:00Z', quantity: '10', priceUnit: '1000', amountPrimary: '10000' }),
      coin('BTC', { type: 'SELL', transactionDate: '2024-06-01T00:00:00Z', quantity: '0.5', priceUnit: '20000', amountPrimary: '10000' }),
    ], '2024').events;

    expect(events).toHaveLength(1);
    // V = 1 × 20000 + 10 × 1000 = 30000 → 20000 × 10000 / 30000
    expect(events[0].acquisitionCost).toBeCloseTo(6666.67, 2);
    expect(events[0].taxableAmount).toBeCloseTo(3333.33, 2);
    expect(events[0].missingData).toEqual(['portfolio_valuation_approximated']);
  });

  it('flags a portfolio valuation that misses the price of a held asset', () => {
    const events = frCryptoGains([
      coin('ETH', { type: 'DEPOSIT', transactionDate: '2024-01-02T00:00:00Z', quantity: '10', amountPrimary: '0' }),
      coin('BTC', { type: 'BUY', transactionDate: '2024-01-03T00:00:00Z', quantity: '1', priceUnit: '10000', amountPrimary: '10000' }),
      coin('BTC', { type: 'SELL', transactionDate: '2024-06-01T00:00:00Z', quantity: '0.5', priceUnit: '20000', amountPrimary: '10000' }),
    ], '2024').events;

    expect(events[0].missingData).toContain('portfolio_valuation_incomplete');
  });

  it('counts a negative fee as a cost and ignores a fee paid in another crypto', () => {
    const base = [
      coin('BTC', { type: 'BUY', transactionDate: '2024-01-01T00:00:00Z', quantity: '1', priceUnit: '1000', amountPrimary: '1000' }),
    ];
    const negative = frCryptoGains([
      ...base,
      coin('BTC', { type: 'SELL', transactionDate: '2024-02-01T00:00:00Z', quantity: '0.5', priceUnit: '2000', amountPrimary: '1000', feeAmount: '-100' }),
    ], '2024').events;
    const inBnb = frCryptoGains([
      ...base,
      coin('BTC', { type: 'SELL', transactionDate: '2024-02-01T00:00:00Z', quantity: '0.5', priceUnit: '2000', amountPrimary: '1000', feeAmount: '0.01', feeAsset: 'BNB' }),
    ], '2024').events;

    expect(negative[0].fees).toBe(100);
    expect(negative[0].taxableAmount).toBeCloseTo(1000 - 500 - 100);
    expect(inBnb[0].fees).toBe(0);
    expect(inBnb[0].taxableAmount).toBeCloseTo(500);
  });

  it('does not count a transfer between own wallets as a new acquisition', () => {
    const events = frCryptoGains([
      coin('BTC', { type: 'BUY', accountId: 'wallet-a', transactionDate: '2024-01-01T00:00:00Z', quantity: '1', priceUnit: '10000', amountPrimary: '10000' }),
      coin('BTC', { type: 'WITHDRAW', accountId: 'wallet-a', transactionDate: '2024-02-01T10:00:00Z', quantity: '1', amountPrimary: '0' }),
      coin('BTC', { type: 'DEPOSIT', accountId: 'wallet-b', transactionDate: '2024-02-01T10:30:00Z', quantity: '0.9995', priceUnit: '11000', amountPrimary: '10994.5' }),
      coin('BTC', { type: 'SELL', accountId: 'wallet-b', transactionDate: '2024-06-01T00:00:00Z', quantity: '0.9995', priceUnit: '12000', amountPrimary: '11994' }),
    ], '2024').events;

    expect(events).toHaveLength(1);
    // The deposit adds no cost. The fee took coins, not their price: what is left is sold whole, with the whole 10000
    expect(events[0].acquisitionCost).toBeCloseTo(10000, 2);
    expect(events[0].taxableAmount).toBeCloseTo(1994, 2);
  });

  it('keeps an unpaired deposit as an acquisition', () => {
    const events = frCryptoGains([
      coin('SOL', { type: 'DEPOSIT', transactionDate: '2024-03-01T10:00:00Z', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
      coin('SOL', { type: 'SELL', transactionDate: '2024-08-01T10:00:00Z', quantity: '10', priceUnit: '150', amountPrimary: '1500' }),
    ], '2024').events;

    expect(events[0].acquisitionCost).toBe(1000);
  });

  it('flags a sale made in a foreign currency without an exchange rate', () => {
    const events = frCryptoGains([
      coin('BTC', { type: 'BUY', transactionDate: '2024-01-01T00:00:00Z', quantity: '1', priceUnit: '1000', amountPrimary: '1000' }),
      coin('BTC', { type: 'SELL', transactionDate: '2024-02-01T00:00:00Z', quantity: '1', priceUnit: '2000', amountPrimary: '2000', originalCurrency: 'USD' }),
    ], '2024').events;

    expect(events[0].currency).toBe('USD');
    expect(events[0].missingData).toContain('fx_rate_missing');
    expect(events[0].confidence).toBe('estimated');
  });
});

describe('CTO gains — PMP, art. 150-0 D', () => {
  it('does not depend on the order of rows that share a date', () => {
    const buy = stock('AAPL', { type: 'BUY', transactionDate: '2024-03-01', quantity: '10', priceUnit: '100', amountPrimary: '1000' });
    const sell = stock('AAPL', { type: 'SELL', transactionDate: '2024-03-01', quantity: '10', priceUnit: '110', amountPrimary: '1100' });

    const events = calculateCTOCapitalGains([sell, buy], '2024');

    expect(events).toHaveLength(1);
    expect(events[0].taxableAmount).toBeCloseTo(100);
    expect(events[0].confidence).toBe('determined');
  });

  it('derives the quantity from amount and price instead of taking the amount as a share count', () => {
    const events = calculateCTOCapitalGains([
      stock('AAPL', { type: 'BUY', transactionDate: '2024-01-10', priceUnit: '100', amountPrimary: '1000' }),
      stock('AAPL', { type: 'SELL', transactionDate: '2024-02-10', quantity: '10', priceUnit: '110', amountPrimary: '1100' }),
    ], '2024');

    expect(events[0].acquisitionCost).toBeCloseTo(1000);
    expect(events[0].taxableAmount).toBeCloseTo(100);
  });

  it('does not count a fee twice when the total column already includes it', () => {
    const events = calculateCTOCapitalGains([
      stock('PAIR', { type: 'BUY', transactionDate: '2024-01-10', quantity: '0.012', priceUnit: '58500', amountPrimary: '702.70', feeAmount: '0.702' }),
      stock('PAIR', { type: 'SELL', transactionDate: '2024-02-10', quantity: '0.012', priceUnit: '58500', amountPrimary: '702' }),
    ], '2024');

    expect(events[0].acquisitionCost).toBeCloseTo(702.702, 3);
    expect(events[0].taxableAmount).toBeCloseTo(-0.702, 3);
  });

  it('never lets a quantity go negative after an earlier-year oversell', () => {
    const events = calculateCTOCapitalGains([
      stock('AAPL', { type: 'BUY', transactionDate: '2023-01-10', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
      stock('AAPL', { type: 'SELL', transactionDate: '2023-06-10', quantity: '15', priceUnit: '120', amountPrimary: '1800' }),
      stock('AAPL', { type: 'BUY', transactionDate: '2024-01-10', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
      stock('AAPL', { type: 'SELL', transactionDate: '2024-02-10', quantity: '5', priceUnit: '150', amountPrimary: '750' }),
    ], '2024');

    expect(events).toHaveLength(1);
    expect(events[0].acquisitionCost).toBeCloseTo(500);
    expect(events[0].taxableAmount).toBeCloseTo(250);
  });

  it('removes transferred-out shares from the average price', () => {
    const events = calculateCTOCapitalGains([
      stock('AAPL', { type: 'BUY', transactionDate: '2024-01-10', quantity: '10', priceUnit: '100', amountPrimary: '1000' }),
      stock('AAPL', { type: 'WITHDRAW', transactionDate: '2024-01-20', quantity: '10', amountPrimary: '0' }),
      stock('AAPL', { type: 'BUY', transactionDate: '2024-02-01', quantity: '10', priceUnit: '200', amountPrimary: '2000' }),
      stock('AAPL', { type: 'SELL', transactionDate: '2024-03-01', quantity: '10', priceUnit: '250', amountPrimary: '2500' }),
    ], '2024');

    expect(events[0].acquisitionCost).toBeCloseTo(2000);
    expect(events[0].taxableAmount).toBeCloseTo(500);
  });

  it('uses the cost carried by a snapshot adjustment when the history starts later', () => {
    const events = calculateCTOCapitalGains([
      stock('AAPL', {
        type: 'SNAPSHOT_ADJUSTMENT', isFiscal: false, isSynthetic: true, transactionDate: '2023-12-31',
        quantity: '10', priceUnit: '100', amountPrimary: '1000', metadata: { reconciliationType: 'increase', costDelta: 1000 },
      }),
      stock('AAPL', { type: 'SELL', transactionDate: '2024-02-10', quantity: '10', priceUnit: '130', amountPrimary: '1300' }),
    ], '2024');

    expect(events[0].acquisitionCost).toBeCloseTo(1000);
    expect(events[0].taxableAmount).toBeCloseTo(300);
    expect(events[0].confidence).toBe('determined');
  });

  it('flags a sale made in a foreign currency without an exchange rate', () => {
    const events = calculateCTOCapitalGains([
      stock('AAPL', { type: 'BUY', transactionDate: '2024-01-10', quantity: '1', priceUnit: '100', amountPrimary: '100', originalCurrency: 'USD' }),
      stock('AAPL', { type: 'SELL', transactionDate: '2024-02-10', quantity: '1', priceUnit: '120', amountPrimary: '120', originalCurrency: 'USD' }),
    ], '2024');

    expect(events[0].currency).toBe('USD');
    expect(events[0].missingData).toContain('fx_rate_missing');
    expect(events[0].confidence).toBe('estimated');
  });

  it('keeps an exact PMP when the sale has an exchange rate', () => {
    const events = calculateCTOCapitalGains([
      stock('AAPL', { type: 'BUY', transactionDate: '2024-01-10', quantity: '1', priceUnit: '100', amountPrimary: '100', originalCurrency: 'USD' }),
      stock('AAPL', { type: 'SELL', transactionDate: '2024-02-10', quantity: '1', priceUnit: '120', amountPrimary: '120', originalCurrency: 'USD', fxRate: '0.9' }),
    ], '2024');

    expect(events[0].missingData ?? []).not.toContain('fx_rate_missing');
  });
});

describe('shares divided, tax withheld (TGLA-360)', () => {
  it('spreads the average price over the shares a split gave', () => {
    const events = calculateCTOCapitalGains([
      stock('NVDA', { transactionDate: '2023-01-02T00:00:00Z', quantity: '10', priceUnit: '500', amountPrimary: '-5000' }),
      stock('NVDA', { type: 'BALANCE_ADJUSTMENT', subType: 'SPLIT', isFiscal: false, transactionDate: '2024-06-10T00:00:00Z', quantity: '90', metadata: { reconciliationType: 'increase', costDelta: 0 } }),
      stock('NVDA', { type: 'SELL', transactionDate: '2024-09-02T00:00:00Z', quantity: '20', priceUnit: '110', amountPrimary: '2200' }),
    ], '2024');
    // 5,000 for 100 shares: 20 cost 1,000
    expect(events).toEqual([expect.objectContaining({ acquisitionCost: 1000, taxableAmount: 1200, confidence: 'determined', missingData: undefined })]);
  });

  it('adds the tax written on a line of its own to what the dividend carries, and keeps the dividend gross', () => {
    const [event] = calculateDividendTax([
      stock('MSFT', { type: 'INCOME', subType: 'DIVIDEND', transactionDate: '2024-06-13T00:00:00Z', amountPrimary: '10' }),
      stock('MSFT', { type: 'EXPENSE', subType: 'WITHHOLDING_TAX', transactionDate: '2024-06-13T00:00:00Z', amountPrimary: '-1.5' }),
    ], '2024', rules2024);
    expect(event).toMatchObject({ grossAmount: 10, taxableAmount: 10, withholdingTax: 1.5, explanationParams: { amount: 10, withholding: 1.5 } });
  });
});

describe('net result of several years (TGLA-449)', () => {
  const shares = (accountId: string, type: EnrichedTransaction['type'], day: string, quantity: number, price?: number) => stock('ACME', {
    accountId, type, transactionDate: `${day}T00:00:00Z`, quantity: String(quantity),
    ...(price === undefined ? { amountPrimary: '0' } : { priceUnit: String(price), amountPrimary: String(quantity * price) }),
  });
  const alone = (rows: EnrichedTransaction[], year: string): number => calculateCTOCapitalGains(rows, year).reduce((sum, event) => sum + event.taxableAmount, 0);

  it('is, for each of them, the one of its own report', () => {
    const rows = [
      shares('a', 'BUY', '2022-03-01', 10, 100), shares('a', 'SELL', '2022-06-01', 4, 130), shares('a', 'BUY', '2023-02-01', 6, 160),
      shares('a', 'SELL', '2023-09-01', 5, 110), shares('a', 'SELL', '2024-01-15', 7, 150),
    ];
    // PMP: 100, then (6 × 100 + 6 × 160) / 12 = 130
    expect(securitiesNetByYear(rows, ['2021', '2022', '2023', '2024'])).toEqual({ 2021: 0, 2022: 120, 2023: -100, 2024: 140 });
    for (const year of ['2021', '2022', '2023', '2024']) expect(securitiesNetByYear(rows, [year])[year]).toBe(alone(rows, year));
  });

  it('knows shares on their way from one account to the other over a New Year, whichever year is asked', () => {
    const rows = [
      shares('a', 'BUY', '2023-03-01', 10, 100), shares('a', 'WITHDRAW', '2023-12-29', 10),
      // Sold by the new bank before it wrote that they had come in
      shares('b', 'SELL', '2023-12-31', 4, 150), shares('b', 'DEPOSIT', '2024-01-02', 10), shares('b', 'SELL', '2024-05-01', 6, 200),
    ];
    const [event] = calculateCTOCapitalGains(rows, '2023');
    expect(event).toMatchObject({ acquisitionCost: 400, taxableAmount: 200 });
    expect(event.missingData).toBeUndefined();
    expect(securitiesNetByYear(rows, ['2023', '2024'])).toEqual({ 2023: 200, 2024: 600 });
  });
});

describe('income received inside a tax wrapper (TGLA-188)', () => {
  it('taxes a CTO dividend but not one received in an assurance-vie, a PER, a livret or a PEA', () => {
    const dividend = (wrapper: EnrichedTransaction['resolvedWrapperType']) => stock('ACME', {
      type: 'INCOME', subType: 'DIVIDEND', transactionDate: '2024-05-01T00:00:00Z', amountPrimary: '100', resolvedWrapperType: wrapper,
    });
    const events = calculateDividendTax(
      [dividend('CTO'), dividend('ASSURANCE_VIE'), dividend('PER'), dividend('LIVRET'), dividend('PEA')],
      '2024', rules2024,
    );
    expect(events.map(e => e.wrapperType)).toEqual(['CTO']);
  });

  it('lets a reversed dividend lower the income of the year', () => {
    const events = calculateDividendTax([
      stock('ACME', { type: 'INCOME', subType: 'DIVIDEND', transactionDate: '2024-05-01T00:00:00Z', amountPrimary: '100' }),
      stock('ACME', { type: 'INCOME', subType: 'DIVIDEND', transactionDate: '2024-05-02T00:00:00Z', amountPrimary: '-50' }),
    ], '2024', rules2024);
    expect(events.reduce((sum, e) => sum + e.taxableAmount, 0)).toBe(50);
  });
});

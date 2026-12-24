/**
 * Tests — priceService.ts
 * ALL network calls are mocked — no real fetch.
 * Covers: refreshPositionPrices (cache miss, cache hit, network error),
 *         clearPriceCache, getLastPriceFetchTime
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Position } from '../../../src/types';

// ── Mock fetch before importing the service ───────────────────────────────────
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import {
  refreshPositionPrices,
  clearPriceCache,
  getLastPriceFetchTime,
  setProvisionalPrice,
  getCachedRealPriceHistory,
  fetchRealPriceHistory,
  HISTORICAL_PRICE_CACHE_KEY,
} from '../../../src/services/priceService';
import { db } from '../../../src/services/db';
import { recordValuation } from '../../../src/services/portfolio/valuationHistory';
import type { Instrument, InstrumentType } from '../../../src/types';
import {
  MANUAL_PRICE_HISTORY_KEY,
  LEGACY_MANUAL_PRICE_HISTORY_KEY,
} from '../../../src/services/storage/storageKeys';
import { appStorage } from '../../../src/services/storage/appStorage';

// ── Fixtures ──────────────────────────────────────────────────────────────────
const makePosition = (overrides: Partial<Position> = {}): Position => ({
  id: 'pos-1',
  instrument: 'Apple Inc',
  symbol: 'AAPL',
  quantity: 10,
  avgCost: 150,
  lastPrice: 150,
  marketValue: 1500,
  unrealizedPL: 0,
  unrealizedPLPercent: 0,
  currency: 'USD',
  type: 'Equity',
  source: 'TestBroker',
  ...overrides,
});

/** Stores an asset with this symbol and returns its id (the valuation history is keyed by asset). */
const addInstrument = (symbol: string, type: InstrumentType = 'other', currency = 'USD'): string => {
  const id = `instr-${symbol.toLowerCase()}`;
  const instrument: Instrument = {
    id, ownerId: 'user-test', name: symbol, type, marketIdentifier: { symbol }, isMarketReady: false,
    denominationCurrency: currency, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
  };
  db.saveInstruments([...db.getInstruments().filter(item => item.id !== id), instrument]);
  return id;
};

const makeYahooResponse = (symbol: string, price: number) => ({
  [symbol]: {
    close: [price],
    timestamp: [Math.floor(Date.now() / 1000)],
  },
});

// ── Tests ─────────────────────────────────────────────────────────────────────
describe('priceService.clearPriceCache', () => {
  it('removes the gf_price_cache key from localStorage', () => {
    localStorage.setItem('gf_price_cache', JSON.stringify({ test: true }));
    clearPriceCache();
    expect(localStorage.getItem('gf_price_cache')).toBeNull();
  });

  it('does not throw when cache is already empty', () => {
    expect(() => clearPriceCache()).not.toThrow();
  });
});

describe('priceService.getLastPriceFetchTime', () => {
  it('returns null when no cache exists', () => {
    expect(getLastPriceFetchTime()).toBeNull();
  });

  it('returns ISO timestamp string when cache exists', () => {
    const now = new Date().toISOString();
    localStorage.setItem('gf_price_cache', JSON.stringify({
      fetchedAt: now,
      prices: {},
    }));
    expect(getLastPriceFetchTime()).toBe(now);
  });

  it('returns null when cache is malformed JSON', () => {
    localStorage.setItem('gf_price_cache', 'not-valid-json');
    expect(getLastPriceFetchTime()).toBeNull();
  });
});

const clearCacheOnly = () => localStorage.removeItem('gf_price_cache');

describe('priceService.refreshPositionPrices', () => {
  beforeEach(() => {
    clearPriceCache();
    mockFetch.mockReset();
  });

  it('returns original positions unchanged when fetch fails (graceful fallback)', async () => {
    mockFetch.mockRejectedValue(new Error('Network error'));
    const positions = [makePosition({ symbol: 'AAPL' })];
    const result = await refreshPositionPrices(positions);
    // Must return positions without throwing
    expect(result).toHaveLength(1);
    expect(result[0].symbol).toBe('AAPL');
  });

  it('returns original positions unchanged on HTTP error (graceful fallback)', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    const positions = [makePosition()];
    const result = await refreshPositionPrices(positions);
    expect(result).toHaveLength(1);
  });

  it('returns original positions unchanged on malformed API response', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ spark: null }),
    });
    const positions = [makePosition()];
    const result = await refreshPositionPrices(positions);
    expect(result).toHaveLength(1);
  });

  it('skips Cash positions (does not try to fetch price)', async () => {
    // Cash positions should be returned as-is without hitting the network
    const positions = [makePosition({ type: 'Cash', symbol: 'EUR' })];
    const result = await refreshPositionPrices(positions);
    // fetch should not have been called for cash
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result).toHaveLength(1);
  });

  it('never queries a price tracker for "Other" assets: the price is the latest dated value', async () => {
    const id = addInstrument('ARTWORK');
    recordValuation({ instrumentId: id, date: '2025-06-01', value: 12500 });
    recordValuation({ instrumentId: id, date: '2025-01-01', value: 11000 });
    // even once the 15-minute price cache is gone, the hand-entered price stays
    clearCacheOnly();
    const positions = [makePosition({ type: 'Other', symbol: 'ARTWORK', quantity: 2, avgCost: 10000, lastPrice: 10000, marketValue: 20000 })];

    const result = await refreshPositionPrices(positions);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result[0].lastPrice).toBe(12500);
    expect(result[0].marketValue).toBe(25000);
    expect(result[0].unrealizedPL).toBe(5000);
  });

  it('values a listed share switched to "manual" by hand, without querying the market (E34, TGLA-275)', async () => {
    recordValuation({ instrumentId: addInstrument('DELISTED', 'stock'), value: 3.2 });
    clearCacheOnly();
    const positions = [makePosition({ type: 'Equity', valuationMode: 'manual', symbol: 'DELISTED', quantity: 100, avgCost: 5, lastPrice: 5, marketValue: 500 })];

    const result = await refreshPositionPrices(positions);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result[0].lastPrice).toBe(3.2);
    expect(result[0].marketValue).toBeCloseTo(320);
  });

  it('values a property (new E34 class) from the price entered by hand', async () => {
    recordValuation({ instrumentId: addInstrument('APPART-LYON', 'real_estate'), value: 310000 });
    clearCacheOnly();
    const positions = [makePosition({ type: 'RealEstate', valuationMode: 'manual', symbol: 'APPART-LYON', quantity: 1, avgCost: 280000, lastPrice: 0, marketValue: 0 })];

    const result = await refreshPositionPrices(positions);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result[0].marketValue).toBe(310000);
    expect(result[0].unrealizedPL).toBe(30000);
  });

  it('converts a value typed in another currency into the position currency', async () => {
    const id = addInstrument('CHALET', 'real_estate', 'EUR');
    recordValuation({ instrumentId: id, value: 200000, currency: 'CHF' });
    clearCacheOnly();
    const positions = [makePosition({ type: 'RealEstate', valuationMode: 'manual', instrumentId: id, symbol: 'CHALET', currency: 'EUR', quantity: 1, avgCost: 150000, lastPrice: 150000, marketValue: 150000 })];

    const result = await refreshPositionPrices(positions);

    expect(result[0].lastPrice).toBeGreaterThan(0);
    expect(result[0].lastPrice).not.toBe(200000);
  });

  it('uses the value of the asset id rather than another asset with the same symbol', async () => {
    const id = addInstrument('LINGOT');
    recordValuation({ instrumentId: id, value: 70000 });
    clearCacheOnly();
    const positions = [makePosition({ type: 'Other', instrumentId: id, symbol: 'LINGOT', quantity: 1, avgCost: 60000, lastPrice: 60000, marketValue: 60000 })];
    const result = await refreshPositionPrices(positions);
    expect(result[0].marketValue).toBe(70000);
  });

  it('a provisional price of a market asset is used only while the market has none', async () => {
    mockFetch.mockRejectedValue(new Error('Network error'));
    setProvisionalPrice('NEWCO', 12);
    const positions = [makePosition({ symbol: 'NEWCO', lastPrice: 10, marketValue: 100, quantity: 10, avgCost: 10 })];
    const result = await refreshPositionPrices(positions);
    expect(result[0].lastPrice).toBe(12);
  });

  it('leaves an "Other" asset without a manual price untouched and offline', async () => {
    const positions = [makePosition({ type: 'Other', symbol: 'WINE', lastPrice: 0, marketValue: 0 })];
    const result = await refreshPositionPrices(positions);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result[0].lastPrice).toBe(0);
  });

  it('uses cached prices when cache is valid (< 15 min old)', async () => {
    // Seed a fresh cache using the real PriceCache structure
    const cachedPrice = 200;
    const cache = {
      data: { AAPL: cachedPrice },
      fetchedAt: new Date().toISOString(), // fresh
    };
    localStorage.setItem('gf_price_cache', JSON.stringify(cache));

    // Mock fetch to return a dummy value — it should NOT be called
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ chart: { result: [] } }) });

    const positions = [makePosition({ symbol: 'AAPL', lastPrice: 150 })];
    const result = await refreshPositionPrices(positions);

    // Should not call fetch (cache is valid)
    expect(mockFetch).not.toHaveBeenCalled();
    // Position should reflect cached price
    expect(result[0].lastPrice).toBe(cachedPrice);
  });

  it('updates lastPrice, marketValue from API when cache is stale (> 15 min)', async () => {
    // No cache (clearPriceCache was called in beforeEach)
    const newPrice = 175;
    // Service calls /yf/v8/finance/chart/{ticker}?interval=1d&range=1d
    // Response shape: { chart: { result: [{ meta: { regularMarketPrice: price } }] } }
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        chart: {
          result: [{ meta: { regularMarketPrice: newPrice, chartPreviousClose: newPrice } }]
        }
      }),
    });

    const positions = [makePosition({ symbol: 'AAPL', quantity: 10 })];
    const result = await refreshPositionPrices(positions);

    // fetch was called
    expect(mockFetch).toHaveBeenCalled();
    // Price should be updated
    expect(result[0].lastPrice).toBe(newPrice);
    expect(result[0].marketValue).toBeCloseTo(newPrice * 10);
  });

  it('converts a USD quote into the currency of a position held on a EUR account', async () => {
    localStorage.removeItem('gf_fx_rates_cache');
    mockFetch.mockImplementation(async (url: string) => {
      if (url.includes('USDEUR')) {
        return { ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 0.9 } }] } }) };
      }
      return { ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 200, currency: 'USD' } }] } }) };
    });

    const [pos] = await refreshPositionPrices([makePosition({ symbol: 'AAPL', currency: 'EUR', quantity: 10, avgCost: 150 })]);

    expect(pos.lastPrice).toBeCloseTo(180);
    expect(pos.marketValue).toBeCloseTo(1800);
    expect(pos.unrealizedPL).toBeCloseTo(300);
  });

  it('reads London quotes in pence as pounds', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 1500, currency: 'GBp' } }] } }),
    });

    const [pos] = await refreshPositionPrices([makePosition({ symbol: 'VUSA', exchange: 'LON', currency: 'GBP', quantity: 2, avgCost: 10 })]);

    expect(pos.lastPrice).toBeCloseTo(15);
    expect(pos.marketValue).toBeCloseTo(30);
  });

  it('converts a cached crypto pair quoted in USD for a EUR position', async () => {
    localStorage.removeItem('gf_fx_rates_cache');
    localStorage.setItem('gf_price_cache', JSON.stringify({ data: { 'BTC-USD': 50000 }, fetchedAt: new Date().toISOString() }));
    mockFetch.mockImplementation(async () => ({ ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 0.9 } }] } }) }));

    const [pos] = await refreshPositionPrices([makePosition({ symbol: 'BTC', type: 'Crypto', currency: 'EUR', quantity: 1, avgCost: 30000 })]);

    expect(pos.lastPrice).toBeCloseTo(45000);
  });

  it('handles empty positions array without fetching', async () => {
    const result = await refreshPositionPrices([]);
    expect(result).toHaveLength(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('does not mutate the original positions array', async () => {
    mockFetch.mockRejectedValue(new Error('Network error'));
    const original = [makePosition({ lastPrice: 150 })];
    const originalRef = original[0];
    await refreshPositionPrices(original);
    // Original object reference should not have been mutated
    expect(original[0]).toBe(originalRef);
  });
});

describe('priceService and the valuation history (TGLA-276)', () => {
  beforeEach(() => {
    localStorage.removeItem(MANUAL_PRICE_HISTORY_KEY);
    localStorage.removeItem(LEGACY_MANUAL_PRICE_HISTORY_KEY);
    db.saveValuationPoints([]);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('clearPriceCache never deletes values typed by hand', () => {
    const id = addInstrument('KEEPME');
    recordValuation({ instrumentId: id, value: 5 });
    localStorage.setItem(MANUAL_PRICE_HISTORY_KEY, '{"NOASSETYET":[{"date":"2026-01-01T00:00:00.000Z","price":3}]}');
    clearPriceCache();
    expect(db.getValuationPoints()).toHaveLength(1);
    expect(localStorage.getItem(MANUAL_PRICE_HISTORY_KEY)).toBeTruthy();
  });

  it('draws the curve of an asset valued by hand from its dated values, without noise', async () => {
    const id = addInstrument('FLAT', 'real_estate', 'EUR');
    const now = new Date();
    const day = (offset: number): string => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    // The last points follow the clock: read twice, a cent can change from one millisecond to the next
    vi.useFakeTimers({ toFake: ['Date'], now });
    recordValuation({ instrumentId: id, date: day(200), value: 100000 });
    recordValuation({ instrumentId: id, date: day(100), value: 120000 });
    const pos = makePosition({ type: 'RealEstate', valuationMode: 'manual', instrumentId: id, symbol: 'FLAT', currency: 'EUR', quantity: 1, lastPrice: 120000 });

    const series = await fetchRealPriceHistory(pos, '1Y', { allowEstimate: false });

    expect(series.length).toBeGreaterThan(10);
    expect(mockFetch).not.toHaveBeenCalled();
    // Flat before the first value and after the last one, straight in between
    expect(series[0].price).toBe(100000);
    expect(series.at(-1)?.price).toBe(120000);
    const prices = series.map(point => point.price);
    for (let i = 1; i < prices.length; i++) expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
    expect(getCachedRealPriceHistory(pos, '1Y')).toEqual(series.map(point => ({ ...point, timestamp: expect.any(Number) })));
  });

  it('draws a flat line at the current value for an asset with no dated value', async () => {
    const pos = makePosition({ type: 'Other', valuationMode: 'manual', symbol: 'NOVALUE', lastPrice: 42 });
    const series = await fetchRealPriceHistory(pos, '1M');
    expect(series.length).toBeGreaterThan(1);
    expect(new Set(series.map(point => point.price))).toEqual(new Set([42]));
  });
});

describe('priceService.getCachedRealPriceHistory', () => {
  const pos = makePosition({ symbol: 'BTC', currency: 'EUR', type: 'Crypto' });

  beforeEach(() => {
    appStorage.removeItem(HISTORICAL_PRICE_CACHE_KEY);
  });

  it('returns null on cache miss', () => {
    expect(getCachedRealPriceHistory(pos, '1Y')).toBeNull();
  });

  it('returns cached historical points when cache is fresh', () => {
    const cacheData = {
      fetchedAt: new Date().toISOString(),
      data: {
        'BTC-USD_1Y': [
          { date: '2026-01-01', price: 60000 },
          { date: '2026-01-02', price: 61000 },
        ],
      },
      currencies: { 'BTC-USD_1Y': 'EUR' },
      estimated: {},
    };
    appStorage.setItem(HISTORICAL_PRICE_CACHE_KEY, JSON.stringify(cacheData));

    const result = getCachedRealPriceHistory(pos, '1Y');
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].price).toBe(60000);
  });

  it('returns null for Cash, and the valuation curve (never a market series) for Other positions', () => {
    const cashPos = makePosition({ type: 'Cash' });
    const otherPos = makePosition({ type: 'Other', symbol: 'NOTMARKET' });
    expect(getCachedRealPriceHistory(cashPos, '1Y')).toBeNull();
    const curve = getCachedRealPriceHistory(otherPos, '1Y');
    expect(curve?.every(point => point.price === otherPos.lastPrice)).toBe(true);
  });
});

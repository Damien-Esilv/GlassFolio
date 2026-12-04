/**
 * Precious metals valued by a reference price (Epic E34, TGLA-277): catalog, fine metal, value from the metal's
 * price in the position's currency, a dated value kept for offline use, "paper gold", and creating the asset.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import enPortfolio from '../../../../locales/en/portfolio.json';
import frPortfolio from '../../../../locales/fr/portfolio.json';
import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { currencyService } from '../../../../src/services/currencyService';
import { clearPriceCache, fetchRealPriceHistory, refreshPositionPrices } from '../../../../src/services/priceService';
import { resetYahooPause } from '../../../../src/services/market/yahooClient';
import { METAL_PRODUCTS, TROY_OUNCE_GRAMS, metalProductById } from '../../../../src/constants/metalCatalog';
import { paperMetalOf } from '../../../../src/constants/paperMetals';
import { buildMetalDetails, metalReferenceOf, ouncesPerUnit, unitValueFromOuncePrice } from '../../../../src/services/portfolio/metalValuation';
import { getValuationPoints, localDay, recordValuation } from '../../../../src/services/portfolio/valuationHistory';
import { instrumentPositionType } from '../../../../src/services/portfolio/assetTypeMapping';
import { applyInstrumentPatch } from '../../../../src/services/instrumentService';
import { createManualAsset, manualAssetSymbol } from '../../../../src/services/portfolio/manualAssetService';
import type { Instrument, Position, PreciousMetalDetails } from '../../../../src/types';

const ACCOUNT = 'acc-home';
const GOLD_USD = 2000;
const EUR_PER_USD = 0.9;

const napoleon = (): PreciousMetalDetails => {
  const built = buildMetalDetails({ metal: 'gold', form: 'coin', productId: 'napoleon_20f' });
  if (built.ok === false) throw new Error(built.error);
  return built.details;
};

const coinInstrument = (overrides: Partial<Instrument> = {}): Instrument => ({
  id: 'ins-nap', ownerId: 'u', name: 'Napoléon 20 francs', type: 'precious_metal', valuationMode: 'reference',
  details: napoleon(), marketIdentifier: { symbol: 'XAU-NAPOLEON-20F' }, isMarketReady: true,
  denominationCurrency: 'EUR', createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', ...overrides,
});

const coinPosition = (overrides: Partial<Position> = {}): Position => ({
  id: 'pos-nap', instrumentId: 'ins-nap', instrument: 'Napoléon 20 francs', symbol: 'XAU-NAPOLEON-20F',
  quantity: 10, avgCost: 300, lastPrice: 300, marketValue: 3000, unrealizedPL: 0, unrealizedPLPercent: 0,
  currency: 'EUR', type: 'PreciousMetal', valuationMode: 'reference', accountId: ACCOUNT, ...overrides,
});

/** Yahoo answers the gold future in USD per ounce, for a quote or a daily series. */
const goldMarket = () => vi.fn(async (url: string | URL | Request) => {
  const text = String(url);
  if (!text.includes('GC')) return new Response('not found', { status: 404 });
  const result = text.includes('range=1d')
    ? { meta: { regularMarketPrice: GOLD_USD, currency: 'USD' } }
    : { meta: { currency: 'USD' }, timestamp: [1_700_000_000, 1_700_086_400], indicators: { quote: [{ close: [1900, GOLD_USD] }] } };
  return new Response(JSON.stringify({ chart: { result: [result] } }), { status: 200 });
});

const offline = () => vi.fn(async () => { throw new TypeError('Failed to fetch'); });

const daysAgo = (days: number): string => {
  const now = new Date();
  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
};

beforeEach(async () => {
  localStorage.clear();
  resetYahooPause();
  clearPriceCache();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('metal@example.test', 'Metal-Valuation-Test-Key-2026!#', 'Metal');
  db.saveInstitutes([{ id: 'inst-home', ownerId: 'u', name: 'Home', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-home', name: 'Safe', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.spyOn(currencyService, 'getExchangeRate').mockImplementation(async (from: string, to: string) =>
    from === to ? 1 : from === 'USD' && to === 'EUR' ? EUR_PER_USD : 1);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('catalog', () => {
  it('gives each coin and bar its fine metal: weight times fineness', () => {
    // Mints state "1 oz of fine metal" for coins of 999 at 31.103 g: their own rounding, at most 0.1 %
    for (const product of METAL_PRODUCTS) {
      const computed = (product.grossWeightGrams * product.fineness) / 1000;
      expect(Math.abs(computed - product.fineWeightGrams) / product.fineWeightGrams, product.id).toBeLessThanOrEqual(0.0011);
    }
    expect(metalProductById('napoleon_20f')?.fineWeightGrams).toBeCloseTo(5.806, 3);
    expect(metalProductById('sovereign')?.fineWeightGrams).toBeCloseTo(7.3224, 4);
    expect(metalProductById('krugerrand_1oz')?.fineWeightGrams).toBeCloseTo(TROY_OUNCE_GRAMS, 3);
  });

  it('has unique ids, each named in English and French', () => {
    const ids = METAL_PRODUCTS.map(product => product.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect((enPortfolio.metals.products as Record<string, string>)[id], id).toBeTruthy();
      expect((frPortfolio.metals.products as Record<string, string>)[id], id).toBeTruthy();
    }
  });
});

describe('metal details', () => {
  it('takes the weights of a catalog coin and keeps its premium', () => {
    const built = buildMetalDetails({ metal: 'gold', form: 'coin', productId: 'napoleon_20f', premiumPercent: 8, hasInvoice: true });
    expect(built).toMatchObject({ ok: true, details: { fineness: 900, fineWeightGrams: 5.806, premiumPercent: 8, hasInvoice: true } });
  });

  it('values jewellery at its metal only: 10 g of 18 carats hold 7.5 g, never a premium', () => {
    const built = buildMetalDetails({ metal: 'gold', form: 'jewellery', grossWeightGrams: 10, fineness: 750, premiumPercent: 30 });
    expect(built.ok).toBe(true);
    if (built.ok === false) return;
    expect(built.details.fineWeightGrams).toBe(7.5);
    expect(built.details.premiumPercent).toBeUndefined();
    expect(ouncesPerUnit(built.details)).toBeCloseTo(7.5 / TROY_OUNCE_GRAMS, 8);
  });

  it('refuses a free weight without weight, a product of another metal, an impossible fineness or premium', () => {
    expect(buildMetalDetails({ metal: 'gold', form: 'bar' })).toEqual({ ok: false, error: 'invalid_weight' });
    expect(buildMetalDetails({ metal: 'silver', form: 'coin', productId: 'napoleon_20f' })).toEqual({ ok: false, error: 'unknown_product' });
    expect(buildMetalDetails({ metal: 'gold', form: 'bar', grossWeightGrams: 100, fineness: 1200 })).toEqual({ ok: false, error: 'invalid_fineness' });
    expect(buildMetalDetails({ metal: 'gold', form: 'coin', productId: 'napoleon_20f', premiumPercent: -1 })).toEqual({ ok: false, error: 'invalid_premium' });
  });

  it('is a reference only in reference mode and with a weight', () => {
    expect(metalReferenceOf(coinInstrument())).toMatchObject({ ticker: 'GC=F' });
    expect(metalReferenceOf(coinInstrument({ valuationMode: 'manual' }))).toBeNull();
    expect(metalReferenceOf(coinInstrument({ details: undefined }))).toBeNull();
    const reference = metalReferenceOf(coinInstrument());
    expect(reference && unitValueFromOuncePrice(GOLD_USD, reference)).toBeCloseTo((GOLD_USD * 5.806) / TROY_OUNCE_GRAMS, 2);
  });

  it('keeps the details on an edit, and drops them when the type changes', () => {
    const coin = coinInstrument();
    expect(applyInstrumentPatch(coin, { name: 'Napoléons' }).details).toEqual(coin.details);
    expect(applyInstrumentPatch(coin, { type: 'collectible' }).details).toBeUndefined();
    expect(applyInstrumentPatch(coin, { details: null }).details).toBeUndefined();
  });
});

describe('valuing by the metal price', () => {
  it('values 10 Napoléons at the gold price in euros and dates the value today', async () => {
    db.saveInstruments([coinInstrument()]);
    vi.stubGlobal('fetch', goldMarket());

    const [priced] = await refreshPositionPrices([coinPosition()]);

    const unit = ((GOLD_USD * 5.806) / TROY_OUNCE_GRAMS) * EUR_PER_USD;
    expect(priced.lastPrice).toBeCloseTo(unit, 6);
    expect(priced.marketValue).toBeCloseTo(10 * unit, 4);
    expect(priced.unrealizedPL).toBeCloseTo(10 * (unit - 300), 4);
    expect(priced.valuedAt).toBe(localDay());
  });

  it('keeps one dated value a day, for offline use', async () => {
    db.saveInstruments([coinInstrument()]);
    vi.stubGlobal('fetch', goldMarket());

    await refreshPositionPrices([coinPosition()]);
    await refreshPositionPrices([coinPosition(), coinPosition({ id: 'pos-nap-2', accountId: 'acc-other' })]);

    const points = getValuationPoints('ins-nap');
    expect(points).toHaveLength(1);
    expect(points[0]).toMatchObject({ date: localDay(), currency: 'EUR', origin: 'estimate' });
  });

  it('offline, shows the last known value with its date', async () => {
    db.saveInstruments([coinInstrument()]);
    recordValuation({ instrumentId: 'ins-nap', date: daysAgo(3), value: 333.33, currency: 'EUR', origin: 'estimate' });
    vi.stubGlobal('fetch', offline());

    const [priced] = await refreshPositionPrices([coinPosition()]);

    expect(priced.lastPrice).toBeCloseTo(333.33, 2);
    expect(priced.valuedAt).toBe(daysAgo(3));
  });

  it('draws the curve from the gold series times the metal in one coin', async () => {
    db.saveInstruments([coinInstrument()]);
    vi.stubGlobal('fetch', goldMarket());

    const series = await fetchRealPriceHistory(coinPosition(), '1M');

    expect(series).toHaveLength(2);
    expect(series[1].price).toBeCloseTo(((GOLD_USD * 5.806) / TROY_OUNCE_GRAMS) * EUR_PER_USD, 1);
  });
});

describe('paper gold', () => {
  it('counts a physical gold ETC with precious metals, a gold miner stays an equity', () => {
    const etc = coinInstrument({ type: 'etf', valuationMode: undefined, details: undefined, name: 'iShares Physical Gold ETC', marketIdentifier: { symbol: 'SGLN.L', isin: 'IE00B4ND3602' } });
    const miner = coinInstrument({ type: 'stock', valuationMode: undefined, details: undefined, name: 'Gold Fields', marketIdentifier: { symbol: 'GFI' } });
    expect(instrumentPositionType(etc)).toBe('PreciousMetal');
    expect(instrumentPositionType(miner)).toBe('Equity');
    expect(paperMetalOf({ name: 'WisdomTree Physical Silver' })).toBe('silver');
    expect(paperMetalOf({ symbol: 'GLD' })).toBe('gold');
  });
});

describe('creating a precious metal', () => {
  it('creates the coin valued by the gold price, with its purchase', async () => {
    const result = await createManualAsset({
      type: 'precious_metal', name: 'Napoléon 20 francs', accountId: ACCOUNT, purchaseDate: '2025-03-01',
      quantity: 10, unitPrice: 300, fees: 15, details: napoleon(),
    });

    expect(result.success).toBe(true);
    if (result.success === false) return;
    expect(result.instrument).toMatchObject({ type: 'precious_metal', valuationMode: 'reference', marketIdentifier: { symbol: 'XAU-NAPOLEON-20F' } });
    const buy = db.getUnifiedTransactions().find(tx => tx.id === result.transactionId);
    expect(buy).toMatchObject({ type: 'BUY', quantity: '10', instrumentId: result.instrument.id, sourceOrigin: 'MANUAL' });
    expect(db.getPositions().find(position => position.instrumentId === result.instrument.id)?.quantity).toBe(10);
  });

  it('buys more of a coin already held, and keeps each piece of jewellery apart', async () => {
    const base = { type: 'precious_metal' as const, name: 'Napoléon', accountId: ACCOUNT, quantity: 2, unitPrice: 300, details: napoleon() };
    const first = await createManualAsset({ ...base, purchaseDate: '2025-03-01' });
    const second = await createManualAsset({ ...base, purchaseDate: '2025-04-01' });
    expect(first.success && second.success).toBe(true);
    if (first.success === false || second.success === false) return;
    expect(second.reused).toBe(true);
    expect(second.instrument.id).toBe(first.instrument.id);

    const ring = buildMetalDetails({ metal: 'gold', form: 'jewellery', grossWeightGrams: 4, fineness: 750 });
    if (ring.ok === false) throw new Error(ring.error);
    expect(manualAssetSymbol('precious_metal', ring.details)).not.toBe(manualAssetSymbol('precious_metal', ring.details));
  });

  it('keeps nothing when the purchase is refused', async () => {
    const result = await createManualAsset({
      type: 'precious_metal', name: 'Napoléon', accountId: ACCOUNT, purchaseDate: '2999-01-01', quantity: 1, unitPrice: 300, details: napoleon(),
    });
    expect(result).toEqual({ success: false, error: 'future_date' });
    expect(db.getInstruments()).toHaveLength(0);
  });

  it('refuses a reference valuation without metal details and a mode the class does not have', async () => {
    expect(await createManualAsset({ type: 'precious_metal', name: 'Gold', accountId: ACCOUNT, purchaseDate: '2025-01-01', quantity: 1, unitPrice: 1, valuationMode: 'reference' }))
      .toEqual({ success: false, error: 'invalid_details' });
    expect(await createManualAsset({ type: 'collectible', name: 'Watch', accountId: ACCOUNT, purchaseDate: '2025-01-01', quantity: 1, unitPrice: 1, valuationMode: 'market' }))
      .toEqual({ success: false, error: 'invalid_mode' });
  });
});

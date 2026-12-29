/**
 * Jewellery and gemstones (Epic E34, TGLA-294): stones checked line by line, a ring worth its gold at the
 * market price plus its stones, a "partial value" while a stone has no value, and a loose diamond with its
 * certificate and no metal.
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
import { clearPriceCache, refreshPositionPrices } from '../../../../src/services/priceService';
import { resetYahooPause } from '../../../../src/services/market/yahooClient';
import { TROY_OUNCE_GRAMS } from '../../../../src/constants/metalCatalog';
import { GEMSTONE_TYPES, buildGemstone, buildGemstones, jewelleryAddOn, totalCarats } from '../../../../src/services/portfolio/gemstones';
import { buildMetalDetails, metalReferenceOf, unitValueFromOuncePrice } from '../../../../src/services/portfolio/metalValuation';
import { buildCollectibleDetails } from '../../../../src/services/portfolio/collectibles';
import { createManualAsset } from '../../../../src/services/portfolio/manualAssetService';
import type { Gemstone, PreciousMetalDetails } from '../../../../src/types';

const ACCOUNT = 'acc-home';
const GOLD_USD = 2000;
const EUR_PER_USD = 0.9;
const DIAMOND: Gemstone = { type: 'diamond', count: 1, caratWeight: 0.5, color: 'G', clarity: 'VS1', lab: 'GIA', certificateNumber: '2141234567', value: 1_500, valuedAt: '2026-11-01' };

const ring = (stones: Gemstone[], makingValue?: number): PreciousMetalDetails => {
  const built = buildMetalDetails({ metal: 'gold', form: 'jewellery', grossWeightGrams: 4, fineness: 750, stones, makingValue });
  if (built.ok === false) throw new Error(built.error);
  return built.details;
};

/** Gold metal value of the ring in euros: 3 g of fine gold at 2 000 USD an ounce, 0.9 EUR a dollar */
const RING_GOLD_EUR = (3 / TROY_OUNCE_GRAMS) * GOLD_USD * EUR_PER_USD;

const goldMarket = () => vi.fn(async (url: string | URL | Request) => {
  const text = String(url);
  if (!text.includes('GC')) return new Response('not found', { status: 404 });
  return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: GOLD_USD, currency: 'USD' } }] } }), { status: 200 });
});

beforeEach(async () => {
  localStorage.clear();
  resetYahooPause();
  clearPriceCache();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('gems@example.test', 'Gemstones-Jewellery-Test-Key-2026!#', 'Gems');
  db.saveInstitutes([{ id: 'inst-home', ownerId: 'u', name: 'Home', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-home', name: 'Safe', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.spyOn(currencyService, 'getExchangeRate').mockImplementation(async (from: string, to: string) =>
    from === to ? 1 : from === 'USD' && to === 'EUR' ? EUR_PER_USD : 1);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('stones', () => {
  it('keeps a line of stones cleaned, and refuses a wrong count, weight or value', () => {
    expect(buildGemstone({ ...DIAMOND, name: 'ignored', color: ' G ' })).toEqual({ ok: true, stone: DIAMOND });
    expect(buildGemstone({ type: 'other', name: ' Aigue-marine ', count: 2 })).toEqual({ ok: true, stone: { type: 'other', name: 'Aigue-marine', count: 2 } });
    expect(buildGemstone({ type: 'diamond', count: 0 })).toEqual({ ok: false, error: 'invalid_stone_count' });
    expect(buildGemstone({ type: 'diamond', count: 1.5 })).toEqual({ ok: false, error: 'invalid_stone_count' });
    expect(buildGemstone({ type: 'ruby', count: 1, caratWeight: 0 })).toEqual({ ok: false, error: 'invalid_carats' });
    expect(buildGemstone({ type: 'ruby', count: 1, value: -1 })).toEqual({ ok: false, error: 'invalid_stone_value' });
    expect(buildGemstone({ type: 'opal' as never, count: 1 })).toEqual({ ok: false, error: 'invalid_stone_type' });
    expect(buildGemstones([DIAMOND, { type: 'pearl', count: -1 }])).toEqual({ ok: false, error: 'invalid_stone_count', line: 1 });
  });

  it('adds up the stones and the making, and says when a stone has no value yet', () => {
    expect(jewelleryAddOn({ stones: [DIAMOND], makingValue: 200 })).toEqual({ value: 1_700, partial: false });
    expect(jewelleryAddOn({ stones: [DIAMOND, { type: 'sapphire', count: 2, caratWeight: 0.1 }] })).toEqual({ value: 1_500, partial: true });
    expect(totalCarats([DIAMOND, { type: 'sapphire', count: 2, caratWeight: 0.1 }])).toBe(0.7);
  });
});

describe('a piece of jewellery', () => {
  it('keeps its stones and making, and drops them when it is not jewellery', () => {
    expect(ring([DIAMOND], 200)).toMatchObject({ form: 'jewellery', fineWeightGrams: 3, stones: [DIAMOND], makingValue: 200 });
    const bar = buildMetalDetails({ metal: 'gold', form: 'bar', grossWeightGrams: 100, fineness: 999.9, stones: [DIAMOND], makingValue: 50 });
    expect(bar.ok && bar.details).not.toHaveProperty('stones');
    expect(bar.ok && bar.details).not.toHaveProperty('makingValue');
    expect(buildMetalDetails({ metal: 'gold', form: 'jewellery', grossWeightGrams: 4, fineness: 750, makingValue: -5 })).toEqual({ ok: false, error: 'invalid_making_value' });
    expect(buildMetalDetails({ metal: 'gold', form: 'jewellery', grossWeightGrams: 4, fineness: 750, stones: [{ type: 'diamond', count: 0 }] })).toEqual({ ok: false, error: 'invalid_stones' });
  });

  it('is worth an 18-carat gold ring of 4 g at the gold price, plus a 0.5-carat diamond estimated 1 500 €', async () => {
    const reference = metalReferenceOf({ type: 'precious_metal', valuationMode: 'reference', details: ring([DIAMOND]) });
    expect(reference).toMatchObject({ ticker: 'GC=F', addOnValue: 1_500, partial: false });
    if (!reference) return;
    expect(unitValueFromOuncePrice(GOLD_USD * EUR_PER_USD, reference)).toBeCloseTo(RING_GOLD_EUR + 1_500, 2);

    const result = await createManualAsset({
      type: 'precious_metal', name: 'Bague solitaire', accountId: ACCOUNT, purchaseDate: '2024-05-01', quantity: 1, unitPrice: 2_400, details: ring([DIAMOND]),
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    vi.stubGlobal('fetch', goldMarket());
    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    const [valued] = await refreshPositionPrices([position]);
    expect(valued.marketValue).toBeCloseTo(RING_GOLD_EUR + 1_500, 1);
  });

  it('counts at least its metal while a stone has no value, and shows the value as partial', async () => {
    const details = ring([DIAMOND, { type: 'emerald', count: 1, caratWeight: 0.3 }]);
    expect(metalReferenceOf({ type: 'precious_metal', valuationMode: 'reference', details })).toMatchObject({ addOnValue: 1_500, partial: true });
    const metalOnly = ring([{ type: 'emerald', count: 1 }]);
    expect(metalReferenceOf({ type: 'precious_metal', valuationMode: 'reference', details: metalOnly })).toMatchObject({ addOnValue: 0, partial: true });
  });
});

describe('a loose stone', () => {
  it('is an object of the gemstone category with its certificate, valued by its own estimate, without metal', async () => {
    const built = buildCollectibleDetails({ category: 'gemstone', hasCertificate: true, stones: [DIAMOND, { type: 'ruby', count: 1 }] });
    expect(built).toEqual({ ok: true, details: { kind: 'collectible', category: 'gemstone', hasCertificate: true, stones: [{ ...DIAMOND, value: undefined, valuedAt: undefined }].map(({ value: _v, valuedAt: _d, ...stone }) => stone) } });
    if (built.ok === false) return;

    const result = await createManualAsset({
      type: 'collectible', name: 'Diamant 0,5 ct', accountId: ACCOUNT, purchaseDate: '2024-05-01', quantity: 1, unitPrice: 1_400,
      details: built.details, currentValue: 1_500,
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    expect(result.instrument.details).toMatchObject({ category: 'gemstone', stones: [{ certificateNumber: '2141234567', lab: 'GIA' }] });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    const [valued] = await refreshPositionPrices([position]);
    expect(valued.marketValue).toBe(1_500);
  });

  it('drops stones from objects that have none', () => {
    expect(buildCollectibleDetails({ category: 'watch', stones: [DIAMOND] })).toEqual({ ok: true, details: { kind: 'collectible', category: 'watch' } });
  });
});

describe('texts', () => {
  it('names every kind of stone in English and French', () => {
    for (const type of GEMSTONE_TYPES) {
      expect(enPortfolio.gemstones.types[type]).toBeTruthy();
      expect(frPortfolio.gemstones.types[type]).toBeTruthy();
    }
  });
});

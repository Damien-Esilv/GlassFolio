/**
 * Properties (Epic E34, TGLA-278): details checked and cleaned, the purchase a share of a property records
 * (price, notary fees and works for that share), and a flat held at 50 % counting for half its value under
 * "Real estate".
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
import { clearPriceCache, refreshPositionPrices } from '../../../../src/services/priceService';
import { resetYahooPause } from '../../../../src/services/market/yahooClient';
import {
  PROPERTY_NATURES, PROPERTY_USES, buildRealEstateDetails, isSharedProperty, isValidShare, propertyPurchase, realEstateDetailsOf,
} from '../../../../src/services/portfolio/realEstate';
import { createManualAsset, manualAssetSymbol } from '../../../../src/services/portfolio/manualAssetService';
import { applyInstrumentPatch } from '../../../../src/services/instrumentService';
import { getAssetClassConfig } from '../../../../src/constants/assetClasses';
import type { Instrument, RealEstateDetails } from '../../../../src/types';

const ACCOUNT = 'acc-home';

const flat = (overrides: Partial<RealEstateDetails> = {}): RealEstateDetails => {
  const built = buildRealEstateDetails({ nature: 'apartment', use: 'main_residence', commune: 'Lyon', postalCode: '69003', surfaceM2: 62, notaryFees: 24_000, worksCost: 6_000, ...overrides });
  if (built.ok === false) throw new Error(built.error);
  return built.details;
};

beforeEach(async () => {
  localStorage.clear();
  resetYahooPause();
  clearPriceCache();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('property@example.test', 'Property-Share-Test-Key-2026!#', 'Property');
  db.saveInstitutes([{ id: 'inst-home', ownerId: 'u', name: 'Home', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-home', name: 'Properties', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  // No market is asked for a property
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('property details', () => {
  it('keeps the facts of a property and drops what a SCPI part does not have', () => {
    expect(flat()).toEqual({
      kind: 'real_estate', nature: 'apartment', use: 'main_residence', commune: 'Lyon', postalCode: '69003', surfaceM2: 62, notaryFees: 24_000, worksCost: 6_000,
    });
    const scpi = buildRealEstateDetails({ propertyType: 'scpi', commune: 'Paris', surfaceM2: 10, notaryFees: 100 });
    expect(scpi).toEqual({ ok: true, details: { kind: 'real_estate', nature: 'scpi' } });
  });

  it('says how a rented property is let, and nothing about the others (TGLA-391)', () => {
    const furnished = buildRealEstateDetails({ propertyType: 'rental', letting: 'furnished' });
    expect(furnished).toMatchObject({ ok: true, details: { use: 'long_let', letting: 'furnished' } });
    const home = buildRealEstateDetails({ propertyType: 'main_residence', letting: 'furnished' });
    expect(home.ok && 'letting' in home.details).toBe(false);
    expect(buildRealEstateDetails({ propertyType: 'rental', letting: 'castle' as 'furnished' })).toEqual({ ok: false, error: 'invalid_letting' });
  });

  it('refuses a wrong postal code, Insee code, area or amount', () => {
    expect(buildRealEstateDetails({ propertyType: 'rental', postalCode: '6900' })).toEqual({ ok: false, error: 'invalid_postal_code' });
    expect(buildRealEstateDetails({ propertyType: 'rental', inseeCode: '2C001' })).toEqual({ ok: false, error: 'invalid_insee_code' });
    expect(buildRealEstateDetails({ propertyType: 'rental', inseeCode: '2a004' })).toMatchObject({ ok: true, details: { inseeCode: '2A004' } });
    expect(buildRealEstateDetails({ propertyType: 'rental', surfaceM2: 0 })).toEqual({ ok: false, error: 'invalid_surface' });
    expect(buildRealEstateDetails({ propertyType: 'rental', worksCost: -1 })).toEqual({ ok: false, error: 'invalid_amount' });
    expect(buildRealEstateDetails({ propertyType: 'castle' as never })).toEqual({ ok: false, error: 'invalid_property_type' });
  });

  it('reads the details of a property instrument only', () => {
    expect(realEstateDetailsOf({ details: flat() })?.commune).toBe('Lyon');
    expect(realEstateDetailsOf({ details: { kind: 'precious_metal', metal: 'gold', form: 'coin', fineness: 900, fineWeightGrams: 5.8 } })).toBeNull();
    expect(realEstateDetailsOf(undefined)).toBeNull();
    expect(isSharedProperty(flat())).toBe(true);
    expect(isSharedProperty({ nature: 'scpi' })).toBe(false);
  });

  it('accepts a share from just above 0 up to 100 %', () => {
    expect([50, 100, 0.01].every(isValidShare)).toBe(true);
    expect([0, 101, -5, Number.NaN, undefined].some(isValidShare)).toBe(false);
  });
});

describe('the purchase of a property', () => {
  it('records the share held, the price of the whole and the costs of that share', () => {
    expect(propertyPurchase({ details: flat(), price: 300_000, sharePercent: 50, fees: 2_000 }))
      .toEqual({ quantity: 0.5, unitPrice: 300_000, fees: 16_000 });
    expect(propertyPurchase({ details: flat(), price: 300_000 })).toEqual({ quantity: 1, unitPrice: 300_000, fees: 30_000 });
  });

  it('records SCPI parts by the unit', () => {
    expect(propertyPurchase({ details: { nature: 'scpi' }, price: 250, parts: 40, fees: 0 })).toEqual({ quantity: 40, unitPrice: 250, fees: 0 });
  });
});

describe('creating a property', () => {
  it('counts a flat held at 50 % for half its value, with the full cost of that half', async () => {
    const details = flat();
    const purchase = propertyPurchase({ details, price: 300_000, sharePercent: 50 });
    const result = await createManualAsset({
      type: 'real_estate', name: 'Appartement Lyon 3e', accountId: ACCOUNT, purchaseDate: '2020-06-15',
      ...purchase, details, currentValue: 320_000,
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    expect(result.instrument).toMatchObject({ type: 'real_estate', details, marketIdentifier: { symbol: expect.stringMatching(/^PROPERTY-/) } });

    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    expect(position).toMatchObject({ quantity: 0.5, type: 'RealEstate' });
    // Cost of the half: (300 000 + 24 000 + 6 000) / 2
    expect(position.quantity * position.avgCost).toBeCloseTo(165_000, 2);

    const [valued] = await refreshPositionPrices([position]);
    expect(valued.marketValue).toBeCloseTo(160_000, 2);
    expect(valued.unrealizedPL).toBeCloseTo(-5_000, 2);
    expect(getAssetClassConfig(valued.type).id).toBe('RealEstate');
  });

  it('refuses a share above the whole property and wrong details', async () => {
    const base = { type: 'real_estate' as const, name: 'Maison', accountId: ACCOUNT, purchaseDate: '2020-01-01', unitPrice: 200_000 };
    expect(await createManualAsset({ ...base, quantity: 2, details: flat() })).toEqual({ success: false, error: 'invalid_share' });
    expect(await createManualAsset({ ...base, quantity: 1, details: { kind: 'real_estate', propertyType: 'castle' } as never }))
      .toEqual({ success: false, error: 'invalid_details' });
    expect(db.getInstruments()).toHaveLength(0);
  });

  it('names SCPI parts apart from a property', () => {
    expect(manualAssetSymbol('real_estate', { kind: 'real_estate', nature: 'scpi' })).toMatch(/^SCPI-/);
    expect(manualAssetSymbol('real_estate', flat())).toMatch(/^PROPERTY-/);
  });

  it('keeps the details when the property is edited, and drops them when its class changes', () => {
    const instrument: Instrument = {
      id: 'ins-flat', ownerId: 'u', name: 'Flat', type: 'real_estate', details: flat(), marketIdentifier: { symbol: 'PROPERTY-ABC' },
      isMarketReady: true, denominationCurrency: 'EUR', createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
    };
    expect(applyInstrumentPatch(instrument, { name: 'Flat in Lyon' }).details).toEqual(flat());
    expect(applyInstrumentPatch(instrument, { type: 'collectible' }).details).toBeUndefined();
  });
});

describe('texts', () => {
  it('names every kind of property in English and French', () => {
    for (const texts of [enPortfolio.realEstate, frPortfolio.realEstate]) {
      for (const nature of PROPERTY_NATURES) expect(texts.natures[nature]).toBeTruthy();
      for (const use of PROPERTY_USES) expect(texts.uses[use]).toBeTruthy();
    }
  });
});

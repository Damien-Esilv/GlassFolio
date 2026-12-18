/**
 * Objects and vehicles (Epic E34, TGLA-280): details checked, a vehicle estimated by its depreciation curve
 * from its purchase or from a value entered by hand, and an object keeping its last estimate until the next.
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
  DEFAULT_DEPRECIATION, ageInYears, ageStart, buildVehicleDetails, depreciationFactor, estimateVehicleValue,
} from '../../../../src/services/portfolio/vehicleValuation';
import { COLLECTIBLE_CATEGORIES, buildCollectibleDetails } from '../../../../src/services/portfolio/collectibles';
import { estimateUnitValue, firstPurchase, userAnchor } from '../../../../src/services/portfolio/estimateValuation';
import { getValuationPoints, localDay, recordValuation } from '../../../../src/services/portfolio/valuationHistory';
import { createManualAsset } from '../../../../src/services/portfolio/manualAssetService';
import type { ValuationPoint } from '../../../../src/types';

const ACCOUNT = 'acc-home';

const yearsAgo = (years: number): string => {
  const now = new Date();
  return localDay(new Date(now.getFullYear() - years, now.getMonth(), now.getDate()));
};

const point = (date: string, value: number, origin: ValuationPoint['origin']): ValuationPoint => ({
  id: `vp-${date}-${origin}`, instrumentId: 'ins-car', date, value, currency: 'EUR', origin, createdAt: `${date}T00:00:00.000Z`,
});

beforeEach(async () => {
  localStorage.clear();
  resetYahooPause();
  clearPriceCache();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('vehicle@example.test', 'Vehicle-Depreciation-Test-Key-2026!#', 'Vehicle');
  db.saveInstitutes([{ id: 'inst-home', ownerId: 'u', name: 'Home', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-home', name: 'Things', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('depreciation curve', () => {
  it('loses 20 % the first year, then 15 % of what is left each year', () => {
    expect(depreciationFactor(0)).toBe(1);
    expect(depreciationFactor(0.5)).toBeCloseTo(0.9, 10);
    expect(depreciationFactor(1)).toBeCloseTo(0.8, 10);
    expect(depreciationFactor(2)).toBeCloseTo(0.68, 10);
    expect(depreciationFactor(3, { firstYearPercent: 10, yearlyPercent: 10 })).toBeCloseTo(0.729, 10);
  });

  it('counts the age by the calendar', () => {
    expect(ageInYears('2025-12-05', '2026-12-05')).toBe(1);
    expect(ageInYears('2024-01-01', '2024-07-01')).toBeCloseTo(182 / 366, 10);
    expect(ageInYears('2024-02-29', '2025-03-01')).toBe(1);
  });

  it('values a car bought 30 000 € a year ago at 24 000 € with the default curve', () => {
    expect(estimateVehicleValue({ anchorValue: 30_000, anchorDay: '2025-12-05', startDay: '2025-12-05', on: '2026-12-05' })).toBe(24_000);
  });

  it('counts a used vehicle from its first registration: it loses the yearly share only', () => {
    const start = ageStart('2024-06-01', 2020);
    expect(start).toBe('2020-01-01');
    expect(ageStart('2024-06-01', 2024)).toBe('2024-06-01');
    expect(estimateVehicleValue({ anchorValue: 15_000, anchorDay: '2024-06-01', startDay: start, on: '2025-06-01' })).toBeCloseTo(12_750, -1);
  });

  it('goes on from a value entered by hand, never above it', () => {
    expect(estimateVehicleValue({ anchorValue: 20_000, anchorDay: '2026-01-01', startDay: '2024-01-01', on: '2027-01-01' })).toBeCloseTo(17_000, 0);
    expect(estimateVehicleValue({ anchorValue: 20_000, anchorDay: '2026-01-01', startDay: '2024-01-01', on: '2025-01-01' })).toBe(20_000);
  });
});

describe('vehicle and object details', () => {
  it('keeps a changed curve only, and refuses a wrong year, mileage or loss', () => {
    expect(buildVehicleDetails({ make: ' Peugeot ', model: '308', year: 2022, mileageKm: 41_250.4 }))
      .toEqual({ ok: true, details: { kind: 'vehicle', make: 'Peugeot', model: '308', year: 2022, mileageKm: 41_250 } });
    expect(buildVehicleDetails({ firstYearPercent: 25, yearlyPercent: DEFAULT_DEPRECIATION.yearlyPercent }))
      .toEqual({ ok: true, details: { kind: 'vehicle', depreciation: { firstYearPercent: 25, yearlyPercent: 15 } } });
    expect(buildVehicleDetails({ year: new Date().getFullYear() + 1 })).toEqual({ ok: false, error: 'invalid_year' });
    expect(buildVehicleDetails({ mileageKm: -3 })).toEqual({ ok: false, error: 'invalid_mileage' });
    expect(buildVehicleDetails({ yearlyPercent: 100 })).toEqual({ ok: false, error: 'invalid_depreciation' });
  });

  it('describes an object by its category, brand, model, year and certificate', () => {
    expect(buildCollectibleDetails({ category: 'watch', brand: 'Omega', model: 'Speedmaster', year: 1969, hasCertificate: true }))
      .toEqual({ ok: true, details: { kind: 'collectible', category: 'watch', brand: 'Omega', model: 'Speedmaster', year: 1969, hasCertificate: true } });
    expect(buildCollectibleDetails({ category: 'boat' as never })).toEqual({ ok: false, error: 'invalid_category' });
    expect(buildCollectibleDetails({ category: 'wine', year: 99 })).toEqual({ ok: false, error: 'invalid_year' });
  });
});

describe('estimating a vehicle', () => {
  it('starts from the last value entered or confirmed, never from a daily estimate', () => {
    const points = [point('2026-01-01', 21_000, 'entry'), point('2026-06-01', 19_000, 'estimate')];
    expect(userAnchor(points)?.value).toBe(21_000);
    const estimate = estimateUnitValue({
      instrument: { type: 'vehicle', details: { kind: 'vehicle' } }, points, on: '2027-01-01',
      purchase: { day: '2025-01-01', unitPrice: 30_000, currency: 'EUR' },
    });
    expect(estimate?.value).toBeCloseTo(17_850, 0);
    expect(estimateUnitValue({ instrument: { type: 'collectible' }, points, purchase: null })).toBeNull();
  });

  it('values a car bought a year ago at 80 % of its price, and keeps the estimate of the day', async () => {
    const result = await createManualAsset({
      type: 'vehicle', name: 'Peugeot 308', accountId: ACCOUNT, purchaseDate: yearsAgo(1), quantity: 1, unitPrice: 30_000,
      details: { kind: 'vehicle', make: 'Peugeot', model: '308' },
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    expect(result.instrument.valuationMode).toBeUndefined();
    expect(firstPurchase(db.getUnifiedTransactions(), result.instrument.id, 'EUR')).toMatchObject({ day: yearsAgo(1), unitPrice: 30_000 });

    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    expect(position.valuationMode).toBe('estimate');
    const [valued] = await refreshPositionPrices([position]);
    expect(valued.marketValue).toBeCloseTo(24_000, 0);
    expect(valued.valuedAt).toBe(localDay());
    expect(getValuationPoints(result.instrument.id)).toMatchObject([{ origin: 'estimate', date: localDay() }]);

    // A value entered today replaces the curve
    recordValuation({ instrumentId: result.instrument.id, value: 26_000, currency: 'EUR', origin: 'entry' });
    const [corrected] = await refreshPositionPrices([position]);
    expect(corrected.marketValue).toBe(26_000);
  });
});

describe('an object valued by hand', () => {
  it('keeps its last estimate, with its date, until the next', async () => {
    const result = await createManualAsset({
      type: 'collectible', name: 'Omega Speedmaster', accountId: ACCOUNT, purchaseDate: yearsAgo(3), quantity: 1, unitPrice: 4_000,
      details: { kind: 'collectible', category: 'watch', brand: 'Omega' }, currentValue: 6_500, currentValueDate: yearsAgo(1),
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    const [valued] = await refreshPositionPrices([position]);
    expect(valued).toMatchObject({ marketValue: 6_500, valuedAt: yearsAgo(1), valuationMode: 'manual' });
  });

  it('refuses details of another class', async () => {
    expect(await createManualAsset({
      type: 'collectible', name: 'Watch', accountId: ACCOUNT, purchaseDate: yearsAgo(1), quantity: 1, unitPrice: 1,
      details: { kind: 'vehicle' },
    })).toEqual({ success: false, error: 'invalid_details' });
  });
});

describe('texts', () => {
  it('names every object category in English and French', () => {
    for (const category of COLLECTIBLE_CATEGORIES) {
      expect(enPortfolio.objects.categories[category]).toBeTruthy();
      expect(frPortfolio.objects.categories[category]).toBeTruthy();
    }
  });
});

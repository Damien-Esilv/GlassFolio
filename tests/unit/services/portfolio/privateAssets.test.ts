/**
 * Unlisted holdings and crowdfunding (Epic E34, TGLA-281): details checked and cleaned, start-up shares valued by
 * the last funding round under "Unlisted", a crowdfunding loan bought by the euro lent, and a distribution that
 * counts in the realized result.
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
  PRIVATE_VALUATION_BASES, PRIVATE_VEHICLES, buildPrivateEquityDetails, defaultValuationBasis, isLentAmount,
  privateEquityDetailsOf, valuationBasisOf,
} from '../../../../src/services/portfolio/privateAssets';
import { createManualAsset } from '../../../../src/services/portfolio/manualAssetService';
import { recordManualEntry } from '../../../../src/services/import/manualEntryService';
import { portfolioService } from '../../../../src/services/portfolioService';
import { getAssetClassConfig } from '../../../../src/constants/assetClasses';
import type { PrivateEquityDetails } from '../../../../src/types';

const ACCOUNT = 'acc-unlisted';

const details = (input: Parameters<typeof buildPrivateEquityDetails>[0]): PrivateEquityDetails => {
  const built = buildPrivateEquityDetails(input);
  if (built.ok === false) throw new Error(built.error);
  return built.details;
};

beforeEach(async () => {
  localStorage.clear();
  resetYahooPause();
  clearPriceCache();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('unlisted@example.test', 'Unlisted-Holdings-Test-Key-2026!#', 'Unlisted');
  db.saveInstitutes([{ id: 'inst-unlisted', ownerId: 'u', name: 'Unlisted', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-unlisted', name: 'Unlisted', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  // No market is asked for an unlisted holding
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('unlisted details', () => {
  it('keeps the company and platform, and stores the basis only when it is not the usual one', () => {
    expect(details({ vehicle: 'startup', company: '  Acme SAS ', platform: '' })).toEqual({ kind: 'private_equity', vehicle: 'startup', company: 'Acme SAS' });
    expect(details({ vehicle: 'startup', valuationBasis: 'estimate' })).toEqual({ kind: 'private_equity', vehicle: 'startup', valuationBasis: 'estimate' });
    expect(details({ vehicle: 'fcpi', valuationBasis: 'nav' })).toEqual({ kind: 'private_equity', vehicle: 'fcpi' });
  });

  it('keeps a rate and a maturity only for an amount lent', () => {
    expect(details({ vehicle: 'crowdfunding_loan', platform: 'October', annualRatePercent: 7.5, maturityDate: '2028-06-30' }))
      .toEqual({ kind: 'private_equity', vehicle: 'crowdfunding_loan', platform: 'October', annualRatePercent: 7.5, maturityDate: '2028-06-30' });
    expect(details({ vehicle: 'startup', annualRatePercent: 7.5, maturityDate: '2028-06-30' })).toEqual({ kind: 'private_equity', vehicle: 'startup' });
  });

  it('refuses an unknown vehicle or basis, a wrong rate or a wrong maturity', () => {
    expect(buildPrivateEquityDetails({ vehicle: 'hedge_fund' as never })).toEqual({ ok: false, error: 'invalid_vehicle' });
    expect(buildPrivateEquityDetails({ vehicle: 'startup', valuationBasis: 'guess' as never })).toEqual({ ok: false, error: 'invalid_basis' });
    expect(buildPrivateEquityDetails({ vehicle: 'crowdfunding_loan', annualRatePercent: -1 })).toEqual({ ok: false, error: 'invalid_rate' });
    expect(buildPrivateEquityDetails({ vehicle: 'crowdfunding_loan', annualRatePercent: 101 })).toEqual({ ok: false, error: 'invalid_rate' });
    expect(buildPrivateEquityDetails({ vehicle: 'crowdfunding_loan', maturityDate: 'soon' })).toEqual({ ok: false, error: 'invalid_maturity' });
  });

  it('gives each vehicle its usual basis and tells amounts lent from shares', () => {
    expect(defaultValuationBasis('startup')).toBe('last_round');
    expect(defaultValuationBasis('fip')).toBe('nav');
    expect(defaultValuationBasis('crowdfunding_real_estate')).toBe('estimate');
    expect(isLentAmount('crowdfunding_loan')).toBe(true);
    expect(isLentAmount('crowdfunding_equity')).toBe(false);
    expect(valuationBasisOf({ kind: 'private_equity', vehicle: 'fcpr' })).toBe('nav');
  });

  it('reads the details of an unlisted instrument only', () => {
    expect(privateEquityDetailsOf({ details: { kind: 'private_equity', vehicle: 'startup' } })?.vehicle).toBe('startup');
    expect(privateEquityDetailsOf({ details: { kind: 'vehicle' } })).toBeNull();
    expect(privateEquityDetailsOf(undefined)).toBeNull();
  });
});

describe('holding unlisted assets', () => {
  it('shows start-up shares under "Unlisted" at the price of the last round, with its date', async () => {
    const result = await createManualAsset({
      type: 'private_equity', name: 'Acme SAS', accountId: ACCOUNT, purchaseDate: '2022-03-01',
      quantity: 200, unitPrice: 25, details: details({ vehicle: 'startup', company: 'Acme SAS' }),
      currentValue: 40, currentValueDate: '2025-09-15',
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;

    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    expect(position).toMatchObject({ quantity: 200, type: 'PrivateEquity' });
    const [valued] = await refreshPositionPrices([position]);
    expect(valued.marketValue).toBeCloseTo(8_000, 2);
    expect(valued.unrealizedPL).toBeCloseTo(3_000, 2);
    expect(valued.valuedAt).toBe('2025-09-15');
    expect(getAssetClassConfig(valued.type).id).toBe('PrivateEquity');
  });

  it('buys a crowdfunding loan by the euro lent, so a default shows as a value below 1', async () => {
    const result = await createManualAsset({
      type: 'private_equity', name: 'Projet Lyon', accountId: ACCOUNT, purchaseDate: '2024-01-10',
      quantity: 2_000, unitPrice: 1, details: details({ vehicle: 'crowdfunding_loan', annualRatePercent: 9 }),
      currentValue: 0.5, currentValueDate: '2025-10-01',
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    const [position] = db.getPositions().filter(item => item.instrumentId === result.instrument.id);
    const [valued] = await refreshPositionPrices([position]);
    expect(valued.marketValue).toBeCloseTo(1_000, 2);
    expect(valued.unrealizedPL).toBeCloseTo(-1_000, 2);
  });

  it('counts a distribution in the realized result', async () => {
    const result = await createManualAsset({
      type: 'private_equity', name: 'FCPI Innovation', accountId: ACCOUNT, purchaseDate: '2021-05-01',
      quantity: 100, unitPrice: 100, details: details({ vehicle: 'fcpi' }),
    });
    expect(result.success).toBe(true);
    if (result.success === false) return;
    expect((await portfolioService.getRealizedPL('EUR')).total).toBe(0);

    const entry = await recordManualEntry({
      accountId: ACCOUNT, kind: 'dividend', date: '2025-06-30', symbol: result.instrument.marketIdentifier.symbol, amount: 1_200, tax: 200,
    });
    expect(entry.success).toBe(true);

    const realized = await portfolioService.getRealizedPL('EUR');
    expect(realized.total).toBeCloseTo(1_000, 2);
    expect(realized.byMonth).toEqual([{ month: '2025-06', value: 1_000 }]);
  });
});

describe('texts', () => {
  it('names every vehicle and basis in English and French', () => {
    for (const vehicle of PRIVATE_VEHICLES) {
      expect(enPortfolio.unlisted.vehicles[vehicle]).toBeTruthy();
      expect(frPortfolio.unlisted.vehicles[vehicle]).toBeTruthy();
    }
    for (const basis of PRIVATE_VALUATION_BASES) {
      expect(enPortfolio.unlisted.bases[basis]).toBeTruthy();
      expect(frPortfolio.unlisted.bases[basis]).toBeTruthy();
    }
  });
});

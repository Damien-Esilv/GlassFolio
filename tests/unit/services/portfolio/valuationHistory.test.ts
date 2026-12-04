/**
 * Dated valuation history of the assets not priced by the market (Epic E34, TGLA-276).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { LEGACY_MANUAL_PRICE_HISTORY_KEY, MANUAL_PRICE_HISTORY_KEY } from '../../../../src/services/storage/storageKeys';
import { portfolioService } from '../../../../src/services/portfolioService';
import { instrumentService } from '../../../../src/services/instrumentService';
import {
  ValuationError,
  confirmValuation,
  dayTime,
  deleteValuation,
  getValuationPoints,
  latestValuation,
  localDay,
  migrateLegacyManualPrices,
  moveValuations,
  recordValuation,
  sampleCurve,
  toDay,
  updateValuation,
  valuationAnchors,
  valueOnCurve,
} from '../../../../src/services/portfolio/valuationHistory';
import type { Instrument, InstrumentType } from '../../../../src/types';

const instrument = (id: string, symbol: string, type: InstrumentType = 'real_estate', currency = 'EUR'): Instrument => ({
  id, ownerId: 'u', name: symbol, type, marketIdentifier: { symbol }, isMarketReady: false,
  denominationCurrency: currency, createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
});

const daysAgo = (days: number): string => {
  const now = new Date();
  return localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
};

const codeOf = (action: () => unknown): string | undefined => {
  try {
    action();
    return undefined;
  } catch (err: unknown) {
    return err instanceof ValuationError ? err.code : 'other';
  }
};

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('valuation@example.test', 'Valuation-Test-Key-2026!#xx', 'Valuation');
  db.saveInstruments([instrument('ins-flat', 'FLAT-LYON'), instrument('ins-coin', 'NAPOLEON', 'precious_metal')]);
});

afterEach(() => vi.unstubAllGlobals());

describe('days', () => {
  it('reads a day or a full ISO time as a local day and refuses impossible dates', () => {
    expect(toDay('2025-06-01')).toBe('2025-06-01');
    expect(toDay('2025-02-30')).toBeNull();
    expect(toDay('not a date')).toBeNull();
    expect(toDay(new Date(2025, 5, 1, 15, 30).toISOString())).toBe('2025-06-01');
    expect(dayTime('2025-06-01')).toBe(new Date(2025, 5, 1).getTime());
  });
});

describe('recording values', () => {
  it('records a dated value in the asset currency, and one value per day', () => {
    const first = recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000, note: 'agence' });
    expect(first).toMatchObject({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000, currency: 'EUR', origin: 'entry', note: 'agence' });

    const replaced = recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 255000 });
    expect(replaced.id).toBe(first.id);
    expect(replaced.note).toBeUndefined();
    expect(getValuationPoints('ins-flat')).toHaveLength(1);
    expect(getValuationPoints('ins-flat')[0].value).toBe(255000);
  });

  it('dates a value today when no date is given', () => {
    expect(recordValuation({ instrumentId: 'ins-coin', value: 420 }).date).toBe(localDay());
  });

  it('refuses an unknown asset, a future date, a value of zero or less and a bad currency', () => {
    expect(codeOf(() => recordValuation({ instrumentId: 'nope', value: 1 }))).toBe('instrument_not_found');
    expect(codeOf(() => recordValuation({ instrumentId: 'ins-flat', date: daysAgo(-2), value: 1 }))).toBe('future_date');
    expect(codeOf(() => recordValuation({ instrumentId: 'ins-flat', date: '2025-13-01', value: 1 }))).toBe('invalid_date');
    expect(codeOf(() => recordValuation({ instrumentId: 'ins-flat', value: 0 }))).toBe('invalid_value');
    expect(codeOf(() => recordValuation({ instrumentId: 'ins-flat', value: Number.NaN }))).toBe('invalid_value');
    expect(codeOf(() => recordValuation({ instrumentId: 'ins-flat', value: 1, currency: 'EURO' }))).toBe('invalid_currency');
    expect(db.getValuationPoints()).toEqual([]);
  });

  it('edits a value (an estimate changed by hand becomes an entry) and refuses a day already taken', () => {
    const june = recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000, origin: 'estimate' });
    recordValuation({ instrumentId: 'ins-flat', date: '2025-09-01', value: 260000 });

    expect(updateValuation(june.id, { value: 252000 })).toMatchObject({ value: 252000, origin: 'entry' });
    expect(codeOf(() => updateValuation(june.id, { date: '2025-09-01' }))).toBe('date_taken');
    expect(updateValuation(june.id, { date: '2025-07-01', note: 'notaire' })).toMatchObject({ date: '2025-07-01', note: 'notaire' });
    expect(codeOf(() => updateValuation('missing', { value: 1 }))).toBe('not_found');
  });

  it('deletes a value: the asset is valued with the previous one', () => {
    recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000 });
    const later = recordValuation({ instrumentId: 'ins-flat', date: '2025-09-01', value: 260000 });
    deleteValuation(later.id);
    expect(latestValuation(getValuationPoints('ins-flat'))?.value).toBe(250000);
    expect(codeOf(() => deleteValuation(later.id))).toBe('not_found');
  });

  it('"keep the value" records the latest value again today, as a confirmation', () => {
    expect(codeOf(() => confirmValuation('ins-flat'))).toBe('not_found');
    recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000 });
    const confirmed = confirmValuation('ins-flat');
    expect(confirmed).toMatchObject({ date: localDay(), value: 250000, origin: 'confirmed' });
    // Twice the same day changes nothing
    expect(confirmValuation('ins-flat').id).toBe(confirmed.id);
  });

  it('the current value is the latest one on or before the date shown', () => {
    recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000 });
    recordValuation({ instrumentId: 'ins-flat', date: '2025-09-01', value: 260000 });
    const points = getValuationPoints('ins-flat');
    expect(latestValuation(points, dayTime('2025-07-15'))?.value).toBe(250000);
    expect(latestValuation(points, dayTime('2025-05-01'))).toBeUndefined();
    expect(latestValuation(points)?.value).toBe(260000);
  });

  it('moves the values of an asset merged into another one, keeping the target value on a shared day', () => {
    recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 1 });
    recordValuation({ instrumentId: 'ins-flat', date: '2025-07-01', value: 2 });
    recordValuation({ instrumentId: 'ins-coin', date: '2025-06-01', value: 3 });
    moveValuations('ins-flat', 'ins-coin');
    expect(getValuationPoints('ins-flat')).toEqual([]);
    expect(getValuationPoints('ins-coin').map(point => [point.date, point.value])).toEqual([['2025-06-01', 3], ['2025-07-01', 2]]);
  });

  it('merging two assets in the asset dialog keeps the values', async () => {
    db.saveInstruments([...db.getInstruments(), instrument('ins-flat-2', 'FLAT-LYON-2')]);
    recordValuation({ instrumentId: 'ins-flat-2', date: '2025-06-01', value: 9 });
    await instrumentService.mergeInstruments('ins-flat-2', 'ins-flat');
    expect(getValuationPoints('ins-flat').map(point => point.value)).toEqual([9]);
  });
});

describe('curves', () => {
  it('goes straight from one value to the next, flat before the first and after the last', () => {
    const anchors = [{ time: 0, value: 100 }, { time: 10, value: 200 }, { time: 20, value: 150 }];
    expect(valueOnCurve(anchors, -5)).toBe(100);
    expect(valueOnCurve(anchors, 5)).toBe(150);
    expect(valueOnCurve(anchors, 15)).toBe(175);
    expect(valueOnCurve(anchors, 30)).toBe(150);
    expect(valueOnCurve([], 1)).toBeNull();
    expect(sampleCurve(anchors, 0, 20, 3).map(point => point.price)).toEqual([100, 200, 150]);
  });

  it('starts at the purchase cost before the first dated value', () => {
    recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000 });
    const anchors = valuationAnchors(getValuationPoints('ins-flat'), point => point.value, { start: { time: dayTime('2025-01-15'), value: 200000 } });
    expect(anchors.map(anchor => anchor.value)).toEqual([200000, 250000]);
  });
});

describe('migration of the symbol-keyed manual prices', () => {
  it('moves each price to the asset of its symbol, one per day, and keeps a symbol with no asset yet', () => {
    appStorage.setItem(MANUAL_PRICE_HISTORY_KEY, JSON.stringify({
      'FLAT-LYON': [
        { date: new Date(2025, 5, 1, 9).toISOString(), price: 240000 },
        { date: new Date(2025, 5, 1, 18).toISOString(), price: 250000 },
        { date: new Date(2025, 8, 1, 12).toISOString(), price: 260000 },
      ],
      NAPOLEON: [{ date: new Date(2025, 2, 3, 12).toISOString(), price: 410 }],
      'NOT-YET': [{ date: new Date(2025, 2, 3, 12).toISOString(), price: 7 }],
      BROKEN: [{ date: 'x', price: -1 }],
    }));

    const flat = getValuationPoints('ins-flat');
    expect(flat.map(point => [point.date, point.value, point.origin, point.currency])).toEqual([
      ['2025-06-01', 250000, 'entry', 'EUR'],
      ['2025-09-01', 260000, 'entry', 'EUR'],
    ]);
    expect(getValuationPoints('ins-coin').map(point => point.value)).toEqual([410]);
    expect(JSON.parse(appStorage.getItem(MANUAL_PRICE_HISTORY_KEY) ?? '{}')).toEqual({
      'NOT-YET': [{ date: new Date(2025, 2, 3, 12).toISOString(), price: 7 }],
    });

    // The asset appears later: its price moves then, and the old record goes once empty
    db.saveInstruments([...db.getInstruments(), instrument('ins-later', 'NOT-YET', 'collectible')]);
    expect(getValuationPoints('ins-later').map(point => point.value)).toEqual([7]);
    expect(appStorage.getItem(MANUAL_PRICE_HISTORY_KEY)).toBeNull();
    // Running again adds nothing
    expect(migrateLegacyManualPrices()).toBe(0);
    expect(getValuationPoints()).toHaveLength(4);
  });

  it('reads the plaintext record of older builds and deletes it', () => {
    appStorage.getBacking().setItem(LEGACY_MANUAL_PRICE_HISTORY_KEY, JSON.stringify({ NAPOLEON: [{ date: '2026-01-01T12:00:00.000Z', price: 440 }] }));
    expect(getValuationPoints('ins-coin').map(point => point.value)).toEqual([440]);
    expect(appStorage.getBacking().getItem(LEGACY_MANUAL_PRICE_HISTORY_KEY)).toBeNull();
  });
});

describe('positions and the dashboard curve', () => {
  const buy = {
    id: 'tx-flat', ownerId: 'u', accountId: 'acc-1', instrumentId: 'ins-flat', batchId: 'batch-1', rowHash: 'h-flat',
    sourceOrigin: 'MANUAL', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: '2025-01-15T12:00:00.000Z', type: 'BUY', rawType: 'BUY', rawLabel: '',
    amountPrimary: '-200000', assetSymbol: 'FLAT-LYON', quantity: '1', priceUnit: '200000', originalCurrency: 'EUR',
    createdAt: '2025-01-15T12:00:00.000Z', updatedAt: '2025-01-15T12:00:00.000Z', version: 1,
  } as never;

  it('a value entered on 01/06/2025 values the position and shows at that date in the curve, without noise', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    db.saveUnifiedTransactions([buy]);
    recordValuation({ instrumentId: 'ins-flat', date: '2025-06-01', value: 250000 });
    await portfolioService.recalculatePositions();

    const [position] = await portfolioService.getPositions();
    expect(position).toMatchObject({ symbol: 'FLAT-LYON', lastPrice: 250000, marketValue: 250000, unrealizedPL: 50000 });

    const summary = await portfolioService.getDashboardSummary('ALL', 'EUR', 'fr-FR', 'DD/MM/YYYY', { chartMode: 'historical' });
    const values = summary.chartData.map(point => point.value);
    const start = dayTime('2025-01-15');
    const step = (Date.now() - start) / (values.length - 1);
    values.forEach((value, i) => {
      const time = start + i * step;
      if (time >= dayTime('2025-06-01')) expect(value).toBe(250000);
      else expect(value).toBeLessThanOrEqual(250000);
      if (i > 0) expect(value).toBeGreaterThanOrEqual(values[i - 1]);
    });
  });
});

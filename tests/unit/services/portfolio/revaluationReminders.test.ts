/**
 * Reminders to update a value (Epic E34, TGLA-282): due dates, the class defaults, a reminder that does not come
 * back the next day once closed, "Keep the value" and "Don't remind me again", and the stones of a jewel.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import enNotifications from '../../../../locales/en/notifications.json';
import frNotifications from '../../../../locales/fr/notifications.json';
import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { alertService } from '../../../../src/services/alertService';
import {
  addMonths, defaultIntervalMonths, dueDay, hasUnvaluedStones, keepCurrentValue, monthsBetween, reminderOf, reminderToStore,
  remindersApply, revaluationAlertCandidates, revaluationKey, setRevaluationReminder, stonesKey,
} from '../../../../src/services/portfolio/revaluationReminders';
import { createManualAsset } from '../../../../src/services/portfolio/manualAssetService';
import { getValuationPoints, recordValuation } from '../../../../src/services/portfolio/valuationHistory';

const ACCOUNT = 'acc-assets';

const setNow = (iso: string): void => { vi.setSystemTime(new Date(iso)); };

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('reminders@example.test', 'Revaluation-Reminders-Test-Key-2026!#', 'Reminders');
  db.saveInstitutes([{ id: 'inst-assets', ownerId: 'u', name: 'Assets', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-assets', name: 'Assets', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow('2025-02-01T12:00:00');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const addFlat = async (purchaseDate = '2024-01-15'): Promise<string> => {
  const result = await createManualAsset({
    type: 'real_estate', name: 'Studio Nantes', accountId: ACCOUNT, purchaseDate, quantity: 1, unitPrice: 150_000,
    details: { kind: 'real_estate', nature: 'apartment', use: 'long_let' },
  });
  if (result.success === false) throw new Error(result.error);
  return result.instrument.id;
};

const reminders = (alerts: { dedupKey?: string }[]): string[] =>
  alerts.map(alert => alert.dedupKey ?? '').filter(key => key.startsWith('revaluation-') || key.startsWith('stones-value-'));

describe('dates', () => {
  it('adds months and keeps the end of a shorter month', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2025-11-15', 3)).toBe('2026-02-15');
  });

  it('counts whole months', () => {
    expect(monthsBetween('2024-01-15', '2025-01-14')).toBe(11);
    expect(monthsBetween('2024-01-15', '2025-01-15')).toBe(12);
    expect(monthsBetween('2025-03-01', '2025-01-01')).toBe(0);
  });

  it('finds the last reminder due, and none before the first one', () => {
    expect(dueDay('2025-01-10', 6, '2025-07-09')).toBeNull();
    expect(dueDay('2025-01-10', 6, '2025-07-10')).toBe('2025-07-10');
    expect(dueDay('2025-01-10', 6, '2025-12-31')).toBe('2025-07-10');
    expect(dueDay('2025-01-10', 6, '2026-01-10')).toBe('2026-01-10');
  });
});

describe('which assets and how often', () => {
  it('reminds assets valued by hand or estimated, never a quoted price', () => {
    expect(remindersApply({ type: 'real_estate' })).toBe(true);
    expect(remindersApply({ type: 'vehicle' })).toBe(true);
    expect(remindersApply({ type: 'stock' })).toBe(false);
    expect(remindersApply({ type: 'stock', valuationMode: 'manual' })).toBe(true);
    expect(remindersApply({ type: 'precious_metal', valuationMode: 'reference' })).toBe(false);
    expect(remindersApply({ type: 'cash' })).toBe(false);
  });

  it('takes 6 months for an unlisted holding, 12 for the rest, or the asset’s own interval', () => {
    expect(defaultIntervalMonths('private_equity')).toBe(6);
    expect(defaultIntervalMonths('collectible')).toBe(12);
    expect(reminderOf({ type: 'real_estate' })).toEqual({ intervalMonths: 12, off: false });
    expect(reminderOf({ type: 'real_estate', revaluationReminder: { intervalMonths: 3 } })).toEqual({ intervalMonths: 3, off: false });
    expect(reminderOf({ type: 'real_estate', revaluationReminder: { intervalMonths: 0, off: true } })).toEqual({ intervalMonths: 12, off: true });
  });

  it('stores nothing for the default choice', () => {
    expect(reminderToStore('real_estate', { intervalMonths: 12, off: false })).toBeNull();
    expect(reminderToStore('real_estate', { intervalMonths: 9, off: false })).toEqual({ intervalMonths: 9 });
    expect(reminderToStore('private_equity', { intervalMonths: 6, off: true })).toEqual({ off: true });
  });
});

describe('the reminder of an asset', () => {
  it('comes one interval after the purchase, offers its three actions, and only once', async () => {
    const id = await addFlat();
    const [alert] = revaluationAlertCandidates(new Date().toISOString());
    expect(alert).toMatchObject({
      dedupKey: revaluationKey(id, '2025-01-15'),
      actionUrl: `/positions?revalue=${id}`,
      quickActions: ['revaluation_keep', 'revaluation_off'],
      params: { asset: 'Studio Nantes', count: 12, instrumentId: id },
    });

    const first = (await alertService.evaluateSmartAlerts({ positions: [], totalPortfolioValue: 0 }))!;
    expect(reminders(first.newAlerts)).toEqual([revaluationKey(id, '2025-01-15')]);

    // Closed (the cross): not back the next day
    await alertService.deleteAlert(first.newAlerts.find(a => a.dedupKey === revaluationKey(id, '2025-01-15'))!.id);
    setNow('2025-02-02T12:00:00');
    expect(reminders((await alertService.evaluateSmartAlerts({ positions: [], totalPortfolioValue: 0 }))!.newAlerts)).toEqual([]);

    // One interval later, the next one
    setNow('2026-01-20T12:00:00');
    expect(reminders((await alertService.evaluateSmartAlerts({ positions: [], totalPortfolioValue: 0 }))!.newAlerts)).toEqual([revaluationKey(id, '2026-01-15')]);
  });

  it('starts over from a value the user entered', async () => {
    const id = await addFlat();
    recordValuation({ instrumentId: id, value: 160_000, currency: 'EUR', date: '2024-12-01' });
    expect(revaluationAlertCandidates(new Date().toISOString())).toEqual([]);
  });

  it('"Keep the value" confirms the value shown today, so no reminder is due', async () => {
    const id = await addFlat();
    expect(await keepCurrentValue(id)).toEqual({ success: true });
    expect(getValuationPoints(id)).toMatchObject([{ date: '2025-02-01', value: 150_000, origin: 'confirmed' }]);
    expect(revaluationAlertCandidates(new Date().toISOString())).toEqual([]);
    expect(await keepCurrentValue('ins-unknown')).toEqual({ success: false, error: 'instrument_not_found' });
  });

  it('"Don\'t remind me again" stops the reminders until switched back on', async () => {
    const id = await addFlat();
    expect(await setRevaluationReminder(id, { off: true })).toEqual({ success: true });
    expect(db.getInstruments().find(item => item.id === id)?.revaluationReminder).toEqual({ off: true });
    expect(revaluationAlertCandidates(new Date().toISOString())).toEqual([]);

    await setRevaluationReminder(id, { off: false, intervalMonths: 3 });
    expect(db.getInstruments().find(item => item.id === id)?.revaluationReminder).toEqual({ intervalMonths: 3 });
    expect(revaluationAlertCandidates(new Date().toISOString()).map(alert => alert.dedupKey)).toEqual([revaluationKey(id, '2025-01-15')]);
  });

  it('asks once for the value of the stones of a jewel', async () => {
    expect(hasUnvaluedStones({ details: { kind: 'precious_metal', metal: 'gold', form: 'jewellery', fineness: 750, fineWeightGrams: 3, stones: [{ type: 'diamond', count: 1 }] } })).toBe(true);
    expect(hasUnvaluedStones({ details: { kind: 'precious_metal', metal: 'gold', form: 'jewellery', fineness: 750, fineWeightGrams: 3, stones: [{ type: 'diamond', count: 1, value: 400 }] } })).toBe(false);

    const result = await createManualAsset({
      type: 'precious_metal', name: 'Bague', accountId: ACCOUNT, purchaseDate: '2024-06-01', quantity: 1, unitPrice: 900,
      details: { kind: 'precious_metal', metal: 'gold', form: 'jewellery', fineness: 750, fineWeightGrams: 3, grossWeightGrams: 4, stones: [{ type: 'diamond', count: 1, caratWeight: 0.3 }] },
    });
    if (result.success === false) throw new Error(result.error);
    expect(revaluationAlertCandidates(new Date().toISOString()).map(alert => alert.dedupKey)).toEqual([stonesKey(result.instrument.id)]);
  });
});

describe('texts', () => {
  it('has the reminder texts and actions in English and French', () => {
    for (const texts of [enNotifications, frNotifications]) {
      expect(texts.engine.revaluationTitle).toBeTruthy();
      expect(texts.engine.revaluation_other).toContain('{{count}}');
      expect(texts.quickActions.revaluation_keep).toBeTruthy();
      expect(texts.quickActions.revaluation_off).toBeTruthy();
    }
  });
});

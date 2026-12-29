/**
 * AI tools for assets held outside the market (Epic E34, TGLA-285): create_manual_asset, list_manual_assets,
 * set_revaluation_reminder and confirm_asset_value.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../../src/services/db';
import { vaultService } from '../../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../../src/services/security/authService';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import '../../../../../src/services/ai/tools';
import {
  confirmAssetValueTool, createManualAssetTool, listManualAssetsTool, setRevaluationReminderTool, simulatePreciousSaleTool,
} from '../../../../../src/services/ai/tools/manualAssetTools';
import { getValuationPoints } from '../../../../../src/services/portfolio/valuationHistory';
import { updateInstrumentTool } from '../../../../../src/services/ai/tools/instrumentTools';

const ACCOUNT = 'acc-assets';

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('asset-tools@example.test', 'Manual-Asset-Tools-Key-2026!#', 'Assets');
  db.saveInstitutes([{ id: 'inst-assets', ownerId: 'u', name: 'Assets', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-assets', name: 'Assets', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-02-01T12:00:00'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const addFlat = async () => {
  const result = await createManualAssetTool.execute({
    type: 'real_estate', name: 'Studio Nantes', accountId: ACCOUNT, purchaseDate: '2024-01-15', quantity: 0.5, unitPrice: 200_000,
    details: { kind: 'real_estate', nature: 'apartment', use: 'long_let', surfaceM2: 25 },
  });
  if (result.success === false) throw new Error(result.error);
  return result;
};

describe('manual asset AI tools', () => {
  it('are registered; the write tools require human confirmation', () => {
    expect(aiToolRegistry.getTool('list_manual_assets')?.requiresConfirmation).toBeFalsy();
    for (const name of ['create_manual_asset', 'set_revaluation_reminder', 'confirm_asset_value']) {
      expect(aiToolRegistry.getTool(name)?.requiresConfirmation).toBe(true);
    }
  });

  it('adds a half share of a flat and lists it with its value and reminder', async () => {
    const flat = await addFlat();
    expect(flat).toMatchObject({ success: true, addedToExisting: false });

    const { assets } = await listManualAssetsTool.execute({});
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      instrumentId: flat.instrumentId, type: 'real_estate', valuationMode: 'manual', quantity: 0.5, value: 100_000, costBasis: 100_000,
      details: { kind: 'real_estate', nature: 'apartment', use: 'long_let', surfaceM2: 25 },
      reminder: { applies: true, intervalMonths: 12, off: false, lastValueDay: '2024-01-15', dueDay: '2025-01-15', nextDueDay: '2026-01-15' },
    });
    expect((await listManualAssetsTool.execute({ type: 'vehicle' })).assets).toEqual([]);
  });

  it('puts an asset in the physical assets account when none is given, and adds the same coin to the one held', async () => {
    const coin = {
      type: 'precious_metal' as const, name: 'Napoléon 20 F', purchaseDate: '2024-06-01', quantity: 2, unitPrice: 450,
      details: { kind: 'precious_metal' as const, metal: 'gold' as const, form: 'coin' as const, productId: 'napoleon_20f', fineness: 900, fineWeightGrams: 5.806, grossWeightGrams: 6.45 },
    };
    const first = await createManualAssetTool.execute(coin);
    expect(first.success).toBe(true);
    expect(db.getAccounts().some(account => account.id !== ACCOUNT && account.type === 'other')).toBe(true);

    const second = await createManualAssetTool.execute({ ...coin, quantity: 1 });
    expect(second).toMatchObject({ success: true, addedToExisting: true });
    if (first.success && second.success) expect(second.instrumentId).toBe(first.instrumentId);
  });

  it('refuses details that do not fit the class and a share above the whole property', async () => {
    const wrong = await createManualAssetTool.execute({
      type: 'vehicle', name: 'Clio', accountId: ACCOUNT, purchaseDate: '2024-01-01', unitPrice: 15_000,
      details: { kind: 'real_estate', nature: 'apartment', use: 'long_let' },
    });
    expect(wrong).toMatchObject({ success: false, error: 'invalid_details' });
    const tooMuch = await createManualAssetTool.execute({
      type: 'real_estate', name: 'Maison', accountId: ACCOUNT, purchaseDate: '2024-01-01', quantity: 2, unitPrice: 300_000,
      details: { kind: 'real_estate', nature: 'apartment', use: 'main_residence' },
    });
    expect(tooMuch).toMatchObject({ success: false, error: 'invalid_share' });
    expect(db.getInstruments()).toEqual([]);
  });

  it('adds "my 5 Napoléons bought in 2020" from the catalog id alone', async () => {
    const result = await createManualAssetTool.execute({
      type: 'precious_metal', name: 'Napoléon 20 F', purchaseDate: '2020-03-01', quantity: 5, unitPrice: 280,
      details: { kind: 'precious_metal', productId: 'napoleon_20f' } as never,
    });
    expect(result).toMatchObject({ success: true, symbol: 'XAU-NAPOLEON-20F' });
    const coin = db.getInstruments()[0];
    expect(coin.details).toMatchObject({ metal: 'gold', form: 'coin', fineness: 900, fineWeightGrams: 5.806, grossWeightGrams: 6.4516 });
    expect(coin.valuationMode).toBe('reference');
  });

  it('adds the value of the stones of a jewel with update_instrument', async () => {
    const ring = await createManualAssetTool.execute({
      type: 'precious_metal', name: 'Bague', accountId: ACCOUNT, purchaseDate: '2024-06-01', unitPrice: 900,
      details: { kind: 'precious_metal', metal: 'gold', form: 'jewellery', fineness: 750, fineWeightGrams: 3, grossWeightGrams: 4, stones: [{ type: 'diamond', count: 1, caratWeight: 0.3 }] },
    });
    if (ring.success === false) throw new Error(ring.error);
    const details = { kind: 'precious_metal' as const, metal: 'gold' as const, form: 'jewellery' as const, fineness: 750, fineWeightGrams: 3, grossWeightGrams: 4, stones: [{ type: 'diamond' as const, count: 1, caratWeight: 0.3, value: 400 }] };
    expect((await updateInstrumentTool.execute({ instrumentId: ring.instrumentId, details })).success).toBe(true);
    expect(db.getInstruments().find(item => item.id === ring.instrumentId)?.details).toEqual(details);
  });

  it('sets the reminder interval, turns it off, and refuses a bad interval', async () => {
    const { instrumentId } = await addFlat();
    expect((await setRevaluationReminderTool.execute({ instrumentId, intervalMonths: 0 })).success).toBe(false);
    expect((await setRevaluationReminderTool.execute({ instrumentId })).success).toBe(false);
    expect((await setRevaluationReminderTool.execute({ instrumentId: 'nope', intervalMonths: 6 })).success).toBe(false);

    const six = await setRevaluationReminderTool.execute({ instrumentId, intervalMonths: 6 });
    expect(six).toMatchObject({ success: true });
    expect(six.message).toContain('2025-07-15');
    expect(db.getInstruments().find(item => item.id === instrumentId)?.revaluationReminder).toEqual({ intervalMonths: 6 });

    expect((await setRevaluationReminderTool.execute({ instrumentId, off: true })).message).toContain('off');
    expect((await listManualAssetsTool.execute({})).assets[0].reminder).toMatchObject({ off: true, intervalMonths: 6 });
  });

  it('refuses reminders on an asset priced by a metal price', async () => {
    const coin = await createManualAssetTool.execute({
      type: 'precious_metal', name: 'Lingot 100 g', accountId: ACCOUNT, purchaseDate: '2024-06-01', unitPrice: 7_000,
      details: { kind: 'precious_metal', metal: 'gold', form: 'bar', fineness: 999.9, fineWeightGrams: 100, grossWeightGrams: 100 },
    });
    if (coin.success === false) throw new Error(coin.error);
    expect((await setRevaluationReminderTool.execute({ instrumentId: coin.instrumentId, intervalMonths: 6 })).success).toBe(false);
  });

  it('confirms the current value as of today', async () => {
    const { instrumentId } = await addFlat();
    expect((await confirmAssetValueTool.execute({ instrumentId })).success).toBe(true);
    expect(getValuationPoints(instrumentId)).toMatchObject([{ date: '2025-02-01', value: 200_000, origin: 'confirmed' }]);
    expect((await listManualAssetsTool.execute({})).assets[0].reminder).toMatchObject({ lastValueDay: '2025-02-01', nextDueDay: '2026-02-01' });
    expect((await confirmAssetValueTool.execute({ instrumentId: 'nope' })).success).toBe(false);
  });
});

describe('simulate_precious_sale', () => {
  it('is read-only and simulates a hypothetical sale of gold coins', async () => {
    expect(aiToolRegistry.getTool('simulate_precious_sale')?.requiresConfirmation).toBeFalsy();
    const result = await simulatePreciousSaleTool.execute({ category: 'metal', salePrice: 10_000, saleDate: '2025-06-01' });
    expect(result).toMatchObject({ success: true, simulation: { best: 'flat', tax: 1_150, form: '2091' } });
    expect((await simulatePreciousSaleTool.execute({})).success).toBe(false);
  });

  it('sells the Napoléons held at their value, with the invoice recorded on them', async () => {
    const coins = await createManualAssetTool.execute({
      type: 'precious_metal', name: 'Napoléon 20 F', accountId: ACCOUNT, purchaseDate: '2005-03-01', quantity: 5, unitPrice: 100,
      details: { kind: 'precious_metal', metal: 'gold', form: 'coin', productId: 'napoleon_20f', fineness: 900, fineWeightGrams: 5.806, hasInvoice: true },
    });
    if (coins.success === false) throw new Error(coins.error);
    // Held 19 full years on 2025-02-01: 85 % abatement makes the gains regime the cheaper one
    const result = await simulatePreciousSaleTool.execute({ instrumentId: coins.instrumentId, salePrice: 2_500 });
    expect(result).toMatchObject({ success: true, simulation: { category: 'metal', salePrice: 2_500, best: 'gains', gains: { yearsHeld: 19, gain: 2_000 } } });
    const flat = await simulatePreciousSaleTool.execute({ instrumentId: coins.instrumentId, salePrice: 2_500, hasProof: false });
    expect(flat).toMatchObject({ success: true, simulation: { best: 'flat', tax: 287.5 } });

    const { instrumentId } = await addFlat();
    expect(await simulatePreciousSaleTool.execute({ instrumentId })).toMatchObject({ success: false, error: 'not_a_precious_good' });
  });
});

/**
 * AI tools for the dated values of an asset (TGLA-276): list_valuation_history (read), record_valuation
 * and delete_valuation (need confirmation).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../../src/services/db';
import { vaultService } from '../../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../../src/services/security/authService';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import '../../../../../src/services/ai/tools';
import { deleteValuationTool, listValuationHistoryTool, recordValuationTool } from '../../../../../src/services/ai/tools/valuationTools';
import type { Instrument } from '../../../../../src/types';

const flat: Instrument = {
  id: 'ins-flat', ownerId: 'u', name: 'Appartement Lyon', type: 'real_estate', marketIdentifier: { symbol: 'FLAT-LYON' },
  isMarketReady: false, denominationCurrency: 'EUR', createdAt: '', updatedAt: '',
};

describe('valuation AI tools', () => {
  beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('valuation-tools@example.test', 'Tools-Test-Key-2026!#xx', 'Tools');
    db.saveInstruments([flat]);
  });

  it('are registered; the write tools require human confirmation', () => {
    expect(aiToolRegistry.getTool('list_valuation_history')?.requiresConfirmation).toBeFalsy();
    expect(aiToolRegistry.getTool('record_valuation')?.requiresConfirmation).toBe(true);
    expect(aiToolRegistry.getTool('delete_valuation')?.requiresConfirmation).toBe(true);
  });

  it('records a value by symbol, lists it as the current value, then deletes it', async () => {
    const recorded = await recordValuationTool.execute({ symbol: 'FLAT-LYON', date: '2025-06-01', value: 250000, note: 'agence' });
    expect(recorded.success).toBe(true);

    const listed = await listValuationHistoryTool.execute({ instrumentId: 'ins-flat' });
    expect(listed).toMatchObject({
      success: true, symbol: 'FLAT-LYON', valuationMode: 'manual',
      currentValue: { date: '2025-06-01', value: 250000, currency: 'EUR', origin: 'entry', note: 'agence' },
    });

    expect((await deleteValuationTool.execute({ pointId: recorded.pointId as string })).success).toBe(true);
    expect(db.getValuationPoints()).toEqual([]);
  });

  it('refuses an unknown asset, a future date and a value of zero without saving', async () => {
    expect((await recordValuationTool.execute({ symbol: 'NOPE', value: 1 })).success).toBe(false);
    expect((await recordValuationTool.execute({ instrumentId: 'ins-flat', date: '2999-01-01', value: 1 })).message).toContain('future_date');
    expect((await recordValuationTool.execute({ instrumentId: 'ins-flat', value: 0 })).message).toContain('invalid_value');
    expect((await deleteValuationTool.execute({ pointId: 'missing' })).success).toBe(false);
    expect(db.getValuationPoints()).toEqual([]);
  });
});

/**
 * Files of crypto exchanges read by an earlier version (Epic E55 — TGLA-360): what it left out is not added behind the
 * user's back, the history of imports says to read the file again.
 */
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../../src/context/DataContext', () => ({ useData: () => ({ refreshData: vi.fn() }) }));

import '../../../../src/i18n';
import i18n from '../../../../src/i18n';
import ImportBatchList from '../../../../src/components/ImportBatchList';
import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { getBatchesReadInPart } from '../../../../src/services/import/readInPart';
import type { ImportBatch, UnifiedTransaction } from '../../../../src/types/types.backend';

const seed = async (): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('read@example.test', 'Read-In-Part-Test-Key-2026!#xx', 'Read');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Exchange', type: 'exchange' } as never]);
  db.saveAccounts([{ id: 'acc-1', ownerId: 'u', instituteId: 'inst-1', name: 'Spot', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never]);
  db.saveInstruments([{ id: 'btc', name: 'Bitcoin', type: 'crypto', marketIdentifier: { symbol: 'BTC' } }, { id: 'air', name: 'Airbus', type: 'stock', marketIdentifier: { symbol: 'AIR' } }] as never);
};

/** One batch per case, with the row it holds */
const store = (cases: Record<string, Partial<UnifiedTransaction>>, batch: Partial<ImportBatch> = {}): void => {
  db.saveImportBatches(Object.keys(cases).map(id => ({ id, ownerId: 'u', accountId: 'acc-1', importMode: 'history', fileName: `${id}.csv`, fileHash: id, transactionCount: 1, skippedCount: 0, importedAt: '2026-05-01T10:00:00.000Z', importedBy: 'u', status: 'completed', engineVersion: '3.0.0', ...batch })) as ImportBatch[]);
  db.saveUnifiedTransactions(Object.entries(cases).map(([id, row]) => ({ id: `tx-${id}`, batchId: id, accountId: 'acc-1', instrumentId: 'btc', assetSymbol: 'BTC', type: 'BUY', quantity: '1', amountPrimary: '100', transactionDate: '2026-04-01T00:00:00.000Z', isFiscal: true, ...row })) as UnifiedTransaction[]);
};

const PARTLY: Record<string, Partial<UnifiedTransaction>> = {
  'other half unknown': { type: 'SWAP' },
  'paid in a stablecoin': { metadata: { Pair: 'BTCUSDT' } },
  'price unknown': { metadata: { costBasisUnknown: true } },
  'fee in coins': { feeAmount: '0.1', feeAsset: 'BNB' },
  'interest in coins': { type: 'INCOME', subType: 'INTEREST', quantity: '0.01', amountPrimary: '0' },
};

describe('files an earlier version read in part', () => {
  beforeEach(seed);

  it('are those whose lines moved more than what was kept', async () => {
    store({ ...PARTLY, 'paid in euros': { feeAmount: '1', feeAsset: 'EUR' }, 'a dividend': { type: 'INCOME', subType: 'DIVIDEND', instrumentId: 'air', assetSymbol: 'AIR' }, 'an exchange with both sides': { type: 'SWAP', metadata: { swapId: 'x' } } });
    expect([...await getBatchesReadInPart()].sort()).toEqual(Object.keys(PARTLY).sort());
  });

  it('are not the files read since, a synced account, nor an import already undone', async () => {
    for (const batch of [{ engineVersion: '3.1.0' }, { engineVersion: '4.0.0' }, { metadata: { sourceId: 'snaptrade' } }, { status: 'rolled_back' as const }]) {
      store(PARTLY, batch);
      expect((await getBatchesReadInPart()).size, JSON.stringify(batch)).toBe(0);
    }
  });

  it('say so in the history of imports', async () => {
    await i18n.changeLanguage('en');
    store({ kept: {}, old: { type: 'SWAP' } });
    render(<MemoryRouter><ImportBatchList /></MemoryRouter>);
    const notes = await screen.findAllByText(/read only part of this file/i);
    expect(notes).toHaveLength(1);
    expect(notes[0].closest('tr')?.textContent).toContain('old.csv');
  });
});

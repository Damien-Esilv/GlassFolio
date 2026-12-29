/**
 * Manual entry (Epic E35, TGLA-268): a typed operation goes through the import engine as its own batch.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { previewManualEntry, recordManualEntry, MANUAL_ENTRY_FILE_NAME } from '../../../../src/services/import/manualEntryService';
import { rollbackBatch, getImportHistory } from '../../../../src/services/import/importManager';
import { transactionService } from '../../../../src/services/transactionService';
import { getManualEntrySummaries } from '../../../../src/services/import/importHistoryGroups';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const ACCOUNT = 'acc-1';

const seed = async (): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('manual@example.test', 'Manual-Entry-Test-Key-2026!#x', 'Manual');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Broker', type: 'broker' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-1', name: 'CTO', type: 'investment', defaultCurrency: 'EUR', isActive: true } as never]);
};

const buy = { accountId: ACCOUNT, kind: 'buy' as const, date: '2026-03-02', symbol: 'AIR.PA', name: 'Airbus', quantity: 10, price: 150, fees: 2 };
const position = (symbol: string) => db.getPositions().find(p => p.symbol === symbol);

describe('manual entry service', () => {
  beforeEach(seed);

  it('records a buy as its own batch and builds the position', async () => {
    const result = await recordManualEntry(buy);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.total).toBe(1502);
    expect(result.newAsset).toBe(true);

    const batch = db.getImportBatchById(result.batchId);
    expect(batch?.fileName).toBe(MANUAL_ENTRY_FILE_NAME);
    expect(batch?.transactionCount).toBe(1);

    const [tx] = db.getUnifiedTransactions();
    expect(tx.sourceOrigin).toBe('MANUAL');
    expect(tx.type).toBe('BUY');
    expect(tx.quantity).toBe('10');
    expect(tx.priceUnit).toBe('150');
    expect(tx.feeAmount).toBe('2');
    expect(tx.transactionDate.slice(0, 10)).toBe('2026-03-02');

    expect(position('AIR.PA')?.quantity).toBe(10);
  });

  it('takes a Yahoo ticker with its market suffix without an unknown-code warning', async () => {
    const preview = await previewManualEntry(buy);

    expect(preview.success).toBe(true);
    if (!preview.success) return;
    expect(preview.warnings.map(w => w.code)).not.toContain('CURRENCY_UNKNOWN');
  });

  it('is undone from the import history like a file', async () => {
    const result = await recordManualEntry(buy);
    if (result.success === false) throw new Error(result.error);

    const rollback = await rollbackBatch(result.batchId);

    expect(rollback.success).toBe(true);
    expect(db.getUnifiedTransactions()).toHaveLength(0);
    expect(position('AIR.PA')?.quantity ?? 0).toBe(0);
  });

  it('refuses an exact duplicate unless the user confirms it', async () => {
    await recordManualEntry(buy);

    const preview = await previewManualEntry(buy);
    expect(preview.success && preview.duplicate).toBe(true);
    expect(await recordManualEntry(buy)).toEqual({ success: false, error: 'duplicate' });

    const forced = await recordManualEntry(buy, { allowDuplicate: true });
    expect(forced.success).toBe(true);
    expect(position('AIR.PA')?.quantity).toBe(20);
  });

  it('warns, without refusing, when a sell exceeds the holding', async () => {
    await recordManualEntry(buy);
    const sell = { ...buy, kind: 'sell' as const, date: '2026-03-05', quantity: 15, price: 160 };

    const preview = await previewManualEntry(sell);
    expect(preview.success).toBe(true);
    if (!preview.success) return;
    expect(preview.warnings.length).toBeGreaterThan(0);

    const result = await recordManualEntry(sell);
    expect(result.success).toBe(true);
    const sold = db.getUnifiedTransactions().find(t => t.type === 'SELL') as UnifiedTransaction;
    expect(parseFloat(sold.amountPrimary)).toBeLessThan(0);
  });

  it('records a dividend on the asset without changing its quantity', async () => {
    await recordManualEntry(buy);
    const result = await recordManualEntry({ accountId: ACCOUNT, kind: 'dividend', date: '2026-04-20', symbol: 'AIR.PA', amount: 18, tax: 2.4 });

    expect(result.success).toBe(true);
    const dividend = db.getUnifiedTransactions().find(t => t.type === 'INCOME') as UnifiedTransaction;
    expect(dividend.subType).toBe('DIVIDEND');
    expect(dividend.taxAmount).toBe('2.4');
    expect(position('AIR.PA')?.quantity).toBe(10);
  });

  it('records deposits and withdrawals on the cash line of the account currency', async () => {
    await recordManualEntry({ accountId: ACCOUNT, kind: 'deposit', date: '2026-01-10', amount: 1000 });
    await recordManualEntry({ accountId: ACCOUNT, kind: 'withdrawal', date: '2026-01-20', amount: 250 });

    const cash = db.getUnifiedTransactions();
    expect(cash.every(t => t.assetSymbol === 'EUR')).toBe(true);
    expect(position('EUR')?.quantity).toBe(750);
  });

  it('refuses bad input with a code the form translates', async () => {
    expect(await recordManualEntry({ ...buy, accountId: 'nope' })).toMatchObject({ success: false, error: 'account_not_found' });
    expect(await recordManualEntry({ ...buy, date: '2026-02-30' })).toMatchObject({ success: false, error: 'invalid_date' });
    expect(await recordManualEntry({ ...buy, date: '2999-01-01' })).toMatchObject({ success: false, error: 'future_date' });
    expect(await recordManualEntry({ ...buy, symbol: ' ', isin: undefined })).toMatchObject({ success: false, error: 'missing_asset' });
    expect(await recordManualEntry({ ...buy, quantity: 0 })).toMatchObject({ success: false, error: 'invalid_quantity' });
    expect(await recordManualEntry({ ...buy, price: -1 })).toMatchObject({ success: false, error: 'invalid_price' });
    expect(await recordManualEntry({ ...buy, fees: -1 })).toMatchObject({ success: false, error: 'invalid_fees' });
    expect(await recordManualEntry({ accountId: ACCOUNT, kind: 'deposit', date: '2026-01-10' })).toMatchObject({ success: false, error: 'invalid_amount' });
    expect(db.getUnifiedTransactions()).toHaveLength(0);
  });

  describe('a deposit, a withdrawal, a fee or an interest that moves an asset (TGLA-359)', () => {
    it('records the coins received, with the price of that day', async () => {
      const result = await recordManualEntry({ accountId: ACCOUNT, kind: 'deposit', date: '2026-03-05', symbol: 'ETH', name: 'Ethereum', quantity: 2, price: 1500 });

      expect(result).toMatchObject({ success: true, total: 3000 });
      expect(db.getUnifiedTransactions()[0]).toMatchObject({ type: 'DEPOSIT', assetSymbol: 'ETH', quantity: '2', priceUnit: '1500', amountPrimary: '3000' });
      expect(position('ETH')).toMatchObject({ quantity: 2, avgCost: 1500 });
    });

    it('takes a deposit whose price nobody knows, and says so instead of zero', async () => {
      const result = await recordManualEntry({ accountId: ACCOUNT, kind: 'deposit', date: '2026-03-05', symbol: 'ETH', quantity: 2 });

      expect(result).toMatchObject({ success: true, total: null });
      expect(db.getUnifiedTransactions()[0].priceUnit).toBeUndefined();
      expect(position('ETH')?.quantity).toBe(2);
    });

    it('takes the coins sent and the network fees out of the position', async () => {
      await recordManualEntry({ ...buy, symbol: 'ETH', name: 'Ethereum', quantity: 3, price: 1500, fees: undefined });
      await recordManualEntry({ accountId: ACCOUNT, kind: 'withdrawal', date: '2026-03-05', symbol: 'ETH', quantity: 1 });
      await recordManualEntry({ accountId: ACCOUNT, kind: 'fee', date: '2026-03-05', symbol: 'ETH', quantity: 0.5 });

      expect(position('ETH')?.quantity).toBe(1.5);
    });

    it('tells apart two deposits of the same day that have no price', async () => {
      const deposit = { accountId: ACCOUNT, kind: 'deposit' as const, date: '2026-03-05', symbol: 'ETH', quantity: 2 };
      await recordManualEntry(deposit);

      expect(await previewManualEntry({ ...deposit, quantity: 5 })).toMatchObject({ success: true, duplicate: false });
      expect(await previewManualEntry(deposit)).toMatchObject({ success: true, duplicate: true });
    });

    it('needs the quantity of the asset, and refuses a negative price', async () => {
      const deposit = { accountId: ACCOUNT, kind: 'deposit' as const, date: '2026-03-05', symbol: 'ETH' };
      expect(await previewManualEntry({ ...deposit, amount: 100 })).toMatchObject({ success: false, error: 'invalid_quantity' });
      expect(await previewManualEntry({ ...deposit, quantity: 1, price: -5 })).toMatchObject({ success: false, error: 'invalid_price' });
    });
  });

  it('keeps the price currency when it differs from the account currency', async () => {
    await recordManualEntry({ ...buy, symbol: 'AAPL', name: 'Apple', currency: 'USD' });

    const [tx] = db.getUnifiedTransactions();
    expect(tx.originalCurrency).toBe('USD');
  });
});

describe('manual entry summaries for the import history', () => {
  beforeEach(seed);

  it('reads back the coins a deposit moved', async () => {
    const received = await recordManualEntry({ accountId: ACCOUNT, kind: 'deposit', date: '2026-03-05', symbol: 'ETH', quantity: 2 });
    if (received.success === false) throw new Error('setup');

    const summary = (await getManualEntrySummaries([received.batchId]))[received.batchId];

    expect(summary).toMatchObject({ kind: 'deposit', symbol: 'ETH', quantity: 2 });
    expect(summary.price).toBeUndefined();
  });

  it('reads back what each entry recorded', async () => {
    const bought = await recordManualEntry(buy);
    const paid = await recordManualEntry({ accountId: ACCOUNT, kind: 'dividend', date: '2026-04-20', symbol: 'AIR.PA', amount: 18 });
    if (bought.success === false || paid.success === false) throw new Error('entry refused');

    const summaries = await getManualEntrySummaries([bought.batchId, paid.batchId]);

    expect(summaries[bought.batchId]).toMatchObject({ kind: 'buy', date: '2026-03-02', symbol: 'AIR.PA', quantity: 10, price: 150, amount: 1500, fees: 2, currency: 'EUR' });
    expect(summaries[paid.batchId]).toMatchObject({ kind: 'dividend', amount: 18 });
  });
});

describe('legacy manual rows (TGLA-268)', () => {
  beforeEach(seed);

  it('go through the manual entry path: each one is its own batch', async () => {
    await transactionService.addTransactions([
      { id: 'x', date: '2026-02-01', type: 'Buy', instrument: 'Airbus', symbol: 'AIR.PA', amount: 5, price: 140, total: 700, currency: 'EUR', source: 'AI Assistant', fees: 0, status: 'Completed' },
    ]);

    const [tx] = db.getUnifiedTransactions();
    expect(tx.batchId).not.toBe('batch-manual');
    expect(db.getImportBatchById(tx.batchId)?.fileName).toBe(MANUAL_ENTRY_FILE_NAME);
  });

  it('are refused when the entry form has no such operation, never recorded as a purchase', async () => {
    const adjustment = { id: 'x', date: '2026-02-01', type: 'Adjustment' as const, instrument: 'Airbus', symbol: 'AIR.PA', amount: 5, price: 140, total: 700, currency: 'EUR', source: 'Import', fees: 0, status: 'Completed' as const };

    await expect(transactionService.addTransactions([adjustment])).rejects.toThrow('invalid_kind');
    expect(db.getUnifiedTransactions()).toHaveLength(0);
  });

  it('stored by older versions under batch-manual get their own batch when the history loads', async () => {
    await recordManualEntry(buy);
    const [recorded] = db.getUnifiedTransactions();
    db.saveImportBatches([]);
    db.saveUnifiedTransactions([{ ...recorded, id: 'utx-old', batchId: 'batch-manual' }]);

    const history = await getImportHistory();

    expect(history).toHaveLength(1);
    expect(history[0].id).toBe('batch-manual-utx-old');
    expect(db.getUnifiedTransactions()[0].batchId).toBe('batch-manual-utx-old');
    expect((await rollbackBatch('batch-manual-utx-old')).success).toBe(true);
    expect(db.getUnifiedTransactions()).toHaveLength(0);
  });
});

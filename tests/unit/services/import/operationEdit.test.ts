/**
 * Editing and deleting an investment operation (Epic E35, TGLA-270, TGLA-271, TGLA-272, TGLA-274): an edit
 * goes back through the manual entry path and replaces the row in place; a delete is atomic, empties its
 * batch, and a synced row is remembered so the next sync skips it.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { recordManualEntry, type ManualEntryInput } from '../../../../src/services/import/manualEntryService';
import {
  deleteOperation,
  getEditableOperation,
  kindOfOperation,
  previewOperationUpdate,
  updateOperation,
} from '../../../../src/services/import/operationEditService';
import { transactionManager } from '../../../../src/services/core/transactionManager';
import { markAlreadyStored } from '../../../../src/services/connectors/syncEngine';
import { transactionService } from '../../../../src/services/transactionService';
import { updateTransactionTool, deleteTransactionTool, recordTransactionTool } from '../../../../src/services/ai/tools/transactionTools';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';
import type { StagedTransaction } from '../../../../src/services/import/importManager';

const ACCOUNT = 'acc-1';
const OTHER = 'acc-2';

const seed = async (): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('edit@example.test', 'Operation-Edit-Test-Key-2026!#x', 'Edit');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Broker', type: 'broker' } as never]);
  db.saveAccounts([
    { id: ACCOUNT, ownerId: 'u', instituteId: 'inst-1', name: 'CTO', type: 'investment', defaultCurrency: 'EUR', isActive: true } as never,
    { id: OTHER, ownerId: 'u', instituteId: 'inst-1', name: 'PEA', type: 'investment', defaultCurrency: 'EUR', isActive: true } as never,
  ]);
};

const buy: ManualEntryInput = { accountId: ACCOUNT, kind: 'buy', date: '2026-03-02', symbol: 'AIR.PA', name: 'Airbus', quantity: 10, price: 150, fees: 2 };
const position = (symbol: string, accountId = ACCOUNT) => db.getPositions().find(p => p.symbol === symbol && p.accountId === accountId);
const row = (id: string): UnifiedTransaction => db.getUnifiedTransactions().find(tx => tx.id === id) as UnifiedTransaction;

const record = async (input: ManualEntryInput): Promise<{ id: string; batchId: string }> => {
  const result = await recordManualEntry(input);
  if (result.success === false) throw new Error(result.error);
  return { id: result.transactionId, batchId: result.batchId };
};

/** Turns a stored row into one that came from a broker sync. */
const markSynced = (id: string, externalId: string): void => {
  db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx => (tx.id === id ? { ...tx, sourceOrigin: 'API', externalId } : tx)));
};

describe('operation edit service', () => {
  beforeEach(seed);

  it('gives back the form values of a stored buy', async () => {
    const { id } = await record(buy);

    const operation = getEditableOperation(id);

    expect(operation?.synced).toBe(false);
    expect(operation?.input).toMatchObject({ accountId: ACCOUNT, kind: 'buy', date: '2026-03-02', symbol: 'AIR.PA', quantity: 10, price: 150, fees: 2, currency: 'EUR' });
  });

  it('replaces the row in place: same id and batch, new hash, next version, position recalculated', async () => {
    const { id, batchId } = await record(buy);
    const before = row(id);

    const result = await updateOperation(id, { ...buy, quantity: 12 });

    expect(result.success).toBe(true);
    const after = row(id);
    expect(db.getUnifiedTransactions()).toHaveLength(1);
    expect(after.batchId).toBe(batchId);
    expect(after.quantity).toBe('12');
    expect(after.rowHash).not.toBe(before.rowHash);
    expect(after.version).toBe((before.version || 1) + 1);
    expect(position('AIR.PA')?.quantity).toBe(12);
  });

  it('keeps a sale negative and counts its fees', async () => {
    await record(buy);
    const { id } = await record({ ...buy, kind: 'sell', date: '2026-03-05', quantity: 4, price: 160, fees: 1 });

    const result = await updateOperation(id, { ...buy, kind: 'sell', date: '2026-03-05', quantity: 5, price: 160, fees: 3 });

    expect(result.success).toBe(true);
    if (!result.success) return;
    const sold = row(id);
    expect(sold.type).toBe('SELL');
    expect(parseFloat(sold.amountPrimary)).toBeLessThan(0);
    expect(sold.feeAmount).toBe('3');
    expect(result.total).toBe(797);
    expect(position('AIR.PA')?.quantity).toBe(5);
  });

  it('saves the currency, read back by the transactions list', async () => {
    const { id } = await record(buy);

    await updateOperation(id, { ...buy, currency: 'USD' });

    expect(row(id).originalCurrency).toBe('USD');
    const [listed] = await transactionService.getTransactions();
    expect(listed.currency).toBe('USD');
  });

  it('moves the operation to another account by id, its batch with it', async () => {
    const { id, batchId } = await record(buy);

    const result = await updateOperation(id, { ...buy, accountId: OTHER });

    expect(result.success).toBe(true);
    expect(row(id).accountId).toBe(OTHER);
    expect(db.getImportBatchById(batchId)?.accountId).toBe(OTHER);
    expect(position('AIR.PA', OTHER)?.quantity).toBe(10);
    expect(position('AIR.PA', ACCOUNT)?.quantity ?? 0).toBe(0);
  });

  it('is not its own duplicate, but refuses to become a copy of another operation', async () => {
    const { id } = await record(buy);
    const { id: second } = await record({ ...buy, date: '2026-03-03' });

    const unchanged = await previewOperationUpdate(id, buy);
    expect(unchanged.success && unchanged.duplicate).toBe(false);

    expect(await updateOperation(second, buy)).toEqual({ success: false, error: 'duplicate' });
    const forced = await updateOperation(second, buy, { allowDuplicate: true });
    expect(forced.success).toBe(true);
  });

  it('refuses an id it does not know, and an operation the form cannot express', async () => {
    const { id } = await record(buy);
    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx => ({ ...tx, type: 'TRANSFER' as const })));

    expect(await updateOperation('missing', buy)).toEqual({ success: false, error: 'not_found' });
    expect(kindOfOperation(row(id))).toBeNull();
    expect(getEditableOperation(id)?.input).toBeNull();
    expect(await updateOperation(id, buy)).toEqual({ success: false, error: 'not_editable' });
  });

  it('deletes an operation: its batch emptied is marked undone and the position goes', async () => {
    const { id, batchId } = await record(buy);

    const result = await deleteOperation(id);

    expect(result).toEqual({ success: true, batchEmptied: true, remembered: false });
    expect(db.getUnifiedTransactions()).toHaveLength(0);
    expect(db.getImportBatchById(batchId)).toMatchObject({ status: 'rolled_back', transactionCount: 0 });
    expect(position('AIR.PA')?.quantity ?? 0).toBe(0);
    expect(db.getCashflowTombstones()).toHaveLength(0);
  });

  it('remembers a deleted synced operation so the next sync skips it', async () => {
    const { id } = await record(buy);
    markSynced(id, 'broker-42');

    const result = await deleteOperation(id);

    expect(result).toMatchObject({ success: true, remembered: true });
    expect(db.getCashflowTombstones()).toEqual([expect.objectContaining({ accountId: ACCOUNT, externalId: 'broker-42' })]);

    const again = { status: 'valid', parsed: { externalId: 'broker-42' }, rowHash: 'other-hash' } as unknown as StagedTransaction;
    markAlreadyStored([again], ACCOUNT);
    expect(again.status).toBe('duplicate');
    expect(again.resolution).toBe('skip');
  });

  it('keeps the bank wording of an imported row when only the figures change', async () => {
    const { id } = await record(buy);
    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx => ({ ...tx, sourceOrigin: 'CSV' as never, rawType: 'ACHAT COMPTANT', rawLabel: 'ACHAT AIRBUS' })));

    await updateOperation(id, { ...buy, price: 151 });

    expect(row(id).rawType).toBe('ACHAT COMPTANT');
    expect(row(id).rawLabel).toBe('ACHAT AIRBUS');
    expect(row(id).sourceOrigin).toBe('CSV');
  });
});

describe('transaction manager: update and delete', () => {
  beforeEach(seed);

  it('rolls back when the row to replace is gone', async () => {
    const { id } = await record(buy);
    const before = db.getUnifiedTransactions();

    transactionManager.begin();
    transactionManager.replaceTransaction({ ...row(id), id: 'missing' });
    const result = transactionManager.commit();

    expect(result.success).toBe(false);
    expect(db.getUnifiedTransactions()).toEqual(before);
    expect(transactionManager.isActive()).toBe(false);
  });

  it('deletes rows by id and leaves the others', async () => {
    const { id } = await record(buy);
    const { id: kept } = await record({ ...buy, date: '2026-03-03' });

    transactionManager.begin();
    transactionManager.deleteTransactions([id]);
    const result = transactionManager.commit();

    expect(result).toMatchObject({ success: true, transactionCount: 1 });
    expect(db.getUnifiedTransactions().map(tx => tx.id)).toEqual([kept]);
  });
});

describe('AI tools on investment operations (TGLA-272)', () => {
  beforeEach(seed);

  it('require confirmation', () => {
    expect(updateTransactionTool.requiresConfirmation).toBe(true);
    expect(deleteTransactionTool.requiresConfirmation).toBe(true);
    expect(recordTransactionTool.requiresConfirmation).toBe(true);
  });

  it('update_transaction changes only the fields given', async () => {
    const { id } = await record(buy);

    const result = await updateTransactionTool.execute({ transactionId: id, price: 155 }, {});

    expect(result.success).toBe(true);
    expect(row(id)).toMatchObject({ quantity: '10', priceUnit: '155', feeAmount: '2', accountId: ACCOUNT });
  });

  it('update_transaction refuses a negative quantity and an unknown account', async () => {
    const { id } = await record(buy);

    expect((await updateTransactionTool.execute({ transactionId: id, quantity: -1 }, {})).success).toBe(false);
    expect((await updateTransactionTool.execute({ transactionId: id, account: 'Nowhere' }, {})).success).toBe(false);
    expect(row(id).quantity).toBe('10');
  });

  it('delete_transaction removes the operation', async () => {
    const { id } = await record(buy);

    const result = await deleteTransactionTool.execute({ transactionId: id }, {});

    expect(result.success).toBe(true);
    expect(db.getUnifiedTransactions()).toHaveLength(0);
    expect((await deleteTransactionTool.execute({ transactionId: id }, {})).success).toBe(false);
  });

  it('record_transaction records a dividend with its tax', async () => {
    await record(buy);

    const result = await recordTransactionTool.execute({ type: 'Dividend', symbol: 'AIR.PA', amount: 18, tax: 2.4, date: '2026-04-20', account: 'CTO' }, {});

    expect(result.success).toBe(true);
    const dividend = db.getUnifiedTransactions().find(tx => tx.type === 'INCOME') as UnifiedTransaction;
    expect(dividend.subType).toBe('DIVIDEND');
    expect(dividend.taxAmount).toBe('2.4');
    expect(position('AIR.PA')?.quantity).toBe(10);
  });

  it('record_transaction records a fee without an asset', async () => {
    const result = await recordTransactionTool.execute({ type: 'Fee', amount: 5, date: '2026-04-20', account: 'CTO' }, {});

    expect(result.success).toBe(true);
    expect(db.getUnifiedTransactions()[0].type).toBe('EXPENSE');
  });
});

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

import { currencyService } from '../../../../src/services/currencyService';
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
import { markAlreadyStored } from '../../../../src/services/connectors/syncRows';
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

describe('editing an operation that moves an asset (TGLA-359)', () => {
  beforeEach(seed);

  /** Turns a manual deposit into one a wallet sync read: no price, its own time of day, its transaction */
  const readOnChain = async (over: Partial<UnifiedTransaction> = {}): Promise<string> => {
    const { id } = await record({ accountId: ACCOUNT, kind: 'deposit', date: '2026-03-02', symbol: 'ETH', name: 'Ethereum', quantity: 2 });
    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx => (tx.id === id
      ? { ...tx, sourceOrigin: 'API', externalId: 'eth:0xabc:in', rowHash: '', subType: 'TRANSFER_IN', transactionDate: '2026-03-02T08:41:17.000Z', metadata: { chain: 'ethereum', txHash: '0xabc' }, ...over }
      : tx)));
    return id;
  };

  it('shows the coins and their quantity, not an amount of money', async () => {
    const id = await readOnChain();

    const input = getEditableOperation(id)?.input;

    expect(input).toMatchObject({ kind: 'deposit', symbol: 'ETH', quantity: 2 });
    expect(input?.price).toBeUndefined();
    expect(input?.amount).toBeUndefined();
  });

  it('takes the price the user gives, and keeps the time, the transaction and the nature of the row', async () => {
    const id = await readOnChain();
    const input = getEditableOperation(id)?.input as ManualEntryInput;

    const result = await updateOperation(id, { ...input, price: 1800 });

    expect(result).toMatchObject({ success: true, total: 3600 });
    expect(row(id)).toMatchObject({
      type: 'DEPOSIT', subType: 'TRANSFER_IN', assetSymbol: 'ETH', quantity: '2', priceUnit: '1800', amountPrimary: '3600',
      transactionDate: '2026-03-02T08:41:17.000Z', externalId: 'eth:0xabc:in', metadata: { chain: 'ethereum', txHash: '0xabc' }, version: 2,
    });
    expect(position('ETH')).toMatchObject({ quantity: 2, avgCost: 1800 });
  });

  it('keeps a network fee one: its coins still leave the position', async () => {
    await record({ ...buy, symbol: 'ETH', name: 'Ethereum', quantity: 3, price: 1500, fees: undefined });
    const { id } = await record({ accountId: ACCOUNT, kind: 'fee', date: '2026-03-03', symbol: 'ETH', quantity: 0.5 });

    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), quantity: 1 });

    expect(row(id)).toMatchObject({ type: 'EXPENSE', subType: 'NETWORK_FEE', quantity: '1' });
    expect(position('ETH')?.quantity).toBe(2);
  });

  it('moves the operation to noon of the new day when the day changes', async () => {
    const id = await readOnChain();

    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), date: '2026-03-04' });

    expect(row(id).transactionDate).toBe('2026-03-04T12:00:00.000Z');
  });

  it('says what the coins were worth that day while nobody gives their price, and forgets it with the day', async () => {
    const id = await readOnChain({ metadata: { chain: 'ethereum', txHash: '0xabc', assumedUnitCost: 1750 } });
    const input = getEditableOperation(id)?.input as ManualEntryInput;

    expect(await previewOperationUpdate(id, input)).toMatchObject({ success: true, total: null, dayPrice: 1750 });
    expect(await previewOperationUpdate(id, { ...input, price: 1800 })).not.toHaveProperty('dayPrice');
    expect(await previewOperationUpdate(id, { ...input, date: '2026-03-04' })).not.toHaveProperty('dayPrice');

    await updateOperation(id, { ...input, label: 'From my old wallet' });
    expect(row(id).metadata).toEqual({ chain: 'ethereum', txHash: '0xabc', assumedUnitCost: 1750 });
    // The value of another day is not this one's: the next sync looks it up
    await updateOperation(id, { ...input, date: '2026-03-04' });
    expect(row(id).metadata).toEqual({ chain: 'ethereum', txHash: '0xabc' });
  });

  it('turns a deposit into the purchase it was', async () => {
    const id = await readOnChain();

    const result = await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), kind: 'buy', price: 1700 });

    expect(result.success).toBe(true);
    expect(row(id)).toMatchObject({ type: 'BUY', quantity: '2', priceUnit: '1700' });
    expect(row(id).subType).toBeUndefined();
  });

  it('leaves a cash fee charged on a security attached to it', async () => {
    const { id } = await record(buy);
    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx => (tx.id === id ? { ...tx, type: 'EXPENSE', quantity: undefined, priceUnit: undefined, feeAmount: undefined, amountPrimary: '-4' } : tx)));
    const before = row(id);
    const input = getEditableOperation(id)?.input as ManualEntryInput;
    expect(input).toMatchObject({ kind: 'fee', amount: 4 });

    await updateOperation(id, { ...input, amount: 5 });

    expect(row(id)).toMatchObject({ amountPrimary: '-5', assetSymbol: 'AIR.PA', instrumentId: before.instrumentId });
  });
});

describe('gains paid in the asset itself, and amounts in another currency (TGLA-360)', () => {
  const dollars = vi.fn((_target: string, _currencies: string[]) => Promise.resolve((_currency: string, day: string) => ({ rate: day < '2026-03-10' ? 0.9 : 0.8, estimated: false })));
  beforeEach(async () => {
    await seed();
    vi.spyOn(currencyService, 'getHistoricalRatesTo').mockImplementation(dollars as never);
  });

  /** Turns a stored row into one of an exchange statement */
  const asPaidByTheExchange = (id: string, over: Partial<UnifiedTransaction>): void => {
    db.saveUnifiedTransactions(db.getUnifiedTransactions().map(tx => (tx.id === id ? { ...tx, sourceOrigin: 'FILE', metadata: { inKind: true }, ...over } : tx)));
  };

  it('adds the coins of an interest typed by hand to the position', async () => {
    await record({ ...buy, symbol: 'ETH', name: 'Ethereum', quantity: 1, price: 1500, fees: undefined });
    const { id } = await record({ accountId: ACCOUNT, kind: 'interest', date: '2026-03-03', symbol: 'ETH', quantity: 0.1 });
    expect(position('ETH')?.quantity).toBeCloseTo(1.1, 10);

    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), quantity: 0.2 });
    expect(position('ETH')?.quantity).toBeCloseTo(1.2, 10);
  });

  it('keeps the balance of a currency right when an interest paid on it is corrected', async () => {
    await record({ accountId: ACCOUNT, kind: 'deposit', date: '2026-03-02', amount: 100 });
    const { id } = await record({ accountId: ACCOUNT, kind: 'interest', date: '2026-03-03', amount: 2 });
    asPaidByTheExchange(id, { quantity: '2', priceUnit: '1' });

    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), amount: 3 });

    expect(row(id)).toMatchObject({ type: 'INCOME', subType: 'INTEREST', quantity: '3', amountPrimary: '3', metadata: { inKind: true } });
    expect(position('EUR')?.quantity).toBe(103);
  });

  it('forgets that an operation was paid in the asset when it becomes another one', async () => {
    const { id } = await record({ accountId: ACCOUNT, kind: 'interest', date: '2026-03-03', symbol: 'ETH', name: 'Ethereum', quantity: 0.1 });
    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), kind: 'buy', price: 1500 });
    expect(row(id)).toMatchObject({ type: 'BUY', quantity: '0.1' });
    expect(row(id).metadata?.inKind).toBeUndefined();
  });

  it('looks up the rate of the new day when a purchase in another currency moves to it', async () => {
    const { id } = await record({ ...buy, quantity: 1, price: 100, fees: undefined });
    // Quoted in euros, paid in dollars
    const paidInDollars = { ...(getEditableOperation(id)?.input as ManualEntryInput), currency: 'USD' };
    await updateOperation(id, paidInDollars);
    expect(row(id).metadata?.positionRate).toBe(0.9);
    expect(position('AIR.PA')?.avgCost).toBeCloseTo(90);

    await updateOperation(id, { ...paidInDollars, date: '2026-03-12' });
    expect(row(id).metadata?.positionRate).toBe(0.8);

    await updateOperation(id, { ...paidInDollars, date: '2026-03-12', currency: 'EUR' });
    expect(row(id).metadata?.positionRate).toBeUndefined();
    expect(position('AIR.PA')?.avgCost).toBeCloseTo(100);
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

  it('record_transaction records coins received as coins, not as money', async () => {
    const result = await recordTransactionTool.execute({ type: 'Deposit', symbol: 'BTC', instrument: 'Bitcoin', amount: 0.5, price: 60000, date: '2026-03-06', account: 'CTO' });

    expect(result).toMatchObject({ success: true, message: expect.stringContaining('0.5 BTC') });
    expect(db.getUnifiedTransactions()[0]).toMatchObject({ type: 'DEPOSIT', assetSymbol: 'BTC', quantity: '0.5', priceUnit: '60000' });
  });

  it('record_transaction takes a deposit of money named by its currency for what it is', async () => {
    await recordTransactionTool.execute({ type: 'Deposit', symbol: 'EUR', amount: 500, date: '2026-03-06', account: 'CTO' });

    expect(db.getUnifiedTransactions()[0]).toMatchObject({ type: 'DEPOSIT', assetSymbol: 'EUR', amountPrimary: '500' });
  });

  it('update_transaction gives a deposit of coins the value the user states', async () => {
    const { id } = await record({ accountId: ACCOUNT, kind: 'deposit', date: '2026-03-02', symbol: 'ETH', name: 'Ethereum', quantity: 2 });

    expect(await updateTransactionTool.execute({ transactionId: id, cashAmount: 3000 })).toMatchObject({ success: true });

    expect(row(id)).toMatchObject({ assetSymbol: 'ETH', quantity: '2', priceUnit: '1500' });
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

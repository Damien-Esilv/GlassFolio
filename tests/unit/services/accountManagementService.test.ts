/**
 * Institutions & accounts management: listing with what feeds each account, renaming, and deleting with every
 * operation recorded in it. An account fed by a sync is never deleted here (its connection would point nowhere).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../src/services/db';
import { vaultService } from '../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../src/services/security/authService';
import { connectionService } from '../../../src/services/connectors/connectionService';
import { accountManagementService } from '../../../src/services/accountManagementService';

const row = (id: string, accountId: string, batchId: string) => ({
  id, ownerId: 'u', accountId, instrumentId: '', batchId, rowHash: `h-${id}`,
  sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true, sourceMode: 'history',
  transactionDate: '2024-01-08T00:00:00.000Z', type: 'BUY', rawType: 'BUY', rawLabel: '',
  amountPrimary: '100', assetSymbol: 'AAPL', quantity: '1', priceUnit: '100',
  createdAt: '2024-01-08T00:00:00.000Z', updatedAt: '2024-01-08T00:00:00.000Z', version: 1,
}) as never;

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('accounts@example.test', 'Accounts-Test-Key-2026!#xx', 'Accounts');
  db.saveInstitutes([
    { id: 'inst-bourso', ownerId: 'u', name: 'BoursoBank', type: 'bank' } as never,
    { id: 'inst-old', ownerId: 'u', name: 'Old broker', type: 'broker' } as never,
  ]);
  db.saveAccounts([
    { id: 'acc-pea', ownerId: 'u', instituteId: 'inst-bourso', name: 'PEA', type: 'investment', wrapperType: 'PEA', defaultCurrency: 'EUR', isActive: true } as never,
    { id: 'acc-cto', ownerId: 'u', instituteId: 'inst-old', name: 'CTO', type: 'investment', wrapperType: 'CTO', defaultCurrency: 'EUR', isActive: true } as never,
  ]);
  db.saveUnifiedTransactions([row('t1', 'acc-cto', 'batch-cto'), row('t2', 'acc-cto', 'manual'), row('t3', 'acc-pea', 'batch-pea')]);
  await connectionService.createConnection({ sourceId: 'woob', label: 'BoursoBank', publicParams: { module: 'boursorama' }, accountMap: { 'ext-pea': 'acc-pea' } });
});

describe('accountManagementService', () => {
  it('lists institutions with their accounts, operations and the sync that feeds them', async () => {
    const list = await accountManagementService.listInstitutions();
    expect(list.map(item => item.name)).toEqual(['BoursoBank', 'Old broker']);
    expect(list[0].accounts[0]).toMatchObject({ name: 'PEA', operations: 1, syncedBy: { label: 'BoursoBank', sourceId: 'woob' } });
    expect(list[1].accounts[0]).toMatchObject({ name: 'CTO', operations: 2, syncedBy: null });
  });

  it('proposes what it knows of an institution, only when one company holds all its accounts (TGLA-392)', async () => {
    const known = async (name: string): Promise<string | undefined> => {
      await accountManagementService.renameInstitution('inst-old', name);
      return (await accountManagementService.listInstitutions()).find(({ id }) => id === 'inst-old')?.known?.legalName;
    };
    expect(await known('Old broker')).toBeUndefined();
    expect(await known('Degiro')).toBe('flatexDEGIRO Bank Dutch Branch');
    db.saveAccounts([...db.getAccounts(), { id: 'acc-cash', ownerId: 'u', instituteId: 'inst-old', name: 'Courant', type: 'checking', defaultCurrency: 'EUR', isActive: true } as never]);
    expect(await known('Degiro')).toBe('flatexDEGIRO Bank Dutch Branch');
    // Its shares and its current accounts are not with the same company
    expect(await known('Revolut')).toBeUndefined();
  });

  it('renames an institution and an account, never to an empty name', async () => {
    expect(await accountManagementService.renameInstitution('inst-old', '  Degiro ')).toEqual({ success: true });
    expect(await accountManagementService.renameAccount('acc-cto', 'CTO Degiro')).toEqual({ success: true });
    expect(await accountManagementService.renameAccount('acc-cto', '   ')).toEqual({ success: false, error: 'empty_name' });
    expect(db.getInstitutes().find(item => item.id === 'inst-old')?.name).toBe('Degiro');
    expect(db.getAccounts().find(item => item.id === 'acc-cto')?.name).toBe('CTO Degiro');
    // Every screen reads the positions: they carry the new names at once
    const position = db.getPositions().find(item => item.accountId === 'acc-cto');
    expect(position).toMatchObject({ bankName: 'Degiro', accountName: 'CTO Degiro' });
  });

  it('deletes an account with every operation recorded in it, batched or not', async () => {
    const result = await accountManagementService.deleteAccount('acc-cto');
    expect(result).toEqual({ success: true, operations: 2 });
    expect(db.getAccounts().map(item => item.id)).toEqual(['acc-pea']);
    expect(db.getUnifiedTransactions().map(item => item.id)).toEqual(['t3']);
  });

  it('refuses to delete an account a sync feeds, or its institution', async () => {
    expect(await accountManagementService.deleteAccount('acc-pea')).toEqual({ success: false, error: 'synced' });
    expect(await accountManagementService.deleteInstitution('inst-bourso')).toEqual({ success: false, error: 'synced' });
    expect(db.getUnifiedTransactions()).toHaveLength(3);
  });

  it('deletes an institution with its accounts and their operations', async () => {
    expect(await accountManagementService.deleteInstitution('inst-old')).toEqual({ success: true, operations: 2 });
    expect(db.getInstitutes().map(item => item.id)).toEqual(['inst-bourso']);
    expect(db.getAccounts().map(item => item.id)).toEqual(['acc-pea']);
  });
});

describe('checking and savings accounts (Epic E52)', () => {
  it('a checking account becomes a savings account and back; an investment account keeps its type', async () => {
    db.saveAccounts([...db.getAccounts(), { id: 'acc-cc', ownerId: 'u', instituteId: 'inst-bourso', name: 'Courant', type: 'checking', wrapperType: 'OTHER', defaultCurrency: 'EUR', isActive: true } as never]);
    expect(await accountManagementService.setCashAccountKind('acc-cc', 'livret')).toEqual({ success: true });
    expect(db.getAccountById('acc-cc')).toMatchObject({ type: 'savings', wrapperType: 'LIVRET' });
    // A taxed savings account (compte sur livret, term deposit) is not a tax wrapper
    expect(await accountManagementService.setCashAccountKind('acc-cc', 'savings')).toEqual({ success: true });
    expect(db.getAccountById('acc-cc')).toMatchObject({ type: 'savings', wrapperType: 'OTHER' });
    expect(await accountManagementService.setCashAccountKind('acc-cc', 'checking')).toEqual({ success: true });
    expect(db.getAccountById('acc-cc')).toMatchObject({ type: 'checking', wrapperType: 'OTHER' });
    expect(await accountManagementService.setCashAccountKind('acc-pea', 'savings')).toEqual({ success: false, error: 'not_cash_account' });
    expect(db.getAccountById('acc-pea')).toMatchObject({ type: 'investment', wrapperType: 'PEA' });
  });
});

describe('institution country (Epic E55)', () => {
  it('sets an ISO code or OTHER, and refuses anything else', async () => {
    expect(await accountManagementService.setInstitutionCountry('inst-bourso', 'de')).toEqual({ success: true });
    expect(db.getInstitutes().find(i => i.id === 'inst-bourso')?.country).toBe('DE');
    expect(await accountManagementService.setInstitutionCountry('inst-bourso', 'OTHER')).toEqual({ success: true });
    expect(await accountManagementService.setInstitutionCountry('inst-bourso', 'Allemagne')).toEqual({ success: false, error: 'invalid_country' });
    expect(await accountManagementService.setInstitutionCountry('nope', 'FR')).toEqual({ success: false, error: 'not_found' });
    const listed = await accountManagementService.listInstitutions();
    expect(listed.find(i => i.id === 'inst-bourso')?.country).toBe('OTHER');
  });
});


describe('what a declaration asks about an institution and an account (TGLA-360)', () => {
  const institution = async (id: string) => (await accountManagementService.listInstitutions()).find(item => item.id === id)!;
  const account = async (id: string) => (await accountManagementService.listInstitutions()).flatMap(item => item.accounts).find(item => item.id === id)!;

  it('keeps the registered name, address and website of an institution, one by one', async () => {
    expect(await accountManagementService.setInstitutionDetails('inst-old', { legalName: ' Old Broker Ltd ', address: '1 Main Street, Dublin', website: 'www.oldbroker.ie' })).toEqual({ success: true });
    expect(await institution('inst-old')).toMatchObject({ legalName: 'Old Broker Ltd', address: '1 Main Street, Dublin', website: 'https://www.oldbroker.ie' });
    // Only what is given changes, and an empty text clears it
    expect(await accountManagementService.setInstitutionDetails('inst-old', { address: '  ' })).toEqual({ success: true });
    expect(await institution('inst-old')).toMatchObject({ legalName: 'Old Broker Ltd', website: 'https://www.oldbroker.ie' });
    expect(await institution('inst-old')).not.toHaveProperty('address');
  });

  it.each(['a broker', 'javascript:alert(1)', 'ftp://oldbroker.ie', 'localhost'])('refuses %s as a website', async website => {
    expect(await accountManagementService.setInstitutionDetails('inst-old', { address: 'Dublin', website })).toEqual({ success: false, error: 'invalid_website' });
    expect(await institution('inst-old')).not.toHaveProperty('address');
  });

  it('keeps the dates of an account and only the end of its number', async () => {
    expect(await accountManagementService.setAccountDetails('acc-cto', { openedAt: '2019-05-02', numberEnding: 'IE12 BOFI 9000 0112 3456' })).toEqual({ success: true });
    expect(await account('acc-cto')).toMatchObject({ openedAt: '2019-05-02', numberEnding: '3456' });
    expect(JSON.stringify(db.getAccounts())).not.toContain('9000');
    expect(await accountManagementService.setAccountDetails('acc-cto', { openedAt: '' })).toEqual({ success: true });
    expect(await account('acc-cto')).not.toHaveProperty('openedAt');
    expect((await account('acc-cto')).numberEnding).toBe('3456');
  });

  it('records who holds an account, the user again when emptied', async () => {
    expect(await accountManagementService.setAccountDetails('acc-cto', { holderId: 'joint' })).toEqual({ success: true });
    expect(await account('acc-cto')).toMatchObject({ holderId: 'joint' });
    await accountManagementService.setAccountDetails('acc-cto', { holderId: 'self' });
    expect(await account('acc-cto')).not.toHaveProperty('holderId');
  });

  it('a closed account is no longer offered for new entries, until its closing date is removed', async () => {
    await accountManagementService.setAccountDetails('acc-cto', { closedAt: '2025-03-31' });
    expect(db.getAccountById('acc-cto')).toMatchObject({ closedAt: '2025-03-31', isActive: false });
    // Another detail leaves it closed
    await accountManagementService.setAccountDetails('acc-cto', { numberEnding: '1234' });
    expect(db.getAccountById('acc-cto')?.isActive).toBe(false);
    await accountManagementService.setAccountDetails('acc-cto', { closedAt: '' });
    expect(db.getAccountById('acc-cto')?.isActive).toBe(true);
    expect(db.getAccountById('acc-cto')).not.toHaveProperty('closedAt');
  });

  it('refuses a day that does not exist or is still to come, and a closing before the opening', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    for (const openedAt of ['2025-02-30', '02/05/2019', tomorrow]) {
      expect(await accountManagementService.setAccountDetails('acc-cto', { openedAt })).toEqual({ success: false, error: 'invalid_date' });
    }
    await accountManagementService.setAccountDetails('acc-cto', { openedAt: '2020-06-01' });
    expect(await accountManagementService.setAccountDetails('acc-cto', { closedAt: '2020-05-31' })).toEqual({ success: false, error: 'closed_before_opened' });
    expect(await account('acc-cto')).not.toHaveProperty('closedAt');
  });

  it('says when the institution or the account no longer exists', async () => {
    expect(await accountManagementService.setInstitutionDetails('nope', { address: 'Dublin' })).toEqual({ success: false, error: 'not_found' });
    expect(await accountManagementService.setAccountDetails('nope', { openedAt: '2020-01-01' })).toEqual({ success: false, error: 'not_found' });
  });
});

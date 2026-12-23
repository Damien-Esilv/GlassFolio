/**
 * A file that lists what a wallet sync already read, or rows this app exported, adds nothing twice (TGLA-359).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { vaultService } from '../../../../src/services/security/vaultService';
import { buildTransactionsCSV } from '../../../../src/services/exportService';
import { matchHistoryColumns } from '../../../../src/services/import/columnMatcher';
import { detectPreset, parseCSVText, parseFile, type FieldMappings } from '../../../../src/services/import/importManager';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const HASH = '0x9f2c5b1d7a3e4c6f8b0a1d2e3f405162738495a6b7c8d9e0f1a2b3c4d5e6f708';

const onChain = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
  id: 'utx-chain-1', ownerId: 'u', batchId: 'batch-chain-1', accountId: 'acc', instrumentId: 'instr-eth', rowHash: '',
  externalId: `ethereum:${HASH}:ETH:in`, sourceOrigin: 'API', isSynthetic: false, isFiscal: true, sourceMode: 'history',
  transactionDate: '2025-01-10T08:00:00.000Z', type: 'DEPOSIT', subType: 'TRANSFER_IN', rawType: 'transfer', rawLabel: 'transfer',
  amountPrimary: '0', assetSymbol: 'ETH', quantity: '2', createdAt: '2025-01-11T00:00:00.000Z', updatedAt: '2025-01-11T00:00:00.000Z',
  version: 1, metadata: { chain: 'ethereum', txHash: HASH }, ...fields,
});

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('recorded@example.test', 'Recorded-Test-Key-2026!#', 'Recorded');
  db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Ledger', type: 'wallet' } as never]);
  db.saveAccounts([
    { id: 'acc', ownerId: 'u', instituteId: 'inst', name: 'Ledger', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never,
    { id: 'other', ownerId: 'u', instituteId: 'inst', name: 'Second', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never,
  ]);
  db.saveInstruments([{ id: 'instr-eth', name: 'Ethereum', type: 'crypto', denominationCurrency: 'EUR', marketIdentifier: { symbol: 'ETH', network: 'ethereum' } } as never]);
});

const statuses = async (csv: string, accountId = 'acc'): Promise<string[]> => {
  const { headers } = parseCSVText(csv);
  const customMappings = detectPreset(headers)?.mappings ?? matchHistoryColumns(headers) as FieldMappings;
  return (await parseFile(csv, { accountId, mode: 'history', customMappings })).candidates.map(candidate => candidate.status);
};

describe('rows of a file the account already has', () => {
  it('recognises the transactions a wallet sync read, by their hash', async () => {
    db.saveUnifiedTransactions([onChain({})]);
    const csv = [
      'Date,Type,Symbol,Quantity,Price,Transaction Hash',
      `2025-01-10,Deposit,ETH,2,3000,${HASH.slice(2).toUpperCase()}`,
      `2025-02-10,Deposit,ETH,1,2500,0x${'ab'.repeat(32)}`,
    ].join('\n');
    expect(await statuses(csv)).toEqual(['duplicate', 'valid']);
    // The other account never read that transaction
    expect(await statuses(csv, 'other')).toEqual(['valid', 'valid']);
  });

  it('recognises its own export, where a row read on a blockchain has no hash of its own', async () => {
    db.saveUnifiedTransactions([onChain({})]);
    const csv = buildTransactionsCSV();
    expect(await statuses(csv)).toEqual(['duplicate']);
    expect((await statuses(csv, 'other'))[0]).not.toBe('duplicate');
  });

  it('keeps the fills of one order, which share its number', async () => {
    db.saveUnifiedTransactions([onChain({ id: 'utx-file-1', externalId: 'ORDER-1', rowHash: 'stored', sourceOrigin: 'FILE', metadata: {} })]);
    const csv = 'Date,Type,Symbol,Quantity,Price,Order ID\n2025-03-10,Buy,ETH,1,2500,ORDER-1';
    expect(await statuses(csv)).toEqual(['valid']);
  });
});

describe('column of the transaction hash', () => {
  it.each(['Operation Hash', 'Transaction Hash', 'Txhash', 'Tx Hash', 'Hash', 'TxID'])('%s', header => {
    expect(matchHistoryColumns(['Operation Date', 'Operation Type', header]).externalId).toBe(header);
  });
});

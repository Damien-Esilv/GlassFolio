/**
 * Sync engine (TGLA-221): a re-sync never duplicates, a sync batch rolls back like an import,
 * holdings only commit when they change, and credentials never leave the store unmasked.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { rollbackBatch } from '../../../../src/services/import/importManager';
import { connectionService } from '../../../../src/services/connectors/connectionService';
import { sourceRegistry } from '../../../../src/services/connectors/sourceRegistry';
import { syncEngine } from '../../../../src/services/connectors/syncEngine';
import { ConnectorError, type SourceAdapter } from '../../../../src/services/connectors/types';
import { guardrailsService } from '../../../../src/services/ai/guardrailsService';
import type { NormalizedActivity, NormalizedHolding } from '../../../../src/types/connections';
import { holdingStatements } from '../../../../src/services/connectors/holdingStatements';
import { accountCoverage } from '../../../../src/services/connectors/historyCoverage';

const activities: NormalizedActivity[] = [
  {
    externalAccountId: 'ext-1', externalId: 'act-1', date: '2026-03-02T10:00:00.000Z', type: 'BUY', rawType: 'BUY',
    isin: 'IE00B4L5Y983', symbol: 'IWDA.AS', name: 'iShares Core MSCI World', instrumentType: 'etf',
    quantity: '10', price: '90', amount: '-900', fee: '1', currency: 'EUR',
  },
  {
    externalAccountId: 'ext-1', externalId: 'act-2', date: '2026-04-02T10:00:00.000Z', type: 'BUY', rawType: 'BUY',
    isin: 'IE00B4L5Y983', symbol: 'IWDA.AS', name: 'iShares Core MSCI World', instrumentType: 'etf',
    quantity: '5', price: '92', amount: '-460', fee: '1', currency: 'EUR',
  },
];

let holdings: NormalizedHolding[] = [];
let failure: ConnectorError | null = null;
/** `since` asked at each read of the broker's history */
let asked: Array<string | undefined> = [];

const fakeBroker: SourceAdapter = {
  id: 'snaptrade',
  transport: 'relay',
  capabilities: { holdings: true, history: true },
  credentialFields: ['clientId', 'consumerKey'],
  listExternalAccounts: async () => [{ externalId: 'ext-1', name: 'Broker account' }],
  fetchHoldings: async () => {
    if (failure) throw failure;
    return holdings;
  },
  fetchActivities: async (_ctx, _account, since) => {
    if (failure) throw failure;
    asked.push(since);
    return activities.filter(a => !since || a.date >= since);
  },
};

const fakeWallet: SourceAdapter = {
  id: 'wallet_btc',
  transport: 'direct',
  capabilities: { holdings: true, history: false },
  credentialFields: [],
  listExternalAccounts: async () => [{ externalId: 'bc1-demo', name: 'Cold wallet' }],
  fetchHoldings: async () => holdings,
};

const seed = async (): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('sync@example.test', 'Sync-Test-Key-2026!#xx', 'Sync');
  db.saveInstitutes([
    { id: 'inst-1', ownerId: 'u', name: 'Interactive Brokers', type: 'broker' } as never,
    { id: 'inst-2', ownerId: 'u', name: 'Ledger', type: 'wallet' } as never,
  ]);
  db.saveAccounts([
    { id: 'acc-1', ownerId: 'u', instituteId: 'inst-1', name: 'PEA', type: 'investment', defaultCurrency: 'EUR', isActive: true } as never,
    { id: 'acc-2', ownerId: 'u', instituteId: 'inst-2', name: 'Cold', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never,
  ]);
};

const brokerConnection = () =>
  connectionService.createConnection({
    sourceId: 'snaptrade',
    label: 'SnapTrade',
    credentials: { clientId: 'CLIENT-ID-1234', consumerKey: 'consumer-secret-abcdef123456' },
    accountMap: { 'ext-1': 'acc-1' },
  });

describe('sync engine — history mode', () => {
  beforeEach(async () => {
    sourceRegistry.clear();
    sourceRegistry.register(fakeBroker);
    sourceRegistry.register(fakeWallet);
    holdings = [];
    failure = null;
    asked = [];
    await seed();
  });

  it('commits the activities as API rows in one batch tagged with the connection', async () => {
    const connection = await brokerConnection();
    const report = await syncEngine.runSync(connection.id);

    expect(report.status).toBe('ok');
    expect(report.accounts[0].imported).toBe(2);
    const rows = db.getUnifiedTransactionsByAccount('acc-1');
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.sourceOrigin === 'API' && row.externalId?.startsWith('act-'))).toBe(true);
    const batch = db.getImportBatches().find(b => b.id === report.accounts[0].batchId);
    expect(batch?.metadata?.sourceId).toBe('snaptrade');
    expect(batch?.metadata?.connectionId).toBe(connection.id);
  });

  it('a second sync of the same activities adds nothing', async () => {
    const connection = await brokerConnection();
    await syncEngine.runSync(connection.id);
    const batchesAfterFirst = db.getImportBatches().length;

    const second = await syncEngine.runSync(connection.id);

    expect(second.status).toBe('ok');
    expect(second.accounts[0].imported).toBe(0);
    expect(second.accounts[0].skippedDuplicates).toBeGreaterThan(0);
    expect(db.getUnifiedTransactionsByAccount('acc-1')).toHaveLength(2);
    expect(db.getImportBatches()).toHaveLength(batchesAfterFirst);
  });

  it('keeps the incremental cursor on the latest activity', async () => {
    const connection = await brokerConnection();
    await syncEngine.runSync(connection.id);
    const stored = await connectionService.getConnection(connection.id);
    expect(stored?.cursor['ext-1']?.lastActivityDate).toBe('2026-04-02T10:00:00.000Z');
    expect(stored?.lastStatus).toBe('ok');
  });

  it('ignores activities before the history start date', async () => {
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'From April', accountMap: { 'ext-1': 'acc-1' },
      credentials: { clientId: 'CLIENT-ID-1234', consumerKey: 'consumer-secret-abcdef123456' },
      historyStartDate: '2026-04-01T00:00:00.000Z',
    });
    const report = await syncEngine.runSync(connection.id);
    expect(report.accounts[0].imported).toBe(1);
  });

  it('a sync batch rolls back from the import history like a file import', async () => {
    const connection = await brokerConnection();
    const report = await syncEngine.runSync(connection.id);
    const result = await rollbackBatch(report.accounts[0].batchId as string);
    expect(result.success).toBe(true);
    expect(db.getUnifiedTransactionsByAccount('acc-1')).toHaveLength(0);
  });

  it('reports the provider holdings that the journal does not match', async () => {
    holdings = [{ externalAccountId: 'ext-1', isin: 'IE00B4L5Y983', symbol: 'IWDA.AS', quantity: '16', currency: 'EUR' }];
    const connection = await brokerConnection();
    const report = await syncEngine.runSync(connection.id);
    expect(report.accounts[0].drift).toEqual([
      { asset: 'IE00B4L5Y983', providerQuantity: '16', journalQuantity: '15' },
    ]);
  });

  it('an authentication failure is recorded and stops automatic retries', async () => {
    failure = new ConnectorError('auth_failed');
    const connection = await brokerConnection();
    const report = await syncEngine.runSync(connection.id);
    expect(report.status).toBe('auth_failed');
    const stored = await connectionService.getConnection(connection.id);
    expect(stored?.lastErrorCode).toBe('auth_failed');
    expect(syncEngine.isDue(stored!)).toBe(false);
    expect(db.getUnifiedTransactionsByAccount('acc-1')).toHaveLength(0);
  });

  it('a mapping to a deleted account asks for a new mapping', async () => {
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'Stale', accountMap: { 'ext-1': 'acc-gone' },
    });
    const report = await syncEngine.runSync(connection.id);
    expect(report.status).toBe('needs_mapping');
  });
});

describe('sync engine — holdings mode', () => {
  beforeEach(async () => {
    sourceRegistry.clear();
    sourceRegistry.register(fakeWallet);
    failure = null;
    holdings = [{ externalAccountId: 'bc1-demo', symbol: 'BTC', name: 'Bitcoin', instrumentType: 'crypto', network: 'bitcoin', quantity: '0.5', avgCost: '40000', currency: 'EUR' }];
    await seed();
  });

  const walletConnection = (label = 'Ledger') =>
    connectionService.createConnection({
      sourceId: 'wallet_btc', label, publicParams: { addresses: ['bc1-demo'] }, accountMap: { 'bc1-demo': 'acc-2' }, mode: 'holdings',
    });
  const bitcoin = (quantity: string, avgCost?: string): NormalizedHolding[] =>
    [{ externalAccountId: 'bc1-demo', symbol: 'BTC', name: 'Bitcoin', instrumentType: 'crypto', network: 'bitcoin', quantity, currency: 'EUR', ...(avgCost ? { avgCost } : {}) }];
  const position = () => db.getPositions().find(item => item.accountId === 'acc-2' && item.symbol === 'BTC');

  it('reconciles the wallet balance as a snapshot, then commits nothing while it does not change', async () => {
    const connection = await walletConnection();
    expect(connection.mode).toBe('holdings');

    const first = await syncEngine.runSync(connection.id);
    expect(first.status).toBe('ok');
    expect(first.accounts[0].imported).toBeGreaterThan(0);
    const batches = db.getImportBatches().length;

    const second = await syncEngine.runSync(connection.id);
    expect(second.accounts[0].imported).toBe(0);
    expect(db.getImportBatches()).toHaveLength(batches);
  });

  it('removing a connection removes what it imported and its accounts left empty, nothing else', async () => {
    const connection = await walletConnection();
    await syncEngine.runSync(connection.id);
    expect(db.getUnifiedTransactionsByAccount('acc-2').length).toBeGreaterThan(0);
    // A manual row on the broker account (fed by no connection) must survive
    const manual = { ...db.getUnifiedTransactionsByAccount('acc-2')[0], id: 'manual-1', accountId: 'acc-1', batchId: 'manual-batch', rowHash: 'manual' };
    db.saveUnifiedTransactions([...db.getUnifiedTransactions(), manual]);

    const removed = await syncEngine.removeConnection(connection.id);

    expect(removed.transactions).toBeGreaterThan(0);
    expect(removed.accounts).toBe(1);
    expect(await connectionService.getConnection(connection.id)).toBeNull();
    expect(db.getUnifiedTransactionsByAccount('acc-2')).toHaveLength(0);
    expect(db.getAccounts().map(account => account.id)).toEqual(['acc-1']);
    // The wallet's institute had no account left; the broker's keeps its account
    expect(db.getInstitutes().map(institute => institute.id)).toEqual(['inst-1']);
    expect(db.getUnifiedTransactions().map(row => row.id)).toEqual(['manual-1']);
    expect(db.getPositions().some(position => position.symbol === 'BTC' && position.accountId === 'acc-2')).toBe(false);
  });

  it('removing a connection keeps an account that still holds other rows', async () => {
    const connection = await walletConnection();
    await syncEngine.runSync(connection.id);
    const manual = { ...db.getUnifiedTransactionsByAccount('acc-2')[0], id: 'manual-2', batchId: 'manual-batch', rowHash: 'manual-2' };
    db.saveUnifiedTransactions([...db.getUnifiedTransactions(), manual]);

    const removed = await syncEngine.removeConnection(connection.id);

    expect(removed.accounts).toBe(0);
    expect(db.getAccounts().map(account => account.id)).toContain('acc-2');
    expect(db.getUnifiedTransactionsByAccount('acc-2').map(row => row.id)).toEqual(['manual-2']);
  });

  it('adds up two wallets that hold the same coin in one account', async () => {
    const first = await walletConnection('First');
    const second = await walletConnection('Second');
    holdings = bitcoin('0.5');
    await syncEngine.runSync(first.id);
    holdings = bitcoin('0.2');
    await syncEngine.runSync(second.id);
    expect(position()?.quantity).toBeCloseTo(0.7, 9);

    // Each one read again finds its own balance and leaves the other's alone
    holdings = bitcoin('0.4');
    await syncEngine.runSync(first.id);
    expect(position()?.quantity).toBeCloseTo(0.6, 9);
    holdings = bitcoin('0.2');
    expect((await syncEngine.runSync(second.id)).accounts[0].imported).toBe(0);
    expect(position()?.quantity).toBeCloseTo(0.6, 9);

    // What the statement of a wallet keeps is what that wallet holds
    expect(holdingStatements.latest('acc-2').map(statement => statement.lines[0].quantity).sort()).toEqual(['0.2', '0.4']);
  });

  it('brings a coin this wallet no longer has down to what the other wallet holds', async () => {
    const first = await walletConnection('First');
    const second = await walletConnection('Second');
    holdings = bitcoin('0.5');
    await syncEngine.runSync(first.id);
    holdings = [...bitcoin('0.2'), { ...bitcoin('3')[0], symbol: 'ETH', name: 'Ethereum', network: 'ethereum' }];
    await syncEngine.runSync(second.id);

    // The second wallet sent its bitcoin away: its source does not even list it any more
    holdings = [{ ...bitcoin('3')[0], symbol: 'ETH', name: 'Ethereum', network: 'ethereum' }];
    await syncEngine.runSync(second.id);
    expect(position()?.quantity).toBeCloseTo(0.5, 9);

    // Read again, the first one does not close what only the second holds
    holdings = bitcoin('0.5');
    expect((await syncEngine.runSync(first.id)).accounts[0].imported).toBe(0);
    expect(db.getPositions().find(item => item.accountId === 'acc-2' && item.symbol === 'ETH')?.quantity).toBeCloseTo(3, 9);
  });

  it('keeps the cost of a position when the source gives none', async () => {
    const connection = await walletConnection();
    holdings = bitcoin('0.5', '40000');
    await syncEngine.runSync(connection.id);
    expect(position()?.avgCost).toBeCloseTo(40000, 6);

    holdings = bitcoin('0.5');
    expect((await syncEngine.runSync(connection.id)).accounts[0].imported).toBe(0);
    holdings = bitcoin('0.6');
    await syncEngine.runSync(connection.id);
    expect(position()?.quantity).toBeCloseTo(0.6, 9);
    expect(position()?.avgCost).toBeCloseTo(40000, 6);
  });

  it('never closes positions on an empty answer', async () => {
    const connection = await walletConnection();
    await syncEngine.runSync(connection.id);
    const rows = db.getUnifiedTransactionsByAccount('acc-2').length;

    holdings = [];
    const report = await syncEngine.runSync(connection.id);
    expect(report.accounts[0].imported).toBe(0);
    expect(db.getUnifiedTransactionsByAccount('acc-2')).toHaveLength(rows);
  });
});

describe('connection store', () => {
  beforeEach(async () => {
    await seed();
  });

  it('masks credentials everywhere but the engine accessor', async () => {
    const connection = await brokerConnection();
    expect(JSON.stringify(connection)).not.toContain('consumer-secret-abcdef123456');
    expect(connection.credentialPreviews.consumerKey).toBe('••••••••3456');
    expect((await connectionService.getCredentials(connection.id)).consumerKey).toBe('consumer-secret-abcdef123456');
    expect(JSON.stringify(connectionService.exportMetadata())).not.toContain('consumer-secret');
  });

  it('the AI guardrails redact stored credentials from outgoing text', async () => {
    await brokerConnection();
    const out = guardrailsService.redactSensitiveExfiltrations('my key is consumer-secret-abcdef123456 ok');
    expect(out).not.toContain('consumer-secret-abcdef123456');
  });

  it('deleting an account detaches it from the connections', async () => {
    const connection = await brokerConnection();
    await connectionService.detachAccount('acc-1');
    expect((await connectionService.getConnection(connection.id))?.accountMap).toEqual({});
  });

  it('a due connection is one never synced or past its interval', () => {
    const now = Date.parse('2026-05-02T12:00:00.000Z');
    expect(syncEngine.isDue({ lastStatus: 'never_synced', syncIntervalHours: 24 }, now)).toBe(true);
    expect(syncEngine.isDue({ lastStatus: 'ok', syncIntervalHours: 24, lastSyncAt: '2026-05-02T00:00:00.000Z' }, now)).toBe(false);
    expect(syncEngine.isDue({ lastStatus: 'ok', syncIntervalHours: 24, lastSyncAt: '2026-05-01T11:00:00.000Z' }, now)).toBe(true);
  });

  it('a wallet whose history is still being read is due again a minute later, unless it failed', () => {
    const now = Date.parse('2026-05-02T12:00:00.000Z');
    const reading = { syncIntervalHours: 24, cursor: { wallet: { chains: { solana: { signatures: {}, pending: true } } } } };
    expect(syncEngine.isDue({ ...reading, lastStatus: 'ok', lastSyncAt: '2026-05-02T11:59:30.000Z' }, now)).toBe(false);
    expect(syncEngine.isDue({ ...reading, lastStatus: 'ok', lastSyncAt: '2026-05-02T11:59:00.000Z' }, now)).toBe(true);
    // A provider that is down is not asked every minute, but the history does not wait a day either
    expect(syncEngine.isDue({ ...reading, lastStatus: 'error', lastSyncAt: '2026-05-02T11:59:00.000Z' }, now)).toBe(false);
    expect(syncEngine.isDue({ ...reading, lastStatus: 'error', lastSyncAt: '2026-05-02T11:30:00.000Z' }, now)).toBe(true);
    // Nor is it read again and again for a vault that has no room for it
    const full = { ...reading, lastStatus: 'error', lastErrorCode: 'storage_full' } as const;
    expect(syncEngine.isDue({ ...full, lastSyncAt: '2026-05-02T10:00:00.000Z' }, now)).toBe(false);
    expect(syncEngine.isDue({ ...full, lastSyncAt: '2026-05-01T11:00:00.000Z' }, now)).toBe(true);
    const read = { syncIntervalHours: 24, cursor: { wallet: { chains: { solana: { signatures: {} } } } } };
    expect(syncEngine.isDue({ ...read, lastStatus: 'ok', lastSyncAt: '2026-05-02T11:59:00.000Z' }, now)).toBe(false);
  });

  it('a wallet one network of which did not answer is due again half an hour later', () => {
    const now = Date.parse('2026-05-02T12:00:00.000Z');
    const wallet = { lastStatus: 'ok', syncIntervalHours: 24, cursor: { wallet: { chains: { ethereum: { block: 9 }, base: { failed: true } } } } } as const;
    expect(syncEngine.isDue({ ...wallet, lastSyncAt: '2026-05-02T11:40:00.000Z' }, now)).toBe(false);
    expect(syncEngine.isDue({ ...wallet, lastSyncAt: '2026-05-02T11:30:00.000Z' }, now)).toBe(true);
    // The rest of a long history does not wait for the network that is down
    const both = { ...wallet, cursor: { wallet: { chains: { base: { failed: true }, polygon: { pending: true } } } } };
    expect(syncEngine.isDue({ ...both, lastSyncAt: '2026-05-02T11:59:00.000Z' }, now)).toBe(true);
  });

  it('reads the history of a new wallet, and only the balances of a bank', async () => {
    const wallet = await connectionService.createConnection({ sourceId: 'wallet_btc', label: 'Ledger', publicParams: { addresses: ['bc1-demo'] }, accountMap: {} });
    const bank = await connectionService.createConnection({ sourceId: 'woob', label: 'Bank', accountMap: {} });
    expect([wallet.mode, bank.mode]).toEqual(['history', 'holdings']);
  });
});

describe('sync engine — durable history (TGLA-368)', () => {
  const msciWorld = (quantity: string): NormalizedHolding => ({
    externalAccountId: 'ext-1', isin: 'IE00B4L5Y983', symbol: 'IWDA.AS', name: 'iShares Core MSCI World', instrumentType: 'etf', quantity, currency: 'EUR',
  });

  beforeEach(async () => {
    sourceRegistry.clear();
    sourceRegistry.register(fakeBroker);
    sourceRegistry.register(fakeWallet);
    holdings = [];
    failure = null;
    asked = [];
    await seed();
  });

  it('reads the whole history first, then the last days again, and never moves the cursor back', async () => {
    const connection = await brokerConnection();
    await syncEngine.runSync(connection.id);
    // An operation the broker books late, dated before the last one already read
    const late: NormalizedActivity = {
      externalAccountId: 'ext-1', externalId: 'act-late', date: '2026-03-28T09:00:00.000Z', type: 'INCOME', rawType: 'DIVIDEND',
      isin: 'IE00B4L5Y983', symbol: 'IWDA.AS', name: 'iShares Core MSCI World', instrumentType: 'etf',
      quantity: '0', price: '0', amount: '12', fee: '0', currency: 'EUR',
    };
    activities.push(late);
    try {
      const second = await syncEngine.runSync(connection.id);
      expect(asked).toEqual([undefined, '2026-03-23']);
      expect(second.accounts[0].imported).toBe(1);
      expect(db.getUnifiedTransactionsByAccount('acc-1').some(row => row.externalId === 'act-late')).toBe(true);
      const stored = await connectionService.getConnection(connection.id);
      expect(stored?.cursor['ext-1']?.lastActivityDate).toBe('2026-04-02T10:00:00.000Z');
    } finally {
      activities.pop();
    }
  });

  it('keeps a dated statement of what the broker said, with the quantities its operations do not explain', async () => {
    const connection = await brokerConnection();
    holdings = [msciWorld('15')];
    await syncEngine.runSync(connection.id);
    const today = new Date().toISOString().slice(0, 10);
    expect(holdingStatements.of('acc-1')).toEqual([
      { connectionId: connection.id, from: today, to: today, lines: [{ asset: 'IE00B4L5Y983', symbol: 'IWDA.AS', isin: 'IE00B4L5Y983', quantity: '15' }], drift: [] },
    ]);
    expect(accountCoverage('acc-1')).toEqual({ accountId: 'acc-1', operations: 2, firstDay: '2026-03-02', lastDay: '2026-04-02', statementsFrom: today, statementsTo: today, gaps: [] });

    holdings = [msciWorld('20')];
    await syncEngine.runSync(connection.id);
    const statements = holdingStatements.of('acc-1');
    expect(statements).toHaveLength(1);
    expect(statements[0].drift).toEqual([{ asset: 'IE00B4L5Y983', providerQuantity: '20', journalQuantity: '15' }]);
    expect(accountCoverage('acc-1').gaps).toEqual(['IE00B4L5Y983']);
  });

  it('does not take what a wallet of the same account holds for a gap in the broker history', async () => {
    const wallet = await connectionService.createConnection({
      sourceId: 'wallet_btc', label: 'Ledger', publicParams: { addresses: ['bc1-demo'] }, accountMap: { 'bc1-demo': 'acc-1' }, mode: 'holdings',
    });
    const broker = await brokerConnection();
    holdings = [msciWorld('15')];
    await syncEngine.runSync(broker.id);
    // The same fund held on both sides, to keep the fixtures small: 15 at the broker, 4 elsewhere
    holdings = [msciWorld('4')];
    await syncEngine.runSync(wallet.id);
    expect(db.getPositions().find(item => item.accountId === 'acc-1')?.quantity).toBeCloseTo(19, 9);

    holdings = [msciWorld('15')];
    expect((await syncEngine.runSync(broker.id)).accounts[0].drift).toEqual([]);
  });

  it('a wallet read by its balances alone shows its assets as known without their purchases', async () => {
    const connection = await connectionService.createConnection({
      sourceId: 'wallet_btc', label: 'Ledger', publicParams: { addresses: ['bc1-demo'] }, accountMap: { 'bc1-demo': 'acc-2' }, mode: 'holdings',
    });
    holdings = [{ externalAccountId: 'bc1-demo', symbol: 'BTC', name: 'Bitcoin', instrumentType: 'crypto', network: 'bitcoin', quantity: '0.5', currency: 'EUR' }];
    await syncEngine.runSync(connection.id);
    const coverage = accountCoverage('acc-2');
    expect(coverage.operations).toBe(0);
    expect(coverage.statementsFrom).toBeDefined();
    expect(coverage.gaps).toEqual(['BTC']);

    await syncEngine.removeConnection(connection.id, { keepHistory: true });
    expect(holdingStatements.of('acc-2')).toHaveLength(1);
    expect(db.getUnifiedTransactionsByAccount('acc-2').length).toBeGreaterThan(0);
  });

  it('removing a connection with everything it recorded forgets its statements', async () => {
    const connection = await brokerConnection();
    holdings = [msciWorld('15')];
    await syncEngine.runSync(connection.id);
    await syncEngine.removeConnection(connection.id);
    expect(holdingStatements.of('acc-1')).toEqual([]);
  });
});

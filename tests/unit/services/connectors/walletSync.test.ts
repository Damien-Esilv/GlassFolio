/**
 * Sync of a wallet with its history (TGLA-359): the operations of the blockchain become rows of the journal, once, and
 * the account always ends at the balance the blockchain gives.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

/** Market price in the asked currency, by `SYMBOL day`; a missing one is a source that does not answer */
const prices = new Map<string, number>();
const asked: Array<{ symbol: string; day: string; currency: string }> = [];
vi.mock('../../../../src/services/tax/collect/historicalPrices', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/tax/collect/historicalPrices')>();
  return {
    ...actual,
    loadCryptoPrices: async (requests: Array<{ symbol: string; day: string }>, currency: string) => {
      asked.push(...requests.map(({ symbol, day }) => ({ symbol, day, currency })));
      const priceAt = (symbol: string, day: string): number | undefined => prices.get(`${symbol} ${day}`) ?? prices.get(symbol);
      return { priceAt };
    },
  };
});

/** How full the vault says it is, when a test decides it */
const vault: { usage?: number } = {};
vi.mock('../../../../src/services/storage/vaultUsage', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/storage/vaultUsage')>();
  return { ...actual, vaultUsage: (added?: Parameters<typeof actual.vaultUsage>[0]) => vault.usage ?? actual.vaultUsage(added) };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { connectionService } from '../../../../src/services/connectors/connectionService';
import { HOLDING_STATEMENTS_KEY, holdingStatements } from '../../../../src/services/connectors/holdingStatements';
import { accountCoverage } from '../../../../src/services/connectors/historyCoverage';
import { sourceRegistry } from '../../../../src/services/connectors/sourceRegistry';
import { syncEngine } from '../../../../src/services/connectors/syncEngine';
import { ConnectorError, type SourceAdapter, type WalletRead } from '../../../../src/services/connectors/types';
import type { ChainAsset, ChainTransaction } from '../../../../src/services/connectors/walletHistory';
import { transactionManager } from '../../../../src/services/core/transactionManager';
import { rollbackBatches } from '../../../../src/services/import/importManager';
import { appStorage } from '../../../../src/services/storage/appStorage';
import type { ConnectionCursor, NormalizedHolding, SafeConnection, SyncReport } from '../../../../src/types/connections';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const ETH: ChainAsset = { symbol: 'ETH', name: 'Ethereum', decimals: 18, coingeckoId: 'ethereum', tracked: true };
const USDC: ChainAsset = { symbol: 'USDC', name: 'USD Coin', decimals: 6, coingeckoId: 'usd-coin', contract: '0xusdc', tracked: true };
const STETH: ChainAsset = { symbol: 'STETH', name: 'Lido Staked Ether', decimals: 18, coingeckoId: 'staked-ether', contract: '0xsteth', tracked: true };

const units = (value: number, asset: ChainAsset): bigint => BigInt(Math.round(value * 1e6)) * 10n ** BigInt(asset.decimals) / 1_000_000n;
const flow = (asset: ChainAsset, value: number) => ({ asset, units: units(value, asset) });
const chainTx = (hash: string, date: string, fields: Partial<ChainTransaction>): ChainTransaction => ({ chain: 'ethereum', hash, date, flows: [], signed: true, ...fields });
const held = (asset: ChainAsset, quantity: string): NormalizedHolding => ({
  externalAccountId: 'wallet', symbol: asset.symbol, name: asset.name, instrumentType: 'crypto', network: 'ethereum',
  contractAddress: asset.contract, coingeckoId: asset.coingeckoId, quantity, currency: 'USD',
});

/** What each wallet reads next, by the label of its connection */
const reads = new Map<string, WalletRead | ConnectorError>();
const cursors: Array<ConnectionCursor | undefined> = [];
/** First day each read was asked for */
const firstDays: Array<string | undefined> = [];

const wallet: SourceAdapter = {
  id: 'wallet_evm',
  transport: 'direct',
  capabilities: { holdings: true, history: true },
  credentialFields: [],
  ownsAsset: symbol => ['ETH', 'USDC', 'STETH'].includes(symbol ?? ''),
  listExternalAccounts: async () => [{ externalId: 'wallet', name: 'Ethereum & EVM' }],
  fetchHoldings: async ctx => {
    const read = reads.get(ctx.publicParams.addresses?.[0] ?? '');
    if (!read || read instanceof ConnectorError) throw read ?? new ConnectorError('network');
    return read.holdings;
  },
  fetchWallet: async (ctx, _account, cursor) => {
    cursors.push(cursor);
    firstDays.push(ctx.historyFrom);
    const read = reads.get(ctx.publicParams.addresses?.[0] ?? '');
    if (!read || read instanceof ConnectorError) throw read ?? new ConnectorError('network');
    return read;
  },
};

const walletRead = (transactions: ChainTransaction[], holdings: NormalizedHolding[], fields: Partial<WalletRead> = {}): WalletRead =>
  ({ transactions, holdings, chains: { ethereum: { block: 100 } }, warnings: [], ...fields });

const received = chainTx('0x01', '2025-01-10T08:00:00.000Z', { flows: [flow(ETH, 2)], signed: false });
const swapped = chainTx('0x02', '2025-02-10T08:00:00.000Z', { flows: [flow(ETH, -1), flow(USDC, 3000)], fee: flow(ETH, -0.01), action: 'swap' });

const connect = (address = 'a', fields: Partial<Parameters<typeof connectionService.createConnection>[0]> = {}): Promise<SafeConnection> =>
  connectionService.createConnection({
    sourceId: 'wallet_evm', label: `Wallet ${address}`, accountMap: { wallet: 'acc' }, publicParams: { addresses: [address] }, mode: 'history', ...fields,
  });
const sync = (connection: SafeConnection): Promise<SyncReport> => syncEngine.runSync(connection.id);
const rows = (): UnifiedTransaction[] => db.getUnifiedTransactionsByAccount('acc');
const operations = (): UnifiedTransaction[] => rows().filter(row => !row.isSynthetic);
const adjustments = (): UnifiedTransaction[] => rows().filter(row => row.isSynthetic);
const quantity = (symbol: string): number => db.getPositions().filter(item => item.accountId === 'acc' && item.symbol === symbol).reduce((sum, item) => sum + item.quantity, 0);

beforeEach(async () => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('wallet@example.test', 'Wallet-Test-Key-2026!#xx', 'Wallet');
  db.saveInstitutes([{ id: 'inst', ownerId: 'u', name: 'Ledger', type: 'wallet' } as never]);
  db.saveAccounts([{ id: 'acc', ownerId: 'u', instituteId: 'inst', name: 'Ledger', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never]);
  sourceRegistry.clear();
  sourceRegistry.register(wallet);
  prices.clear();
  asked.length = 0;
  reads.clear();
  cursors.length = 0;
  firstDays.length = 0;
  vault.usage = undefined;
});

describe('sync of a wallet with its history', () => {
  it('records what happened on the blockchain and ends at its balance', async () => {
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const connection = await connect();
    const report = await sync(connection);

    expect(report.status).toBe('ok');
    expect(report.accounts[0]).toMatchObject({ accountId: 'acc', imported: 4, drift: [] });
    expect(operations().map(row => [row.type, row.assetSymbol, row.quantity])).toEqual([
      ['DEPOSIT', 'ETH', '2'], ['SWAP', 'ETH', '-1'], ['SWAP', 'USDC', '3000'], ['EXPENSE', 'ETH', '0.01'],
    ]);
    expect(operations().every(row => row.sourceOrigin === 'API' && row.isFiscal && row.externalId?.startsWith('ethereum:0x0'))).toBe(true);
    expect(adjustments()).toEqual([]);
    expect(quantity('ETH')).toBeCloseTo(0.99, 9);
    expect(quantity('USDC')).toBeCloseTo(3000, 9);

    const batch = db.getImportBatches().find(item => item.id === report.accounts[0].batchId);
    expect(batch).toMatchObject({ transactionCount: 4, status: 'completed', metadata: { sourceId: 'wallet_evm', connectionId: connection.id } });
    expect((await connectionService.getConnection(connection.id))?.cursor.wallet).toEqual({ chains: { ethereum: { block: 100 } }, lastActivityDate: '2025-02-10T08:00:00.000Z' });
  });

  it('writes nothing when nothing moved since the last sync', async () => {
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const connection = await connect();
    await sync(connection);
    const before = [JSON.stringify(rows()), db.getImportBatches().length];
    const report = await sync(connection);
    expect(report.accounts[0]).toMatchObject({ imported: 0, skippedDuplicates: 4 });
    expect([JSON.stringify(rows()), db.getImportBatches().length]).toEqual(before);
    expect(cursors[1]).toMatchObject({ chains: { ethereum: { block: 100 } } });
  });

  it('supposes the price of the day for coins that came with none, in the currency of the position', async () => {
    prices.set('ETH 2025-01-10', 3100).set('USDC 2025-02-10', 0.96);
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    await sync(await connect());
    const costs = Object.fromEntries(operations().map(row => [`${row.type} ${row.assetSymbol} ${row.quantity}`, row.metadata?.assumedUnitCost]));
    expect(costs).toEqual({ 'DEPOSIT ETH 2': 3100, 'SWAP ETH -1': undefined, 'SWAP USDC 3000': 0.96, 'EXPENSE ETH 0.01': undefined });
    expect(asked.every(request => request.currency === 'EUR')).toBe(true);
    // The coins given bring their cost to the coins received
    expect(db.getPositions().find(item => item.symbol === 'USDC')?.avgCost).toBeCloseTo(3100 / 3000, 6);
  });

  it('supposes no cost for coins a closed account gives back: they had left as a fee', async () => {
    prices.set('ETH', 3100);
    reads.set('a', walletRead([chainTx('0x03', '2025-03-10T08:00:00.000Z', { returned: flow(ETH, 0.002) })], [held(ETH, '0.002')]));
    await sync(await connect());
    expect(operations()).toHaveLength(1);
    expect(operations()[0].metadata).toEqual({ chain: 'ethereum', txHash: '0x03', feeRefund: true });
  });

  it('asks again later for a price no source gave', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    const connection = await connect();
    await sync(connection);
    expect(operations()[0].metadata?.assumedUnitCost).toBeUndefined();
    prices.set('ETH 2025-01-10', 3100);
    reads.set('a', walletRead([], [held(ETH, '2')]));
    const report = await sync(connection);
    expect(operations()[0]).toMatchObject({ version: 1, metadata: { assumedUnitCost: 3100 } });
    // The screen is told something changed
    expect(report.accounts[0]).toMatchObject({ imported: 0, updated: 1 });
    expect(db.getPositions().find(item => item.symbol === 'ETH')?.avgCost).toBeCloseTo(3100, 6);
  });

  it('brings the account to the balance while its history is incomplete, then forgets the difference once it is whole', async () => {
    prices.set('ETH', 3000);
    reads.set('a', walletRead([], [held(ETH, '2'), held(USDC, '0')], { chains: {}, warnings: ['history_failed'] }));
    const connection = await connect();
    const first = await sync(connection);
    expect(first.accounts[0]).toMatchObject({ imported: 1, historyWarnings: ['history_failed'], drift: [{ asset: 'ETH', providerQuantity: '2', journalQuantity: '0' }] });
    expect(adjustments()).toHaveLength(1);
    expect(adjustments()[0]).toMatchObject({ type: 'BALANCE_ADJUSTMENT', isFiscal: false, quantity: '2', metadata: { provisional: true, costDelta: 6000, reconciliationType: 'increase' } });
    expect(quantity('ETH')).toBeCloseTo(2, 9);
    expect(accountCoverage('acc').gaps).toEqual(['ETH']);

    reads.set('a', walletRead([received], [held(ETH, '2')]));
    await sync(connection);
    expect(adjustments()).toEqual([]);
    expect(operations()).toHaveLength(1);
    expect(quantity('ETH')).toBeCloseTo(2, 9);
    expect(accountCoverage('acc').gaps).toEqual([]);
    // The batch of the adjustment is empty: it is not left in the import history
    expect(db.getImportBatches().map(batch => batch.transactionCount)).toEqual([1]);
  });

  it('closes a position the blockchain no longer holds', async () => {
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const connection = await connect();
    await sync(connection);
    // The transfer is not listed yet, and a token at zero is not given at all
    reads.set('a', walletRead([], [held(ETH, '0.99')]));
    const report = await sync(connection);
    expect(quantity('USDC')).toBe(0);
    expect(report.accounts[0].drift).toEqual([{ asset: 'USDC', providerQuantity: '0', journalQuantity: '3000' }]);
  });

  it('changes nothing when the blockchain cannot be read', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    const connection = await connect();
    await sync(connection);
    const before = JSON.stringify(rows());
    reads.set('a', new ConnectorError('network'));
    const report = await sync(connection);
    expect(report).toMatchObject({ status: 'error', errorCode: 'network' });
    expect(JSON.stringify(rows())).toBe(before);
    expect((await connectionService.getConnection(connection.id))?.cursor.wallet?.chains).toEqual({ ethereum: { block: 100 } });
  });

  it('gives an account the sum of its wallets', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    reads.set('b', walletRead([chainTx('0x09', '2025-03-01T00:00:00.000Z', { flows: [flow(ETH, 5)], signed: false })], [held(ETH, '5')]));
    const [first, second] = [await connect('a'), await connect('b')];
    await sync(first);
    await sync(second);
    await sync(first);
    expect(quantity('ETH')).toBeCloseTo(7, 9);
    expect(adjustments()).toEqual([]);
    expect(holdingStatements.latest('acc').map(statement => statement.lines[0].quantity).sort()).toEqual(['2', '5']);
  });

  it('replaces the snapshots of a wallet read until then by its balances', async () => {
    prices.set('ETH 2025-01-10', 3100);
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    const connection = await connect('a', { mode: 'holdings' });
    await sync(connection);
    expect(adjustments()).toHaveLength(1);
    await connectionService.updateConnection(connection.id, { mode: 'history' });
    await sync(connection);
    expect(adjustments()).toEqual([]);
    expect(quantity('ETH')).toBeCloseTo(2, 9);
    expect(db.getPositions().find(item => item.symbol === 'ETH')?.avgCost).toBeCloseTo(3100, 6);
  });

  it('takes over the rows of the same wallet removed earlier with its history kept', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2.5')]));
    const first = await connect();
    await sync(first);
    await syncEngine.removeConnection(first.id, { keepHistory: true });
    expect(rows()).toHaveLength(2);

    reads.set('a', walletRead([received, chainTx('0x03', '2025-01-05T00:00:00.000Z', { flows: [flow(ETH, 0.5)], signed: false })], [held(ETH, '2.5')]));
    await sync(await connect());
    // The half coin of the adjustment is explained at last, and the first deposit is not there twice
    expect(operations().map(row => row.quantity).sort()).toEqual(['0.5', '2']);
    expect(adjustments()).toEqual([]);
    expect(quantity('ETH')).toBeCloseTo(2.5, 9);
  });

  it('records the growth of a staked token as an income of the month', async () => {
    const from = new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString();
    reads.set('a', walletRead([chainTx('0x05', from, { flows: [flow(STETH, 10)], signed: false })], [held(STETH, '10.01')]));
    const connection = await connect();
    const report = await sync(connection);
    const incomes = operations().filter(row => row.type === 'INCOME');
    expect(incomes.length).toBeGreaterThan(0);
    expect(incomes.every(row => row.subType === 'STAKING_REWARD' && row.metadata?.estimated === true && row.metadata.chain === 'ethereum')).toBe(true);
    expect(incomes.reduce((sum, row) => sum + Number(row.quantity), 0)).toBeCloseTo(0.01, 9);
    expect(adjustments()).toEqual([]);
    expect(report.accounts[0].drift).toEqual([]);
    expect(quantity('STETH')).toBeCloseTo(10.01, 9);

    // The next growth goes to the row of the month, not to a new one
    reads.set('a', walletRead([], [held(STETH, '10.0105')]));
    await sync(connection);
    expect(operations().filter(row => row.type === 'INCOME')).toHaveLength(incomes.length);
    expect(quantity('STETH')).toBeCloseTo(10.0105, 9);
    expect(adjustments()).toEqual([]);
  });

  it('starts from what the wallet held on the day the user chose', async () => {
    prices.set('ETH 2025-02-01', 2500);
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const report = await sync(await connect('a', { historyStartDate: '2025-02-01' }));
    expect(firstDays).toEqual(['2025-02-01']);
    expect(operations().map(row => row.type)).toEqual(['SWAP', 'SWAP', 'EXPENSE']);
    expect(adjustments()).toHaveLength(1);
    expect(adjustments()[0]).toMatchObject({ assetSymbol: 'ETH', quantity: '2', priceUnit: '2500', transactionDate: '2025-02-01T00:00:00.000Z', metadata: { costDelta: 5000 } });
    expect(quantity('ETH')).toBeCloseTo(0.99, 9);
    expect(quantity('USDC')).toBeCloseTo(3000, 9);
    expect(report.accounts[0].imported).toBe(4);
  });

  it('follows the first day when the user changes it, without counting anything twice', async () => {
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const connection = await connect('a', { historyStartDate: '2025-02-01' });
    await sync(connection);
    const readFrom = async (day: string): Promise<void> => {
      await connectionService.updateConnection(connection.id, { historyStartDate: day });
      await syncEngine.runSync(connection.id, { deepHistory: true });
      expect(quantity('ETH')).toBeCloseTo(0.99, 9);
      expect(quantity('USDC')).toBeCloseTo(3000, 9);
    };
    await readFrom('');
    expect(operations().map(row => row.type)).toEqual(['DEPOSIT', 'SWAP', 'SWAP', 'EXPENSE']);
    expect(adjustments()).toEqual([]);

    await readFrom('2025-02-01');
    expect(operations().map(row => row.type)).toEqual(['SWAP', 'SWAP', 'EXPENSE']);
    expect(adjustments()).toMatchObject([{ assetSymbol: 'ETH', quantity: '2', transactionDate: '2025-02-01T00:00:00.000Z', metadata: { opening: true } }]);
  });

  it('writes a transaction again when it reads differently, under the same ids and in the same batch', async () => {
    // The indexer listed the coins received later than the coins given
    const half = { ...swapped, flows: [flow(ETH, -1)] };
    reads.set('a', walletRead([received, half], [held(ETH, '0.99'), held(USDC, '3000')]));
    const connection = await connect();
    await sync(connection);
    const before = new Map(operations().map(row => [row.externalId, row]));
    expect(before.size).toBe(3);

    reads.set('a', walletRead([swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const report = await sync(connection);
    expect(operations().map(row => [row.type, row.assetSymbol])).toEqual([['DEPOSIT', 'ETH'], ['SWAP', 'ETH'], ['SWAP', 'USDC'], ['EXPENSE', 'ETH']]);
    for (const row of operations()) {
      const previous = before.get(row.externalId);
      if (previous) expect(row).toMatchObject({ id: previous.id, batchId: previous.batchId, createdAt: previous.createdAt });
    }
    expect(adjustments()).toEqual([]);
    expect(db.getImportBatches().map(batch => batch.transactionCount)).toEqual([4]);
    expect(report.accounts[0]).toMatchObject({ imported: 1, removed: 1 });
  });

  it('leaves alone the crumbs strangers send: no row, no instrument, no gap', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2.000001'), held(USDC, '0.000001')]));
    const report = await sync(await connect());
    expect(rows()).toHaveLength(1);
    expect(db.getInstruments().map(item => item.marketIdentifier.symbol)).not.toContain('USDC');
    expect(report.accounts[0].drift).toEqual([]);
    expect(accountCoverage('acc').gaps).toEqual([]);
  });

  it('says of each wallet of an account what it read itself, and finds its operations again when it is added back', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    reads.set('b', walletRead([], [held(ETH, '5')]));
    const [first, second] = [await connect('a'), await connect('b', { mode: 'holdings' })];
    await sync(first);
    const now = async (connection: SafeConnection): Promise<SafeConnection> => await connectionService.getConnection(connection.id) as SafeConnection;

    expect(accountCoverage('acc', await now(first))).toMatchObject({ operations: 1, firstDay: '2025-01-10', lastDay: '2025-01-10' });
    // Never synced: nothing of the other wallet is its own
    expect(accountCoverage('acc', await now(second))).toEqual({ accountId: 'acc', operations: 0, gaps: [] });
    expect(accountCoverage('acc').operations).toBe(1);

    await syncEngine.removeConnection(first.id, { keepHistory: true });
    const back = await connect('a');
    await sync(back);
    expect(operations()).toHaveLength(1);
    expect(accountCoverage('acc', await now(back))).toMatchObject({ operations: 1, firstDay: '2025-01-10' });
    expect(accountCoverage('acc', await now(second)).operations).toBe(0);
  });

  it('counts the other wallets of the account, those synced before their balances were kept included', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    reads.set('b', walletRead([], [held(ETH, '5')]));
    const [first, second] = [await connect('a'), await connect('b', { mode: 'holdings' })];
    await sync(second);
    appStorage.removeItem(HOLDING_STATEMENTS_KEY);
    await sync(first);
    expect(quantity('ETH')).toBeCloseTo(7, 9);

    // Emptied since: its last statement says so
    reads.set('b', walletRead([], [held(ETH, '0')]));
    await connectionService.updateConnection(second.id, { mode: 'history' });
    await sync(second);
    await sync(first);
    expect(quantity('ETH')).toBeCloseTo(2, 9);
  });

  it('never touches a listed security of the same symbol', async () => {
    db.saveInstruments([{ id: 'fund', ownerId: 'u', name: 'Ether fund', type: 'etf', marketIdentifier: { symbol: 'ETH', isin: 'US3896381072' }, isMarketReady: true, denominationCurrency: 'EUR', createdAt: '', updatedAt: '' } as never]);
    db.saveUnifiedTransactions([{
      id: 'buy', ownerId: 'u', accountId: 'acc', instrumentId: 'fund', batchId: 'file', rowHash: 'h', sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true,
      sourceMode: 'history', transactionDate: '2025-01-02T00:00:00.000Z', type: 'BUY', rawType: 'BUY', amountPrimary: '100', assetSymbol: 'ETH', quantity: '4', priceUnit: '25',
      createdAt: '2025-01-02T00:00:00.000Z', updatedAt: '2025-01-02T00:00:00.000Z', version: 1,
    } as never]);
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    await sync(await connect());
    const positions = db.getPositions().filter(item => item.accountId === 'acc');
    expect(positions.map(item => [item.instrumentId === 'fund', item.quantity]).sort()).toEqual([[false, 2], [true, 4]]);
    expect(adjustments()).toEqual([]);
  });

  it('reads the blockchains from the start when asked, without recording anything twice', async () => {
    reads.set('a', walletRead([received, swapped], [held(ETH, '0.99'), held(USDC, '3000')]));
    const connection = await connect();
    await sync(connection);
    const report = await syncEngine.runSync(connection.id, { deepHistory: true });
    expect(cursors[1]).toBeUndefined();
    expect(report.accounts[0]).toMatchObject({ imported: 0, skippedDuplicates: 4 });
    expect((await connectionService.getConnection(connection.id))?.cursor.wallet).toMatchObject({ chains: { ethereum: { block: 100 } } });
  });

  it('reads everything again once the user cancelled what it had recorded', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    const connection = await connect();
    const { accounts } = await sync(connection);
    await rollbackBatches([accounts[0].batchId ?? '']);
    expect(rows()).toEqual([]);
    await sync(connection);
    expect(cursors[1]?.chains).toBeUndefined();
    expect(operations()).toHaveLength(1);
    expect(adjustments()).toEqual([]);
  });

  it('waits for an import being saved, and gives up without a change when it does not end', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    const connection = await connect();
    vi.useFakeTimers();
    transactionManager.begin();
    // Free when the run starts, busy again once the blockchain is read
    const busy = vi.spyOn(transactionManager, 'isBusy').mockReturnValueOnce(false).mockReturnValue(true);
    const running = sync(connection);
    // Hashing takes real time, more on a slow machine: the clock moves on only once the run waits for the import
    await vi.waitFor(() => { expect(busy.mock.calls.length).toBeGreaterThan(1); }, { timeout: 4000 });
    await vi.advanceTimersByTimeAsync(31_000);
    const report = await running;
    busy.mockRestore();
    transactionManager.rollback();
    vi.useRealTimers();
    expect(report).toMatchObject({ status: 'error', errorCode: 'busy' });
    expect(rows()).toEqual([]);
  });

  it('says so when the vault has no room left, and records nothing', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    const connection = await connect();
    const save = vi.spyOn(db, 'saveUnifiedTransactions').mockImplementationOnce(() => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); });
    const report = await sync(connection);
    save.mockRestore();
    expect(report).toMatchObject({ status: 'error', errorCode: 'storage_full' });
    expect(rows()).toEqual([]);
    expect((await connectionService.getConnection(connection.id))?.cursor).toEqual({});
    expect(db.getInstruments()).toEqual([]);
  });

  it('does not write a history the vault could not keep', async () => {
    reads.set('a', walletRead([received], [held(ETH, '2')]));
    vault.usage = 1.2;
    const report = await sync(await connect());
    expect(report).toMatchObject({ status: 'error', errorCode: 'storage_full' });
    expect(rows()).toEqual([]);
    expect(db.getInstruments()).toEqual([]);
  });
});

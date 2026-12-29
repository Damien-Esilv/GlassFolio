/**
 * SnapTrade Personal source (TGLA-221): requests signed in the browser exactly as the docs describe,
 * listings priced by their Yahoo symbol, activities mapped to the journal, and a full sync that never
 * duplicates. Every network answer is mocked (the relay is the only URL called).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { connectionService, syncEngine } from '../../../../src/services/connectors';
import { mapActivity, marketSymbol, signRequest, snaptradeSource } from '../../../../src/services/connectors/sources/snaptrade';
import { canonicalJson } from '../../../../src/services/security/requestSigning';

const CLIENT_ID = 'GLASSFOLIO-TEST';
const CONSUMER_KEY = 'test-consumer-key-0123456789';
const ctx = { connectionId: 'c', credentials: { clientId: CLIENT_ID, consumerKey: CONSUMER_KEY }, publicParams: {} };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface RelayCall { provider: string; method: string; path: string; query: string; headers: { Signature: string } }

const activity = (id: string, type: string, date: string, extra: Record<string, unknown> = {}) => ({
  id, type, trade_date: date, units: 0, price: 0, amount: 0, fee: 0, currency: { code: 'EUR' }, description: type, ...extra,
});

const CW8 = { symbol: 'CW8', raw_symbol: 'CW8', description: 'Amundi MSCI World', exchange: { code: 'XPAR', mic_code: 'XPAR' }, type: { code: 'et' } };
const NVDA = { symbol: 'NVDA', raw_symbol: 'NVDA', description: 'NVIDIA Corporation', exchange: { code: 'NASDAQ', mic_code: 'XNAS' }, type: { code: 'cs' } };

const ACTIVITIES = [
  activity('a1', 'CONTRIBUTION', '2026-01-05T09:00:00.000Z', { amount: 1000 }),
  activity('a2', 'BUY', '2026-01-06T10:00:00.000Z', { symbol: CW8, units: 2, price: 450, amount: -900, fee: 1.5 }),
  activity('a3', 'DIVIDEND', '2026-03-01T00:00:00.000Z', { symbol: CW8, amount: 3.2 }),
  activity('a4', 'SELL', '2026-04-01T10:00:00.000Z', { symbol: CW8, units: -1, price: 470, amount: 468.5, fee: 1.5 }),
  activity('a5', 'SPLIT', '2026-05-01T00:00:00.000Z', { symbol: CW8, units: 1 }),
];

/** Relay mock serving SnapTrade answers, recording each signed call. */
const relay = (calls: RelayCall[], overrides: { status?: number; activities?: unknown[]; authorizations?: number } = {}) =>
  vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('/api/connector-relay');
    const call = JSON.parse(init?.body as string) as RelayCall;
    calls.push(call);
    if (overrides.status) return json({ detail: 'nope' }, overrides.status);
    if (call.path === '/accounts/all') {
      return json({ results: [
        { kind: 'investment', id: 'ibkr-pea', connection_id: 'link-ibkr', display_name: 'IBKR PEA', masked_account_number: '****1234', opening_date: '2019-05-02', raw_type: 'Cash', net_value: { currency: 'EUR' } },
        { kind: 'investment', id: 'ibkr-isa', connection_id: 'link-ibkr', display_name: 'Interactive Brokers', masked_account_number: '****9876', raw_type: 'ISA', net_value: { currency: 'GBP' } },
        { kind: 'deposit', id: 'cash-1', connection_id: 'link-ibkr', display_name: 'Checking' },
        { kind: 'line_of_credit', id: 'credit-1', connection_id: 'link-ibkr', display_name: 'Margin loan' },
        { kind: 'mortgage', id: 'house-1', connection_id: 'link-ibkr', display_name: 'House' },
        { kind: 'crypto', id: 'binance-1', connection_id: 'link-binance', display_name: 'Binance' },
      ] });
    }
    if (call.path === '/authorizations') {
      if (overrides.authorizations) return json({ detail: 'nope' }, overrides.authorizations);
      return json([
        { id: 'link-ibkr', name: 'Connection-1', brokerage: { slug: 'INTERACTIVE-BROKERS', name: 'IBKR', display_name: 'Interactive Brokers', brokerage_type: { id: '1', name: 'Traditional Brokerage' } } },
        { id: 'link-binance', name: 'Connection-2', brokerage: { slug: 'BINANCE', name: 'Binance', display_name: null, brokerage_type: { id: '2', name: 'Crypto Exchange' } } },
      ]);
    }
    if (call.path.endsWith('/positions/all')) {
      return json({ data_freshness: { as_of: '2026-05-02T00:00:00.000Z' }, results: [
        { instrument: { kind: 'etf', symbol: 'CW8', raw_symbol: 'CW8', description: 'Amundi MSCI World', currency: 'EUR', exchange: 'XPAR' }, units: '2', price: '240', cost_basis: '225', currency: 'EUR' },
        { instrument: { kind: 'crypto', symbol: 'BTC', raw_symbol: 'BTC', currency: 'USD' }, units: '0.01', cost_basis: '60000', currency: 'USD' },
        { instrument: { kind: 'option', symbol: 'AAPL 250117C00150000' }, units: '1' },
      ] });
    }
    if (call.path.endsWith('/activities')) {
      const params = new URLSearchParams(call.query);
      const start = params.get('startDate');
      const rows = overrides.activities ?? ACTIVITIES.filter(row => !start || row.trade_date >= start);
      return json({ data: rows, pagination: { offset: 0, limit: 1000, total: rows.length } });
    }
    return json({}, 404);
  });

describe('SnapTrade request signing', () => {
  it('signs the canonical {content, path, query} with HMAC-SHA256, like the docs', async () => {
    const query = `clientId=${CLIENT_ID}&timestamp=1715123456`;
    expect(canonicalJson({ path: '/symbols', query, content: { substring: 'AAPL' } }))
      .toBe(`{"content":{"substring":"AAPL"},"path":"/symbols","query":"${query}"}`);
    const expected = createHmac('sha256', CONSUMER_KEY)
      .update(`{"content":null,"path":"/accounts/all","query":"${query}"}`)
      .digest('base64');
    expect(await signRequest(CONSUMER_KEY, '/accounts/all', query)).toBe(expected);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends clientId and timestamp in the query, the signature in a header, never the consumer key', async () => {
    const calls: RelayCall[] = [];
    vi.stubGlobal('fetch', relay(calls));
    const accounts = await snaptradeSource.listExternalAccounts(ctx);

    // Bank-side accounts and loans are left out; any other kind (a crypto exchange here) is offered, with its broker
    expect(accounts).toEqual([
      { externalId: 'ibkr-pea', name: 'IBKR PEA ****1234', institutionName: 'Interactive Brokers', institutionType: 'broker', accountType: 'investment', numberEnding: '1234', openedAt: '2019-05-02', currency: 'EUR', wrapperType: 'PEA' },
      { externalId: 'ibkr-isa', name: 'Interactive Brokers ****9876', institutionName: 'Interactive Brokers', institutionType: 'broker', accountType: 'investment', numberEnding: '9876', currency: 'GBP', wrapperType: 'ISA' },
      { externalId: 'binance-1', name: 'Binance', institutionName: 'Binance', institutionType: 'exchange', accountType: 'crypto_spot', currency: undefined },
    ]);
    const [call] = calls;
    expect(call).toMatchObject({ provider: 'snaptrade', method: 'GET', path: '/accounts/all' });
    expect(call.query).toMatch(new RegExp(`^clientId=${CLIENT_ID}&timestamp=\\d{10}$`));
    expect(call.headers.Signature).toBe(createHmac('sha256', CONSUMER_KEY)
      .update(canonicalJson({ content: null, path: call.path, query: call.query })).digest('base64'));
    expect(JSON.stringify(call)).not.toContain(CONSUMER_KEY);
  });

  it('still lists the accounts when the names of the brokers cannot be read', async () => {
    vi.stubGlobal('fetch', relay([], { authorizations: 500 }));
    const accounts = await snaptradeSource.listExternalAccounts(ctx);
    expect(accounts.map(account => [account.externalId, account.institutionName])).toEqual([['ibkr-pea', undefined], ['ibkr-isa', undefined], ['binance-1', undefined]]);
  });

  it('refuses to call without keys, and reports refused keys', async () => {
    await expect(snaptradeSource.listExternalAccounts({ ...ctx, credentials: {} })).rejects.toMatchObject({ code: 'auth_failed' });
    vi.stubGlobal('fetch', relay([], { status: 401 }));
    await expect(snaptradeSource.listExternalAccounts(ctx)).rejects.toMatchObject({ code: 'auth_failed' });
  });
});

describe('SnapTrade mapping', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('turns a listing into its Yahoo symbol', () => {
    expect(marketSymbol('CW8', 'XPAR')).toBe('CW8.PA');
    expect(marketSymbol('IWDA', 'XAMS')).toBe('IWDA.AS');
    expect(marketSymbol('AAPL', 'XNAS')).toBe('AAPL');
    expect(marketSymbol('VAB.TO', 'XTSE')).toBe('VAB.TO');
    expect(marketSymbol('XYZ', 'UNKNOWN')).toBe('XYZ');
  });

  it('reads positions with their cost, prices crypto by CoinGecko id, skips derivatives', async () => {
    vi.stubGlobal('fetch', relay([]));
    const holdings = await snaptradeSource.fetchHoldings(ctx, 'ibkr-pea');
    expect(holdings).toEqual([
      expect.objectContaining({ symbol: 'CW8.PA', instrumentType: 'etf', quantity: '2', avgCost: '225', currency: 'EUR' }),
      expect.objectContaining({ symbol: 'BTC', instrumentType: 'crypto', coingeckoId: 'bitcoin', quantity: '0.01' }),
    ]);
  });

  it('maps activities to the journal vocabulary', () => {
    const [deposit, buy, dividend, sell, split] = ACTIVITIES.map(row => mapActivity(row as never, 'ibkr-pea'));
    expect(deposit).toMatchObject({ type: 'DEPOSIT', subType: 'FIAT_DEPOSIT', amount: '1000', currency: 'EUR', symbol: undefined });
    expect(buy).toMatchObject({ type: 'BUY', symbol: 'CW8.PA', instrumentType: 'etf', quantity: '2', price: '450', amount: '-900', fee: '1.5', externalId: 'snaptrade:a2' });
    expect(dividend).toMatchObject({ type: 'INCOME', subType: 'DIVIDEND', amount: '3.2' });
    expect(sell).toMatchObject({ type: 'SELL', quantity: '1', amount: '468.5' });
    expect(split).toMatchObject({ type: 'BALANCE_ADJUSTMENT', subType: 'SPLIT', symbol: 'CW8.PA', quantity: '1', amount: '0', adjusts: 'increase' });
    expect(mapActivity(activity('x', 'OPTIONEXPIRATION', '2026-05-01T00:00:00.000Z') as never, 'ibkr-pea')).toBeNull();
  });

  const read = async (activities: unknown[]) => {
    vi.stubGlobal('fetch', relay([], { activities }));
    return snaptradeSource.fetchActivities!(ctx, 'ibkr-pea');
  };

  it('reads a split once, whichever way the broker writes it', async () => {
    const splits = await read([
      activity('b', 'SPLIT', '2026-06-01T00:00:00.000Z', { symbol: CW8, units: 10 }),
      // The old shares out, the new ones in: one for ten
      activity('a', 'SPLIT', '2026-06-01T00:00:00.000Z', { symbol: CW8, units: -100 }),
      activity('c', 'SPLIT', '2026-06-01T00:00:00.000Z', { symbol: NVDA, units: 90 }),
      // Out and in again, as many: nothing changed
      activity('d', 'SPLIT', '2026-07-01T00:00:00.000Z', { symbol: NVDA, units: 5 }),
      activity('e', 'SPLIT', '2026-07-01T00:00:00.000Z', { symbol: NVDA, units: -5 }),
    ]);
    expect(splits.map(row => [row.externalId, row.symbol, row.quantity, row.adjusts])).toEqual([
      ['snaptrade:a', 'CW8.PA', '90', 'decrease'],
      ['snaptrade:c', 'NVDA', '90', 'increase'],
    ]);
  });

  it('tells the tax withheld on an income from the other taxes', async () => {
    const taxes = (await read([
      activity('d', 'DIVIDEND', '2026-03-01T00:00:00.000Z', { symbol: NVDA, amount: 10 }),
      activity('near', 'TAX', '2026-03-03T00:00:00.000Z', { symbol: NVDA, amount: -1.5, description: 'NVDA tax' }),
      activity('b', 'BUY', '2026-03-02T10:00:00.000Z', { symbol: NVDA, units: 1, price: 100, amount: -100 }),
      activity('trade', 'TAX', '2026-03-02T00:00:00.000Z', { symbol: NVDA, amount: -0.3, description: 'Financial transaction tax' }),
      activity('said', 'TAX', '2026-04-05T00:00:00.000Z', { amount: -0.2, description: 'WITHHOLDING @ 20% ON CREDIT INT FOR MAR-2026' }),
      activity('other', 'TAX', '2026-04-05T00:00:00.000Z', { amount: -5, description: 'Yearly tax' }),
    ])).filter(row => row.rawType === 'TAX');
    expect(taxes.map(row => [row.externalId, row.type, row.subType])).toEqual([
      ['snaptrade:trade', 'EXPENSE', undefined],
      ['snaptrade:near', 'EXPENSE', 'WITHHOLDING_TAX'],
      ['snaptrade:said', 'EXPENSE', 'WITHHOLDING_TAX'],
      ['snaptrade:other', 'EXPENSE', undefined],
    ]);
  });

  it('reads which way shares and money were transferred', async () => {
    const moves = await read([
      activity('in', 'EXTERNAL_ASSET_TRANSFER_IN', '2026-02-01T00:00:00.000Z', { symbol: NVDA, units: 3 }),
      activity('out', 'EXTERNAL_ASSET_TRANSFER_OUT', '2026-02-02T00:00:00.000Z', { symbol: NVDA, units: -2 }),
      activity('cash-out', 'TRANSFER', '2026-02-03T00:00:00.000Z', { amount: -50 }),
      activity('cash-in', 'TRANSFER', '2026-02-04T00:00:00.000Z', { amount: 50 }),
    ]);
    expect(moves.map(row => [row.externalId, row.type, row.subType, row.quantity])).toEqual([
      ['snaptrade:in', 'DEPOSIT', 'TRANSFER_IN', '3'],
      ['snaptrade:out', 'WITHDRAW', 'TRANSFER_OUT', '2'],
      ['snaptrade:cash-out', 'WITHDRAW', 'TRANSFER_OUT', undefined],
      ['snaptrade:cash-in', 'DEPOSIT', 'TRANSFER_IN', undefined],
    ]);
  });
});

describe('SnapTrade sync', () => {
  beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('snaptrade@example.test', 'Snap-Trade-Key-2026!#xx', 'Snap');
    db.saveInstitutes([{ id: 'inst-ibkr', ownerId: 'u', name: 'Interactive Brokers', type: 'broker' } as never]);
    db.saveAccounts([{ id: 'acc-pea', ownerId: 'u', instituteId: 'inst-ibkr', name: 'PEA', type: 'investment', defaultCurrency: 'EUR', isActive: true, wrapperType: 'PEA' } as never]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('imports the history once, as API rows, and a second sync adds nothing', async () => {
    const calls: RelayCall[] = [];
    vi.stubGlobal('fetch', relay(calls));
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'SnapTrade', credentials: { clientId: CLIENT_ID, consumerKey: CONSUMER_KEY },
      accountMap: { 'ibkr-pea': 'acc-pea' }, mode: 'history',
    });

    const first = await syncEngine.runSync(connection.id);
    expect(first.status).toBe('ok');
    expect(first.accounts[0].imported).toBe(5);
    const rows = db.getUnifiedTransactionsByAccount('acc-pea');
    expect(rows.every(row => row.sourceOrigin === 'API')).toBe(true);
    // Journal after BUY 2, SELL 1, then two for one = 2 CW8.PA, like the broker: no difference reported
    expect(first.accounts[0].drift.filter(item => item.asset === 'CW8.PA')).toEqual([]);
    expect(rows.find(row => row.subType === 'SPLIT')).toMatchObject({ type: 'BALANCE_ADJUSTMENT', isFiscal: false, quantity: '1', metadata: { reconciliationType: 'increase', costDelta: 0 } });
    expect(db.getPositions().find(position => position.accountId === 'acc-pea' && position.symbol === 'CW8.PA')).toMatchObject({ quantity: 2, avgCost: 225.375 });
    // 1000 paid in, less 901.50, plus 3.20 and 468.50: the money the shares cost is not counted again (TGLA-375)
    expect(db.getPositions().find(position => position.accountId === 'acc-pea' && position.symbol === 'EUR')?.quantity).toBeCloseTo(570.2, 6);

    const second = await syncEngine.runSync(connection.id);
    expect(second.accounts[0].imported).toBe(0);
    expect(db.getUnifiedTransactionsByAccount('acc-pea')).toHaveLength(5);
  });

  it('starts at the chosen date for an account that already holds imported rows', async () => {
    vi.stubGlobal('fetch', relay([]));
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'SnapTrade', credentials: { clientId: CLIENT_ID, consumerKey: CONSUMER_KEY },
      accountMap: { 'ibkr-pea': 'acc-pea' }, mode: 'history',
      cursor: { 'ibkr-pea': { lastActivityDate: '2026-03-01T00:00:00.000Z' } },
    });
    const report = await syncEngine.runSync(connection.id);
    expect(report.accounts[0].imported).toBe(3);
  });

  it('records refused keys and stops syncing on its own', async () => {
    vi.stubGlobal('fetch', relay([], { status: 403 }));
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'SnapTrade', credentials: { clientId: CLIENT_ID, consumerKey: CONSUMER_KEY },
      accountMap: { 'ibkr-pea': 'acc-pea' }, mode: 'history',
    });
    const report = await syncEngine.runSync(connection.id);
    expect(report.status).toBe('auth_failed');
    expect(syncEngine.isDue((await connectionService.getConnection(connection.id))!)).toBe(false);
  });

  it('suggests starting the day after the last imported row', () => {
    db.saveUnifiedTransactions([{ id: 't1', accountId: 'acc-pea', transactionDate: '2026-02-10T12:00:00.000Z' } as never]);
    expect(connectionService.suggestStartDate('acc-pea')).toBe('2026-02-11');
    expect(connectionService.suggestStartDate('acc-empty')).toBe('');
  });

  it('lists the accounts again with the stored keys, to change where each one goes', async () => {
    const calls: RelayCall[] = [];
    vi.stubGlobal('fetch', relay(calls));
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'SnapTrade', credentials: { clientId: CLIENT_ID, consumerKey: CONSUMER_KEY },
      accountMap: { 'ibkr-pea': 'acc-pea' }, mode: 'history',
    });
    const accounts = await syncEngine.listExternalAccounts(connection.id);
    expect(accounts.map(account => account.externalId)).toEqual(['ibkr-pea', 'ibkr-isa', 'binance-1']);
    expect(calls[0].query).toContain(`clientId=${CLIENT_ID}`);
  });

  it('a newly linked account gets its own start date, the others keep their cursor', async () => {
    const connection = await connectionService.createConnection({
      sourceId: 'snaptrade', label: 'SnapTrade', credentials: { clientId: CLIENT_ID, consumerKey: CONSUMER_KEY },
      accountMap: { 'ibkr-pea': 'acc-pea' }, mode: 'history',
      cursor: { 'ibkr-pea': { lastActivityDate: '2026-04-01T10:00:00.000Z' } },
    });
    const updated = await connectionService.updateConnection(connection.id, {
      accountMap: { 'ibkr-pea': 'acc-pea', 'binance-1': 'acc-pea' },
      cursor: { 'binance-1': { lastActivityDate: '2026-05-01T00:00:00.000Z' } },
      publicParams: { accountNames: { 'ibkr-pea': 'IBKR PEA', 'binance-1': 'Binance' } },
    });
    expect(updated.cursor).toEqual({
      'ibkr-pea': { lastActivityDate: '2026-04-01T10:00:00.000Z' },
      'binance-1': { lastActivityDate: '2026-05-01T00:00:00.000Z' },
    });
    expect(updated.publicParams.accountNames?.['binance-1']).toBe('Binance');
  });
});

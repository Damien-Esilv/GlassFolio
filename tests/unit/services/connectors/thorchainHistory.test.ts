/**
 * THORChain history (Epic E55 — TGLA-359), on made-up addresses and transactions. The shapes are those Midgard returned
 * on 22 December 2026 for public addresses whose movements were summed against their balance.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyTransaction, type ChainFlow } from '../../../../src/services/connectors/walletHistory';
import {
  balanceChange, tcyRewards, ThorchainActionSchema, thorchainTransactions, type ThorchainAction,
} from '../../../../src/services/connectors/sources/thorchainHistory';
import { isThorchainAddress, thorchainWalletSource } from '../../../../src/services/connectors/sources/thorchainWallet';

const ME = `thor1${'q'.repeat(38)}`;
const OTHER = `thor1${'p'.repeat(38)}`;
const DEPOSITS = 'thor1v8ppstuf6e3x0r4glqc68d5jqcs2tf38cg2q6y';
const hash = (n: number): string => n.toString(16).toUpperCase().padStart(64, 'A');
const side = (address: string, amount: number | null, asset = 'THOR.RUNE', txID = hash(1), extra: object = {}): object =>
  ({ address, coins: amount === null ? [] : [{ amount: String(Math.round(amount * 1e8)), asset }], txID, ...extra });
const action = (type: string, from: object[], to: object[], extra: object = {}): ThorchainAction =>
  ThorchainActionSchema.parse({ type, status: 'success', date: '1772359200000000000', height: '20000000', in: from, out: to, metadata: {}, pools: [], ...extra });
const rowsOf = (actions: ThorchainAction[], calls?: Map<string, ChainFlow[]>): string[] =>
  thorchainTransactions(actions, new Set([ME]), calls).flatMap(tx => classifyTransaction(tx, 'wallet', 'EUR'))
    .map(row => [row.type, row.subType, row.quantity, row.symbol, row.onChain?.placement ? 'placed' : undefined].filter(Boolean).join(' '));
const FEE = 'EXPENSE NETWORK_FEE 0.02 RUNE';

describe('actions of a wallet', () => {
  it('a transfer costs 0.02 RUNE, whatever Midgard writes, and nothing to the one who receives', () => {
    const metadata = { send: { code: '0', memo: '', networkFees: [{ amount: '20000000', asset: 'THOR.RUNE' }] } };
    expect(rowsOf([action('send', [side(ME, 10)], [side(OTHER, 10)], { metadata })])).toEqual(['WITHDRAW TRANSFER_OUT 10 RUNE', FEE]);
    expect(rowsOf([action('send', [side(OTHER, 10)], [side(ME, 10)], { metadata })])).toEqual(['DEPOSIT TRANSFER_IN 10 RUNE']);
  });

  it('an exchange with another chain is half here, and carries the id of its first transaction', () => {
    const [sold] = thorchainTransactions([action('swap', [side(ME, 100)], [side('bc1qexample', 0.001, 'BTC.BTC', hash(2)), side(OTHER, 1, 'THOR.RUNE', '', { affiliate: true })])], new Set([ME]));
    expect(sold).toMatchObject({ action: 'swap', swapId: `thorchain:${hash(1)}`, date: '2026-03-01T10:00:00.000Z' });
    expect(classifyTransaction(sold, 'wallet', 'EUR').map(row => `${row.type} ${row.quantity} ${row.symbol}`)).toEqual(['SWAP -100 RUNE', 'EXPENSE 0.02 RUNE']);
    expect(rowsOf([action('swap', [side('bc1qexample', 0.001, 'BTC.BTC')], [side(ME, 99, 'THOR.RUNE', '')])])).toEqual(['SWAP 99 RUNE']);
  });

  it('a payment announced, then made, counts once', () => {
    expect(rowsOf([action('swap', [side(ME, 100, 'THOR.TCY')], [side(ME, 24, 'THOR.RUNE', ''), side(ME, 24, 'THOR.RUNE', hash(3))])]))
      .toEqual(['SWAP -100 TCY', 'SWAP 24 RUNE', FEE]);
  });

  it('an exchange half refunded: two equal halves came in, and what was paid is written in both actions', () => {
    const paid = side(ME, 240, 'THOR.RUNE', '');
    const back = side(ME, 1000, 'THOR.TCY', '');
    expect(rowsOf([
      action('swap', [side(ME, 1000, 'THOR.TCY')], [paid, back]),
      action('refund', [side(ME, 1000, 'THOR.TCY')], [paid, back], { height: '20000009' }),
    ])).toEqual(['SWAP -1000 TCY', 'SWAP 240 RUNE', FEE]);
  });

  it('an exchange given up gives the coins back: what is missing is a cost', () => {
    expect(rowsOf([action('refund', [side(ME, 100)], [side(ME, 99.5)])])).toEqual(['EXPENSE NETWORK_FEE 0.52 RUNE']);
  });

  it('a deposit is written a second time as a transfer: it counts once, under either id', () => {
    expect(rowsOf([
      action('send', [side(ME, 50, 'TCY')], [side(DEPOSITS, 50, 'TCY')], { metadata: { send: { code: '0' } } }),
      action('tcy_stake', [side(ME, 50, 'THOR.TCY')], []),
    ])).toEqual(['WITHDRAW TRANSFER_OUT 50 TCY placed', FEE]);
    expect(rowsOf([
      action('send', [side(ME, 4, 'THOR.RUNE', hash(7))], [side(DEPOSITS, 4, 'THOR.RUNE', hash(7))], { metadata: { send: { code: '0' } } }),
      action('addLiquidity', [side(ME, 4, 'THOR.RUNE', hash(8)), side(ME, 10, 'THOR.RUJI', '')], []),
    ])).toEqual(['WITHDRAW TRANSFER_OUT 4 RUNE placed', FEE]);
  });

  it('an order waiting for its price sets the coins aside; once served, only what happened counts', () => {
    const order = action('limit_swap', [side(ME, 100)], [side(ME, 420, 'THOR.TCY')]);
    expect(rowsOf([order])).toEqual(['WITHDRAW TRANSFER_OUT 100 RUNE placed', FEE]);
    expect(rowsOf([order, action('swap', [side(ME, 100)], [side(ME, 425, 'THOR.TCY', '')], { height: '20000500' })])).toEqual(['SWAP -100 RUNE', 'SWAP 425 TCY', FEE]);
    expect(rowsOf([order, action('refund', [side(ME, 100)], [side(ME, 100, 'THOR.RUNE', '')], { height: '20014400' })])).toEqual([FEE]);
  });

  it('a failed operation only costs its fee; one under way waits for the next read', () => {
    expect(rowsOf([action('failed', [side(ME, 850)], [])])).toEqual([FEE]);
    expect(rowsOf([action('send', [side(ME, 5)], [side(OTHER, 5)], { metadata: { send: { code: '5' } } })])).toEqual([FEE]);
    expect(rowsOf([action('swap', [side(ME, 5)], [], { status: 'pending' })])).toEqual([]);
  });

  it('TCY given for a debt is an airdrop the chain stakes at once; taking it back is asked for', () => {
    expect(rowsOf([action('tcy_claim', [side('bc1qexample', null)], [side(ME, 300, 'THOR.TCY')])])).toEqual(['INCOME AIRDROP 300 TCY', 'WITHDRAW TRANSFER_OUT 300 TCY placed']);
    expect(rowsOf([action('tcy_unstake', [], [side(ME, 300, 'THOR.TCY')])])).toEqual(['DEPOSIT TRANSFER_IN 300 TCY placed', FEE]);
  });

  it('a bond is taken back by the one who signs, though the action names the module', () => {
    expect(rowsOf([action('bond', [side(ME, 1000)], [side(OTHER, 1000)])])).toEqual(['WITHDRAW TRANSFER_OUT 1000 RUNE placed', FEE]);
    expect(rowsOf([action('unbond', [side(ME, null)], [side(OTHER, 1000)])])).toEqual(['DEPOSIT TRANSFER_IN 1000 RUNE placed', FEE]);
  });

  it('a name registered is a cost', () => {
    expect(rowsOf([action('thorname', [side(ME, 11)], [])])).toEqual(['EXPENSE NETWORK_FEE 11.02 RUNE']);
  });

  it('a call to a contract moves what the balance says, once, however many actions it writes', () => {
    const coins = (rune: number, tcy: number): object => ({ coins: [{ amount: String(rune * 1e8), asset: 'THOR.RUNE' }, { amount: String(tcy * 1e8), asset: 'TCY' }, { amount: '-5', asset: 'ETH-ETH' }] });
    const call = action('contract', [side(ME, null)], [side(OTHER, null)], { metadata: { contract: { funds: '500000000rune' } } });
    const given = new Map([[`20000000|${ME}`, balanceChange(coins(10, 2), coins(7, 2))]]);
    const taken = new Map([[`20000000|${ME}`, balanceChange(coins(7, 2), coins(9, 5))]]);
    expect(rowsOf([call, call], given)).toEqual(['WITHDRAW TRANSFER_OUT 3 RUNE placed']);
    expect(rowsOf([call], taken)).toEqual(['DEPOSIT TRANSFER_IN 2 RUNE placed', 'DEPOSIT TRANSFER_IN 3 TCY placed']);
    expect(rowsOf([call])).toEqual([]);
  });

  it('RUNE paid to those who stake TCY is income', () => {
    const rows = tcyRewards([{ amount: '150000000', date: '1772359200' }], ME).flatMap(tx => classifyTransaction(tx, 'wallet', 'EUR'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'INCOME', subType: 'STAKING_REWARD', quantity: '1.5', symbol: 'RUNE', date: '2026-03-01T10:00:00.000Z' });
  });
});

describe('the wallet', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ctx = { connectionId: 'c', credentials: {}, publicParams: { addresses: [ME] } };
  const raw = (n: number, height: number): object => ({
    type: 'send', status: 'success', date: `${1_772_359_200 + height}000000000`, height: String(height), pools: [],
    in: [side(OTHER, 1, 'THOR.RUNE', hash(n))], out: [side(ME, 1, 'THOR.RUNE', hash(n))], metadata: { send: { code: '0' } },
  });
  /** A gateway holding `history`, oldest first, read 50 by 50. */
  const gateway = (history: object[], broken = false): string[] => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      asked.push(url);
      const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });
      if (url.includes('/balances/')) return json({ balances: [{ denom: 'rune', amount: '6000000000' }, { denom: 'x/ruji', amount: '7' }] });
      if (broken) return new Response('', { status: 503 });
      if (url.includes('/tcy/distribution/')) return json({ address: ME, distributions: null });
      const token = Number(/prevPageToken=(\d+)/.exec(url)?.[1] ?? 0);
      const page = history.slice(token, token + 50);
      return json({ actions: [...page].reverse(), meta: token + 50 < history.length ? { prevPageToken: String(token + 50) } : {} });
    }));
    return asked;
  };

  it('tells its addresses from those of other chains', () => {
    expect(isThorchainAddress(ME)).toBe(true);
    expect(isThorchainAddress('cosmos1qqqq')).toBe(false);
    expect(isThorchainAddress('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toBe(false);
  });

  it('reads every page from the oldest, then again from two days before the last block', async () => {
    const asked = gateway(Array.from({ length: 60 }, (_, index) => raw(index + 1, 100_000 + index)));
    const read = await thorchainWalletSource.fetchWallet!(ctx, 'wallet');
    expect(read.holdings).toEqual([expect.objectContaining({ symbol: 'RUNE', quantity: '60', decimals: 8, coingeckoId: 'thorchain', network: 'thorchain' })]);
    expect(read.transactions).toHaveLength(60);
    expect(read.transactions[0].date < read.transactions[59].date).toBe(true);
    expect(read).toMatchObject({ chains: { thorchain: { block: 100_059 } }, warnings: [] });
    expect(asked.filter(url => url.includes('/actions'))[0]).toContain('fromHeight=1');

    asked.length = 0;
    await thorchainWalletSource.fetchWallet!(ctx, 'wallet', { chains: read.chains });
    expect(asked.find(url => url.includes('/actions'))).toContain(`fromHeight=${100_059 - 28_800}`);
  });

  it('an indexer down costs the history, never the balances', async () => {
    gateway([], true);
    const read = await thorchainWalletSource.fetchWallet!(ctx, 'wallet', { chains: { thorchain: { block: 42 } } });
    expect(read).toMatchObject({ transactions: [], chains: { thorchain: { block: 42, failed: true } }, warnings: ['history_failed'] });
    expect(read.holdings[0].quantity).toBe('60');
  });

  it('starts at the first day asked for', async () => {
    const asked = gateway([raw(1, 100_000)]);
    const read = await thorchainWalletSource.fetchWallet!({ ...ctx, historyFrom: '2026-03-01' }, 'wallet');
    expect(asked.find(url => url.includes('/actions'))).toContain(`fromTimestamp=${Date.UTC(2026, 2, 1) / 1000}`);
    expect(read.chains).toEqual({ thorchain: { block: 100_000 } });
  });
});

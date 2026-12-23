/** Bitcoin wallets read with their transactions (Epic E55 — TGLA-359), on made-up addresses. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyTransaction } from '../../../../src/services/connectors/walletHistory';
import { bitcoinTransaction, dataOutputText, type EsploraTransaction } from '../../../../src/services/connectors/sources/bitcoinHistory';
import { bitcoinWalletSource } from '../../../../src/services/connectors/sources/bitcoinWallet';

const ME = `bc1q${'q'.repeat(38)}`;
const CHANGE = `bc1q${'p'.repeat(38)}`;
const OTHER = `bc1q${'z'.repeat(38)}`;
const txid = (n: number): string => String(n).padStart(64, '0');
const output = (address: string, value: number) => ({ scriptpubkey: '0014', scriptpubkey_address: address, value });
const transaction = (n: number, inputs: Array<[string, number]>, outputs: Array<[string, number]>, partial: Partial<EsploraTransaction> = {}): EsploraTransaction => ({
  txid: txid(n), fee: 1_000, status: { confirmed: true, block_height: n, block_time: 1_767_225_600 + n },
  vin: inputs.map(([address, value]) => ({ is_coinbase: false, prevout: output(address, value) })),
  vout: outputs.map(([address, value]) => output(address, value)),
  ...partial,
});
const rowsOf = (item: EsploraTransaction, mine = [ME, CHANGE]): string[] =>
  classifyTransaction(bitcoinTransaction(item, new Set(mine)), 'wallet', 'EUR').map(row => `${row.type} ${row.quantity} ${row.symbol}`);
const memoOutput = (memo: string) => ({ scriptpubkey: `6a${memo.length > 75 ? '4c' : ''}${memo.length.toString(16).padStart(2, '0')}${Buffer.from(memo).toString('hex')}`, value: 0 });

describe('one transaction', () => {
  it('coins received', () => {
    expect(rowsOf(transaction(1, [[OTHER, 500_000]], [[ME, 400_000], [OTHER, 99_000]]))).toEqual(['DEPOSIT 0.004 BTC']);
  });

  it('coins sent: the change comes back to the wallet, the fee is its own row', () => {
    expect(rowsOf(transaction(2, [[ME, 1_000_000]], [[OTHER, 300_000], [CHANGE, 699_000]]))).toEqual(['WITHDRAW 0.003 BTC', 'EXPENSE 0.00001 BTC']);
  });

  it('coins moved from one address of the wallet to another only cost the fee', () => {
    expect(rowsOf(transaction(3, [[ME, 1_000_000]], [[CHANGE, 999_000]]))).toEqual(['EXPENSE 0.00001 BTC']);
  });

  it('a transaction paid with others gives the difference, with no fee of its own', () => {
    expect(rowsOf(transaction(4, [[ME, 100_000], [OTHER, 100_000]], [[CHANGE, 99_500], [OTHER, 99_500]]))).toEqual(['WITHDRAW 0.000005 BTC']);
  });

  it('the reward of a block is income', () => {
    expect(rowsOf(transaction(5, [], [[ME, 312_500_000]], { vin: [{ is_coinbase: true, prevout: null }], fee: 0 }))).toEqual(['INCOME 3.125 BTC']);
  });

  it('half of an exchange through THORChain, sent or received', () => {
    const sent = transaction(6, [[ME, 1_000_000]], [[OTHER, 999_000]]);
    sent.vout.push(memoOutput('=:ETH.ETH:0x1111111111111111111111111111111111111111:0/1/0') as never);
    expect(bitcoinTransaction(sent, new Set([ME]))).toMatchObject({ action: 'swap', swapId: `thorchain:${txid(6)}` });
    const received = transaction(7, [[OTHER, 1_000_000]], [[ME, 999_000]]);
    received.vout.push(memoOutput(`OUT:${'AB'.repeat(32)}`) as never);
    expect(bitcoinTransaction(received, new Set([ME]))).toMatchObject({ action: 'swap', swapId: `thorchain:${'AB'.repeat(32)}` });
    // The memo of somebody else's exchange says nothing about coins received
    const stranger = transaction(8, [[OTHER, 1_000_000]], [[ME, 999_000]]);
    stranger.vout.push(memoOutput('=:ETH.ETH:0x2222222222222222222222222222222222222222') as never);
    expect(rowsOf(stranger)).toEqual(['DEPOSIT 0.00999 BTC']);
  });

  it('reads the text of a data output, nothing else', () => {
    expect(dataOutputText(memoOutput('hello').scriptpubkey)).toBe('hello');
    expect(dataOutputText(memoOutput('x'.repeat(80)).scriptpubkey)).toBe('x'.repeat(80));
    expect(dataOutputText('0014abcd')).toBeUndefined();
    expect(dataOutputText('6a02ff00')).toBeUndefined();
  });
});

describe('a wallet', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const ctx = { connectionId: 'c', credentials: {}, publicParams: { addresses: [ME, CHANGE] } };

  /** Esplora with these confirmed transactions, newest first, 25 a page. */
  const esplora = (all: EsploraTransaction[]) => vi.fn(async (url: string) => {
    const [, address, rest] = /\/api\/address\/([^/]+)(.*)$/.exec(url) as RegExpExecArray;
    const touching = all.filter(item => [...item.vin.map(input => input.prevout), ...item.vout].some(out => out?.scriptpubkey_address === address));
    if (!rest) {
      const received = touching.flatMap(item => item.vout).filter(out => out.scriptpubkey_address === address).reduce((sum, out) => sum + out.value, 0);
      const spent = touching.flatMap(item => item.vin).filter(input => input.prevout?.scriptpubkey_address === address).reduce((sum, input) => sum + (input.prevout?.value ?? 0), 0);
      return json({ chain_stats: { funded_txo_sum: received, spent_txo_sum: spent, tx_count: touching.length } });
    }
    const after = /\/txs\/chain\/(.+)$/.exec(rest)?.[1];
    const start = after ? touching.findIndex(item => item.txid === after) + 1 : 0;
    const pending = transaction(9999, [[OTHER, 5]], [[address, 5]], { status: { confirmed: false } });
    return json([...(after ? [] : [pending]), ...touching.slice(start, start + 25)]);
  });

  it('reads every transaction once, then only the new ones', async () => {
    const all = [
      transaction(100, [[ME, 40 * 10_000]], [[CHANGE, 399_000]]),
      ...Array.from({ length: 40 }, (_, index) => transaction(40 - index, [[OTHER, 20_000]], [[ME, 10_000]])),
    ];
    const fetchMock = esplora(all);
    vi.stubGlobal('fetch', fetchMock);
    const first = await bitcoinWalletSource.fetchWallet?.(ctx, 'wallet');
    expect(first?.transactions).toHaveLength(41);
    expect(first?.holdings[0]).toMatchObject({ quantity: '0.00399', decimals: 8 });
    const total = first?.transactions.reduce((sum, item) => sum + item.flows[0].units - (item.fee?.units ?? 0n), 0n);
    expect(total).toBe(399_000n);
    expect(first?.chains).toEqual({ bitcoin: { counts: { [ME]: 41, [CHANGE]: 1 } } });

    fetchMock.mockClear();
    const second = await bitcoinWalletSource.fetchWallet?.(ctx, 'wallet', { chains: first?.chains });
    expect(second?.transactions).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.stubGlobal('fetch', esplora([transaction(101, [[OTHER, 9_000]], [[CHANGE, 8_000]]), ...all]));
    const third = await bitcoinWalletSource.fetchWallet?.(ctx, 'wallet', { chains: first?.chains });
    expect(third?.transactions.map(item => item.hash)).toEqual([txid(101)]);
  });

  it('transactions out of reach cost the history, never the balance', async () => {
    const working = esplora([transaction(1, [[OTHER, 20_000]], [[ME, 10_000]])]);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('/txs') ? new Response('', { status: 429 }) : working(url))));
    const read = await bitcoinWalletSource.fetchWallet?.(ctx, 'wallet');
    expect(read).toMatchObject({ transactions: [], chains: { bitcoin: { failed: true } }, warnings: ['history_failed'] });
    expect(read?.holdings[0].quantity).toBe('0.0001');
  });

  it('with a first day, reads no further back than the page that passes it', async () => {
    const day = (n: number): object => ({ status: { confirmed: true, block_time: Date.UTC(2026, 0, n) / 1000, block_height: n } });
    const fetchMock = esplora(Array.from({ length: 200 }, (_, index) => transaction(200 - index, [[OTHER, 20_000]], [[ME, 10_000]], day(200 - index))));
    vi.stubGlobal('fetch', fetchMock);
    const read = await bitcoinWalletSource.fetchWallet?.({ ...ctx, historyFrom: '2026-07-01' }, 'wallet');
    // 1 July is day 182 of the year
    expect(read?.transactions.filter(item => item.date >= '2026-07-01')).toHaveLength(19);
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('/txs'))).toHaveLength(1);
    expect(read).toMatchObject({ chains: { bitcoin: { counts: { [ME]: 200 } } }, warnings: [] });
  });
});

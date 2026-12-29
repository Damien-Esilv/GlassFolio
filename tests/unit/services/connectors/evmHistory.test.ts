/** Ethereum and compatible chains read with their transactions (Epic E55 — TGLA-359), on made-up wallets. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyTransaction } from '../../../../src/services/connectors/walletHistory';
import { evmTransactions, thorchainAnswerOf, thorchainMemoOf } from '../../../../src/services/connectors/sources/evmHistory';
import { MAX_HISTORY_PAGES, readHistory, type AddressHistory, type HistoryRead, type Indexer, type IndexerRow } from '../../../../src/services/connectors/sources/evmIndexer';
import { evmWalletSource } from '../../../../src/services/connectors/sources/evmWallet';
import { EVM_CHAINS } from '../../../../src/services/connectors/sources/walletAssets';
import { walletTokens } from '../../../../src/services/connectors/walletTokens';
import { vaultService } from '../../../../src/services/security/vaultService';
import type { WalletRead } from '../../../../src/services/connectors/types';

const ME = `0x${'11'.repeat(20)}`;
const ME_TOO = `0x${'22'.repeat(20)}`;
const OTHER = `0x${'33'.repeat(20)}`;
const ROUTER = `0x${'44'.repeat(20)}`;
const ETHEREUM = EVM_CHAINS[0];
const USDC = ETHEREUM.tokens[0].contract;
const WETH = ETHEREUM.tokens.find(token => token.symbol === 'WETH')?.contract ?? '';
const PEPE = `0x${'99'.repeat(20)}`;
const ONE = 10n ** 18n;
const GWEI = 1_000_000_000;

const hash = (n: number): string => `0x${String(n).padStart(64, '0')}`;
const row = (partial: Record<string, string>): IndexerRow => ({
  blockNumber: '100', timeStamp: '1767225600', hash: hash(1), transactionHash: '', from: OTHER, to: ME, value: '0', contractAddress: '', input: '0x',
  functionName: '', isError: '0', gasUsed: '21000', gasPrice: String(GWEI), L1FeesPaid: '', fee: '', type: '', callType: '', index: '',
  tokenSymbol: '', tokenName: '', tokenDecimal: '', tokenID: '', ...partial,
});
const token = (contract: string, symbol: string, decimals: number, partial: Record<string, string>): IndexerRow =>
  row({ contractAddress: contract, tokenSymbol: symbol, tokenName: symbol, tokenDecimal: String(decimals), ...partial });
const history = (partial: Partial<AddressHistory>): AddressHistory => ({ normal: [], internal: [], tokens: [], ...partial });

const read = (histories: AddressHistory[], addresses = [ME]): string[] =>
  evmTransactions(ETHEREUM, ETHEREUM.tokens, new Set(addresses), histories)
    .flatMap(tx => classifyTransaction(tx, 'wallet', 'EUR'))
    .map(line => [line.type, line.quantity, line.symbol, line.onChain?.placement ? 'placed' : ''].join(' ').trim());

describe('transactions of an address', () => {
  it('coins received, sent, the fee paid, and a failed transaction that only costs its fee', () => {
    expect(read([history({ normal: [
      row({ value: String(2n * ONE) }),
      row({ hash: hash(2), blockNumber: '101', from: ME, to: OTHER, value: String(ONE) }),
      row({ hash: hash(3), blockNumber: '102', from: ME, to: ROUTER, value: String(ONE), isError: '1', gasUsed: '50000' }),
    ] })])).toEqual(['DEPOSIT 2 ETH', 'WITHDRAW 1 ETH', 'EXPENSE 0.000021 ETH', 'EXPENSE 0.00005 ETH']);
  });

  it('an exchange: the coins the contract sent back are in the internal list', () => {
    expect(read([history({
      normal: [row({ from: ME, to: ROUTER, functionName: 'swapExactTokensForETH(uint256 amountIn)' })],
      tokens: [token(USDC, 'USDC', 6, { from: ME, to: ROUTER, value: '3000000000' })],
      internal: [row({ from: ROUTER, to: ME, value: String(ONE), type: 'call', hash: '', transactionHash: hash(1), index: '7' })],
    })])).toEqual(['SWAP -3000 USDC', 'SWAP 1 ETH', 'EXPENSE 0.000021 ETH']);
  });

  it('the layer 1 share of the fee counts when the indexer gives it', () => {
    expect(read([history({ normal: [row({ from: ME, to: OTHER, value: String(ONE), L1FeesPaid: '4000000000000' })] })]))
      .toEqual(['WITHDRAW 1 ETH', 'EXPENSE 0.000025 ETH']);
  });

  it('a move between two addresses of the wallet, listed under both, only costs its fee', () => {
    const move = row({ from: ME, to: ME_TOO, value: String(ONE) });
    expect(read([history({ normal: [move] }), history({ normal: [move] })], [ME, ME_TOO])).toEqual(['EXPENSE 0.000021 ETH']);
  });

  it('coins bridged from Ethereum to Base or Optimism arrive, though the sender and the receiver are the same address', () => {
    const bridged = { type: '126', from: ME, value: String(ONE), gasUsed: '', gasPrice: '', fee: '0' };
    expect(read([history({ normal: [row({ ...bridged, to: ME })] })])).toEqual(['DEPOSIT 1 ETH']);
    // As Etherscan gives it, without the kind of transaction
    expect(read([history({ normal: [row({ ...bridged, type: '', gasPrice: '0', fee: '', to: ME })] })])).toEqual(['DEPOSIT 1 ETH']);
    // Handed to a contract on arrival: the coins the address already had there do not move
    expect(read([history({ normal: [row({ ...bridged, to: ROUTER })] })])).toEqual([]);
  });

  it('two identical transfers in one transaction are two transfers', () => {
    const transfer = token(USDC, 'USDC', 6, { from: OTHER, value: '5000000' });
    expect(read([history({ tokens: [transfer, transfer] })])).toEqual(['DEPOSIT 10 USDC']);
  });

  it('calls that move nothing, transfers of zero, fake tokens and NFTs leave no row', () => {
    expect(read([history({
      internal: [row({ value: String(ONE), type: 'delegatecall' }), row({ value: String(ONE), type: 'call', isError: '1', index: '2' })],
      tokens: [
        token(USDC, 'USDC', 6, { value: '0' }),
        token(`0x${'ab'.repeat(20)}`, 'USDC', 6, { value: '9000000000' }),
        token(`0x${'cd'.repeat(20)}`, 'APE', 0, { value: '1' }),
        token(`0x${'ce'.repeat(20)}`, 'APE', 18, { value: '1', tokenID: '42' }),
      ],
    })])).toEqual([]);
  });

  it('wrapping is written on both sides, whether the indexer lists the wrapped token or not', () => {
    const wrap = row({ from: ME, to: WETH, value: String(ONE), input: '0xd0e30db0' });
    const unwrap = row({ hash: hash(2), blockNumber: '101', from: ME, to: WETH, input: `0x2e1a7d4d${ONE.toString(16).padStart(64, '0')}` });
    const expected = ['SWAP -1 ETH', 'SWAP 1 WETH', 'EXPENSE 0.000021 ETH', 'SWAP -1 WETH', 'SWAP 1 ETH', 'EXPENSE 0.000021 ETH'];
    expect(read([history({ normal: [wrap, unwrap] })])).toEqual(expected);
    expect(read([history({
      normal: [wrap, unwrap],
      tokens: [
        token(WETH, 'WETH', 18, { from: OTHER, to: ME, value: String(ONE) }),
        token(WETH, 'WETH', 18, { hash: hash(2), blockNumber: '101', from: ME, to: OTHER, value: String(ONE) }),
      ],
      internal: [row({ hash: hash(2), blockNumber: '101', from: WETH, to: ME, value: String(ONE), type: 'call', index: '1' })],
    })]).sort()).toEqual([...expected].sort());
  });

  it('coins placed in a contract, then taken back with their reward', () => {
    expect(read([history({
      normal: [row({ from: ME, to: ROUTER, functionName: 'stake(uint256 amount)' }), row({ hash: hash(2), blockNumber: '200', from: ME, to: ROUTER, functionName: 'exit()' })],
      tokens: [token(USDC, 'USDC', 6, { from: ME, to: ROUTER, value: '100000000' }), token(USDC, 'USDC', 6, { hash: hash(2), blockNumber: '200', from: ROUTER, to: ME, value: '104000000' })],
    })]).filter(line => !line.startsWith('EXPENSE'))).toEqual(['WITHDRAW 100 USDC placed', 'DEPOSIT 104 USDC placed']);
  });

  it('rows older than the block every list reaches are left out', () => {
    const transactions = evmTransactions(ETHEREUM, ETHEREUM.tokens, new Set([ME]), [history({ normal: [row({ value: '1000000000000000000' }), row({ hash: hash(2), blockNumber: '300', value: '1000000000000000000' })] })], 101);
    expect(transactions.map(tx => tx.hash)).toEqual([hash(2)]);
  });

  it('the fee an indexer gives whole is the fee', () => {
    expect(read([history({ normal: [row({ from: ME, to: OTHER, value: String(ONE), gasUsed: '', gasPrice: '', fee: '105594169701' })] })]))
      .toEqual(['WITHDRAW 1 ETH', 'EXPENSE 0.000000105594169701 ETH']);
  });
});

describe('exchanges across chains (THORChain)', () => {
  const text = (value: string): string => Buffer.from(value).toString('hex');
  const word = (value: number): string => value.toString(16).padStart(64, '0');
  /** depositWithExpiry(vault, asset, amount, memo, expiry), as the ABI encodes it. */
  const routerCall = (memo: string): string =>
    `0x44bc937b${word(1)}${word(0)}${word(5)}${word(160)}${word(99)}${word(memo.length)}${text(memo).padEnd(Math.ceil(memo.length / 32) * 64, '0')}`;

  it('reads the memo of a router call, or of plain coins', () => {
    expect(thorchainMemoOf(routerCall('=:BTC.BTC:bc1qexample:0/1/0'))).toBe('=:BTC.BTC:bc1qexample:0/1/0');
    expect(thorchainMemoOf(`0x${text('=:r:thor1abc')}`)).toBe('=:r:thor1abc');
    expect(thorchainMemoOf('0xa9059cbb0000')).toBeUndefined();
    expect(thorchainMemoOf('0x')).toBeUndefined();
  });

  it('both halves point to the same exchange', () => {
    const [sent] = evmTransactions(ETHEREUM, ETHEREUM.tokens, new Set([ME]), [history({ normal: [row({ from: ME, to: ROUTER, value: String(ONE), input: routerCall('=:BTC.BTC:bc1qexample') })] })]);
    expect(sent).toMatchObject({ action: 'swap', swapId: `thorchain:${hash(1).slice(2)}` });
    const answer = `OUT:${'AB'.repeat(32)}`;
    expect(thorchainAnswerOf(`0x574da717${word(1)}${text(answer)}`)).toBe(`thorchain:${'AB'.repeat(32)}`);
    expect(thorchainAnswerOf('0xa9059cbb')).toBeUndefined();
    const [received] = evmTransactions(ETHEREUM, ETHEREUM.tokens, new Set([ME]), [history({ tokens: [token(USDC, 'USDC', 6, { value: '5000000', input: `0x574da717${text(answer)}` })] })]);
    expect(received).toMatchObject({ action: 'swap', swapId: `thorchain:${'AB'.repeat(32)}`, unexplained: false });
  });
});

const json = (body: unknown, headers: Record<string, string> = {}, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** Runs a read to its end: its waits take no real time. */
const settled = async <T>(work: Promise<T> | undefined): Promise<T | undefined> => {
  let over = false;
  const done = Promise.resolve(work).finally(() => { over = true; });
  done.catch(() => undefined);
  while (!over) await vi.advanceTimersByTimeAsync(250);
  return done;
};
const readAll = async (...query: Parameters<typeof readHistory>): Promise<HistoryRead> => (await settled(readHistory(...query))) as HistoryRead;
const readWallet = (...query: Parameters<NonNullable<typeof evmWalletSource.fetchWallet>>): Promise<WalletRead | undefined> => settled(evmWalletSource.fetchWallet?.(...query));

/** An indexer that speaks Etherscan's API over the rows given, newest first. */
const etherscanAnswer = (raw: string, lists: Partial<Record<string, IndexerRow[]>>): Response => {
  const params = new URL(raw).searchParams;
  const [from, to, page, size] = ['startblock', 'endblock', 'page', 'offset'].map(name => Number(params.get(name)));
  const found = [...lists[params.get('action') ?? ''] ?? []]
    .filter(item => Number(item.blockNumber) >= from && Number(item.blockNumber) <= to)
    .sort((a, b) => Number(b.blockNumber) - Number(a.blockNumber));
  expect(params.get('sort')).toBe('desc');
  return found.length === 0 ? json({ status: '0', message: 'No transactions found', result: [] })
    : json({ status: '1', message: 'OK', result: found.slice((page - 1) * size, page * size) });
};

describe('indexers', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  let hosts = 0;
  /** A host of its own for each test: what a host refused is remembered. */
  const indexer = (api: Indexer['api'], pageSize?: number): Indexer => ({ api, url: `https://${api}-${(hosts += 1)}.test`, pageSize });
  const listOf = (raw: string): string => new URL(raw).pathname.split('/').pop() ?? '';
  const minute = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString().replace('Z', '000Z');
  /** A transaction of Blockscout's REST API; block n is mined at minute n of the year. */
  const item = (n: number): Record<string, unknown> => ({
    hash: hash(n), block_number: n, timestamp: minute(n), from: { hash: OTHER }, to: { hash: ME }, value: String(ONE), raw_input: '0x', method: null,
    status: 'ok', type: 2, fee: { type: 'actual', value: '21000' },
  });

  it('reads the REST API of Blockscout: an exchange, its fee with the layer 1 share, a failed transaction', async () => {
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      expect(raw).toContain(`/api/v2/addresses/${ME}/`);
      const at = { block_number: 100, timestamp: '2026-01-01T00:00:00.000000Z', transaction_hash: hash(1) };
      if (listOf(raw) === 'transactions') {
        return json({ next_page_params: null, items: [
          { ...item(101), hash: hash(2), from: { hash: ME }, to: { hash: ROUTER }, method: '0x12345678', raw_input: '0x12345678', status: 'error', fee: { value: '50000' } },
          { ...item(100), hash: hash(1), from: { hash: ME }, to: { hash: ROUTER }, value: '0', method: 'swapExactTokensForETH', raw_input: '0x18cbafe5', fee: { value: '105594169701' } },
          // Not in a block yet
          { ...item(100), hash: hash(3), block_number: null, timestamp: null, status: null, fee: null },
        ] });
      }
      if (listOf(raw) === 'internal-transactions') {
        return json({ next_page_params: null, items: [
          { ...at, from: { hash: ROUTER }, to: { hash: ME }, value: String(ONE), type: 'call', success: true, index: 7 },
          { ...at, from: { hash: ROUTER }, to: { hash: ME }, value: String(ONE), type: 'call', success: false, index: 8 },
          { ...at, from: { hash: ROUTER }, to: null, value: '0', type: 'create', success: true, index: 9 },
        ] });
      }
      expect(new URL(raw).searchParams.get('type')).toBe('ERC-20');
      return json({ next_page_params: null, items: [{
        ...at, from: { hash: ME }, to: { hash: ROUTER }, type: 'token_transfer', method: 'swapExactTokensForETH', log_index: 3,
        token: { address_hash: USDC, symbol: 'USDC', name: 'USD Coin', decimals: '6', type: 'ERC-20' }, total: { value: '3000000000', decimals: '6' },
      }] });
    }));
    const { histories, completeFrom, stopped } = await readAll([indexer('blockscout')], [ME], { from: 0 });
    expect(read(histories)).toEqual(['SWAP -3000 USDC', 'SWAP 1 ETH', 'EXPENSE 0.000000105594169701 ETH', 'EXPENSE 0.00000000000005 ETH']);
    expect([completeFrom, stopped]).toEqual([0, undefined]);
  });

  it('follows the pages of Blockscout back in time, no further than the block asked for', async () => {
    const asked: Array<string | null> = [];
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (listOf(raw) !== 'transactions') return json({ items: [], next_page_params: null });
      const before = new URL(raw).searchParams.get('block_number');
      asked.push(before);
      const from = before === null ? 200 : Number(before);
      return json({ items: Array.from({ length: 50 }, (_, index) => item(from - index)), next_page_params: { block_number: from - 50, index: 0, value: null } });
    }));
    const found = await readAll([indexer('blockscout')], [ME], { from: 120 });
    expect(asked).toEqual([null, '150']);
    expect(found.histories[0].normal).toHaveLength(100);
    expect(found.completeFrom).toBeLessThanOrEqual(120);
    expect(found.stopped).toBeUndefined();
  });

  it('follows the full pages of Etherscan\'s API from their last block, read again whole', async () => {
    const all = Array.from({ length: 105 }, (_, index) => row({ hash: hash(index), blockNumber: String(Math.floor(index / 2)) }));
    const ends: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      expect(raw).toContain('offset=100');
      if (raw.includes('action=txlist&')) ends.push(new URL(raw).searchParams.get('endblock') ?? '');
      return etherscanAnswer(raw, { txlist: all });
    }));
    const found = await readAll([indexer('etherscan', 100)], [ME], { from: 0 });
    expect(ends).toEqual(['999999999', '2']);
    expect(found.histories[0].normal.map(item => item.hash).sort()).toEqual(all.map(item => item.hash).sort());
    expect(found.stopped).toBeUndefined();
  });

  it('a history too long stops at a whole block, and says so', async () => {
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (listOf(raw) !== 'transactions') return json({ items: [], next_page_params: null });
      const from = Number(new URL(raw).searchParams.get('block_number') ?? 1_000_000);
      return json({ items: [item(from), item(from - 1)], next_page_params: { block_number: from - 1, index: 0 } });
    }));
    const found = await readAll([indexer('blockscout')], [ME], { from: 0 });
    expect(found.stopped).toBe('too_long');
    // Two lists end with their first page; the last block of the third may go on
    expect(found.completeFrom).toBe(1_000_000 - (MAX_HISTORY_PAGES - 2) + 1);
  });

  it('is read a minute at a time, its three lists side by side', async () => {
    let under = 0;
    let most = 0;
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      most = Math.max(most, under += 1);
      await new Promise(resolve => setTimeout(resolve, 5_000));
      under -= 1;
      if (listOf(raw) !== 'transactions') return json({ items: [], next_page_params: null });
      const from = Number(new URL(raw).searchParams.get('block_number') ?? 100);
      return json({ items: [item(from)], next_page_params: from > 80 ? { block_number: from - 1, index: 0 } : null });
    }));
    const base = indexer('blockscout');
    const start = Date.now();
    const first = await readAll([base], [ME], { from: 0 });
    expect(Date.now() - start).toBeLessThanOrEqual(66_000);
    expect([most, first.stopped]).toEqual([3, 'paused']);
    expect(first.histories[0].normal.length).toBeGreaterThanOrEqual(12);
    const second = await readAll([base], [ME], { from: 0 });
    expect(second.stopped).toBeUndefined();
    expect(second.histories[0].normal.map(entry => Number(entry.blockNumber))).toEqual(Array.from({ length: 21 }, (_, index) => 100 - index));
  });

  it('refused for a while: keeps what is complete, and goes on from there the next time', async () => {
    let left = 4;
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (left === 0) return json({ message: 'Too many requests' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '240000' }, 429);
      left -= 1;
      asked.push(`${listOf(raw)} ${new URL(raw).searchParams.get('block_number') ?? 'newest'}`);
      if (listOf(raw) !== 'transactions') return json({ items: [], next_page_params: null });
      const from = Number(new URL(raw).searchParams.get('block_number') ?? 100);
      return json({ items: [item(from), item(from - 1)], next_page_params: from > 90 ? { block_number: from - 2, index: 0 } : null });
    }));
    const base = indexer('blockscout');
    const first = await readAll([base], [ME], { from: 0 });
    expect(first).toMatchObject({ stopped: 'paused', completeFrom: 98 });
    expect(first.histories[0].normal).toHaveLength(4);

    // Asked again too soon: nothing is sent
    const calls = vi.mocked(fetch).mock.calls.length;
    expect(await readAll([base], [ME], { from: 0 })).toMatchObject({ stopped: 'paused', completeFrom: 98 });
    expect(vi.mocked(fetch).mock.calls).toHaveLength(calls);

    left = 100;
    asked.length = 0;
    vi.setSystemTime(Date.now() + 240_000);
    const second = await readAll([base], [ME], { from: 0 });
    expect(asked[0]).toBe('transactions 96');
    expect(second.stopped).toBeUndefined();
    expect(second.histories[0].normal).toHaveLength(12);
    // What happened since the first read is not in it
    expect([first.resumed, second.resumed]).toEqual([undefined, true]);
  });

  it('forgets a history half read when the vault is locked', async () => {
    let refused = true;
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (refused && listOf(raw) !== 'transactions') return json({ message: 'Too many requests' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '240000' }, 429);
      return json({ items: listOf(raw) === 'transactions' ? [item(100)] : [], next_page_params: null });
    }));
    const base = indexer('blockscout');
    await readAll([base], [ME], { from: 7 }).catch(() => undefined);
    await vaultService.lock();
    refused = false;
    vi.setSystemTime(Date.now() + 240_000);
    const again = await readAll([base], [ME], { from: 7 });
    expect(again.resumed).toBeUndefined();
    expect(again.stopped).toBeUndefined();
  });

  it('waits when the next request is allowed soon', async () => {
    let refusals = 1;
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (refusals > 0) { refusals -= 1; return json({}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '9000' }, 429); }
      return json({ items: listOf(raw) === 'transactions' ? [item(1)] : [], next_page_params: null });
    }));
    const start = Date.now();
    const found = await readAll([indexer('blockscout')], [ME], { from: 0 });
    expect(found.histories[0].normal).toHaveLength(1);
    expect(Date.now() - start).toBeGreaterThanOrEqual(9000);
  });

  it('asks a host that speaks Etherscan\'s API twice a second at most, all chains together', async () => {
    const times: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => { times.push(Date.now()); return etherscanAnswer(raw, {}); }));
    const shared = indexer('etherscan');
    await settled(Promise.all([readHistory([shared], [ME], { from: 0 }), readHistory([shared], [ME_TOO], { from: 0 })]));
    const gaps = times.sort((a, b) => a - b).slice(1).map((time, index) => time - times[index]);
    expect(times).toHaveLength(6);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(500);
  });

  it('waits when it is asked too much, then goes to the next indexer when one refuses', async () => {
    const [first, second] = [indexer('etherscan'), indexer('etherscan')];
    let refusals = 0;
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (raw.startsWith(first.url)) return json({ status: '0', message: 'NOTOK', result: 'Free API access is not supported for this chain' });
      if (refusals < 1) { refusals += 1; return json({ status: '0', message: 'NOTOK', result: 'Max calls per sec rate limit reached (3/sec)' }); }
      return etherscanAnswer(raw, {});
    }));
    await expect(readAll([first, second], [ME], { from: 0 })).resolves.toEqual({ histories: [history({})], completeFrom: 0 });
  });

  it('fails when no indexer gives the three lists', async () => {
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => (raw.includes('tokentx') ? new Response('', { status: 503 }) : etherscanAnswer(raw, {}))));
    await expect(readAll([indexer('etherscan')], [ME], { from: 0 })).rejects.toMatchObject({ code: 'relay_unavailable' });
  });

  it('with a first day, a long history is not read further back; a short one is read whole', async () => {
    let oldest = 1;
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (raw: string) => {
      if (listOf(raw) !== 'transactions') return json({ items: [], next_page_params: null });
      const from = Number(new URL(raw).searchParams.get('block_number') ?? 1000);
      asked.push(String(from));
      const last = Math.max(oldest, from - 49);
      return json({ items: Array.from({ length: from - last + 1 }, (_, index) => item(from - index)), next_page_params: last > oldest ? { block_number: last - 1, index: 0 } : null });
    }));
    const since = Date.UTC(2026, 0, 1, 0, 900) / 1000;
    const long = await readAll([indexer('blockscout')], [ME], { from: 0, since });
    expect(long.stopped).toBeUndefined();
    expect(asked).toHaveLength(5);
    expect(long.completeFrom).toBeLessThan(900);

    oldest = 880;
    asked.length = 0;
    const short = await readAll([indexer('blockscout')], [ME], { from: 0, since });
    expect(short.histories[0].normal).toHaveLength(121);
    expect(short.completeFrom).toBe(0);
  });
});

describe('the whole wallet', () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const ctx = { connectionId: 'c', credentials: {}, publicParams: { addresses: [ME], chainIds: [1, 8453] } };
  /** Ethereum used (a purchase of PEPE for 1 ETH), Base never used. */
  const world = (options: { listing?: boolean } = {}) => vi.fn(async (raw: string, init?: RequestInit) => {
    if (raw.startsWith('https://api.coingecko.com')) {
      return options.listing === false ? new Response('', { status: 429 }) : json([{ id: 'pepe', symbol: 'pepe', name: 'Pepe', platforms: { ethereum: PEPE } }, { id: 'x', symbol: 'x', name: 'X', platforms: {} }]);
    }
    if (init?.method === 'POST') {
      const calls = JSON.parse(init.body as string) as Array<{ id: number; method: string; params: Array<{ to?: string }> }>;
      const used = raw.startsWith('https://ethereum-rpc');
      return json(calls.map(call => {
        if (!used) return { jsonrpc: '2.0', id: call.id, result: '0x0' };
        if (call.method === 'eth_getBalance') return { jsonrpc: '2.0', id: call.id, result: `0x${ONE.toString(16)}` };
        if (call.method === 'eth_getTransactionCount') return { jsonrpc: '2.0', id: call.id, result: '0x1' };
        return { jsonrpc: '2.0', id: call.id, result: call.params[0].to === PEPE ? `0x${(5n * ONE).toString(16)}` : '0x0' };
      }));
    }
    return etherscanAnswer(raw, {
      txlist: [row({ value: String(2n * ONE) }), row({ hash: hash(2), blockNumber: '500', from: ME, to: ROUTER, value: String(ONE), functionName: 'execute(bytes commands)' })],
      tokentx: [token(PEPE, 'PEPE', 18, { hash: hash(2), blockNumber: '500', from: ROUTER, to: ME, value: String(5n * ONE) })],
    });
  });

  it('follows a token the user bought, and never asks a chain that was never used', async () => {
    const fetchMock = world();
    vi.stubGlobal('fetch', fetchMock);
    const found = await readWallet(ctx, 'wallet');
    expect(found?.transactions.flatMap(tx => classifyTransaction(tx, 'wallet', 'EUR')).map(line => `${line.type} ${line.quantity} ${line.symbol}`))
      .toEqual(['DEPOSIT 2 ETH', 'SWAP -1 ETH', 'SWAP 5 PEPE', 'EXPENSE 0.000021 ETH']);
    expect(found?.holdings.map(holding => [holding.network, holding.symbol, holding.quantity, holding.decimals])).toEqual([['ethereum', 'ETH', '1', 18], ['ethereum', 'PEPE', '5', 18], ['base', 'ETH', '0', 18]]);
    expect(found?.chains).toEqual({ ethereum: { block: 500 } });
    expect(found?.warnings).toEqual([]);
    expect(fetchMock.mock.calls.some(([url]) => url.startsWith('https://base.blockscout.com'))).toBe(false);
    expect(walletTokens.of('ethereum')).toEqual([{ symbol: 'PEPE', name: 'Pepe', coingeckoId: 'pepe', decimals: 18, contract: PEPE }]);
    expect(evmWalletSource.ownsAsset?.('pepe')).toBe(true);

    // The next read starts a day before the last transaction, and no longer needs the list
    fetchMock.mockClear();
    await readWallet(ctx, 'wallet', { chains: { ethereum: { block: 10_000 } } });
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('txlist&') ).map(([url]) => new URL(url).searchParams.get('startblock'))).toEqual(['2800']);
    expect(fetchMock.mock.calls.some(([url]) => url.startsWith('https://api.coingecko.com'))).toBe(false);
  });

  it('a token that cannot be looked up yet: the same transactions are read again, soon', async () => {
    vi.stubGlobal('fetch', world({ listing: false }));
    const found = await readWallet(ctx, 'wallet');
    expect(found?.transactions).toHaveLength(2);
    expect(found?.chains).toEqual({ ethereum: { failed: true } });
  });

  it('an indexer down costs the history, never the balances', async () => {
    const working = world();
    vi.stubGlobal('fetch', vi.fn(async (raw: string, init?: RequestInit) => (init?.method === 'POST' ? working(raw, init) : new Response('', { status: 500 }))));
    const found = await readWallet(ctx, 'wallet', { chains: { ethereum: { block: 42 } } });
    expect(found?.transactions).toEqual([]);
    expect(found?.holdings.find(holding => holding.symbol === 'ETH')?.quantity).toBe('1');
    expect(found?.chains).toEqual({ ethereum: { block: 42, failed: true } });
    expect(found?.warnings).toEqual(['history_failed']);
  });

  it('a chain refused for a while keeps its place, and what it gave', async () => {
    const working = world();
    let left = 4;
    vi.stubGlobal('fetch', vi.fn(async (raw: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json((JSON.parse(init.body as string) as Array<{ id: number }>).map(call => ({ jsonrpc: '2.0', id: call.id, result: '0x1' })));
      if (!raw.startsWith('https://polygon.blockscout.com')) return working(raw, init);
      if (left === 0) return json({}, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '240000' }, 429);
      left -= 1;
      if (!raw.includes('/transactions')) return json({ items: [], next_page_params: null });
      const from = Number(new URL(raw).searchParams.get('block_number') ?? 100);
      return json({ next_page_params: from > 97 ? { block_number: from - 1, index: 0 } : null, items: [{
        hash: hash(from), block_number: from, timestamp: '2026-01-01T00:00:00.000000Z', from: { hash: OTHER }, to: { hash: ME }, value: String(ONE), raw_input: '0x', method: null, status: 'ok', type: 2, fee: { value: '21000' },
      }] });
    }));
    const polygon = { ...ctx, publicParams: { addresses: [ME], chainIds: [137] } };
    const found = await readWallet(polygon, 'wallet', { chains: { polygon: { block: 90 } } });
    expect(found?.transactions.map(tx => tx.hash)).toEqual([hash(100)]);
    expect(found?.chains).toEqual({ polygon: { block: 90, pending: true } });
    expect(found?.warnings).toEqual(['history_truncated']);

    // Read to its end four minutes later, then once more for what happened in between
    left = 100;
    vi.setSystemTime(Date.now() + 240_000);
    const second = await readWallet(polygon, 'wallet', { chains: found?.chains });
    expect(second?.transactions).toHaveLength(4);
    expect(second).toMatchObject({ chains: { polygon: { block: 100, pending: true } }, warnings: [] });
    const third = await readWallet(polygon, 'wallet', { chains: second?.chains });
    expect(third?.chains).toEqual({ polygon: { block: 100 } });
  });
});

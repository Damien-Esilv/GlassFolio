/**
 * Solana history (Epic E55 — TGLA-359), on made-up addresses and transactions shaped like the answers of
 * `getTransaction` with `jsonParsed`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyTransaction, type ChainAsset } from '../../../../src/services/connectors/walletHistory';
import { solanaTransaction, SolanaTransactionSchema, WRAPPED_SOL_MINT, type SolanaTransaction } from '../../../../src/services/connectors/sources/solanaHistory';
import { SOLANA_TRANSACTIONS_PER_SYNC, solanaWalletSource } from '../../../../src/services/connectors/sources/solanaWallet';
import { appStorage } from '../../../../src/services/storage/appStorage';
import type { AdapterContext, WalletRead } from '../../../../src/services/connectors/types';
import type { ConnectionCursor } from '../../../../src/types/connections';

const ME = 'Me11111111111111111111111111111111111111111';
const FRIEND = 'Friend1111111111111111111111111111111111111';
const MY_USDC = 'MyUsdc11111111111111111111111111111111111111';
const MY_WSOL = 'MyWso1111111111111111111111111111111111111111';
const POOL = 'Poo1111111111111111111111111111111111111111';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const UNKNOWN = 'Unknown111111111111111111111111111111111111';
const STAKE = 'Stake11111111111111111111111111111111111111';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const RENT = 2_039_280;
const sol = (value: number): number => Math.round(value * 1e9);

interface Account { key: string; signer?: boolean; lamports: [number, number]; token?: { mint: string; owner: string; amount: [number, number]; decimals?: number } }
interface Extra { fee?: number; err?: unknown; instructions?: object[]; inner?: object[]; logs?: string[]; id?: string }
const build = (accounts: Account[], { fee = 5000, err = null, instructions = [], inner = [], logs = [], id = 'sig1' }: Extra = {}): SolanaTransaction => {
  const tokens = (side: 0 | 1): object[] => accounts.flatMap(({ token }, accountIndex) =>
    token && token.amount[side] >= 0 ? [{ accountIndex, mint: token.mint, owner: token.owner, programId: TOKEN, uiTokenAmount: { amount: String(token.amount[side]), decimals: token.decimals ?? 6 } }] : []);
  return SolanaTransactionSchema.parse({
    blockTime: 1_772_359_200, slot: 1, version: 0,
    transaction: { signatures: [id], message: { accountKeys: accounts.map(({ key, signer = false }) => ({ pubkey: key, signer, writable: true })), instructions } },
    meta: {
      err, fee, preBalances: accounts.map(account => account.lamports[0]), postBalances: accounts.map(account => account.lamports[1]),
      preTokenBalances: tokens(0), postTokenBalances: tokens(1), innerInstructions: [{ index: 0, instructions: inner }], logMessages: logs,
    },
  });
};
const assetOf = (mint: string, decimals: number): ChainAsset =>
  mint === USDC ? { symbol: 'USDC', name: 'USD Coin', decimals: 6, coingeckoId: 'usd-coin', contract: USDC, tracked: true } : { symbol: mint.slice(0, 4), name: mint, decimals, contract: mint, tracked: false };
const rowsOf = (tx: SolanaTransaction): string[] => {
  const read = solanaTransaction(tx, new Set([ME]), assetOf);
  return read ? classifyTransaction(read, 'wallet', 'EUR').map(row => [row.type, row.subType, row.quantity, row.symbol, row.onChain?.placement ? 'placed' : undefined, row.onChain?.feeRefund ? 'refund' : undefined].filter(Boolean).join(' ')) : [];
};
const created = (newAccount: string, owner = TOKEN, space = 165, source = ME): object =>
  ({ program: 'system', programId: '1', parsed: { type: 'createAccount', info: { source, newAccount, lamports: RENT, space, owner } } });
const closed = (account: string, destination = ME): object =>
  ({ program: 'spl-token', programId: TOKEN, parsed: { type: 'closeAccount', info: { account, destination, owner: ME } } });

describe('one transaction', () => {
  it('SOL received, SOL sent and the fee', () => {
    expect(rowsOf(build([{ key: FRIEND, signer: true, lamports: [sol(5), sol(3)] }, { key: ME, lamports: [0, sol(2) - 5000] }]))).toEqual(['DEPOSIT TRANSFER_IN 1.999995 SOL']);
    expect(rowsOf(build([{ key: ME, signer: true, lamports: [sol(5), sol(3) - 5000] }, { key: FRIEND, lamports: [0, sol(2)] }])))
      .toEqual(['WITHDRAW TRANSFER_OUT 2 SOL', 'EXPENSE NETWORK_FEE 0.000005 SOL']);
  });

  it('a token received by the wallet, though it does not name it', () => {
    expect(rowsOf(build([
      { key: FRIEND, signer: true, lamports: [sol(1), sol(1) - 5000] },
      { key: MY_USDC, lamports: [RENT, RENT], token: { mint: USDC, owner: ME, amount: [1_000_000, 26_000_000] } },
    ]))).toEqual(['DEPOSIT TRANSFER_IN 25 USDC']);
  });

  it('an exchange through wrapped SOL: the account opened and closed on the way costs nothing', () => {
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(10), sol(8) - 5000] },
      { key: MY_USDC, lamports: [RENT, RENT], token: { mint: USDC, owner: ME, amount: [0, 300_000_000] } },
      { key: MY_WSOL, lamports: [0, 0] },
      { key: POOL, lamports: [sol(50), sol(52)] },
    ], { inner: [created(MY_WSOL), closed(MY_WSOL)] }))).toEqual(['SWAP -2 SOL', 'SWAP 300 USDC', 'EXPENSE NETWORK_FEE 0.000005 SOL']);
  });

  it('wrapped SOL kept in its account is still SOL', () => {
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(10), sol(9) - 5000] },
      { key: MY_WSOL, lamports: [RENT, RENT + sol(1)], token: { mint: WRAPPED_SOL_MINT, owner: ME, amount: [0, sol(1)], decimals: 9 } },
    ]))).toEqual(['EXPENSE NETWORK_FEE 0.000005 SOL']);
  });

  it('opening an account for a token counts with the fee; closing it gives the SOL back', () => {
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(1), sol(1) - RENT - 5000] },
      { key: MY_USDC, lamports: [0, RENT], token: { mint: USDC, owner: ME, amount: [-1, 5_000_000] } },
    ], { inner: [created(MY_USDC)] }))).toEqual(['DEPOSIT TRANSFER_IN 5 USDC', 'EXPENSE NETWORK_FEE 0.00204428 SOL']);
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(1), sol(1) + RENT - 5000] },
      { key: MY_USDC, lamports: [RENT, 0], token: { mint: USDC, owner: ME, amount: [0, -1] } },
    ], { instructions: [closed(MY_USDC)] }))).toEqual(['DEPOSIT TRANSFER_IN 0.00203428 SOL refund']);
  });

  it('SOL delegated to a validator is placed, then taken back with what it earned', () => {
    const stakeAccount = 'MyStake1111111111111111111111111111111111111';
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(10), sol(3) - 5000] }, { key: stakeAccount, lamports: [0, sol(7)] },
    ], { instructions: [created(stakeAccount, STAKE, 200), { program: 'stake', programId: STAKE, parsed: { type: 'delegate', info: {} } }] })))
      .toEqual(['WITHDRAW TRANSFER_OUT 7 SOL placed', 'EXPENSE NETWORK_FEE 0.000005 SOL']);
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(3), sol(10.2) - 5000] }, { key: stakeAccount, lamports: [sol(7.2), 0] },
    ], { instructions: [{ program: 'stake', programId: STAKE, parsed: { type: 'withdraw', info: {} } }] })))
      .toEqual(['DEPOSIT TRANSFER_IN 7.2 SOL placed', 'EXPENSE NETWORK_FEE 0.000005 SOL']);
  });

  it('a failed transaction costs its fee to the one who paid it, nothing to others', () => {
    const failed = (key: string, signer: boolean): SolanaTransaction => build([{ key, signer, lamports: [sol(1), sol(1) - 5000] }, { key: signer && key === ME ? FRIEND : ME, lamports: [0, 0] }], { err: { InstructionError: [0, 'Custom'] } });
    expect(rowsOf(failed(ME, true))).toEqual(['EXPENSE NETWORK_FEE 0.000005 SOL']);
    expect(rowsOf(failed(FRIEND, true))).toEqual([]);
  });

  it('an airdrop claimed is income, whatever its program logs around it', () => {
    expect(rowsOf(build([
      { key: ME, signer: true, lamports: [sol(1), sol(1) - 5000] },
      { key: MY_USDC, lamports: [RENT, RENT], token: { mint: USDC, owner: ME, amount: [0, 40_000_000] } },
    ], { logs: ['Program log: Instruction: NewClaim', 'Program log: Instruction: TransferChecked'] }))).toEqual(['INCOME AIRDROP 40 USDC', 'EXPENSE NETWORK_FEE 0.000005 SOL']);
  });

  it('half of an exchange through THORChain keeps the id of the whole, a Solana signature included', () => {
    const first = 'A'.repeat(64);
    const paid = solanaTransaction(build([{ key: POOL, signer: true, lamports: [sol(9), sol(4)] }, { key: ME, lamports: [0, sol(5) - 5000] }],
      { instructions: [{ program: 'spl-memo', programId: 'Memo', parsed: `OUT:${first}` }] }), new Set([ME]), assetOf);
    expect(paid).toMatchObject({ action: 'swap', swapId: `thorchain:${first}` });
    const given = solanaTransaction(build([{ key: ME, signer: true, lamports: [sol(9), sol(4) - 5000] }, { key: POOL, lamports: [0, sol(5)] }],
      { id: 'MySignature', instructions: [{ program: 'spl-memo', programId: 'Memo', parsed: '=:THOR.RUNE:thor1example' }] }), new Set([ME]), assetOf);
    expect(given?.swapId).toBe('thorchain:MYSIGNATURE');
  });

  it('tokens nobody asked for and NFTs leave no row', () => {
    expect(rowsOf(build([{ key: FRIEND, signer: true, lamports: [sol(1), sol(1) - 5000] },
      { key: MY_USDC, lamports: [RENT, RENT], token: { mint: UNKNOWN, owner: ME, amount: [0, 9_000_000_000] } }]))).toEqual([]);
    expect(rowsOf(build([{ key: ME, signer: true, lamports: [sol(1), sol(1) - 5000] },
      { key: MY_USDC, lamports: [RENT, RENT], token: { mint: UNKNOWN, owner: ME, amount: [0, 1], decimals: 0 } }]))).toEqual(['EXPENSE NETWORK_FEE 0.000005 SOL']);
  });
});

describe('the wallet', () => {
  const ctx = { connectionId: 'c', credentials: {}, publicParams: { addresses: [ME] } };
  let calls: Array<{ method: string; at: number }>;
  let refuse: number;
  let runs = 0;

  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-03-02T00:00:00Z').getTime() + (runs += 1) * 3_600_000 }); calls = []; refuse = 0; });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); appStorage.removeItem('glassfolio_wallet_tokens'); });
  /** Runs a read to its end, its waits included. */
  const read = async (cursor?: ConnectionCursor, more: Partial<AdapterContext> = {}): Promise<WalletRead> => {
    let done = false;
    const work = solanaWalletSource.fetchWallet!({ ...ctx, ...more }, 'wallet', cursor).finally(() => { done = true; });
    while (!done) await vi.advanceTimersByTimeAsync(500);
    return work;
  };

  /** A node with `count` payments of 1 SOL to the wallet; signatures s1 (oldest) to sN. */
  const node = (count: () => number, broken = false): void => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url !== '/api/connector-relay') {
        const batch = JSON.parse(init?.body as string) as Array<{ id: number }>;
        return json(batch.map(call => ({ id: call.id, result: { context: {}, value: sol(count()) } })));
      }
      const { method, params: [first, options] } = (JSON.parse(init?.body as string) as { body: { method: string; params: [string, Record<string, string>] } }).body;
      calls.push({ method, at: Date.now() });
      if (refuse > 0 && method === 'getTransaction') { refuse -= 1; return json({ error: 'rate_limited' }, 429); }
      if (method === 'getTokenAccountsByOwner') return json({ result: { value: [] } });
      if (broken) return json({ error: { code: -32000, message: 'down' } });
      if (method === 'getSignaturesForAddress') {
        const until = Number(options.until?.slice(1) ?? 0);
        return json({ result: Array.from({ length: count() - until }, (_, index) => ({ signature: `s${count() - index}`, slot: count() - index, blockTime: Date.UTC(2026, 0, count() - index) / 1000, err: null })) });
      }
      return json({ result: build([{ key: FRIEND, signer: true, lamports: [sol(9), sol(8)] }, { key: ME, lamports: [0, sol(1)] }], { id: first }) });
    }));
  };

  it('a long history is read in several syncs, the oldest first, each going on where the last one stopped', async () => {
    node(() => 75);
    const first = await read();
    expect(first.transactions.map(tx => tx.hash)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9']);
    expect(first.holdings).toEqual([expect.objectContaining({ symbol: 'SOL', quantity: '75', decimals: 9 })]);
    expect(first).toMatchObject({ chains: { solana: { signatures: { [ME]: 's9' }, pending: true } }, warnings: ['history_truncated'] });

    const second = await read({ chains: first.chains });
    expect(second.transactions).toHaveLength(SOLANA_TRANSACTIONS_PER_SYNC);
    const third = await read({ chains: second.chains });
    expect(third.transactions.map(tx => tx.hash)).toEqual(['s70', 's71', 's72', 's73', 's74', 's75']);
    expect(third.chains).toEqual({ solana: { signatures: { [ME]: 's75' } } });
    expect(third.warnings).toEqual([]);
  });

  it('never asks the node more than it serves: nine calls of a method in ten seconds', async () => {
    node(() => 40);
    await read({ chains: { solana: { signatures: { [ME]: 's1' } } } });
    const asked = calls.filter(call => call.method === 'getTransaction').map(call => call.at);
    expect(asked).toHaveLength(39);
    expect(Math.min(...asked.slice(9).map((at, index) => at - asked[index]))).toBeGreaterThanOrEqual(10_000);
  });

  it('asks again what the node refused, and keeps what it read when it gives up', async () => {
    node(() => 5);
    refuse = 1;
    expect((await read()).transactions).toHaveLength(5);

    const answers = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(init?.body).includes('"s4"')) return new Response('{}', { status: 502 });
      return answers(url, init);
    });
    const cut = await read();
    expect(cut.transactions.map(tx => tx.hash)).toEqual(['s1', 's2', 's3']);
    expect(cut.chains).toEqual({ solana: { signatures: { [ME]: 's3' }, pending: true } });
  });

  it('a node down costs the history, never the balances', async () => {
    node(() => 3, true);
    const cursor = { chains: { solana: { signatures: { [ME]: 's1' } } } };
    const down = await read(cursor);
    expect(down).toMatchObject({ transactions: [], chains: { solana: { signatures: { [ME]: 's1' }, failed: true } }, warnings: ['history_failed'] });
    expect(down.holdings[0].quantity).toBe('3');
  });

  it('with a first day, a long history starts there; a short one is read whole', async () => {
    node(() => 75);
    // Transaction n is of day n of the year: 1 March is day 60
    const long = await read(undefined, { historyFrom: '2026-03-01' });
    expect(long.transactions.map(tx => tx.hash)).toEqual(['s60', 's61', 's62', 's63', 's64', 's65', 's66', 's67', 's68']);
    const rest = await read({ chains: long.chains }, { historyFrom: '2026-03-01' });
    expect(rest.transactions.map(tx => tx.hash)).toEqual(['s69', 's70', 's71', 's72', 's73', 's74', 's75']);
    expect(rest.chains).toEqual({ solana: { signatures: { [ME]: 's75' } } });

    node(() => 8);
    expect((await read(undefined, { historyFrom: '2026-03-01' })).transactions).toHaveLength(8);
    // Nothing since that day
    node(() => 100);
    const nothing = await read(undefined, { historyFrom: '2026-12-01' });
    expect(nothing).toMatchObject({ transactions: [], chains: { solana: { signatures: { [ME]: 's100' } } }, warnings: [] });
  });
});

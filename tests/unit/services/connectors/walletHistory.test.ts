/** From on-chain moves to journal rows (Epic E55 — TGLA-359): the same rows whatever the chain. */
import { describe, expect, it } from 'vitest';
import {
  actionOfFunction, classifyTransaction, dustUnits, functionNameOf, readThorchainMemo,
  type ChainAsset, type ChainTransaction,
} from '../../../../src/services/connectors/walletHistory';

const ETH: ChainAsset = { symbol: 'ETH', name: 'Ethereum', decimals: 18, coingeckoId: 'ethereum', tracked: true };
const USDC: ChainAsset = { symbol: 'USDC', name: 'USD Coin', decimals: 6, coingeckoId: 'usd-coin', contract: '0xA0b8', tracked: true };
const UNKNOWN: ChainAsset = { symbol: 'FREE-MONEY', name: 'visit scam.example', decimals: 18, contract: '0xbad', tracked: false };
const RECEIPT: ChainAsset = { symbol: 'aUSDC', name: 'Aave USDC', decimals: 6, contract: '0xaaa', tracked: false };
const eth = (value: number): bigint => BigInt(Math.round(value * 1e6)) * 10n ** 12n;
const usdc = (value: number): bigint => BigInt(Math.round(value * 1e6));

const tx = (partial: Partial<ChainTransaction>): ChainTransaction =>
  ({ chain: 'ethereum', hash: '0x1', date: '2026-03-01T10:00:00.000Z', flows: [], signed: true, ...partial });
const rowsOf = (partial: Partial<ChainTransaction>): string[] =>
  classifyTransaction(tx(partial), 'wallet', 'EUR').map(row => [row.type, row.subType, row.quantity, row.symbol, row.onChain?.placement ? 'placed' : undefined].filter(Boolean).join(' '));

describe('classifyTransaction', () => {
  it('coins received, coins sent and the fee paid', () => {
    expect(rowsOf({ signed: false, flows: [{ asset: ETH, units: eth(1.5) }] })).toEqual(['DEPOSIT TRANSFER_IN 1.5 ETH']);
    expect(rowsOf({ flows: [{ asset: USDC, units: -usdc(20) }], fee: { asset: ETH, units: eth(0.002) } }))
      .toEqual(['WITHDRAW TRANSFER_OUT 20 USDC', 'EXPENSE NETWORK_FEE 0.002 ETH']);
  });

  it('an exchange: one signed row per coin, the coin given first, sharing a swap id', () => {
    const rows = classifyTransaction(tx({ flows: [{ asset: USDC, units: usdc(3000) }, { asset: ETH, units: -eth(1) }], fee: { asset: ETH, units: eth(0.001) } }), 'wallet', 'EUR');
    expect(rows.map(row => [row.type, row.quantity, row.symbol])).toEqual([['SWAP', '-1', 'ETH'], ['SWAP', '3000', 'USDC'], ['EXPENSE', '0.001', 'ETH']]);
    expect(rows[0].onChain).toEqual({ chain: 'ethereum', txHash: '0x1', swapId: 'ethereum:0x1' });
    expect(rows[1].onChain?.swapId).toBe('ethereum:0x1');
    expect(rows[2].onChain?.swapId).toBeUndefined();
    expect(rows.map(row => row.externalId)).toEqual(['ethereum:0x1:ETH:out', 'ethereum:0x1:USDC:in', 'ethereum:0x1:fee']);
  });

  it('never writes a value: a chain knows quantities only', () => {
    const [row] = classifyTransaction(tx({ flows: [{ asset: USDC, units: usdc(5) }] }), 'wallet', 'EUR');
    expect(row).toMatchObject({ amount: '0', currency: 'EUR', coingeckoId: 'usd-coin', contractAddress: '0xA0b8', network: 'ethereum' });
    expect(row.price).toBeUndefined();
  });

  it('names the function called for the audit trail; the hash is kept once, with the origin of the row', () => {
    const [row] = classifyTransaction(tx({ method: 'stake', action: 'place', flows: [{ asset: ETH, units: -eth(1) }] }), 'wallet', 'EUR');
    expect(row).toMatchObject({ rawType: 'placed in a contract', rawLabel: 'stake', onChain: { txHash: '0x1' } });
  });

  it('moves between two addresses of the wallet cancel out: only the fee is left', () => {
    expect(rowsOf({ flows: [{ asset: ETH, units: -eth(2) }, { asset: ETH, units: eth(2) }], fee: { asset: ETH, units: eth(0.001) } })).toEqual(['EXPENSE NETWORK_FEE 0.001 ETH']);
  });

  it('an exchange against a token that is not followed keeps the half that is', () => {
    expect(rowsOf({ flows: [{ asset: ETH, units: -eth(1) }, { asset: UNKNOWN, units: 5n }] })).toEqual(['SWAP -1 ETH']);
    expect(rowsOf({ flows: [{ asset: ETH, units: eth(1) }, { asset: UNKNOWN, units: -5n }] })).toEqual(['SWAP 1 ETH']);
  });

  it('tokens nobody asked for leave no row, alone or next to a real transfer', () => {
    expect(rowsOf({ signed: false, flows: [{ asset: UNKNOWN, units: 10n ** 24n }] })).toEqual([]);
    expect(rowsOf({ signed: false, flows: [{ asset: ETH, units: eth(1) }, { asset: UNKNOWN, units: -5n }] })).toEqual(['DEPOSIT TRANSFER_IN 1 ETH']);
  });

  it('tiny amounts sent by strangers leave no row, unless the user asked for them', () => {
    const dust = [{ asset: USDC, units: 1n }];
    expect(rowsOf({ signed: false, flows: dust })).toEqual([]);
    expect(rowsOf({ signed: true, flows: dust })).toEqual(['DEPOSIT TRANSFER_IN 0.000001 USDC']);
    expect(rowsOf({ signed: false, flows: [{ asset: USDC, units: usdc(0.01) }] })).toEqual(['DEPOSIT TRANSFER_IN 0.01 USDC']);
    expect(dustUnits({ symbol: 'BTC', decimals: 8 })).toBe(0n);
    expect(dustUnits(ETH)).toBe(10n ** 13n);
  });

  it('coins placed in a contract and taken back stay the user\'s, whatever receipt came with them', () => {
    expect(rowsOf({ action: 'place', flows: [{ asset: USDC, units: -usdc(100) }, { asset: RECEIPT, units: usdc(100) }] })).toEqual(['WITHDRAW TRANSFER_OUT 100 USDC placed']);
    expect(rowsOf({ action: 'unplace', flows: [{ asset: USDC, units: usdc(104) }, { asset: RECEIPT, units: -usdc(104) }] })).toEqual(['DEPOSIT TRANSFER_IN 104 USDC placed']);
  });

  it('a token handed over to be paid later (the exit queue of a staking pool) is still the user\'s', () => {
    const STETH: ChainAsset = { symbol: 'STETH', name: 'Lido Staked Ether', decimals: 18, contract: '0xae7', tracked: true };
    expect(rowsOf({ action: 'unplace', flows: [{ asset: STETH, units: -eth(1) }] })).toEqual(['WITHDRAW TRANSFER_OUT 1 STETH placed']);
    // Given against a token that is not followed: an exchange
    expect(rowsOf({ action: 'unplace', flows: [{ asset: STETH, units: -eth(1) }, { asset: UNKNOWN, units: 5n }] })).toEqual(['SWAP -1 STETH']);
  });

  it('wrapping goes both ways, so it is an exchange even when the function says deposit', () => {
    const WETH: ChainAsset = { symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, contract: '0xc02', tracked: true };
    expect(rowsOf({ action: 'place', flows: [{ asset: ETH, units: -eth(1) }, { asset: WETH, units: eth(1) }] })).toEqual(['SWAP -1 ETH', 'SWAP 1 WETH']);
  });

  it('rewards, airdrops and block rewards are income', () => {
    const received = [{ asset: ETH, units: eth(0.1) }];
    expect(rowsOf({ action: 'claim', flows: received })).toEqual(['INCOME STAKING_REWARD 0.1 ETH']);
    expect(rowsOf({ action: 'airdrop', flows: received })).toEqual(['INCOME AIRDROP 0.1 ETH']);
    expect(rowsOf({ action: 'mining', signed: false, flows: received })).toEqual(['INCOME MINING_REWARD 0.1 ETH']);
  });

  it('half of an exchange that goes on another chain keeps the id of the whole', () => {
    const [row] = classifyTransaction(tx({ chain: 'bitcoin', action: 'swap', swapId: 'thorchain:AB', flows: [{ asset: ETH, units: -eth(1) }] }), 'wallet', 'EUR');
    expect(row).toMatchObject({ type: 'SWAP', quantity: '-1', onChain: { swapId: 'thorchain:AB' } });
  });

  it('a failed transaction only costs its fee', () => {
    expect(rowsOf({ flows: [], fee: { asset: ETH, units: eth(0.0004) } })).toEqual(['EXPENSE NETWORK_FEE 0.0004 ETH']);
  });
});

describe('what a contract function does', () => {
  it('reads the name the indexer gives, else a known selector', () => {
    expect(functionNameOf('stake(uint256 amount)', '0xa694fc3a')).toBe('stake');
    expect(functionNameOf('', '0x3d18b912')).toBe('getReward');
    expect(functionNameOf(undefined, '0x12345678')).toBeUndefined();
  });

  it.each([
    ['claimWithdrawals', 'unplace'], ['requestWithdrawals', 'unplace'], ['exit', 'unplace'], ['redeem', 'unplace'],
    ['getReward', 'claim'], ['claimRewards', 'claim'], ['claimAirdrop', 'airdrop'],
    ['swapExactTokensForETH', 'swap'], ['stake', 'place'], ['supply', 'place'], ['depositETH', 'place'], ['addLiquidity', 'place'],
    ['transfer', undefined], ['execute', undefined], [undefined, undefined],
  ])('%s → %s', (name, action) => {
    expect(actionOfFunction(name)).toBe(action);
  });
});

describe('THORChain memos', () => {
  const HASH = 'ab'.repeat(32);
  it('both halves of an exchange point to the first transaction', () => {
    expect(readThorchainMemo('=:THOR.RUNE:thor1abc:0/1/0', `0x${HASH}`)).toEqual({ action: 'swap', swapId: `thorchain:${HASH.toUpperCase()}` });
    expect(readThorchainMemo('SWAP:BTC.BTC:bc1q', HASH)).toEqual({ action: 'swap', swapId: `thorchain:${HASH.toUpperCase()}` });
    expect(readThorchainMemo(`OUT:${HASH.toUpperCase()}`, 'cd'.repeat(32))).toEqual({ action: 'swap', swapId: `thorchain:${HASH.toUpperCase()}` });
    expect(readThorchainMemo(`REFUND:${HASH}`, 'cd'.repeat(32)).swapId).toBe(`thorchain:${HASH.toUpperCase()}`);
  });

  it('liquidity and bonds are placed, then taken back; anything else says nothing', () => {
    expect(readThorchainMemo('+:BTC.BTC:thor1abc', HASH)).toEqual({ action: 'place' });
    expect(readThorchainMemo('-:BTC.BTC:10000', HASH)).toEqual({ action: 'unplace' });
    expect(readThorchainMemo('BOND:thor1abc', HASH)).toEqual({ action: 'place' });
    expect(readThorchainMemo('invoice 1234', HASH)).toEqual({});
    expect(readThorchainMemo('', HASH)).toEqual({});
  });
});

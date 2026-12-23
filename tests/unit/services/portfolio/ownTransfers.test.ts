/**
 * Moves between the user's own accounts and wallets (Epic E55 — TGLA-354, TGLA-359): what is one move, what is not.
 */
import { describe, expect, it } from 'vitest';
import { chainOf, isFeeRefund, isPlacement, matchOwnTransfers, readOwnMoves, type TransferRow } from '../../../../src/services/portfolio/ownTransfers';

type Row = TransferRow & { quantity: number; asset?: string };
const row = (id: string, type: Row['type'], quantity: number, transactionDate: string, partial: Partial<Row> = {}): Row =>
  ({ id, type, quantity, transactionDate, accountId: 'exchange', ...partial });
const match = (rows: Row[]): Array<[string, string]> => [...matchOwnTransfers(rows, tx => tx.asset ?? 'BTC', tx => tx.quantity)];

describe('matchOwnTransfers', () => {
  it('pairs a deposit with the withdrawal it comes from, network fee taken', () => {
    expect(match([
      row('out', 'WITHDRAW', 1, '2026-03-01T10:00:00Z'),
      row('in', 'DEPOSIT', 0.9995, '2026-03-01T10:40:00Z', { accountId: 'wallet' }),
    ])).toEqual([['in', 'out']]);
  });

  it('refuses more coins than sent, too large a fee, another asset, a week later', () => {
    const out = row('out', 'WITHDRAW', 1, '2026-03-01T10:00:00Z');
    const received = (quantity: number, date: string, partial: Partial<Row> = {}): Row => row('in', 'DEPOSIT', quantity, date, { accountId: 'wallet', ...partial });
    expect(match([out, received(1.01, '2026-03-01T10:40:00Z')])).toEqual([]);
    expect(match([out, received(0.97, '2026-03-01T10:40:00Z')])).toEqual([]);
    expect(match([out, received(1, '2026-03-01T10:40:00Z', { asset: 'ETH' })])).toEqual([]);
    expect(match([out, received(1, '2026-03-09T10:40:00Z')])).toEqual([]);
    expect(match([out, received(1, '2026-02-27T10:40:00Z')])).toEqual([]);
  });

  it('accepts a deposit dated up to 14 hours before the withdrawal: some files give local times', () => {
    const received = (date: string): Row[] => [
      row('in', 'DEPOSIT', 1, date, { accountId: 'wallet' }),
      row('out', 'WITHDRAW', 1, '2026-03-02T09:00:00Z'),
    ];
    expect(match(received('2026-03-01T19:30:00Z'))).toEqual([['in', 'out']]);
    expect(match(received('2026-03-01T18:30:00Z'))).toEqual([]);
  });

  it('pairs what is closest in time when several moves have the same size', () => {
    // The first withdrawal went to somebody else: the deposit comes from the second one
    expect(match([
      row('gift', 'WITHDRAW', 1, '2026-03-01T10:00:00Z'),
      row('out', 'WITHDRAW', 1, '2026-03-04T10:00:00Z'),
      row('in', 'DEPOSIT', 1, '2026-03-04T10:20:00Z', { accountId: 'wallet' }),
    ])).toEqual([['in', 'out']]);
  });

  it('accepts a deposit dated earlier the same day', () => {
    expect(match([
      row('in', 'DEPOSIT', 1, '2026-03-01T00:00:00Z', { accountId: 'wallet' }),
      row('out', 'WITHDRAW', 1, '2026-03-01T10:00:00Z'),
    ])).toEqual([['in', 'out']]);
  });

  it('within one account, only two chains or the two sides of one transaction make a move', () => {
    const wallet = (id: string, type: Row['type'], chain: string, txHash: string, date: string): Row =>
      row(id, type, 1, date, { accountId: 'wallet', metadata: { chain, txHash } });
    expect(match([wallet('out', 'WITHDRAW', 'ethereum', '0x1', '2026-03-01T10:00:00Z'), wallet('in', 'DEPOSIT', 'base', '0x2', '2026-03-01T10:05:00Z')])).toEqual([['in', 'out']]);
    expect(match([wallet('out', 'WITHDRAW', 'ethereum', '0x1', '2026-03-01T10:00:00Z'), wallet('in', 'DEPOSIT', 'ethereum', '0x1', '2026-03-01T10:00:00Z')])).toEqual([['in', 'out']]);
    expect(match([wallet('out', 'WITHDRAW', 'ethereum', '0x1', '2026-03-01T10:00:00Z'), wallet('in', 'DEPOSIT', 'ethereum', '0x2', '2026-03-01T10:05:00Z')])).toEqual([]);
    expect(match([row('out', 'WITHDRAW', 1, '2026-03-01T10:00:00Z'), row('in', 'DEPOSIT', 1, '2026-03-01T10:05:00Z')])).toEqual([]);
  });

  it('each side is used once', () => {
    expect(match([
      row('out-1', 'WITHDRAW', 1, '2026-03-01T10:00:00Z'),
      row('out-2', 'WITHDRAW', 1, '2026-03-01T11:00:00Z'),
      row('in-1', 'DEPOSIT', 1, '2026-03-01T12:00:00Z', { accountId: 'wallet' }),
    ])).toEqual([['in-1', 'out-2']]);
  });
});

describe('readOwnMoves', () => {
  const read = (rows: Row[]) => {
    const { neutral, lost, rewards } = readOwnMoves(rows, tx => tx.asset ?? 'BTC', tx => tx.quantity);
    return { neutral: [...neutral].sort(), lost: [...lost], rewards: [...rewards] };
  };
  const placed = (id: string, type: Row['type'], quantity: number, date: string, partial: Partial<Row> = {}): Row =>
    row(id, type, quantity, date, { accountId: 'wallet', metadata: { chain: 'ethereum', txHash: id, placement: true }, ...partial });

  it('leaves both sides of a transfer out, and says what the fees took on the way', () => {
    const { neutral, lost, rewards } = read([
      row('out', 'WITHDRAW', 1, '2026-03-01T10:00:00Z'),
      row('in', 'DEPOSIT', 0.99, '2026-03-01T10:40:00Z', { accountId: 'wallet' }),
      row('gift', 'WITHDRAW', 0.2, '2026-03-20T10:00:00Z'),
    ]);
    expect(neutral).toEqual(['in', 'out']);
    expect(lost).toEqual([['out', expect.closeTo(0.01, 9)]]);
    expect(rewards).toEqual([]);
  });

  it('coins placed in a contract stay the user\'s; what comes back on top is a reward', () => {
    expect(read([
      placed('stake', 'WITHDRAW', 10, '2026-01-01T10:00:00Z'),
      placed('part', 'DEPOSIT', 4, '2026-02-01T10:00:00Z'),
      placed('rest', 'DEPOSIT', 6.5, '2026-03-01T10:00:00Z'),
    ])).toEqual({ neutral: ['part', 'rest', 'stake'], lost: [], rewards: [['rest', 0.5]] });
  });

  it('coins a contract returns without any known placement are an ordinary deposit', () => {
    expect(read([placed('back', 'DEPOSIT', 4, '2026-02-01T10:00:00Z')]).neutral).toEqual([]);
    // Another asset placed does not count
    expect(read([
      placed('stake', 'WITHDRAW', 10, '2026-01-01T10:00:00Z', { asset: 'ETH' }),
      placed('back', 'DEPOSIT', 4, '2026-02-01T10:00:00Z'),
    ]).neutral).toEqual(['stake']);
  });
});

describe('on-chain marks of a row', () => {
  it('reads the chain and the placement, nothing from other rows', () => {
    expect(chainOf({ metadata: { chain: 'bitcoin' } })).toBe('bitcoin');
    expect(chainOf({ metadata: { chain: 3 } })).toBeUndefined();
    expect(chainOf({})).toBeUndefined();
    expect(isPlacement({ metadata: { placement: true } })).toBe(true);
    expect(isPlacement({ metadata: { placement: 'yes' } })).toBe(false);
    expect(isFeeRefund({ metadata: { feeRefund: true } })).toBe(true);
    expect(isFeeRefund({ metadata: { placement: true } })).toBe(false);
  });
});

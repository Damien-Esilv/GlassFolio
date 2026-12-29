/**
 * What a wallet sync writes in the journal (TGLA-359): the rows of the transactions read, those that changed or went, and
 * the adjustment that brings the journal to the balance of the blockchain.
 */
import { describe, it, expect } from 'vitest';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';
import type { NormalizedActivity } from '../../../../src/types/connections';
import { planBalances, planGrowth, planTransactions, type AssetBalance, type ReadTransaction } from '../../../../src/services/connectors/walletPlan';

let serial = 0;

const row = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
  id: `row-${(serial += 1)}`,
  ownerId: 'u',
  accountId: 'acc',
  instrumentId: 'instr-btc',
  batchId: 'mine',
  rowHash: '',
  sourceOrigin: 'API',
  isSynthetic: false,
  isFiscal: true,
  sourceMode: 'history',
  transactionDate: '2025-03-01T10:00:00.000Z',
  type: 'DEPOSIT',
  subType: 'TRANSFER_IN',
  rawType: 'received',
  rawLabel: 'received',
  amountPrimary: '0',
  assetSymbol: 'BTC',
  quantity: '1',
  createdAt: '2025-03-02T00:00:00.000Z',
  updatedAt: '2025-03-02T00:00:00.000Z',
  version: 1,
  metadata: { chain: 'bitcoin', txHash: 'aa' },
  ...fields,
});

const activity = (fields: Partial<NormalizedActivity> = {}): NormalizedActivity => ({
  externalAccountId: 'wallet',
  externalId: 'bitcoin:aa:BTC:in',
  date: '2025-03-01T10:00:00.000Z',
  type: 'DEPOSIT',
  subType: 'TRANSFER_IN',
  rawType: 'received',
  symbol: 'BTC',
  quantity: '1',
  amount: '0',
  currency: 'EUR',
  onChain: { chain: 'bitcoin', txHash: 'aa' },
  ...fields,
});

const read = (activities: NormalizedActivity[], hash = 'aa', chain = 'bitcoin', date = '2025-03-01T10:00:00.000Z'): ReadTransaction => ({ chain, hash, date, activities });

const plan = (transactions: ReadTransaction[], rows: UnifiedTransaction[] = [], options: { deletedIds?: string[]; since?: string } = {}) =>
  planTransactions({ transactions, rows, isMine: item => item.batchId === 'mine', deletedIds: new Set(options.deletedIds ?? []), since: options.since });

describe('plan of a wallet sync — transactions', () => {
  it('adds the rows of a new transaction in the order they were read', () => {
    const swap = { chain: 'ethereum', txHash: '0xBB', swapId: 'ethereum:0xBB' };
    const result = plan([read([
      activity({ externalId: 'ethereum:0xBB:ETH:out', type: 'SWAP', subType: undefined, symbol: 'ETH', quantity: '-1', onChain: swap }),
      activity({ externalId: 'ethereum:0xBB:USDC:in', type: 'SWAP', subType: undefined, symbol: 'USDC', quantity: '3000', onChain: swap }),
    ], '0xBB', 'ethereum')]);
    expect(result.add.map(item => item.activity.symbol)).toEqual(['ETH', 'USDC']);
    expect(result.remove).toEqual([]);
    expect(result.known).toBe(0);
  });

  it('changes nothing when a transaction reads the same again, in whatever order its rows are stored', () => {
    const fee = activity({ externalId: 'bitcoin:aa:fee', type: 'EXPENSE', subType: 'NETWORK_FEE', quantity: '0.0001' });
    const stored = [
      row({ externalId: 'bitcoin:aa:fee', type: 'EXPENSE', subType: 'NETWORK_FEE', quantity: '0.0001' }),
      row({ externalId: 'bitcoin:aa:BTC:in' }),
    ];
    expect(plan([read([activity(), fee])], stored)).toEqual({ add: [], remove: [], known: 2 });
  });

  it('replaces every row of a transaction that now reads differently, and keeps the id of a row still there', () => {
    // A token looked up since: what looked like a withdrawal was the coins given in an exchange
    const stored = row({ id: 'kept', externalId: 'ethereum:0xBB:ETH:out', type: 'WITHDRAW', subType: 'TRANSFER_OUT', assetSymbol: 'ETH', metadata: { chain: 'ethereum', txHash: '0xBB' } });
    const swap = { chain: 'ethereum', txHash: '0xBB', swapId: 'ethereum:0xBB' };
    const result = plan([read([
      activity({ externalId: 'ethereum:0xBB:ETH:out', type: 'SWAP', subType: undefined, symbol: 'ETH', quantity: '-1', onChain: swap }),
      activity({ externalId: 'ethereum:0xBB:PEPE:in', type: 'SWAP', subType: undefined, symbol: 'PEPE', quantity: '500', onChain: swap }),
    ], '0xBB', 'ethereum')], [stored]);
    expect(result.remove).toEqual([stored]);
    expect(result.add.map(item => [item.activity.symbol, item.id])).toEqual([['ETH', 'kept'], ['PEPE', undefined]]);
  });

  it('removes the rows of a transaction that no longer moves anything', () => {
    const stored = row({ externalId: 'bitcoin:aa:BTC:in' });
    expect(plan([read([])], [stored])).toEqual({ add: [], remove: [stored], known: 0 });
  });

  it('leaves alone a transaction the user edited', () => {
    const edited = row({ externalId: 'bitcoin:aa:BTC:in', priceUnit: '60000', version: 2 });
    expect(plan([read([activity({ quantity: '2' })])], [edited])).toEqual({ add: [], remove: [], known: 1 });
  });

  it('never brings back a row the user deleted, and still records the others of the transaction', () => {
    const fee = activity({ externalId: 'bitcoin:aa:fee', type: 'EXPENSE', subType: 'NETWORK_FEE', quantity: '0.0001' });
    const result = plan([read([activity(), fee])], [], { deletedIds: ['bitcoin:aa:BTC:in'] });
    expect(result.add.map(item => item.activity.externalId)).toEqual(['bitcoin:aa:fee']);
    expect(result.known).toBe(1);
  });

  it('ignores what happened before the start date', () => {
    const early = read([activity()], 'aa', 'bitcoin', '2024-12-31T23:59:59.000Z');
    const later = read([activity({ externalId: 'bitcoin:cc:BTC:in', onChain: { chain: 'bitcoin', txHash: 'cc' } })], 'cc', 'bitcoin', '2025-01-01T00:00:00.000Z');
    expect(plan([early, later], [], { since: '2025-01-01' }).add.map(item => item.activity.externalId)).toEqual(['bitcoin:cc:BTC:in']);
  });

  it('takes out what it had recorded before a first day chosen since, except what the user edited', () => {
    const chainRow = (hash: string, fields: Partial<UnifiedTransaction> = {}) => row({ externalId: `bitcoin:${hash}:BTC:in`, metadata: { chain: 'bitcoin', txHash: hash }, ...fields });
    const early = chainRow('aa');
    const kept = [chainRow('bb', { version: 2 }), chainRow('cc', { batchId: 'other-wallet' }), chainRow('dd', { transactionDate: '2025-04-01T00:00:00.000Z' })];
    expect(plan([read([activity()])], [early, ...kept], { since: '2025-04-01' })).toEqual({ add: [], remove: [early], known: 0 });
  });

  it('skips a transaction a file already brought, whatever the case or the prefix of its hash', () => {
    const imported = row({ batchId: 'file', sourceOrigin: 'FILE', externalId: 'BB', metadata: undefined });
    const same = read([activity({ externalId: 'ethereum:0xbb:ETH:in', onChain: { chain: 'ethereum', txHash: '0xbb' } })], '0xbb', 'ethereum');
    expect(plan([same], [imported])).toEqual({ add: [], remove: [], known: 1 });
  });

  it('does not record twice what a connection since removed left in the account', () => {
    const left = row({ batchId: 'removed-connection', externalId: 'bitcoin:aa:BTC:in' });
    expect(plan([read([activity()])], [left])).toEqual({ add: [], remove: [], known: 1 });
  });
});

const NOW = '2026-02-20T12:00:00.000Z';
const btc = (quantity: number, fields: Partial<AssetBalance> = {}): AssetBalance => ({ asset: 'BTC', instrumentId: 'instr-btc', symbol: 'BTC', quantity, dust: 0, ...fields });
const adjustment = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => row({
  type: 'BALANCE_ADJUSTMENT', subType: undefined, isSynthetic: true, isFiscal: false, sourceMode: 'snapshot', externalId: undefined,
  metadata: { reconciliationType: 'increase', costDelta: 100, walletBalance: true }, ...fields,
});

const balances = (rows: UnifiedTransaction[], assets: AssetBalance[], adjustments: UnifiedTransaction[] = [], price: number | ((day: string) => number) = 0, openingDay?: string) =>
  planBalances({ rows, adjustments, assets, assetOf: item => item.assetSymbol, unitCost: (_asset, day) => (typeof price === 'number' ? price : price(day)), openingDay, now: NOW });

describe('plan of a wallet sync — balances', () => {
  it('writes nothing when the operations explain the balance', () => {
    expect(balances([row({ quantity: '1.5' })], [btc(1.5)])).toEqual({ remove: [], adjust: [], drift: [] });
  });

  it('adds what the operations do not explain, at the average cost of the position', () => {
    const bought = row({ type: 'BUY', quantity: '1', amountPrimary: '-20000', priceUnit: '20000' });
    const result = balances([bought], [btc(1.5)], [], 90_000);
    expect(result.adjust).toEqual([{ asset: 'BTC', instrumentId: 'instr-btc', symbol: 'BTC', date: NOW, delta: 0.5, cost: 10_000 }]);
    expect(result.drift).toEqual([{ asset: 'BTC', providerQuantity: '1.5', journalQuantity: '1' }]);
  });

  it('values it at the price given when the position has no cost', () => {
    expect(balances([], [btc(0.5)], [], day => (day === '2026-02-20' ? 90_000 : 0)).adjust).toEqual([{ asset: 'BTC', instrumentId: 'instr-btc', symbol: 'BTC', date: NOW, delta: 0.5, cost: 45_000 }]);
  });

  it('takes out what is no longer there, down to zero', () => {
    const result = balances([row({ quantity: '2' })], [btc(0)]);
    expect(result.adjust).toEqual([{ asset: 'BTC', instrumentId: 'instr-btc', symbol: 'BTC', date: NOW, delta: -2 }]);
  });

  it('takes coins out of the instruments they are recorded under, the largest first', () => {
    // A file recorded some under another instrument, and older rows have none
    const rows = [row({ quantity: '1', instrumentId: undefined }), row({ quantity: '2', instrumentId: 'instr-file' })];
    const result = balances(rows, [btc(0.5)]);
    expect(result.adjust).toMatchObject([{ instrumentId: 'instr-file', delta: -2 }, { delta: -0.5 }]);
    expect(result.adjust[1].instrumentId).toBeUndefined();
  });

  it('leaves an adjustment that still fits as it was, whatever its age', () => {
    const recent = adjustment({ quantity: '0.5', createdAt: '2026-02-19T00:00:00.000Z' });
    const result = balances([row({ quantity: '1' })], [btc(1.5)], [recent]);
    expect(result.remove).toEqual([]);
    expect(result.adjust).toEqual([]);
    // The history still has a gap: the statement says so
    expect(result.drift).toEqual([{ asset: 'BTC', providerQuantity: '1.5', journalQuantity: '1' }]);
  });

  it('drops the adjustments once the operations explain the balance', () => {
    const old = adjustment({ quantity: '0.5', transactionDate: '2025-06-01T00:00:00.000Z' });
    const result = balances([row({ quantity: '1' }), row({ quantity: '0.5' })], [btc(1.5)], [old]);
    expect(result).toEqual({ remove: [old], adjust: [], drift: [] });
  });

  it('writes the recent and provisional adjustments again as one, and keeps the settled ones', () => {
    const settled = adjustment({ quantity: '0.5', createdAt: '2025-06-01T00:00:00.000Z' });
    const provisional = adjustment({ quantity: '3', createdAt: '2025-07-01T00:00:00.000Z', metadata: { reconciliationType: 'increase', costDelta: 0, walletBalance: true, provisional: true } });
    const recent = adjustment({ quantity: '0.2', createdAt: '2026-02-15T00:00:00.000Z' });
    const result = balances([row({ quantity: '1' })], [btc(2)], [settled, provisional, recent]);
    expect(result.remove).toEqual([provisional, recent]);
    expect(result.adjust).toMatchObject([{ asset: 'BTC', delta: 0.5 }]);
  });

  it('replaces the snapshots of the time the wallet was read by its balances alone', () => {
    const snapshot = adjustment({ quantity: '1.5', transactionDate: '2025-06-01T00:00:00.000Z', metadata: { reconciliationType: 'increase', costDelta: 100, fromSnapshot: true } });
    expect(balances([row({ quantity: '1.5' })], [btc(1.5)], [snapshot])).toEqual({ remove: [snapshot], adjust: [], drift: [] });
    const result = balances([row({ quantity: '1' })], [btc(1.5)], [snapshot]);
    // It would explain part of it, but it counted the same coins as the operations
    expect(result.remove).toEqual([snapshot]);
    expect(result.adjust).toMatchObject([{ delta: 0.5 }]);
  });

  it('ignores the dust nobody asked for, but closes an empty position for good', () => {
    const usdc = (quantity: number): AssetBalance => ({ asset: 'USDC', instrumentId: 'instr-usdc', symbol: 'USDC', quantity, dust: 0.01 });
    const held = row({ assetSymbol: 'USDC', instrumentId: 'instr-usdc', quantity: '100' });
    expect(balances([held], [usdc(100.004)]).adjust).toEqual([]);
    const crumbs = row({ assetSymbol: 'USDC', instrumentId: 'instr-usdc', quantity: '0.004' });
    expect(balances([crumbs], [usdc(0)]).adjust).toMatchObject([{ delta: -0.004 }]);
  });

  it('writes an adjustment made while the history was incomplete again once it is whole', () => {
    const provisional = adjustment({ quantity: '0.5', metadata: { reconciliationType: 'increase', costDelta: 0, walletBalance: true, provisional: true } });
    const still = balances([row({ quantity: '1' })], [btc(1.5, { provisional: true })], [provisional]);
    expect([still.remove, still.adjust]).toEqual([[], []]);
    const whole = balances([row({ quantity: '1' })], [btc(1.5)], [provisional]);
    expect(whole.remove).toEqual([provisional]);
    expect(whole.adjust).toMatchObject([{ delta: 0.5 }]);
    expect(whole.adjust[0].provisional).toBeUndefined();
  });

  it('sees coins sent that never came in, even when the balance agrees', () => {
    const sent = row({ type: 'WITHDRAW', subType: 'TRANSFER_OUT', quantity: '1' });
    const result = balances([sent], [btc(0)]);
    expect([result.remove, result.adjust]).toEqual([[], []]);
    expect(result.drift).toEqual([{ asset: 'BTC', providerQuantity: '0', journalQuantity: '-1' }]);
  });

  it('does not call a gap what strangers sent or what rounding leaves', () => {
    // Ten thousandths of a coin on 100: brought to the balance, not worth a warning
    const small = balances([row({ quantity: '100' })], [btc(100.01)]);
    expect(small.adjust).toMatchObject([{ delta: expect.closeTo(0.01, 9) }]);
    expect(small.drift).toEqual([]);
    // Billions of a token: the last decimals are lost when the quantities are added
    const token = (quantity: string, type: 'DEPOSIT' | 'WITHDRAW') => row({ assetSymbol: 'PEPE', instrumentId: 'instr-pepe', type, quantity });
    const pepe: AssetBalance = { asset: 'PEPE', instrumentId: 'instr-pepe', symbol: 'PEPE', quantity: 0, dust: 0 };
    const emptied = balances([token('5000000000.1', 'DEPOSIT'), token('0.7', 'DEPOSIT'), token('0.1', 'DEPOSIT'), token('5000000000.9', 'WITHDRAW')], [pepe]);
    expect(emptied).toEqual({ remove: [], adjust: [], drift: [] });
  });

  it('puts on the first day what the wallet held before it', () => {
    const spent = row({ type: 'WITHDRAW', subType: 'TRANSFER_OUT', quantity: '2', transactionDate: '2025-05-01T00:00:00.000Z' });
    const result = balances([spent], [btc(3)], [], day => (day === '2025-01-01' ? 95_000 : 0), '2025-01-01');
    expect(result.adjust).toEqual([{ asset: 'BTC', instrumentId: 'instr-btc', symbol: 'BTC', date: '2025-01-01T00:00:00.000Z', delta: 5, cost: 475_000, opening: true }]);
    expect(result.drift).toEqual([{ asset: 'BTC', providerQuantity: '3', journalQuantity: '-2' }]);
  });

  it('plans the balance of the first day again once another first day is chosen', () => {
    const metadata = { reconciliationType: 'increase', costDelta: 100, walletBalance: true, opening: true };
    const opening = adjustment({ quantity: '5', transactionDate: '2025-01-01T00:00:00.000Z', createdAt: '2025-06-01T00:00:00.000Z', metadata });
    const spent = row({ type: 'WITHDRAW', subType: 'TRANSFER_OUT', quantity: '2', transactionDate: '2025-05-01T00:00:00.000Z' });
    expect(balances([spent], [btc(4)], [opening], 0, '2025-01-01')).toMatchObject({ remove: [], adjust: [{ date: NOW, delta: 1 }] });
    // Read from the first operation: what came in before that day is known now
    const received = row({ quantity: '4.5', transactionDate: '2024-03-01T00:00:00.000Z' });
    expect(balances([received, spent], [btc(3)], [opening])).toMatchObject({ remove: [opening], adjust: [{ date: NOW, delta: 0.5 }] });
  });

  it('goes by today when the rows before the first day already say what the wallet held, or when they do not add up', () => {
    const before = row({ quantity: '1', transactionDate: '2024-12-01T00:00:00.000Z' });
    expect(balances([before], [btc(3)], [], 0, '2025-01-01').adjust).toMatchObject([{ date: NOW, delta: 2 }]);
    // Three coins sent, one held: starting with less than what was sent cannot be right
    const sent = row({ type: 'WITHDRAW', subType: 'TRANSFER_OUT', quantity: '3', transactionDate: '2025-05-01T00:00:00.000Z' });
    const back = row({ quantity: '4', transactionDate: '2025-06-01T00:00:00.000Z' });
    expect(balances([sent, back], [btc(2)], [], 0, '2025-01-01').adjust).toMatchObject([{ date: NOW, delta: -2 }]);
  });
});

const steth = (fields: Partial<UnifiedTransaction>): UnifiedTransaction => row({ assetSymbol: 'STETH', instrumentId: 'instr-steth', ...fields });
const growthRow = (month: string, quantity: string, date: string, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
  steth({ type: 'INCOME', subType: 'STAKING_REWARD', externalId: `growth:STETH:${month}`, quantity, transactionDate: date, metadata: { chain: 'ethereum', estimated: true }, ...fields });
const growth = (rows: UnifiedTransaction[], quantity: number, now: string, deletedIds: string[] = [], adjustments: UnifiedTransaction[] = []) =>
  planGrowth({ rows, adjustments, symbol: 'STETH', quantity, dust: 0.00001, deletedIds: new Set(deletedIds), now });

describe('plan of a wallet sync — tokens whose balance grows', () => {
  const deposit = steth({ quantity: '10', transactionDate: '2026-01-01T00:00:00.000Z' });

  it('spreads the growth over the months the token was held, one income a month', () => {
    const result = growth([deposit], 10.05, '2026-02-20T00:00:00.000Z');
    expect(result.map(item => [item.externalId, item.date])).toEqual([
      ['growth:STETH:2026-01', '2026-01-31T23:59:59.000Z'],
      ['growth:STETH:2026-02', '2026-02-20T00:00:00.000Z'],
    ]);
    // 31 days of January out of 50
    expect(result[0].quantity).toBeCloseTo(0.05 * 31 / 50, 6);
    expect(result[0].quantity + result[1].quantity).toBeCloseTo(0.05, 9);
  });

  it('adds what came since the last sync to the income of the month', () => {
    const january = growthRow('2026-01', '0.03', '2026-01-31T23:59:59.000Z');
    const february = growthRow('2026-02', '0.02', '2026-02-20T00:00:00.000Z');
    const result = growth([deposit, january, february], 10.054, '2026-02-25T00:00:00.000Z');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ externalId: 'growth:STETH:2026-02', date: '2026-02-25T00:00:00.000Z', row: february });
    expect(result[0].quantity).toBeCloseTo(0.024, 9);
  });

  it('counts a reward even when no time passed since the last sync, or the clock went back', () => {
    const february = growthRow('2026-02', '0.02', '2026-02-20T00:00:00.000Z');
    for (const now of ['2026-02-20T00:00:00.000Z', '2026-02-19T23:00:00.000Z']) {
      const result = growth([deposit, february], 10.021, now);
      expect(result.map(item => item.externalId)).toEqual(['growth:STETH:2026-02']);
      expect(result[0].quantity).toBeCloseTo(0.021, 9);
    }
  });

  it('counts the growth before the coins it was sent with', () => {
    const sent = steth({ type: 'WITHDRAW', subType: 'TRANSFER_OUT', quantity: '10.02', transactionDate: '2026-01-25T08:00:00.000Z' });
    const result = growth([deposit, sent], 0, '2026-02-20T00:00:00.000Z');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ externalId: 'growth:STETH:2026-01', date: '2026-01-25T08:00:00.000Z' });
    expect(result[0].quantity).toBeCloseTo(0.02, 9);
  });

  it('does not take coins that came from elsewhere for a reward', () => {
    expect(growth([deposit], 12, '2026-02-20T00:00:00.000Z')).toEqual([]);
    expect(growth([], 5, '2026-02-20T00:00:00.000Z')).toEqual([]);
  });

  it('takes back what a transfer listed late explains', () => {
    const february = growthRow('2026-02', '0.02', '2026-02-20T00:00:00.000Z');
    const late = steth({ quantity: '0.005', transactionDate: '2026-02-19T00:00:00.000Z' });
    const result = growth([deposit, late, february], 10.02, '2026-02-21T00:00:00.000Z');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ row: february, date: february.transactionDate });
    expect(result[0].quantity).toBeCloseTo(0.015, 9);
    expect(growth([deposit, late, february], 9, '2026-02-21T00:00:00.000Z')[0].quantity).toBe(0);
  });

  it('leaves alone the month the user edited or deleted', () => {
    const edited = growthRow('2026-02', '0.5', '2026-02-10T00:00:00.000Z', { version: 2 });
    expect(growth([deposit, edited], 10.51, '2026-02-20T00:00:00.000Z')).toEqual([]);
    expect(growth([deposit, edited], 10.4, '2026-02-20T00:00:00.000Z')).toEqual([]);
    expect(growth([deposit], 10.05, '2026-02-20T00:00:00.000Z', ['growth:STETH:2026-01']).map(item => item.externalId)).toEqual(['growth:STETH:2026-02']);
  });

  it('counts from the last time the journal was brought to the balance', () => {
    // Half a coin nothing explained was recorded as an adjustment on the 10th: it is not a reward
    const gap = steth({ type: 'BALANCE_ADJUSTMENT', subType: undefined, isSynthetic: true, externalId: undefined, quantity: '0.5', transactionDate: '2026-02-10T00:00:00.000Z', createdAt: '2026-02-10T00:00:00.000Z', metadata: { reconciliationType: 'increase', costDelta: 0, walletBalance: true } });
    const result = growth([deposit], 10.508, '2026-02-20T00:00:00.000Z', [], [gap]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ externalId: 'growth:STETH:2026-02' });
    expect(result[0].quantity).toBeCloseTo(0.008, 9);
    // The transfer is listed at last: only the rest is a reward
    const listed = steth({ quantity: '0.5', transactionDate: '2026-02-09T00:00:00.000Z' });
    const later = growth([deposit, listed], 10.508, '2026-02-20T00:00:00.000Z', [], [gap]);
    expect(later.reduce((sum, item) => sum + item.quantity, 0)).toBeCloseTo(0.008, 9);
  });

  it('counts from the day an adjustment was written, whatever the day it is dated', () => {
    // The balance of the first day, written on the 10th of February
    const opening = steth({ type: 'BALANCE_ADJUSTMENT', subType: undefined, isSynthetic: true, externalId: undefined, quantity: '10', transactionDate: '2026-01-01T00:00:00.000Z', createdAt: '2026-02-10T00:00:00.000Z', metadata: { reconciliationType: 'increase', costDelta: 0, walletBalance: true } });
    expect(growth([], 10.008, '2026-02-20T00:00:00.000Z', [], [opening]).map(item => item.externalId)).toEqual(['growth:STETH:2026-02']);
  });

  it('keeps an income where it is needed when more is added to its month', () => {
    const january = growthRow('2026-01', '0.015', '2026-01-20T00:00:00.000Z');
    const sent = steth({ type: 'WITHDRAW', subType: 'TRANSFER_OUT', quantity: '10.01', transactionDate: '2026-01-25T00:00:00.000Z' });
    const back = steth({ quantity: '10', transactionDate: '2026-01-26T00:00:00.000Z' });
    const result = growth([deposit, january, sent, back], 10.009, '2026-01-31T00:00:00.000Z');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ row: january, date: '2026-01-25T00:00:00.000Z' });
    expect(result[0].quantity).toBeCloseTo(0.019, 9);
  });

  it('takes the payment of the day for what it is when two syncs are close to it', () => {
    // stETH pays once a day: the last sync was five minutes before, this one right after
    const february = growthRow('2026-02', '0.02', '2026-02-20T11:55:00.000Z');
    const result = growth([deposit, february], 10.0208, '2026-02-20T12:00:00.000Z');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ row: february });
    expect(result[0].quantity).toBeCloseTo(0.0208, 9);
    // A hundred times that is not a payment
    expect(growth([deposit, february], 10.1, '2026-02-20T12:00:00.000Z')).toEqual([]);
  });

  it('ignores a difference too small to record', () => {
    expect(growth([deposit], 10.000005, '2026-02-20T00:00:00.000Z')).toEqual([]);
  });
});

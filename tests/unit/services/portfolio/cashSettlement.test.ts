/**
 * Money of a brokerage account (TGLA-375): once the journal knows what was paid in, a purchase takes its price out of the
 * cash line and a sale, a dividend or a fee moves it too. Worked out when the journal is read, never written in it.
 */
import { describe, it, expect } from 'vitest';
import { unratedMoves, withCashSettlements, type CashContext } from '../../../../src/services/portfolio/cashSettlement';
import { buildLedger, buildRealizedEvents } from '../../../../src/services/portfolio/positionLedger';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';

const ACCOUNT = 'acc-cto';

const context = (overrides: Partial<CashContext> = {}): CashContext => ({
  accounts: [
    { id: ACCOUNT, type: 'investment', defaultCurrency: 'EUR' },
    { id: 'acc-exchange', type: 'crypto_spot', defaultCurrency: 'EUR' },
    { id: 'acc-checking', type: 'checking', defaultCurrency: 'EUR' },
  ],
  batches: [
    { id: 'file', metadata: {} },
    { id: 'woob', metadata: { sourceId: 'woob' } },
    { id: 'snaptrade', metadata: { sourceId: 'snaptrade' } },
  ],
  instruments: [
    { id: 'i-eur', type: 'cash' },
    { id: 'i-usd', type: 'cash' },
    { id: 'i-aapl', type: 'stock' },
    { id: 'i-btc', type: 'crypto' },
  ],
  ...overrides,
});

let seq = 0;
const row = (partial: Partial<UnifiedTransaction>): UnifiedTransaction => {
  seq += 1;
  return {
    id: `tx-${seq}`, ownerId: 'u', batchId: 'file', accountId: ACCOUNT, instrumentId: 'i-aapl', assetSymbol: 'AAPL', rowHash: `h${seq}`,
    sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true, sourceMode: 'history', transactionDate: '2025-01-15T00:00:00.000Z',
    type: 'BUY', rawType: 'x', rawLabel: '', amountPrimary: '0', createdAt: `2025-06-01T00:00:00.${String(seq % 1000).padStart(3, '0')}Z`, updatedAt: '2025-06-01T00:00:00.000Z', version: 1,
    ...partial,
  } as UnifiedTransaction;
};
const at = (day: string): string => `${day}T00:00:00.000Z`;
const deposit = (day: string, amount: string, extra: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
  row({ type: 'DEPOSIT', transactionDate: at(day), instrumentId: 'i-eur', assetSymbol: 'EUR', amountPrimary: amount, quantity: amount, priceUnit: '1', ...extra });
const buy = (day: string, quantity: string, price: string, extra: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
  row({ type: 'BUY', transactionDate: at(day), quantity, priceUnit: price, amountPrimary: String(-Number(quantity) * Number(price)), ...extra });
const sell = (day: string, quantity: string, price: string, extra: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
  buy(day, quantity, price, { type: 'SELL', amountPrimary: String(Number(quantity) * Number(price)), ...extra });

/** What each line holds once the settlements are in. */
const held = (rows: UnifiedTransaction[], ctx: CashContext = context()): Record<string, number> =>
  Object.fromEntries([...buildLedger(withCashSettlements(rows, ctx))].filter(([, entry]) => entry.state.quantity !== 0)
    .map(([key, entry]) => [key.split(':')[1], Math.round(entry.state.quantity * 100) / 100]));

describe('money moved by the operations of a brokerage account', () => {
  it('takes a purchase, its fee and its tax out of the money paid in', () => {
    expect(held([deposit('2025-01-10', '1000'), buy('2025-01-15', '2', '215.5', { feeAmount: '1', taxAmount: '0.8' })])).toEqual({ 'i-eur': 567.2, 'i-aapl': 2 });
  });

  it('adds what a sale gives, less its fee and its tax', () => {
    const rows = [deposit('2025-01-10', '1000'), buy('2025-01-15', '2', '200'), sell('2025-02-15', '1', '300', { feeAmount: '2', taxAmount: '-10' })];
    expect(held(rows)).toEqual({ 'i-eur': 888, 'i-aapl': 1 });
  });

  it('adds a dividend less the tax withheld, whether the tax is on its row or on the next one', () => {
    const income = { type: 'INCOME', subType: 'DIVIDEND', transactionDate: at('2025-03-14'), amountPrimary: '2.40' } as const;
    expect(held([deposit('2025-01-10', '100'), row({ ...income, taxAmount: '0.36' })])).toEqual({ 'i-eur': 102.04 });
    const tax = row({ type: 'EXPENSE', subType: 'WITHHOLDING_TAX', transactionDate: at('2025-03-14'), amountPrimary: '-0.36' });
    expect(held([deposit('2025-01-10', '100'), row(income), tax])).toEqual({ 'i-eur': 102.04 });
  });

  it('takes back a dividend the broker cancels', () => {
    const paid = row({ type: 'INCOME', transactionDate: at('2025-03-14'), amountPrimary: '5' });
    const cancelled = row({ type: 'INCOME', transactionDate: at('2025-03-20'), amountPrimary: '-5' });
    expect(held([deposit('2025-01-10', '100'), paid, cancelled])).toEqual({ 'i-eur': 100 });
  });

  it('takes the fees of the account out, and reads a fee written in its own column', () => {
    const custody = row({ type: 'EXPENSE', transactionDate: at('2025-03-14'), instrumentId: 'i-eur', assetSymbol: 'EUR', amountPrimary: '-3' });
    const alone = row({ type: 'EXPENSE', transactionDate: at('2025-03-15'), instrumentId: 'i-eur', assetSymbol: 'EUR', amountPrimary: '0', feeAmount: '2' });
    expect(held([deposit('2025-01-10', '100'), custody, alone])).toEqual({ 'i-eur': 95 });
  });

  it('adds the interest paid on the money', () => {
    const interest = row({ type: 'INCOME', subType: 'INTEREST', transactionDate: at('2025-03-14'), instrumentId: 'i-eur', assetSymbol: 'EUR', amountPrimary: '1.25' });
    expect(held([deposit('2025-01-10', '100'), interest])).toEqual({ 'i-eur': 101.25 });
  });

  it('counts money already moved by the row itself only once', () => {
    const interest = row({ type: 'INCOME', subType: 'INTEREST', transactionDate: at('2025-03-14'), instrumentId: 'i-eur', assetSymbol: 'EUR', amountPrimary: '2', quantity: '2', priceUnit: '1', metadata: { inKind: true } });
    expect(held([deposit('2025-01-10', '100'), interest])).toEqual({ 'i-eur': 102 });
  });

  it('leaves the positions, their cost and the realized gains as they are', () => {
    const rows = [deposit('2025-01-10', '1000'), buy('2025-01-15', '2', '215.5', { feeAmount: '1' }), sell('2025-02-15', '1', '300')];
    const settled = withCashSettlements(rows, context());
    expect(buildLedger(settled).get(`${ACCOUNT}:i-aapl`)?.state).toEqual(buildLedger(rows).get(`${ACCOUNT}:i-aapl`)?.state);
    expect(buildRealizedEvents(settled)).toEqual(buildRealizedEvents(rows));
  });

  it('keeps the money at its face value: a line of 568 euros cost 568', () => {
    const state = buildLedger(withCashSettlements([deposit('2025-01-10', '1000'), buy('2025-01-15', '2', '216'), sell('2025-02-15', '1', '300')], context())).get(`${ACCOUNT}:i-eur`)?.state;
    expect(state?.quantity).toBeCloseTo(868, 6);
    expect(state?.costBasis).toBeCloseTo(868, 6);
  });

  it('marks its rows as worked out: never a tax event, never an operation of the user', () => {
    const rows = [deposit('2025-01-10', '1000'), buy('2025-01-15', '2', '216')];
    const added = withCashSettlements(rows, context()).filter(item => !rows.includes(item));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ type: 'BALANCE_ADJUSTMENT', isSynthetic: true, isFiscal: false, assetSymbol: 'EUR', instrumentId: 'i-eur', quantity: '432', transactionDate: rows[1].transactionDate });
    expect(rows).toHaveLength(2);
  });
});

describe('accounts whose money the journal does not know', () => {
  it('gives the same journal back when nothing was paid in', () => {
    const rows = [buy('2025-01-15', '2', '216'), sell('2025-02-15', '1', '300'), row({ type: 'INCOME', amountPrimary: '5' })];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });

  it('never goes below zero', () => {
    expect(held([deposit('2025-01-10', '100'), buy('2025-01-15', '2', '216')])).toEqual({ 'i-aapl': 2 });
    expect(held([deposit('2025-01-10', '100'), buy('2025-01-15', '2', '216'), deposit('2025-02-01', '50')])).toEqual({ 'i-eur': 50, 'i-aapl': 2 });
  });

  it('starts with the first money paid in: an older sale brings none', () => {
    expect(held([buy('2024-01-15', '2', '200'), sell('2024-06-15', '1', '300'), deposit('2025-01-10', '100')])).toEqual({ 'i-eur': 100, 'i-aapl': 1 });
  });

  it('counts the money paid in before the purchase of the same moment, in any order of the file', () => {
    expect(held([buy('2025-01-10', '2', '200'), deposit('2025-01-10', '1000')])).toEqual({ 'i-eur': 600, 'i-aapl': 2 });
  });

  it('leaves a checking account alone, where every movement is a row', () => {
    const rows = [deposit('2025-01-10', '100', { accountId: 'acc-checking' }), row({ accountId: 'acc-checking', type: 'EXPENSE', instrumentId: 'i-eur', assetSymbol: 'EUR', transactionDate: at('2025-01-11'), amountPrimary: '-5' })];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });

  it('follows each account apart', () => {
    const rows = [deposit('2025-01-10', '1000'), buy('2025-01-15', '1', '300', { accountId: 'acc-exchange' })];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });
});

describe('sources that already move the money themselves', () => {
  it('leaves the operations a bank sync settles', () => {
    const rows = [deposit('2025-01-10', '1000', { batchId: 'woob' }), buy('2025-01-15', '2', '216', { batchId: 'woob' })];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });

  it('settles the operations SnapTrade gives', () => {
    expect(held([deposit('2025-01-10', '1000', { batchId: 'snaptrade' }), buy('2025-01-15', '2', '216', { batchId: 'snaptrade' })])).toEqual({ 'i-eur': 568, 'i-aapl': 2 });
  });

  it('leaves the statement of an exchange, where each trade has its line of money', () => {
    const extra = { accountId: 'acc-exchange' };
    const rows = [
      deposit('2025-01-10', '1000', extra),
      buy('2025-01-15', '0.01', '40000', { ...extra, instrumentId: 'i-btc', assetSymbol: 'BTC' }),
      // The other line of the same trade, written with it
      deposit('2025-01-15', '400', { ...extra, type: 'WITHDRAW', amountPrimary: '-400', rowHash: '' }),
    ];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });

  it('leaves coins paid in coins', () => {
    const extra = { accountId: 'acc-exchange', instrumentId: 'i-btc', assetSymbol: 'BTC' };
    const rows = [
      deposit('2025-01-10', '1000', { accountId: 'acc-exchange' }),
      buy('2025-01-15', '0.01', '40000', { ...extra, metadata: { pair: 'BTCUSDT' } }),
      row({ ...extra, type: 'SWAP', transactionDate: at('2025-01-16'), quantity: '-0.01', amountPrimary: '0', metadata: { swapId: 's' } }),
      row({ ...extra, type: 'INCOME', subType: 'STAKING_REWARD', transactionDate: at('2025-01-17'), quantity: '0.5', amountPrimary: '0.5' }),
      // An older import: a number of coins in the amount, no price
      row({ ...extra, type: 'INCOME', transactionDate: at('2025-01-18'), amountPrimary: '0.5' }),
      row({ ...extra, type: 'BUY', transactionDate: at('2025-01-19'), quantity: '25', amountPrimary: '25' }),
    ];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });
});

describe('balances said by a snapshot or a statement', () => {
  const paid = deposit('2025-01-10', '1000');
  const bought = buy('2025-01-15', '2', '216');
  const adjustment = (day: string, extra: Partial<UnifiedTransaction>): UnifiedTransaction =>
    row({ type: 'BALANCE_ADJUSTMENT', isSynthetic: true, isFiscal: false, sourceMode: 'snapshot', batchId: 'snap', transactionDate: day, instrumentId: 'i-eur', assetSymbol: 'EUR', priceUnit: '1', ...extra });

  it('reads the balance of a snapshot recorded before, not the difference it was reached with', () => {
    // Recorded when the journal said 1000: it took 450 out
    const recorded = adjustment('2025-02-01T09:00:00.000Z', { quantity: '450', amountPrimary: '450', metadata: { fromSnapshot: true, reconciliationType: 'decrease', costDelta: -450, oldQty: '1000', newQty: '550' } });
    expect(held([paid, bought, recorded])).toEqual({ 'i-eur': 550, 'i-aapl': 2 });
    expect(held([paid, bought, recorded, sell('2025-03-01', '1', '300')])).toEqual({ 'i-eur': 850, 'i-aapl': 1 });
  });

  it('reads the first balance of an account the same way, two lines of one snapshot added up', () => {
    const line = (amount: string): UnifiedTransaction => adjustment('2025-02-01T09:00:00.000Z', { type: 'SNAPSHOT_ADJUSTMENT', quantity: amount, amountPrimary: `-${amount}`, metadata: { snapshotImport: true, reconciliationType: 'increase', costDelta: Number(amount) } });
    expect(held([paid, bought, line('300'), line('20')])).toEqual({ 'i-eur': 320, 'i-aapl': 2 });
  });

  it('takes a balance given for a day as the one of its evening', () => {
    const statement = adjustment(at('2025-01-15'), { amountPrimary: '568', quantity: '568', metadata: { balanceStatement: true } });
    expect(held([paid, buy('2025-01-15', '2', '216', { transactionDate: '2025-01-15T10:30:00.000Z' }), statement])).toEqual({ 'i-eur': 568, 'i-aapl': 2 });
  });

  it('goes on from a balance given at a time of the day', () => {
    const statement = adjustment('2025-01-15T09:00:00.000Z', { amountPrimary: '900', quantity: '900', metadata: { balanceStatement: true } });
    expect(held([paid, buy('2025-01-15', '2', '216', { transactionDate: '2025-01-15T10:30:00.000Z' }), statement])).toEqual({ 'i-eur': 468, 'i-aapl': 2 });
  });

  it('never rewrites the adjustments of an asset, nor those of an account it does not follow', () => {
    const shares = adjustment('2025-02-01T09:00:00.000Z', { instrumentId: 'i-aapl', assetSymbol: 'AAPL', quantity: '1', metadata: { reconciliationType: 'increase', costDelta: 200, newQty: '3' } });
    expect(withCashSettlements([paid, bought, shares], context())).toContain(shares);
    const cash = adjustment('2025-02-01T09:00:00.000Z', { quantity: '450', metadata: { reconciliationType: 'decrease', costDelta: -450, newQty: '550' } });
    const rows = [paid, cash];
    expect(withCashSettlements(rows, context())).toBe(rows);
  });
});

describe('operations in another currency', () => {
  const dollars = { originalCurrency: 'USD' };

  it('takes them out of the line of that currency when the account has one', () => {
    const usd = deposit('2025-01-10', '500', { ...dollars, instrumentId: 'i-usd', assetSymbol: 'USD' });
    expect(held([deposit('2025-01-10', '1000'), usd, buy('2025-01-15', '2', '200', dollars)])).toEqual({ 'i-eur': 1000, 'i-usd': 100, 'i-aapl': 2 });
  });

  it('takes them out of the currency of the account, at the rate of the day', () => {
    const rated = buy('2025-01-15', '2', '200', { ...dollars, metadata: { cashRate: { currency: 'EUR', rate: 0.9 } } });
    expect(held([deposit('2025-01-10', '1000'), rated])).toEqual({ 'i-eur': 640, 'i-aapl': 2 });
  });

  it('says which operations wait for the rate of their day, and goes without meanwhile', () => {
    const waiting = buy('2025-01-15', '2', '200', dollars);
    const rows = [deposit('2025-01-10', '1000'), waiting, buy('2025-01-16', '1', '100')];
    expect(unratedMoves(rows, context())).toEqual([{ id: waiting.id, from: 'USD', to: 'EUR', day: '2025-01-15' }]);
    const left = held(rows)['i-eur'];
    expect(left).toBeGreaterThan(300);
    expect(left).toBeLessThan(700);
  });

  it('asks for no rate where the money is not followed', () => {
    expect(unratedMoves([buy('2025-01-15', '2', '200', dollars)], context())).toEqual([]);
  });

  it('moves only the currency that pays when another one is bought', () => {
    const exchange = row({ type: 'BUY', transactionDate: at('2025-01-12'), instrumentId: 'i-usd', assetSymbol: 'USD', quantity: '500', priceUnit: '0.9', amountPrimary: '-450' });
    expect(held([deposit('2025-01-10', '1000'), exchange, buy('2025-01-15', '2', '200', dollars)])).toEqual({ 'i-eur': 550, 'i-usd': 100, 'i-aapl': 2 });
  });
});

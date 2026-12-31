/**
 * Money of a brokerage account, end to end (TGLA-375): what was paid in and the shares it bought are never counted
 * together, whether the operations come from a file, a form, a snapshot or were recorded by an earlier version.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { currencyService } from '../../../../src/services/currencyService';
import { db } from '../../../../src/services/db';
import { portfolioService } from '../../../../src/services/portfolioService';
import { readSettledJournal } from '../../../../src/services/portfolio/settledJournal';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { commitBatch, detectPreset, parseCSVText, parseFile, type FieldMappings } from '../../../../src/services/import/importManager';
import { matchHistoryColumns } from '../../../../src/services/import/columnMatcher';
import { recordManualEntry, type ManualEntryInput } from '../../../../src/services/import/manualEntryService';
import { getEditableOperation, updateOperation } from '../../../../src/services/import/operationEditService';
import { commitSnapshotImport, getExistingPositions, type SnapshotPosition } from '../../../../src/services/import/snapshotService';
import type { Position } from '../../../../src/types';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';
import { readTestData } from '../../../fixtures/testData';

const ACCOUNT = 'acc-1';

const seed = async (type = 'investment'): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('settlement@example.test', 'Settlement-Test-Key-2026!#xx', 'Settlement');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Broker', type: 'broker' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-1', name: 'CTO', type, defaultCurrency: 'EUR', isActive: true } as never]);
};

const importFile = async (name: string): Promise<void> => {
  const csv = readTestData(name);
  const { headers } = parseCSVText(csv);
  const mappings = (detectPreset(headers)?.mappings ?? matchHistoryColumns(headers)) as FieldMappings;
  const parsed = await parseFile(csv, { accountId: ACCOUNT, mode: 'history', customMappings: mappings });
  expect((await commitBatch(parsed.candidates, ACCOUNT, 'history', name, parsed.fileHash, 'u')).success).toBe(true);
};

const record = async (input: Omit<ManualEntryInput, 'accountId'>): Promise<string> => {
  const result = await recordManualEntry({ accountId: ACCOUNT, ...input });
  if (result.success === false) throw new Error(result.error);
  return result.transactionId;
};

const position = (key: string): Position | undefined => db.getPositions().find(item => item.symbol === key || item.isin === key);
const cash = (currency = 'EUR'): number | undefined => position(currency)?.quantity;
const line = (symbol: string, quantity: string, avgPrice: string): SnapshotPosition => ({ assetSymbol: symbol, quantity, avgPrice, displayName: symbol, assetKey: symbol });
const snapshot = (positions: SnapshotPosition[], date: string) => commitSnapshotImport({
  mode: 'replace', positions, accountId: ACCOUNT, userId: 'u', closeMissing: false, rawContent: JSON.stringify([positions, date]), fileName: 'snapshot.csv', totalRows: positions.length, date,
});

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  await seed();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a broker file with the money paid in and the purchases', () => {
  it('shows the money left, the positions and their cost unchanged (Trade Republic)', async () => {
    await importFile('traderepublic_official_2025.csv');

    // 1000 − (2 × 215.50 + 1) − 142.50 + (2.40 − 0.36)
    expect(cash()).toBeCloseTo(427.54, 6);
    expect(position('US0378331005')).toMatchObject({ quantity: 2, avgCost: 216 });
    expect(position('IE00B4L5Y983')).toMatchObject({ quantity: 1.5, avgCost: 95 });
    expect(db.getUnifiedTransactions().map(row => row.type)).toEqual(['DEPOSIT', 'BUY', 'BUY', 'INCOME']);
  });

  it('counts the same money in the total and at the end of the curve', async () => {
    await importFile('traderepublic_official_2025.csv');
    const { totalCost, chartData } = await portfolioService.getDashboardSummary('ALL', 'EUR');
    // What was paid in, plus the dividend: the shares were bought with it
    expect(totalCost).toBeCloseTo(1002.04, 2);
    expect(chartData.at(-1)?.invested).toBeCloseTo(1002.04, 2);
    expect(Math.max(...chartData.map(point => point.invested ?? 0))).toBeLessThan(1003);
  });

  it('shows no money for a file that has purchases only', async () => {
    await importFile('unknown_de_broker_2024.csv');
    expect(db.getPositions().length).toBeGreaterThan(0);
    expect(db.getPositions().filter(item => item.type === 'Cash')).toEqual([]);
  });

  it.each([['kraken_ledgers_2025.csv', 478.64], ['binance_statement_2025.csv', 239.6]])('leaves the money of an exchange statement as it is (%s)', async (name, expected) => {
    await seed('crypto_spot');
    vi.spyOn(currencyService, 'getHistoricalRatesTo').mockResolvedValue((currency: string) => ({ rate: currency === 'USD' ? 0.9 : 1, estimated: false }));
    await importFile(name);
    expect(cash()).toBeCloseTo(expected, 2);
  });
});

describe('operations typed by hand', () => {
  it('follows a purchase that is corrected', async () => {
    await record({ kind: 'deposit', date: '2026-03-02', amount: 1000 });
    const id = await record({ kind: 'buy', date: '2026-03-03', symbol: 'AIR.PA', name: 'Airbus', quantity: 2, price: 150, fees: 2 });
    expect(cash()).toBeCloseTo(698, 6);
    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), quantity: 3 });
    expect(cash()).toBeCloseTo(548, 6);
  });

  it('takes a purchase in dollars out of the euros, at the rate of its day', async () => {
    const rates = vi.fn(async () => (currency: string, day: string) => ({ rate: currency !== 'USD' ? 1 : day < '2026-03-10' ? 0.9 : 0.8, estimated: false }));
    vi.spyOn(currencyService, 'getHistoricalRatesTo').mockImplementation(rates as never);
    await record({ kind: 'deposit', date: '2026-03-02', amount: 1000 });
    const id = await record({ kind: 'buy', date: '2026-03-03', symbol: 'AAPL', name: 'Apple', quantity: 2, price: 200, currency: 'USD' });
    expect(cash()).toBeCloseTo(640, 6);
    expect(position('AAPL')).toMatchObject({ quantity: 2, avgCost: 200, currency: 'USD' });

    // The rate is kept with the operation: it is asked once, and again when the day changes
    const asked = rates.mock.calls.length;
    await portfolioService.recalculatePositions();
    expect(rates.mock.calls.length).toBe(asked);
    await updateOperation(id, { ...(getEditableOperation(id)?.input as ManualEntryInput), date: '2026-03-12' });
    expect(cash()).toBeCloseTo(680, 6);
  });

  it('asks for no rate on an account where no money was paid in', async () => {
    const rates = vi.spyOn(currencyService, 'getHistoricalRatesTo');
    await record({ kind: 'buy', date: '2026-03-03', symbol: 'AAPL', name: 'Apple', quantity: 2, price: 200, currency: 'USD' });
    expect(rates).not.toHaveBeenCalled();
    expect(cash()).toBeUndefined();
  });

  it('does not keep a rate nobody could give, and asks again', async () => {
    const lookup = vi.spyOn(currencyService, 'getHistoricalRatesTo').mockRejectedValue(new Error('offline'));
    await record({ kind: 'deposit', date: '2026-03-02', amount: 1000 });
    const id = await record({ kind: 'buy', date: '2026-03-03', symbol: 'AAPL', name: 'Apple', quantity: 2, price: 200, currency: 'USD' });
    expect(cash()).toBeLessThan(1000);
    expect(db.getUnifiedTransactions().find(row => row.id === id)?.metadata?.cashRate).toBeUndefined();

    lookup.mockResolvedValue(() => ({ rate: 0.9, estimated: false }));
    await portfolioService.recalculatePositions();
    expect(cash()).toBeCloseTo(640, 6);
  });
});

describe('snapshots', () => {
  beforeEach(async () => {
    await record({ kind: 'deposit', date: '2026-03-02', amount: 1000 });
    await record({ kind: 'buy', date: '2026-03-03', symbol: 'AIR.PA', name: 'Airbus', quantity: 2, price: 150 });
  });

  it('compares the file with the money left, not with what was paid in', async () => {
    expect((await getExistingPositions(ACCOUNT)).find(item => item.assetSymbol === 'EUR')).toMatchObject({ quantity: '700', sourceMode: 'history' });
    const result = await snapshot([line('EUR', '700', '1')], '2026-03-05T10:00:00.000Z');
    expect(result.transactionCount).toBe(0);
  });

  it('ends on the balance of the file, and goes on from it', async () => {
    await snapshot([line('EUR', '650', '1')], '2026-03-05T10:00:00.000Z');
    expect(cash()).toBeCloseTo(650, 6);
    await record({ kind: 'sell', date: '2026-03-06', symbol: 'AIR.PA', quantity: 1, price: 200 });
    expect(cash()).toBeCloseTo(850, 6);
    expect((await snapshot([line('EUR', '850', '1')], '2026-03-07T10:00:00.000Z')).transactionCount).toBe(0);
  });
});

describe('data recorded by an earlier version', () => {
  /** Positions as an earlier version left them: the money paid in, whole, and no version on them. */
  const asBefore = (): void => {
    db.savePositions(db.getPositions().map(({ ledgerVersion: _version, ...item }) => (item.symbol === 'EUR' ? { ...item, quantity: 1000, marketValue: 1000 } : item)));
  };

  it('is put right the first time the positions are read, once', async () => {
    await importFile('traderepublic_official_2025.csv');
    asBefore();
    expect(cash()).toBe(1000);

    const positions = await portfolioService.getPositions();
    expect(positions.find(item => item.symbol === 'EUR')?.quantity).toBeCloseTo(427.54, 6);
    expect(cash()).toBeCloseTo(427.54, 6);

    const recalculate = vi.spyOn(portfolioService, 'recalculatePositions');
    await portfolioService.getPositions();
    expect(recalculate).not.toHaveBeenCalled();
  });

  it('follows a snapshot that had corrected the money by hand', async () => {
    await importFile('traderepublic_official_2025.csv');
    const euros = db.getUnifiedTransactions()[0];
    // Written when the journal said 1000: the user gave the real balance
    const correction: UnifiedTransaction = {
      ...euros, id: 'utx-adj', batchId: 'batch-snap', rowHash: 'adj', sourceOrigin: 'SYNTHETIC', isSynthetic: true, isFiscal: false, sourceMode: 'snapshot', type: 'BALANCE_ADJUSTMENT',
      transactionDate: '2025-04-01T09:00:00.000Z', quantity: '572.46', amountPrimary: '572.46', priceUnit: '1',
      metadata: { fromSnapshot: true, reconciliationType: 'decrease', costDelta: -572.46, oldQty: '1000', newQty: '427.54' },
    };
    db.saveUnifiedTransactions([...db.getUnifiedTransactions(), correction]);
    asBefore();
    expect((await portfolioService.getPositions()).find(item => item.symbol === 'EUR')?.quantity).toBeCloseTo(427.54, 6);
  });

  it('leaves alone positions that no journal explains', async () => {
    const typed = { id: 'p1', instrument: 'Cash', symbol: 'EUR', quantity: 15000, avgCost: 1, lastPrice: 1, marketValue: 15000, unrealizedPL: 0, unrealizedPLPercent: 0, currency: 'EUR', type: 'Cash' } as Position;
    db.savePositions([typed]);
    expect((await portfolioService.getPositions()).map(item => item.quantity)).toEqual([15000]);
  });
});

describe('an account that was overdrawn', () => {
  it.each([['paid back since', 500, 200], ['still overdrawn', 50, -250]])('ends the curve on the total shown (%s)', async (_, paidBack, balance) => {
    await seed('checking');
    await record({ kind: 'deposit', date: '2026-01-05', amount: 100 });
    await record({ kind: 'withdrawal', date: '2026-02-05', amount: 400 });
    await record({ kind: 'deposit', date: '2026-03-05', amount: paidBack });

    const { totalCost, chartData } = await portfolioService.getDashboardSummary('ALL', 'EUR');
    expect(cash()).toBe(balance);
    expect(totalCost).toBe(balance);
    expect(chartData.at(-1)?.invested).toBe(balance);
  });
});

describe('the journal with the money its operations moved', () => {
  it('is worked out once, in the order of the operations, until a record it reads changes', async () => {
    await record({ kind: 'buy', date: '2026-03-03', symbol: 'AIR.PA', name: 'Airbus', quantity: 2, price: 150 });
    await record({ kind: 'deposit', date: '2026-03-02', amount: 1000 });

    const settled = readSettledJournal();
    expect(settled.map(row => row.type)).toEqual(['DEPOSIT', 'BUY', 'BALANCE_ADJUSTMENT']);
    db.saveAlerts([]);
    expect(readSettledJournal()).toBe(settled);

    // A current account has no line an operation pays from
    db.saveAccounts(db.getAccounts().map(account => ({ ...account, type: 'checking' })));
    expect(readSettledJournal().map(row => row.type)).toEqual(['DEPOSIT', 'BUY']);
  });
});

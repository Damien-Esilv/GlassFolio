/**
 * Trades of crypto exchanges (Epic E55 — TGLA-360). A trade paid in euros is a purchase or a sale. A trade paid in
 * another coin (BTCUSDT, ETHBTC) is an exchange: the line of the file writes the coin given, the coin received and the
 * coins spent on the fee, imported or skipped together.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import { currencyService } from '../../../../src/services/currencyService';
import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import { parseFile, commitBatch, detectPreset, parseCSVText } from '../../../../src/services/import/importManager';
import type { FieldMappings, ParseResult, StagedTransaction } from '../../../../src/services/import/importManager';
import { matchHistoryColumns } from '../../../../src/services/import/columnMatcher';
import type { Position } from '../../../../src/types';
import type { UnifiedTransaction } from '../../../../src/types/types.backend';
import { readTestData } from '../../../fixtures/testData';

const ACCOUNT = 'acc-1';
/** Dollars to euros on every day of these tests */
const USD_EUR = 0.9;

const seed = async (): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('coins@example.test', 'Coins-Test-Key-2026!#xx', 'Coins');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Binance', type: 'exchange' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-1', name: 'Spot', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.spyOn(currencyService, 'getHistoricalRatesTo').mockResolvedValue((currency: string) => ({ rate: currency === 'USD' ? USD_EUR : 1, estimated: false }));
};

const parse = (csv: string): Promise<ParseResult> => {
  const { headers } = parseCSVText(csv);
  const mappings = (detectPreset(headers)?.mappings ?? matchHistoryColumns(headers)) as FieldMappings;
  return parseFile(csv, { accountId: ACCOUNT, mode: 'history', customMappings: mappings });
};

const importFile = async (csv: string, choose: (rows: StagedTransaction[]) => StagedTransaction[] = rows => rows): Promise<ParseResult> => {
  const parsed = await parse(csv);
  const result = await commitBatch(choose(parsed.candidates), ACCOUNT, 'history', 'trades.csv', parsed.fileHash, 'u');
  expect(result.error).toBeUndefined();
  return parsed;
};

const SPOT = 'Date(UTC),Pair,Side,Price,Executed,Amount,Fee';
const spot = (...rows: string[]): string => [SPOT, ...rows].join('\n');

const journal = (): UnifiedTransaction[] => db.getUnifiedTransactions();
const rowOf = (symbol: string, type?: string): UnifiedTransaction => {
  const found = journal().filter(tx => tx.assetSymbol === symbol && (!type || tx.type === type));
  expect(found).toHaveLength(1);
  return found[0];
};
const held = (symbol: string): Position | undefined => db.getPositions().find(position => position.symbol === symbol);

describe('trades paid in another coin', () => {
  beforeEach(seed);

  it('writes the coin given and the coin received as one exchange, with what it was worth in dollars', async () => {
    await importFile(spot('2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0BNB'));

    expect(journal()).toHaveLength(2);
    const given = rowOf('USDT');
    const received = rowOf('BTC');
    expect(given).toMatchObject({ type: 'SWAP', quantity: '-4750', amountPrimary: '4750', priceUnit: '1', originalCurrency: 'USD' });
    expect(received).toMatchObject({ type: 'SWAP', quantity: '0.05', amountPrimary: '4750', priceUnit: '95000', originalCurrency: 'USD' });
    expect(received.metadata?.swapId).toBeTruthy();
    expect(given.metadata?.swapId).toBe(received.metadata?.swapId);
    expect(held('BTC')?.quantity).toBe(0.05);
  });

  it('reads a sale for a stablecoin the other way round', async () => {
    await importFile(spot('2025-01-10 12:00:00,ETHUSDT,SELL,"2,900.00",0.2ETH,580.00USDT,0BNB'));

    expect(rowOf('ETH')).toMatchObject({ type: 'SWAP', quantity: '-0.2', amountPrimary: '580' });
    expect(rowOf('USDT')).toMatchObject({ type: 'SWAP', quantity: '580', amountPrimary: '580' });
    expect(held('USDT')?.quantity).toBe(580);
  });

  it('keeps one exchange per trade, two trades at the same second included', async () => {
    await importFile(spot(
      '2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0BNB',
      '2025-01-10 12:00:00,SOLUSDT,BUY,200.00,1SOL,200.00USDT,0BNB',
    ));

    const swapIds = journal().map(tx => tx.metadata?.swapId);
    expect(new Set(swapIds).size).toBe(2);
    expect(rowOf('BTC').metadata?.swapId).not.toBe(rowOf('SOL').metadata?.swapId);
  });

  it('gives no value to an exchange between two coins that follow no currency', async () => {
    await importFile(spot('2025-01-10 12:00:00,ETHBTC,BUY,0.035,2ETH,0.07BTC,0BNB'));

    expect(rowOf('ETH')).toMatchObject({ type: 'SWAP', quantity: '2', amountPrimary: '0' });
    expect(rowOf('ETH').priceUnit).toBeUndefined();
    expect(rowOf('ETH').originalCurrency).toBeUndefined();
    expect(rowOf('BTC')).toMatchObject({ type: 'SWAP', quantity: '-0.07', amountPrimary: '0' });
  });

  it('leaves a trade paid in a currency as a purchase or a sale', async () => {
    await importFile(spot('2025-02-14 09:30:00,ETHEUR,SELL,"2,800.00",0.5ETH,1400.00EUR,1.40EUR'));

    expect(journal()).toHaveLength(1);
    expect(rowOf('ETH')).toMatchObject({ type: 'SELL', quantity: '0.5', amountPrimary: '1400', feeAmount: '1.4', feeAsset: 'EUR' });
    expect(rowOf('ETH').metadata?.swapId).toBeUndefined();
  });

  it('reads a pair that starts with a currency as a trade of the other coin', async () => {
    await importFile(spot(
      '2025-03-01 10:00:00,EURUSDT,SELL,1.08,500EUR,540.00USDT,0BNB',
      '2025-03-02 10:00:00,EURUSDT,BUY,1.08,100EUR,108.00USDT,0BNB',
    ));

    const [bought, sold] = journal();
    // 500 euros sold for 540 USDT: 540 USDT bought
    expect(bought).toMatchObject({ type: 'BUY', assetSymbol: 'USDT', quantity: '540', amountPrimary: '500' });
    expect(parseFloat(bought.priceUnit ?? '')).toBeCloseTo(500 / 540, 10);
    expect(bought.originalCurrency).toBeUndefined();
    // 100 euros bought with 108 USDT: 108 USDT sold
    expect(sold).toMatchObject({ type: 'SELL', assetSymbol: 'USDT', quantity: '108', amountPrimary: '100' });
  });

  it('keeps a trade as it was when nothing says how much of the other coin moved', async () => {
    await importFile('Date(UTC),Pair,Side,Price,Executed,Amount,Fee\n2025-01-10 12:00:00,BTCUSDT,BUY,,0.05BTC,,0BNB', rows => rows.map(row => ({ ...row, status: 'valid' as const })));

    expect(journal()).toHaveLength(1);
    expect(rowOf('BTC')).toMatchObject({ type: 'BUY', quantity: '0.05' });
  });
});

describe('fees paid in coins', () => {
  beforeEach(seed);

  it('takes the coins of a fee out of the account, whatever the trade', async () => {
    await importFile(spot(
      '2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0.001BNB',
      '2025-01-11 12:00:00,BTCEUR,BUY,"90,000.00",0.01BTC,900.00EUR,0.002BNB',
    ));

    const fees = journal().filter(tx => tx.assetSymbol === 'BNB');
    expect(fees.map(tx => [tx.type, tx.subType, tx.quantity])).toEqual([['EXPENSE', 'NETWORK_FEE', '0.001'], ['EXPENSE', 'NETWORK_FEE', '0.002']]);
    expect(fees.map(tx => tx.transactionDate)).toEqual(['2025-01-10T12:00:00.000Z', '2025-01-11T12:00:00.000Z']);
    // It is written once: not on the trade as well
    expect(journal().filter(tx => tx.assetSymbol === 'BTC').map(tx => tx.feeAmount)).toEqual([undefined, undefined]);
    // The trade it pays for is named
    const purchase = journal().find(tx => tx.assetSymbol === 'BTC' && tx.type === 'BUY');
    expect(fees[1].metadata?.feeOf).toBe(purchase?.id);
  });

  it('takes a fee paid in the coin bought out of what was bought', async () => {
    await importFile(spot('2025-01-11 12:00:00,BTCEUR,BUY,"90,000.00",0.01BTC,900.00EUR,0.00001BTC'));

    expect(held('BTC')?.quantity).toBeCloseTo(0.00999, 12);
  });

  it('reads the fee and the total of a Bitget export in the coin its header names', async () => {
    await importFile([
      'Time,Symbol,Side,Qty,Price,Fee,Fee_Ccy,Total_USDT',
      '2024-07-05 08:15:32,BTC,Buy,0.012,58500.00,0.702,USDT,702.70',
    ].join('\n'));

    const usdt = journal().filter(tx => tx.assetSymbol === 'USDT');
    // The total of the file includes the fee: the exchange is what the coin was worth, the fee is apart
    expect(usdt.map(tx => [tx.type, tx.quantity])).toEqual([['SWAP', '-702'], ['EXPENSE', '0.702']]);
    expect(rowOf('BTC')).toMatchObject({ type: 'SWAP', quantity: '0.012', amountPrimary: '702' });
  });

  it('counts a fee without a unit in the coin that paid for the trade (Kraken)', async () => {
    await importFile([
      'txid,ordertxid,pair,time,type,ordertype,price,cost,fee,vol,margin,misc,ledgers',
      'TX-1,ORD-1,XBTUSDT,2025-01-20 14:12:00,buy,limit,92000.00,920.00,2.39,0.01000000,0.00,,LDG-001',
    ].join('\n'));

    const usdt = journal().filter(tx => tx.assetSymbol === 'USDT');
    expect(usdt.map(tx => [tx.type, tx.quantity])).toEqual([['SWAP', '-920'], ['EXPENSE', '2.39']]);
  });
});

describe('what an exchange costs', () => {
  beforeEach(seed);

  const boughtDollars = (quantity: number, euros: number): void => {
    db.saveInstruments([{ id: 'ins-usdt', name: 'Tether', type: 'crypto', denominationCurrency: 'EUR', marketIdentifier: { symbol: 'USDT' } } as never]);
    db.saveUnifiedTransactions([{
      id: 'usdt-buy', ownerId: 'u', accountId: ACCOUNT, instrumentId: 'ins-usdt', batchId: 'b0', rowHash: 'h0', sourceOrigin: 'MANUAL',
      isSynthetic: false, isFiscal: true, sourceMode: 'history', transactionDate: '2025-01-01T00:00:00.000Z', type: 'BUY', rawType: 'BUY', rawLabel: '',
      assetSymbol: 'USDT', quantity: String(quantity), amountPrimary: String(euros), priceUnit: String(euros / quantity),
      createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z', version: 1,
    } as UnifiedTransaction]);
  };

  it('carries what the stablecoins had cost into the coin bought with them', async () => {
    boughtDollars(5000, 4400);
    await importFile(spot('2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0BNB'));

    expect((held('BTC')?.avgCost ?? 0) * 0.05).toBeCloseTo(4180, 6);
    expect(held('USDT')?.quantity).toBeCloseTo(250, 9);
    expect(held('USDT')?.avgCost).toBeCloseTo(0.88, 9);
  });

  it('counts stablecoins the account never received at the rate of the day', async () => {
    await importFile(spot('2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0BNB'));

    expect((held('BTC')?.avgCost ?? 0) * 0.05).toBeCloseTo(4750 * USD_EUR, 6);
    // The last price known is in the currency of the position too
    expect(held('BTC')?.lastPrice).toBeCloseTo(95000 * USD_EUR, 6);
  });

  it('imports the file even when no rate can be read', async () => {
    vi.spyOn(currencyService, 'getHistoricalRatesTo').mockRejectedValue(new Error('offline'));
    await importFile(spot('2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0BNB'));

    expect(held('BTC')?.quantity).toBe(0.05);
    expect(held('BTC')?.avgCost).toBeGreaterThan(0);
  });
});

describe('one line of the file, imported or skipped whole', () => {
  beforeEach(seed);

  const twoTrades = spot(
    '2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0.001BNB',
    '2025-02-14 09:30:00,ETHEUR,SELL,"2,800.00",0.5ETH,1400.00EUR,1.40EUR',
  );

  it('shows each line once in the review, with what it also moves, and every asset it uses', async () => {
    const parsed = await parse(twoTrades);

    expect(parsed.stats).toMatchObject({ total: 2, errors: 0 });
    const [exchange, sale] = parsed.candidates;
    expect(exchange.parsed).toMatchObject({ type: 'SWAP', assetSymbol: 'BTC', quantity: '0.05' });
    expect(exchange.also?.map(row => [row.type, row.assetSymbol, row.quantity])).toEqual([['SWAP', 'USDT', '-4750'], ['EXPENSE', 'BNB', '0.001']]);
    expect(sale.also).toBeUndefined();
    expect(parsed.instruments.map(({ instrument }) => instrument.marketIdentifier.symbol).sort()).toEqual(['BNB', 'BTC', 'ETH', 'USDT']);
  });

  it('writes nothing of a line the user skips', async () => {
    await importFile(twoTrades, rows => rows.map((row, index) => (index === 0 ? { ...row, resolution: 'skip' as const } : row)));

    expect(journal().map(tx => tx.assetSymbol)).toEqual(['ETH']);
  });

  it('recognises the file when it is imported again', async () => {
    await importFile(twoTrades);
    const again = await parse(twoTrades);

    expect(again.candidates.map(row => row.status)).toEqual(['duplicate', 'duplicate']);
  });

  it('does not take the second of two identical trades for a duplicate of the coins of the first', async () => {
    const trade = '2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0.001BNB';
    await importFile(spot(trade));
    const again = await parse(spot(trade, trade));

    expect(again.candidates.map(row => row.status === 'duplicate')).toEqual([true, false]);
  });

  it('still recognises a trade an older version wrote as a purchase', async () => {
    const trade = '2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0.001BNB';
    await importFile(spot(trade));
    const written = journal();
    const purchase = written.find(tx => tx.assetSymbol === 'BTC');
    db.saveUnifiedTransactions([{ ...purchase, type: 'BUY' } as UnifiedTransaction]);

    expect((await parse(spot(trade))).candidates[0].status).toBe('duplicate');
  });

  it('warns when more of a coin is given than the account holds, stablecoins apart', async () => {
    const parsed = await parse(spot(
      '2025-01-10 12:00:00,BTCUSDT,BUY,"95,000.00",0.05BTC,4750.00USDT,0BNB',
      '2025-01-11 12:00:00,BTCUSDT,SELL,"95,000.00",0.02BTC,1900.00USDT,0BNB',
      '2025-01-12 12:00:00,ETHUSDT,SELL,"3,000.00",1ETH,3000.00USDT,0BNB',
    ));

    expect(parsed.candidates.map(row => row.errors.some(error => error.code === 'OVERSELL'))).toEqual([false, false, true]);
  });

  it('reads the sample of Binance as three rows of an exchange and one sale', async () => {
    await importFile(readTestData('binance_spot_2025.csv'));

    expect(journal().map(tx => [tx.type, tx.assetSymbol])).toEqual([['SWAP', 'USDT'], ['SWAP', 'BTC'], ['EXPENSE', 'BNB'], ['SELL', 'ETH']]);
  });
});

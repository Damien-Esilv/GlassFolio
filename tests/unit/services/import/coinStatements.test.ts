/**
 * Statements of crypto exchanges (Epic E55 — TGLA-360): one line per coin moved, with its sign. The lines of one
 * operation (the coin given, the coin received, the fee) are read together, moves inside the exchange change nothing,
 * and what the exchange pays in coins is an income that joins the position.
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
import { parseFile, commitBatch, detectPreset, movesBeside, parseCSVText, revalidateStagedRow } from '../../../../src/services/import/importManager';
import type { FieldMappings, ParseResult, StagedTransaction } from '../../../../src/services/import/importManager';
import { computeRowHash } from '../../../../src/services/core/transactionManager';
import type { TransactionType, UnifiedTransaction } from '../../../../src/types/types.backend';
import { readTestData } from '../../../fixtures/testData';

const ACCOUNT = 'acc-1';

const seed = async (): Promise<void> => {
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('statements@example.test', 'Statements-Test-Key-2026!#xx', 'Statements');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Exchange', type: 'exchange' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-1', name: 'Spot', type: 'crypto_spot', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.spyOn(currencyService, 'getHistoricalRatesTo').mockResolvedValue((currency: string) => ({ rate: currency === 'USD' ? 0.9 : 1, estimated: false }));
};

const parse = (csv: string): Promise<ParseResult> =>
  parseFile(csv, { accountId: ACCOUNT, mode: 'history', customMappings: detectPreset(parseCSVText(csv).headers)?.mappings as FieldMappings });

const importFile = async (csv: string): Promise<ParseResult> => {
  const parsed = await parse(csv);
  const result = await commitBatch(parsed.candidates, ACCOUNT, 'history', 'statement.csv', parsed.fileHash, 'u');
  expect(result.error).toBeUndefined();
  return parsed;
};

/** What an operation of the review moves: the line of the file first, then what comes with it */
const moves = (candidate: StagedTransaction): string[] =>
  [candidate.parsed, ...(candidate.also ?? [])].map(row => [row.type, row.subType, row.assetSymbol, row.quantity].filter(Boolean).join(' '));
const quantityOf = (symbol: string): number => db.getPositions().find(position => position.symbol === symbol)?.quantity ?? 0;
const costOf = (symbol: string): number => {
  const position = db.getPositions().find(item => item.symbol === symbol);
  return position ? position.quantity * position.avgCost : 0;
};
const journal = (): UnifiedTransaction[] => db.getUnifiedTransactions();

const BINANCE = 'User_ID,UTC_Time,Account,Operation,Coin,Change,Remark';
const binance = (...rows: string[]): string => [BINANCE, ...rows.map(row => `1,${row},`)].join('\n');

describe('Binance statement', () => {
  beforeEach(seed);

  it('reads the lines of one second as one operation, and each kind of line for what it is', async () => {
    const { candidates, stats } = await parse(readTestData('binance_statement_2025.csv'));

    expect(candidates.map(moves)).toEqual([
      ['DEPOSIT EUR 2000'],
      ['BUY BTC 0.01', 'WITHDRAW EUR 900', 'EXPENSE NETWORK_FEE BTC 0.00001'],
      ['BUY USDT 1000', 'WITHDRAW EUR 960'],
      ['SWAP ETH 0.1', 'SWAP USDT -300', 'EXPENSE NETWORK_FEE BNB 0.00017'],
      ['TRANSFER TRANSFER_OUT USDT 500'],
      ['INCOME INTEREST USDT 0.05'],
      ['TRANSFER TRANSFER_IN USDT 500'],
      ['INCOME STAKING_REWARD BNB 0.01'],
      ['SWAP SOL 1', 'SWAP ETH -0.05'],
      ['SELL BTC 0.004', 'DEPOSIT EUR 399.6'],
      ['WITHDRAW EUR 300'],
      ['WITHDRAW SOL 0.4'],
      ['SWAP DUST_CONVERSION BNB 0.00008', 'SWAP USDT -0.05'],
      ['INCOME AIRDROP SOL 0.1'],
      ['INCOME OTHER BNB 0.002'],
    ]);
    expect(stats).toMatchObject({ total: 15, errors: 0, duplicates: 0 });
  });

  it('gives a purchase and a sale their amount, their price and their fee', async () => {
    const { candidates } = await parse(readTestData('binance_statement_2025.csv'));

    expect(candidates[1].parsed).toMatchObject({ amountPrimary: '900', priceUnit: '90000' });
    expect(candidates[1].parsed.feeAmount).toBeUndefined();
    expect(candidates[9].parsed).toMatchObject({ amountPrimary: '400', priceUnit: '100000', feeAmount: '0.4', feeAsset: 'EUR' });
    // 300 USDT for 0.1 ETH: the exchange is worth its dollars
    expect(candidates[3].parsed).toMatchObject({ amountPrimary: '300', priceUnit: '3000', originalCurrency: 'USD' });
    expect(candidates[3].also?.[0]).toMatchObject({ amountPrimary: '300', priceUnit: '1', originalCurrency: 'USD' });
    expect(candidates.slice(1, 4).flatMap(candidate => candidate.errors)).toEqual([]);
  });

  it('leaves exactly what the exchange holds, and carries the costs', async () => {
    await importFile(readTestData('binance_statement_2025.csv'));

    expect(quantityOf('EUR')).toBeCloseTo(239.6, 8);
    expect(quantityOf('BTC')).toBeCloseTo(0.00599, 10);
    expect(quantityOf('USDT')).toBeCloseTo(700, 8);
    expect(quantityOf('ETH')).toBeCloseTo(0.05, 10);
    expect(quantityOf('SOL')).toBeCloseTo(0.7, 10);
    expect(quantityOf('BNB')).toBeCloseTo(0.01208, 10);
    // 300 of the 1,000 USDT bought for 960 € made 0.1 ETH: 288 €, and half of them then went to SOL
    expect(costOf('ETH')).toBeCloseTo(144, 6);
    expect(journal().every(tx => tx.instrumentId && db.getInstrumentById(tx.instrumentId))).toBe(true);
    expect(db.getInstruments().find(instrument => instrument.marketIdentifier.symbol === 'EUR')?.type).toBe('cash');
  });

  it('recognises the file when it comes back, and the lines an older version stored one by one', async () => {
    const csv = readTestData('binance_statement_2025.csv');
    await importFile(csv);
    expect((await parse(csv)).candidates.every(candidate => candidate.status === 'duplicate')).toBe(true);

    // The older version stored a row per line, with what it took the line for
    const [any] = journal();
    const stored = await Promise.all([
      ['2025-01-10', '0.01', 'BTC', 'BUY'], ['2025-01-10', '-900', 'EUR', 'DEPOSIT'], ['2025-02-03', '0.06', 'ETH', 'BUY'], ['2025-02-03', '0.04', 'ETH', 'BUY'],
      ['2025-02-10', '-500', 'USDT', 'SELL'], ['2025-04-02', '1', 'SOL', 'SWAP'], ['2025-05-05', '-0.004', 'BTC', 'SELL'],
    ].map(async ([day, change, symbol, type], index) => ({ ...any, id: `old-${index}`, rowHash: await computeRowHash(day, change, symbol, type as TransactionType, undefined) })));
    db.saveUnifiedTransactions(stored);
    const again = (await parse(csv)).candidates;
    expect(again.map((candidate, index) => (candidate.status === 'duplicate' ? index : -1)).filter(index => index >= 0)).toEqual([1, 3, 4, 8, 9]);
  });

  it('does not depend on the order of the lines of a second', async () => {
    const lines = ['2025-02-03 14:20:41,Spot,Buy,ETH,0.04', '2025-02-03 14:20:41,Spot,Transaction Related,USDT,-120', '2025-02-03 14:20:41,Spot,Buy,ETH,0.06', '2025-02-03 14:20:41,Spot,Transaction Related,USDT,-180'];
    const [one] = (await parse(binance(...lines))).candidates;
    const [other] = (await parse(binance(...[...lines].reverse()))).candidates;
    expect(moves(one)).toEqual(['SWAP ETH 0.1', 'SWAP USDT -300']);
    expect(other.rowHash).toBe(one.rowHash);
  });

  it('tells apart two trades of the same second that go through the same coin', async () => {
    const { candidates } = await parse(binance(
      '2025-02-01 10:00:00,Spot,Sell,ETH,-1', '2025-02-01 10:00:00,Spot,Transaction Related,USDT,3000', '2025-02-01 10:00:00,Spot,Fee,USDT,-3',
      '2025-02-01 10:00:00,Spot,Buy,BTC,0.02', '2025-02-01 10:00:00,Spot,Transaction Related,USDT,-1900', '2025-02-01 10:00:00,Spot,Fee,BTC,-0.00002',
      '2025-02-01 11:00:00,Spot,Buy,BTC,0.01', '2025-02-01 11:00:00,Spot,Transaction Related,USDT,-950', '2025-02-01 11:00:00,Spot,Sell,BTC,-0.02', '2025-02-01 11:00:00,Spot,Transaction Related,USDT,1910',
    ));
    expect(candidates.map(moves)).toEqual([
      ['SWAP ETH -1', 'SWAP USDT 3000', 'EXPENSE NETWORK_FEE USDT 3'], ['SWAP BTC 0.02', 'SWAP USDT -1900', 'EXPENSE NETWORK_FEE BTC 0.00002'],
      ['SWAP BTC 0.01', 'SWAP USDT -950'], ['SWAP BTC -0.02', 'SWAP USDT 1910'],
    ]);
  });

  it('counts only what was really given when a part of it came back', async () => {
    const { candidates } = await parse(binance(
      '2025-02-01 10:00:00,Spot,Transaction Spend,USDT,-300', '2025-02-01 10:00:00,Spot,Transaction Buy,ETH,0.1', '2025-02-01 10:00:00,Spot,Transaction Related,USDT,0.5',
    ));
    expect(candidates.map(moves)).toEqual([['SWAP ETH 0.1', 'SWAP USDT -299.5']]);
  });

  it('leaves apart the operations it cannot tell from each other', async () => {
    const { candidates } = await parse(binance(
      '2025-02-01 10:00:00,Spot,Transaction Buy,BTC,0.01', '2025-02-01 10:00:00,Spot,Transaction Buy,ETH,0.2', '2025-02-01 10:00:00,Spot,Transaction Spend,EUR,-1500',
    ));
    expect(candidates.map(moves)).toEqual([['BUY BTC 0.01'], ['BUY ETH 0.2'], ['WITHDRAW EUR 1500']]);
    expect(candidates[0].errors.map(error => error.code)).toContain('COST_UNKNOWN');
  });

  it('keeps the direction of an exchange whose other half is not in the file', async () => {
    await importFile(binance('2025-02-01 10:00:00,Spot,Deposit,USDT,500', '2025-02-02 10:00:00,Spot,Transaction Spend,USDT,-200', '2025-02-03 10:00:00,Spot,Binance Convert,SOL,2'));
    expect(journal().map(tx => [tx.type, tx.assetSymbol, tx.quantity])).toEqual([['DEPOSIT', 'USDT', '500'], ['SWAP', 'USDT', '-200'], ['SWAP', 'SOL', '2']]);
    const [, given, received] = journal();
    expect(given.metadata?.swapId).toBeTruthy();
    expect(received.metadata?.swapId).not.toBe(given.metadata?.swapId);
    expect(quantityOf('USDT')).toBe(300);
    expect(quantityOf('SOL')).toBe(2);
  });

  it('counts what futures and a payment card took or gave', async () => {
    await importFile(binance(
      '2025-02-01 10:00:00,Spot,Deposit,USDT,500', '2025-02-02 10:00:00,USD-MFutures,Realized Profit and Loss,USDT,-20', '2025-02-02 10:00:00,USD-MFutures,Fee,USDT,-1',
      '2025-02-03 00:00:00,USD-MFutures,Funding Fee,USDT,0.5', '2025-02-04 10:00:00,Card,Binance Card Spending,USDT,-50',
    ));
    expect(journal().map(tx => [tx.type, tx.subType])).toEqual([['DEPOSIT', undefined], ['EXPENSE', 'OTHER'], ['EXPENSE', 'NETWORK_FEE'], ['INCOME', 'OTHER'], ['SELL', undefined]]);
    expect(quantityOf('USDT')).toBeCloseTo(429.5, 8);
  });

  it('counts borrowed coins while they are there, without taking them for a purchase', async () => {
    const loan = ['2025-02-01 10:00:00,Spot,Deposit,USDT,500', '2025-02-05 10:00:00,Cross Margin,Margin Loan,USDT,1000', '2025-02-05 10:01:00,Cross Margin,Buy,BTC,0.015', '2025-02-05 10:01:00,Cross Margin,Transaction Related,USDT,-1400',
      '2025-02-06 10:01:00,Cross Margin,Sell,BTC,-0.015', '2025-02-06 10:01:00,Cross Margin,Transaction Related,USDT,1500', '2025-02-06 10:02:00,Cross Margin,Margin Repayment,USDT,-1000'];
    await importFile(binance(...loan));
    expect(quantityOf('USDT')).toBeCloseTo(600, 8);
    expect(journal().filter(tx => tx.type === 'BALANCE_ADJUSTMENT').map(tx => tx.isFiscal)).toEqual([false, false]);
  });

  it('knows what is held when it checks a sale: what the exchange paid counts, and what it took', async () => {
    const isOversold = ({ candidates }: ParseResult): boolean[] => candidates.map(row => row.errors.some(error => error.code === 'OVERSELL'));
    expect(isOversold(await parse(binance(
      '2025-02-01 10:00:00,Spot,Deposit,BTC,1', '2025-02-02 10:00:00,Earn,Simple Earn Flexible Interest,BTC,0.1', '2025-02-03 10:00:00,Spot,Withdraw,BTC,-1.1',
    )))).toEqual([false, false, false]);
    expect(isOversold(await parse(binance(
      '2025-02-01 10:00:00,Spot,Deposit,BNB,10', '2025-02-02 10:00:00,USD-MFutures,Realized Profit and Loss,BNB,-6', '2025-02-03 10:00:00,Spot,Withdraw,BNB,-10',
    )))).toEqual([false, false, true]);
  });

  it('lets words of the exchange it does not know be read as before', async () => {
    const { candidates } = await parse(binance('2025-02-01 10:00:00,Spot,Something New,ETH,0.5', '2025-02-01 10:00:00,Spot,Something New,USDT,-900', '2025-02-02 10:00:00,Spot,Simple Earn Flexible Something Subscription,USDT,-100'));
    expect(candidates.map(moves)).toEqual([['BUY ETH 0.5'], ['SELL USDT 900'], ['TRANSFER TRANSFER_OUT USDT 100']]);
    expect(candidates[0].errors.map(error => error.code)).toContain('TYPE_UNRECOGNIZED');
  });
});

describe('Kraken ledgers', () => {
  beforeEach(seed);

  it('is recognised, with the names Kraken gives to coins and currencies', async () => {
    const csv = readTestData('kraken_ledgers_2025.csv');
    expect(detectPreset(parseCSVText(csv).headers)?.presetName).toBe('Kraken-Ledgers');
    const { candidates, stats } = await parse(csv);

    expect(candidates.map(moves)).toEqual([
      ['DEPOSIT EUR 1000'],
      ['BUY BTC 0.0055', 'WITHDRAW EUR 501.25'],
      ['SWAP ETH 0.03', 'SWAP BTC -0.001', 'EXPENSE NETWORK_FEE BTC 0.00001'],
      ['TRANSFER TRANSFER_OUT ETH 0.02'],
      ['TRANSFER TRANSFER_IN ETH 0.02'],
      ['INCOME STAKING_REWARD ETH 0.0001'],
      ['INCOME INTEREST EUR 0.18'],
      ['TRANSFER TRANSFER_OUT BTC 0.002'],
      ['SELL BTC 0.001', 'DEPOSIT EUR 79.8'],
      ['WITHDRAW BTC 0.001', 'EXPENSE NETWORK_FEE BTC 0.00002'],
      ['WITHDRAW EUR 100.09'],
    ]);
    expect(stats.errors).toBe(0);
    expect(candidates[1].parsed).toMatchObject({ amountPrimary: '500', feeAmount: '1.25', feeAsset: 'EUR' });
    expect(candidates[8].parsed).toMatchObject({ amountPrimary: '80', feeAmount: '0.2', feeAsset: 'EUR' });
    expect(candidates[6].parsed.amountPrimary).toBe('0.18');
  });

  it('leaves the balances of the ledger', async () => {
    await importFile(readTestData('kraken_ledgers_2025.csv'));
    expect(quantityOf('EUR')).toBeCloseTo(478.64, 8);
    // 0.00047 left on the spot wallet, and the 0.002 lent
    expect(quantityOf('BTC')).toBeCloseTo(0.00247, 10);
    expect(quantityOf('ETH')).toBeCloseTo(0.0301, 10);
  });
});

describe('a line of the review that moves several assets', () => {
  beforeEach(seed);
  const purchase = binance(
    '2025-02-01 10:00:00,Spot,Transaction Buy,BTC,0.01', '2025-02-01 10:00:00,Spot,Transaction Spend,EUR,-900', '2025-02-01 10:00:00,Spot,Fee,BNB,-0.002',
  );

  it('says what comes with it, with its direction', async () => {
    const { candidates } = await parse(`${purchase}\n1,2025-02-02 10:00:00,Spot,Binance Convert,SOL,1,\n1,2025-02-02 10:00:00,Spot,Binance Convert,BTC,-0.002,\n1,2025-02-03 10:00:00,Spot,Deposit,EUR,50,`);
    expect(candidates.map(movesBeside)).toEqual([
      [{ symbol: 'EUR', change: '-900', isFee: false }, { symbol: 'BNB', change: '-0.002', isFee: true }],
      [{ symbol: 'BTC', change: '-0.002', isFee: false }],
      [],
    ]);
  });

  it('keeps one moment for all of it when its date is corrected', async () => {
    const [candidate] = (await parse(purchase)).candidates;
    const corrected = revalidateStagedRow({ ...candidate, parsed: { ...candidate.parsed, transactionDate: '2025-01-31T09:00:00.000Z' } }, 'history');
    expect(corrected.also?.map(row => row.transactionDate)).toEqual(['2025-01-31T09:00:00.000Z', '2025-01-31T09:00:00.000Z']);
  });
});

describe('Coinbase income', () => {
  beforeEach(seed);

  it('joins the position, whatever Coinbase calls it', async () => {
    const header = 'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes';
    const names = ['Rewards Income', 'Reward Income', 'Learning Reward', 'Staking Income', 'Inflation Reward', 'Interest payout', 'Subscription Rebate'];
    await importFile([header, ...names.map((name, index) => `i${index},2025-03-0${index + 1}T10:00:00Z,${name},ATOM,1,EUR,€5.00,€5.00,€5.00,€0.00,${name}`)].join('\n'));

    expect(journal().map(tx => [tx.rawType, tx.type])).toEqual(names.map(name => [name, 'INCOME']));
    expect(quantityOf('ATOM')).toBe(names.length);
    expect(costOf('ATOM')).toBe(0);
  });
});

describe('Coinbase conversions', () => {
  beforeEach(seed);
  const COINBASE = 'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes';

  it('are exchanges: the coin received is in the notes', async () => {
    const { candidates } = await parse([COINBASE, 'c1,2025-03-01T10:00:00Z,Convert,BTC,-0.001,EUR,€80000.00,€79.20,€80.00,€0.80,Converted 0.001 BTC to 0.0256 ETH'].join('\n'));

    expect(candidates.map(moves)).toEqual([['SWAP BTC -0.001', 'SWAP ETH 0.0256']]);
    // Given for what they fetched, received for what was given
    expect(candidates[0].parsed).toMatchObject({ amountPrimary: '79.2', priceUnit: '79200' });
    expect(candidates[0].parsed.feeAmount).toBeUndefined();
    expect(candidates[0].also?.[0]).toMatchObject({ amountPrimary: '80', priceUnit: '3125' });
  });

  it('read the thousands of the notes, and keep a conversion they do not explain as given', async () => {
    const { candidates } = await parse([
      COINBASE,
      'c1,2025-03-01T10:00:00Z,Convert,BTC,0.1,EUR,€80000.00,€7950.00,€8000.00,€50.00,"Converted 0.1 BTC to 8,250.5 USDC"',
      'c2,2025-03-02T10:00:00Z,Convert,BTC,0.1,EUR,€80000.00,€7950.00,€8000.00,€50.00,',
    ].join('\n'));
    expect(candidates.map(moves)).toEqual([['SWAP BTC -0.1', 'SWAP USDC 8250.5'], ['SWAP BTC -0.1']]);
  });
});

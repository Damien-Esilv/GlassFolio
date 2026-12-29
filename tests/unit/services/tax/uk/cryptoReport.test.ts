/**
 * Cryptoassets in the UK report (TGLA-356), read from a journal that mixes files, entries and blockchains: a row read
 * on-chain carries quantities only, so its value is the market price of the day (HMRC, CRYPTO22100, 22280 and 61620).
 * Every expected figure is worked out by hand, in pounds.
 */
import { describe, expect, it } from 'vitest';
import type { Account, Institute, Instrument, UnifiedTransaction } from '../../../../../src/types/types.backend';
import { computeUkReport } from '../../../../../src/services/tax/jurisdictions/uk/compute';

const STAMP = '2024-01-01T00:00:00Z';
const account = (id: string): Account => ({
    id, ownerId: 'u', instituteId: 'broker', name: id, type: 'crypto_spot', defaultCurrency: 'GBP', isActive: true, wrapperType: 'OTHER', createdAt: STAMP, updatedAt: STAMP,
} as Account);
const instrument = (symbol: string, id = symbol, type: Instrument['type'] = 'crypto'): Instrument => ({
    id, ownerId: 'u', name: symbol, type, marketIdentifier: { symbol }, isMarketReady: true, denominationCurrency: 'GBP', createdAt: STAMP, updatedAt: STAMP,
} as Instrument);
const institutes: Institute[] = [{ id: 'broker', ownerId: 'u', name: 'Broker', type: 'broker', isCustom: true, country: 'GB', createdAt: STAMP, updatedAt: STAMP }];
const accounts = [account('exchange'), account('wallet')];
const instruments = [...['BTC', 'ETH', 'SOL', 'USDC'].map(symbol => instrument(symbol)), instrument('ETH', 'ETH-chain'), instrument('ACME', 'ACME', 'stock'), instrument('NEWCO', 'NEWCO', 'stock')];

let seq = 0;
const row = (symbol: string, type: UnifiedTransaction['type'], date: string, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId: 'exchange', instrumentId: symbol, batchId: 'b', rowHash: '', sourceOrigin: 'FILE', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: `${date}T12:00:00Z`, type, rawType: type, amountPrimary: '0', assetSymbol: symbol, createdAt: STAMP, updatedAt: STAMP, version: 1,
    ...fields,
} as UnifiedTransaction);
const trade = (symbol: string, type: 'BUY' | 'SELL', date: string, quantity: number, price: number): UnifiedTransaction =>
    row(symbol, type, date, { quantity: String(quantity), priceUnit: String(price), amountPrimary: String(quantity * price) });
/** A row read on a blockchain: quantities only */
const chain = (symbol: string, type: UnifiedTransaction['type'], date: string, quantity: number, origin: Record<string, unknown> = {}, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
    row(symbol, type, date, { accountId: 'wallet', sourceOrigin: 'API', quantity: String(quantity), metadata: { chain: 'ethereum', txHash: `0x${seq}`, ...origin }, ...fields });
const fee = (symbol: string, date: string, quantity: number, origin: Record<string, unknown> = {}): UnifiedTransaction =>
    chain(symbol, 'EXPENSE', date, quantity, origin, { subType: 'NETWORK_FEE' });
/** Both sides of an exchange read on-chain */
const swap = (date: string, given: Array<[string, number]>, received: Array<[string, number]>, txHash = `0xswap${seq}`): UnifiedTransaction[] => [
    ...given.map(([symbol, quantity]) => chain(symbol, 'SWAP', date, -quantity, { swapId: txHash, txHash })),
    ...received.map(([symbol, quantity]) => chain(symbol, 'SWAP', date, quantity, { swapId: txHash, txHash })),
];

/** The report of 2025–26, with prices by `SYMBOL day` and what was asked */
const run = (transactions: UnifiedTransaction[], prices: Record<string, number> = {}, taxYear = '2025-26') => {
    const asked = new Set<string>();
    const cryptoPriceAt = (symbol: string, day: string) => { asked.add(`${symbol} ${day}`); return prices[`${symbol} ${day}`]; };
    const report = computeUkReport({ transactions, accounts, institutes, instruments, cryptoPriceAt }, { taxYear, profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });
    const lines = (id: string) => report.sections.find(section => section.id === id)?.lines ?? [];
    return {
        report,
        asked: [...asked].sort(),
        crypto: lines('crypto'),
        income: lines('income'),
        anomaly: (key: string) => report.anomalies.filter(item => item.key === key),
        figure: (id: string, key: string) => report.sections.find(section => section.id === id)?.figures.find(item => item.key === key)?.amount,
        box: (boxId: string) => report.forms.find(form => form.formId === 'SA108')?.boxes.find(item => item.boxId === boxId)?.amount,
    };
};

describe('an exchange of cryptoassets read on-chain', () => {
    it('is worth the coins received, which is also what they cost', () => {
        const { crypto, asked, report } = run([
            trade('BTC', 'BUY', '2025-04-10', 1, 20000), ...swap('2025-06-01', [['BTC', 0.5]], [['ETH', 5]]), trade('ETH', 'SELL', '2025-09-01', 5, 3200),
        ], { 'ETH 2025-06-01': 3000 });
        expect(crypto).toEqual([
            // 5 × £3,000 received for half of the bitcoin bought at £20,000
            expect.objectContaining({ symbol: 'BTC', proceeds: 15000, cost: 10000, result: 5000, confidence: 'determined', missing: [] }),
            expect.objectContaining({ symbol: 'ETH', proceeds: 16000, cost: 15000, result: 1000, confidence: 'determined', missing: [] }),
        ]);
        expect(asked).toEqual(['ETH 2025-06-01']);
        expect(crypto[0].steps).toContainEqual({ key: 'marketValue', params: { quantity: 5, symbol: 'ETH', value: 15000 } });
        expect(report.anomalies).toEqual([]);
        expect(report.missingPrices).toBeUndefined();
    });

    it('is worth its stablecoin side when it has one', () => {
        const { crypto, asked } = run([
            trade('ETH', 'BUY', '2025-04-10', 2, 1000), ...swap('2025-06-01', [['ETH', 1]], [['USDC', 3000]]),
            trade('USDC', 'BUY', '2025-04-10', 4000, 0.75), ...swap('2025-07-01', [['USDC', 1000]], [['SOL', 5]]),
        ], { 'USDC 2025-06-01': 0.8, 'USDC 2025-07-01': 0.8 });
        // 3,000 × £0.80; then the pool of 7,000 USDC for £5,400 gives 1,000 of them, worth £800
        expect(crypto[0]).toMatchObject({ symbol: 'ETH', proceeds: 2400, cost: 1000, result: 1400 });
        expect(crypto[1]).toMatchObject({ symbol: 'USDC', proceeds: 800, cost: 771.43, result: 28.57 });
        expect(asked).toEqual(['USDC 2025-06-01', 'USDC 2025-07-01']);
    });

    it('falls back to the coins given when nobody quotes the coins received', () => {
        const { crypto, report } = run([trade('BTC', 'BUY', '2025-04-10', 1, 20000), ...swap('2025-06-01', [['BTC', 0.5]], [['ETH', 5]])], { 'BTC 2025-06-01': 29000 });
        expect(crypto[0]).toMatchObject({ proceeds: 14500, result: 4500, confidence: 'determined', missing: [] });
        expect(report.missingPrices).toBeUndefined();
    });

    it('without any price stops the report and asks for the price of the coin received', () => {
        const legs = swap('2025-06-01', [['BTC', 0.5]], [['ETH', 5]]);
        const { crypto, anomaly, report } = run([trade('BTC', 'BUY', '2025-04-10', 1, 20000), ...legs]);
        expect(crypto[0]).toMatchObject({ proceeds: 0, confidence: 'insufficient_data', missing: ['swap_value_missing'] });
        expect(anomaly('cryptoPriceMissing')).toEqual([{ key: 'cryptoPriceMissing', severity: 'blocking', transactionIds: [legs[0].id], params: { symbols: 'BTC' } }]);
        expect(report.missingPrices).toEqual([{ symbol: 'ETH', day: '2025-06-01' }]);
    });

    it('takes the value a file gives, and lends it to the side without one', () => {
        const [given, received] = swap('2025-06-01', [['BTC', 0.5]], [['ETH', 5]]);
        const { crypto, asked } = run([
            trade('BTC', 'BUY', '2025-04-10', 1, 20000), given, { ...received, priceUnit: '3000', amountPrimary: '15000' }, trade('ETH', 'SELL', '2025-09-01', 5, 3200),
        ]);
        expect(crypto.map(line => [line.symbol, line.proceeds, line.cost, line.confidence])).toEqual([['BTC', 15000, 10000, 'determined'], ['ETH', 16000, 15000, 'determined']]);
        expect(asked).toEqual([]);
    });

    it('shares the value between the coins of a side at their market prices', () => {
        const { crypto } = run([
            trade('BTC', 'BUY', '2025-04-10', 1, 20000), trade('SOL', 'BUY', '2025-04-10', 100, 50), ...swap('2025-06-01', [['BTC', 0.2], ['SOL', 20]], [['ETH', 3]]),
        ], { 'ETH 2025-06-01': 3000, 'BTC 2025-06-01': 30000, 'SOL 2025-06-01': 100 });
        // £9,000 received for £6,000 of bitcoin and £2,000 of SOL: three quarters, one quarter
        expect(crypto.map(line => [line.symbol, line.proceeds, line.result])).toEqual([['BTC', 6750, 2750], ['SOL', 2250, 1250]]);
    });

    it('whose other coin is not followed is worth the coins given, and leaves a doubt', () => {
        const [given] = swap('2025-06-01', [['BTC', 0.5]], [['ETH', 5]]);
        const { crypto, anomaly } = run([trade('BTC', 'BUY', '2025-04-10', 1, 20000), given], { 'BTC 2025-06-01': 30000 });
        expect(crypto).toEqual([expect.objectContaining({ proceeds: 15000, result: 5000, confidence: 'estimated', missing: ['crypto_history_incomplete'] })]);
        expect(anomaly('cryptoHistoryIncomplete')).toEqual([{ key: 'cryptoHistoryIncomplete', severity: 'warning', transactionIds: [given.id], params: { symbols: 'BTC' } }]);
    });

    it('written without saying which coin was given moves nothing, and says so', () => {
        const legs = [row('BTC', 'SWAP', '2025-05-01', { quantity: '0.5' }), row('ETH', 'SWAP', '2025-05-01', { quantity: '5' })];
        const { crypto, anomaly } = run([trade('BTC', 'BUY', '2025-04-10', 1, 20000), ...legs, trade('BTC', 'SELL', '2025-06-01', 1, 30000)]);
        expect(crypto).toEqual([expect.objectContaining({ symbol: 'BTC', result: 10000, confidence: 'estimated', missing: ['crypto_history_incomplete'] })]);
        expect(anomaly('cryptoHistoryIncomplete')).toEqual([{ key: 'cryptoHistoryIncomplete', severity: 'warning', transactionIds: [legs[0].id], params: { symbols: 'BTC' } }]);
    });
});

describe('network fees paid in coins', () => {
    it('are a disposal at their value, and a cost of the exchange they pay for', () => {
        const { crypto, box } = run([
            trade('ETH', 'BUY', '2025-05-01', 10, 1000), ...swap('2025-06-01', [['ETH', 4]], [['USDC', 12000]], '0xabc'), fee('ETH', '2025-06-01', 0.01, { txHash: '0xabc' }),
        ], { 'USDC 2025-06-01': 0.8, 'ETH 2025-06-01': 2400 });
        // 4.01 ETH: £9,600 for the exchange and £24 for the fee, less the £24 it cost, less 4.01 × £1,000
        expect(crypto).toEqual([expect.objectContaining({ quantity: 4.01, proceeds: 9624, fees: 24, cost: 4010, result: 5590, confidence: 'determined' })]);
        expect(box('13.1')).toBe(1);
    });

    it('are gathered by coin when they pay for no disposal of that coin, gains and losses apart', () => {
        const { crypto, box, figure } = run([
            trade('ETH', 'BUY', '2025-05-01', 1, 1000), fee('ETH', '2025-07-01', 0.01), fee('ETH', '2025-07-10', 0.02), fee('ETH', '2025-08-01', 0.01),
        ], { 'ETH 2025-07-01': 2000, 'ETH 2025-07-10': 3000, 'ETH 2025-08-01': 500 });
        expect(crypto).toEqual([
            // £20 − £10 and £60 − £20
            expect.objectContaining({ symbol: 'ETH', date: '2025-07-10', quantity: 0.03, proceeds: 80, cost: 30, result: 50, count: 2, noteKey: 'ukNetworkFees' }),
            expect.objectContaining({ symbol: 'ETH', date: '2025-08-01', quantity: 0.01, proceeds: 5, cost: 10, result: -5, count: 1, noteKey: 'ukNetworkFees' }),
        ]);
        expect(crypto[0].transactionIds).toHaveLength(2);
        expect(box('13.1')).toBe(3);
        expect(figure('crypto', 'disposals')).toBe(3);
        expect(figure('crypto', 'gains')).toBe(50);
        expect(figure('crypto', 'losses')).toBe(5);
    });

    it('that take part of the coins moved between the user\'s accounts are the only disposal of the move', () => {
        const { crypto, anomaly } = run([
            trade('BTC', 'BUY', '2025-04-10', 1, 20000), row('BTC', 'WITHDRAW', '2025-06-01', { quantity: '1' }), chain('BTC', 'DEPOSIT', '2025-06-01', 0.999, { chain: 'bitcoin' }),
        ], { 'BTC 2025-06-01': 30000 });
        expect(crypto).toEqual([expect.objectContaining({ quantity: 0.001, proceeds: 30, cost: 20, result: 10, count: 1 })]);
        expect(anomaly('ukWithdrawalUnmatched')).toEqual([]);
    });

    it('nobody quotes leave without a gain nor a loss, and it is said', () => {
        const paid = fee('SOL', '2025-07-01', 1);
        const { crypto, anomaly, report } = run([trade('SOL', 'BUY', '2025-04-10', 10, 100), paid, trade('SOL', 'SELL', '2025-09-01', 9, 150)]);
        expect(crypto).toEqual([expect.objectContaining({ quantity: 9, proceeds: 1350, cost: 900, confidence: 'determined' })]);
        expect(anomaly('ukNetworkFeesUnpriced')).toEqual([{ key: 'ukNetworkFeesUnpriced', severity: 'info', transactionIds: [paid.id], params: { symbols: 'SOL' } }]);
        expect(report.missingPrices).toBeUndefined();
    });
});

describe('fees an exchange takes in another coin', () => {
    /** The fee of a line of a file: it names the operation it pays for */
    const feeOf = (paidFor: UnifiedTransaction, quantity: number, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction =>
        row('SOL', 'EXPENSE', paidFor.transactionDate.slice(0, 10), { subType: 'NETWORK_FEE', quantity: String(quantity), metadata: { feeOf: paidFor.id }, ...fields });

    it('are part of what the coins bought cost, and of what selling them cost', () => {
        const bought = trade('ETH', 'BUY', '2025-04-10', 1, 2000);
        const sold = trade('ETH', 'SELL', '2025-09-01', 1, 3000);
        const { crypto, report } = run([trade('SOL', 'BUY', '2025-04-08', 10, 100), bought, feeOf(bought, 0.1), sold, feeOf(sold, 0.2)], { 'SOL 2025-04-10': 120, 'SOL 2025-09-01': 150 });
        // £12 of SOL on the purchase, £30 on the sale
        expect(crypto.find(line => line.symbol === 'ETH')).toMatchObject({ proceeds: 3000, fees: 30, cost: 2012, result: 958, confidence: 'determined' });
        // The SOL spent are disposals of their own: £42 for coins that cost £30
        expect(crypto.filter(line => line.symbol === 'SOL')).toEqual([expect.objectContaining({ proceeds: 42, cost: 30, result: 12, count: 2, noteKey: 'ukNetworkFees' })]);
        expect(report.anomalies).toEqual([]);
    });

    it('count in the cost of coins bought in an earlier year, at the price of that day', () => {
        const bought = trade('ETH', 'BUY', '2023-04-10', 1, 2000);
        const { crypto, asked } = run([trade('SOL', 'BUY', '2023-04-08', 10, 100), bought, feeOf(bought, 0.1), trade('ETH', 'SELL', '2025-09-01', 1, 3000)], { 'SOL 2023-04-10': 120 });
        expect(crypto).toEqual([expect.objectContaining({ symbol: 'ETH', cost: 2012, result: 988 })]);
        expect(asked).toEqual(['SOL 2023-04-10']);
    });

    it('are not asked for when the coins they helped to buy are not sold in the year', () => {
        const bought = trade('ETH', 'BUY', '2023-04-10', 1, 2000);
        expect(run([bought, feeOf(bought, 0.1), trade('BTC', 'BUY', '2025-05-01', 1, 1000), trade('BTC', 'SELL', '2025-09-01', 1, 3000)]).asked).toEqual([]);
    });

    it('take the value the file gives, and are a cost of the coins given in an exchange', () => {
        const given = row('ETH', 'SWAP', '2025-06-01', { quantity: '-1', metadata: { swapId: 'x' }, amountPrimary: '2500', priceUnit: '2500' });
        const received = row('BTC', 'SWAP', '2025-06-01', { quantity: '0.1', metadata: { swapId: 'x' }, amountPrimary: '2500', priceUnit: '25000' });
        const { crypto, asked } = run([
            trade('SOL', 'BUY', '2025-04-08', 10, 100), trade('ETH', 'BUY', '2025-04-10', 1, 2000), given, received, feeOf(given, 0.05, { amountPrimary: '6', priceUnit: '120' }),
        ]);
        expect(crypto.find(line => line.symbol === 'ETH')).toMatchObject({ proceeds: 2500, fees: 6, cost: 2000, result: 494 });
        expect(asked).toEqual([]);
    });
});

describe('fees paid in coins across a change of rates', () => {
    it('are not gathered with those of the other rates', () => {
        const { crypto, report } = run([
            trade('ETH', 'BUY', '2024-05-01', 1, 1000), fee('ETH', '2024-07-01', 0.01), fee('ETH', '2024-12-01', 0.01),
        ], { 'ETH 2024-07-01': 2000, 'ETH 2024-12-01': 3000 }, '2024-25');
        // The rates rose on 30 October 2024
        expect(crypto.map(line => [line.date, line.result, line.count])).toEqual([['2024-07-01', 10, 1], ['2024-12-01', 20, 1]]);
        expect(new Set(crypto.map(line => line.id)).size).toBe(2);
        expect(report.headline.gains).toBe(30);
    });
});

describe('a file without prices', () => {
    it('is completed with the market prices of the days, to be checked', () => {
        const bought = row('ETH', 'BUY', '2025-05-01', { quantity: '2' });
        const sold = row('ETH', 'SELL', '2025-10-01', { quantity: '1' });
        const { crypto, anomaly } = run([bought, sold], { 'ETH 2025-05-01': 1500, 'ETH 2025-10-01': 2500 });
        expect(crypto).toEqual([expect.objectContaining({ proceeds: 2500, cost: 1500, confidence: 'estimated', missing: ['sale_price_assumed', 'acquisition_cost_assumed'] })]);
        expect(anomaly('cryptoCostAssumed')[0].transactionIds).toEqual([bought.id]);
        expect(anomaly('cryptoSalePriceAssumed')).toEqual([{ key: 'cryptoSalePriceAssumed', severity: 'warning', transactionIds: [sold.id], params: { symbols: 'ETH' } }]);
    });

    it('stops the report when nobody quotes a sale, and asks for its price', () => {
        const sold = row('ETH', 'SELL', '2025-10-01', { quantity: '1' });
        const { crypto, anomaly, report } = run([trade('ETH', 'BUY', '2025-05-01', 2, 1500), sold]);
        expect(crypto[0]).toMatchObject({ proceeds: 0, confidence: 'insufficient_data', missing: ['sale_price_missing'] });
        expect(anomaly('cryptoPriceMissing')[0].transactionIds).toEqual([sold.id]);
        expect(report.missingPrices).toEqual([{ symbol: 'ETH', day: '2025-10-01' }]);
    });
});

describe('the difference a balance shows', () => {
    const adjustment = (date: string, quantity: number, direction: 'increase' | 'decrease', fields: Record<string, unknown> = {}) =>
        row('ETH', 'BALANCE_ADJUSTMENT', date, { quantity: String(quantity), isFiscal: false, isSynthetic: true, metadata: { reconciliationType: direction, ...fields } });

    it('costs what the balance says, or what it was worth that day, and leaves a doubt', () => {
        const [known, unknown] = [adjustment('2025-05-01', 1, 'increase', { costDelta: 1000 }), adjustment('2025-05-02', 1, 'increase')];
        const { crypto, anomaly } = run([known, unknown, trade('ETH', 'SELL', '2025-10-01', 2, 2500)], { 'ETH 2025-05-02': 1500 });
        expect(crypto[0]).toMatchObject({ cost: 2500, result: 2500, confidence: 'estimated' });
        expect(anomaly('cryptoHistoryIncomplete')[0].transactionIds).toEqual([known.id, unknown.id]);
        expect(anomaly('cryptoCostAssumed')[0].transactionIds).toEqual([unknown.id]);
    });

    it('takes the coins gone without a word out of the pool, at their average cost', () => {
        const gone = adjustment('2025-06-01', 1, 'decrease');
        const { crypto, anomaly } = run([trade('ETH', 'BUY', '2025-05-01', 4, 1000), gone, trade('ETH', 'SELL', '2025-10-01', 3, 2500)]);
        expect(crypto).toEqual([expect.objectContaining({ cost: 3000, result: 4500, confidence: 'estimated', missing: ['crypto_history_incomplete'] })]);
        expect(anomaly('cryptoHistoryIncomplete')[0].transactionIds).toEqual([gone.id]);
    });
});

describe('coins received', () => {
    it('as rewards are an income at their value, which is also their cost: one line per coin', () => {
        const rewards = ['2025-07-01', '2025-08-01'].map(day => chain('ETH', 'INCOME', day, 0.5, {}, { subType: 'STAKING_REWARD' }));
        const { income, crypto, figure } = run([...rewards, trade('ETH', 'SELL', '2025-10-01', 1, 2500)], { 'ETH 2025-07-01': 2000, 'ETH 2025-08-01': 3000 });
        expect(income).toEqual([expect.objectContaining({ symbol: 'ETH', transactionIds: rewards.map(tx => tx.id), quantity: 1, proceeds: 2500, result: 2500, noteKey: 'ukMiscIncome', confidence: 'determined' })]);
        expect(income[0].steps).toEqual([{ key: 'cryptoRewards', params: { receipts: 2, quantity: 1, symbol: 'ETH' } }]);
        expect(figure('income', 'miscIncome')).toBe(2500);
        expect(crypto[0]).toMatchObject({ proceeds: 2500, cost: 2500, result: 0 });
    });

    it('are tax-free up to the £1,000 trading allowance; the rest is taxed and goes in box 17 of the SA100 (ITTOIA 2005, Part 6A)', () => {
        const rewards = ['2025-07-01', '2025-08-01'].map(day => chain('ETH', 'INCOME', day, 0.5, {}, { subType: 'STAKING_REWARD' }));
        const { figure, report } = run(rewards, { 'ETH 2025-07-01': 2000, 'ETH 2025-08-01': 3000 });
        // £2,500 received, £1,000 tax-free: £1,500 at 20 %
        expect(figure('income', 'miscIncome')).toBe(2500);
        expect(report.summary.figures.find(entry => entry.key === 'ukMiscIncomeTax')?.amount).toBe(300);
        expect(report.summary.steps).toContainEqual({ key: 'ukTradingAllowance', params: { income: 2500, allowance: 1000, taxable: 1500 } });
        expect(report.forms.find(form => form.formId === 'SA100')?.boxes).toEqual([expect.objectContaining({ boxId: '17', amount: 1500, confidence: 'determined' })]);
        expect(report.sections.find(section => section.id === 'income')?.notes).toContainEqual({ key: 'ukTradingAllowance', params: { allowance: 1000 } });
    });

    it('for nothing in an airdrop may not be an income: listed apart, with a note', () => {
        const { income } = run([chain('ETH', 'INCOME', '2025-07-01', 1, {}, { subType: 'AIRDROP' }), chain('ETH', 'INCOME', '2025-07-01', 1, {}, { subType: 'STAKING_REWARD' })], { 'ETH 2025-07-01': 2000 });
        expect(income.map(line => [line.noteKey, line.result])).toEqual([['ukAirdrop', 2000], ['ukMiscIncome', 2000]]);
    });

    it('as a reward nobody quotes ask for its price', () => {
        const reward = chain('SOL', 'INCOME', '2025-07-01', 2, {}, { subType: 'STAKING_REWARD' });
        const { income, anomaly, report } = run([reward]);
        expect(income).toEqual([expect.objectContaining({ result: 0, confidence: 'insufficient_data', missing: ['reward_price_missing'] })]);
        expect(anomaly('cryptoPriceMissing')).toEqual([{ key: 'cryptoPriceMissing', severity: 'blocking', transactionIds: [reward.id], params: { symbols: 'SOL' } }]);
        expect(report.missingPrices).toEqual([{ symbol: 'SOL', day: '2025-07-01' }]);
    });

    it('back from a contract, on top of what was placed, are a reward; the coins placed never left', () => {
        const placed = chain('ETH', 'WITHDRAW', '2025-05-01', 10, { placement: true });
        const { income, crypto, anomaly } = run([
            trade('ETH', 'BUY', '2025-04-10', 10, 1000), placed, chain('ETH', 'DEPOSIT', '2025-08-01', 12, { placement: true }), trade('ETH', 'SELL', '2025-10-01', 6, 2500),
        ], { 'ETH 2025-08-01': 2000 });
        expect(income).toEqual([expect.objectContaining({ quantity: 2, result: 4000 })]);
        // Pool of 12 for £14,000: half of it
        expect(crypto).toEqual([expect.objectContaining({ proceeds: 15000, cost: 7000, result: 8000, confidence: 'determined' })]);
        expect(anomaly('ukPlacementNeutral')).toEqual([{ key: 'ukPlacementNeutral', severity: 'info', transactionIds: [placed.id], params: { symbols: 'ETH' } }]);
    });

    it('from nobody knows where cost what they were worth that day, to be proved', () => {
        const deposit = chain('ETH', 'DEPOSIT', '2025-05-01', 2);
        const { crypto, anomaly } = run([deposit, trade('ETH', 'SELL', '2025-10-01', 1, 2500)], { 'ETH 2025-05-01': 1500 });
        expect(crypto).toEqual([expect.objectContaining({ cost: 1500, result: 1000, confidence: 'estimated', missing: ['acquisition_cost_assumed'] })]);
        expect(anomaly('cryptoCostAssumed')).toEqual([{ key: 'cryptoCostAssumed', severity: 'warning', transactionIds: [deposit.id], params: { symbols: 'ETH' } }]);
    });

    it('from nobody knows where, with no price that day, stop the report: one entry for every coin concerned', () => {
        const deposits = [chain('ETH', 'DEPOSIT', '2025-05-01', 2), chain('SOL', 'DEPOSIT', '2025-05-02', 5)];
        const { crypto, anomaly, report } = run([...deposits, trade('ETH', 'SELL', '2025-10-01', 1, 2500), trade('ETH', 'SELL', '2025-11-01', 1, 2500), trade('SOL', 'SELL', '2025-10-01', 1, 100)]);
        expect(crypto.map(line => line.confidence)).toEqual(['insufficient_data', 'insufficient_data', 'insufficient_data']);
        expect(anomaly('cryptoCostUnknown')).toEqual([{ key: 'cryptoCostUnknown', severity: 'blocking', transactionIds: deposits.map(tx => tx.id), params: { symbols: 'ETH, SOL' } }]);
        expect(report.missingPrices).toEqual([{ symbol: 'ETH', day: '2025-05-01' }, { symbol: 'SOL', day: '2025-05-02' }]);
    });

    it('when an account closes had been counted as fees: they come back at no cost and no doubt', () => {
        const { crypto } = run([trade('SOL', 'BUY', '2025-04-10', 9, 100), chain('SOL', 'DEPOSIT', '2025-05-01', 1, { feeRefund: true }), trade('SOL', 'SELL', '2025-10-01', 5, 150)]);
        expect(crypto).toEqual([expect.objectContaining({ cost: 450, confidence: 'determined', missing: [] })]);
    });
});

describe('what the report asks for', () => {
    it('only the prices of the coins the year disposes of, up to the last acquisition a disposal can be matched with', () => {
        const { asked } = run([
            chain('SOL', 'DEPOSIT', '2025-05-01', 5), chain('ETH', 'DEPOSIT', '2025-05-01', 5), trade('ETH', 'SELL', '2025-06-01', 1, 2500),
            chain('ETH', 'DEPOSIT', '2025-06-20', 1), chain('ETH', 'DEPOSIT', '2025-08-01', 1),
        ]);
        expect(asked).toEqual(['ETH 2025-05-01', 'ETH 2025-06-20']);
    });

    it('nothing about the disposals of other years, whose gain is not in this report', () => {
        const { asked, crypto } = run([
            trade('BTC', 'BUY', '2023-01-10', 1, 10000), ...swap('2024-01-10', [['BTC', 0.5]], [['ETH', 5]]), fee('BTC', '2024-02-10', 0.1), trade('BTC', 'SELL', '2025-06-01', 0.4, 30000),
        ]);
        expect(asked).toEqual([]);
        expect(crypto).toEqual([expect.objectContaining({ cost: 4000, result: 8000, confidence: 'determined' })]);
    });

    it('forgets the doubts of a coin sold whole: what is bought next starts from nothing', () => {
        const { crypto, report } = run([
            chain('ETH', 'DEPOSIT', '2024-01-10', 2), trade('ETH', 'SELL', '2024-06-01', 2, 2000), trade('ETH', 'BUY', '2025-05-01', 1, 1500), trade('ETH', 'SELL', '2025-10-01', 1, 2500),
        ]);
        expect(crypto).toEqual([expect.objectContaining({ cost: 1500, confidence: 'determined', missing: [] })]);
        expect(report.anomalies).toEqual([]);
    });
});

describe('one pool per coin', () => {
    it('gathers the same coin whatever the entry of the portfolio it was recorded under', () => {
        const { crypto } = run([
            trade('ETH', 'BUY', '2025-04-10', 1, 1000), { ...trade('ETH', 'BUY', '2025-04-20', 1, 3000), instrumentId: 'ETH-chain', accountId: 'wallet' }, trade('ETH', 'SELL', '2025-10-01', 1, 2500),
        ]);
        expect(crypto).toEqual([expect.objectContaining({ cost: 2000, result: 500 })]);
    });

    it('keeps eight decimals of a quantity in the calculation shown', () => {
        const { crypto } = run([trade('BTC', 'BUY', '2025-04-10', 0.01, 20000), trade('BTC', 'SELL', '2025-10-01', 0.005, 30000)]);
        expect(crypto[0].steps[0]).toEqual({ key: 'matchSection104', params: { quantity: 0.005, cost: 100 } });
    });
});

describe('shares', () => {
    it('whose cost is not known are named once, with the deposits to complete', () => {
        const deposit = row('ACME', 'DEPOSIT', '2025-05-01', { quantity: '10' });
        const { report, anomaly } = run([deposit, trade('ACME', 'SELL', '2025-10-01', 4, 25), trade('ACME', 'SELL', '2025-11-01', 4, 25)]);
        expect(report.sections.find(section => section.id === 'securities')!.lines.map(line => line.confidence)).toEqual(['insufficient_data', 'insufficient_data']);
        expect(anomaly('acquisitionCostUnknown')).toEqual([{ key: 'acquisitionCostUnknown', severity: 'blocking', transactionIds: [deposit.id], params: { symbols: 'ACME' } }]);
    });

    it('stay where they are when a fee is charged on them', () => {
        const custody = row('ACME', 'EXPENSE', '2025-06-01', { amountPrimary: '-5' });
        const { report } = run([trade('ACME', 'BUY', '2025-05-01', 10, 20), custody, trade('ACME', 'SELL', '2025-10-01', 10, 25)]);
        expect(report.sections.find(section => section.id === 'securities')!.lines).toEqual([expect.objectContaining({ cost: 200, result: 50, confidence: 'determined' })]);
        expect(report.anomalies).toEqual([]);
    });

    it('exchanged for others take the value written on either side; without one, the report says so', () => {
        const legs = (value: string) => [
            row('ACME', 'SWAP', '2025-06-01', { quantity: '-10', metadata: { swapId: 'merger' } }), row('NEWCO', 'SWAP', '2025-06-01', { quantity: '5', amountPrimary: value, metadata: { swapId: 'merger' } }),
        ];
        const valued = run([trade('ACME', 'BUY', '2025-05-01', 10, 20), ...legs('300')]);
        expect(valued.report.sections.find(section => section.id === 'securities')!.lines).toEqual([expect.objectContaining({ symbol: 'ACME', proceeds: 300, cost: 200, result: 100, confidence: 'determined' })]);
        const exchange = legs('0');
        const { report, anomaly } = run([trade('ACME', 'BUY', '2025-05-01', 10, 20), ...exchange]);
        expect(report.sections.find(section => section.id === 'securities')!.lines).toEqual([expect.objectContaining({ confidence: 'insufficient_data', missing: ['swap_value_missing'] })]);
        expect(anomaly('acquisitionCostUnknown')[0].transactionIds).toEqual([exchange[0].id]);
        expect(report.missingPrices).toBeUndefined();
    });
});

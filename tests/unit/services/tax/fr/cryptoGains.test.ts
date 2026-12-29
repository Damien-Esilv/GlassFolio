/**
 * French tax on digital assets (CGI, art. 150 VH bis) replayed on a journal that mixes files, entries and blockchains
 * (TGLA-355). Gain of a cession = price − total acquisition price × price ÷ value of the whole portfolio. Every
 * expected figure is worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import type { Instrument, UnifiedTransaction } from '../../../../../src/types/types.backend';
import type { EnrichedTransaction } from '../../../../../src/services/tax/engine/transactions';
import { frCryptoGains, frCryptoRewards } from '../../../../../src/services/tax/jurisdictions/fr/cryptoGains';

let seq = 0;
const coin = (symbol: string, type: UnifiedTransaction['type'], date: string, fields: Partial<EnrichedTransaction> = {}): EnrichedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId: 'exchange', instrumentId: `inst-${symbol}`, batchId: 'b', rowHash: '', sourceOrigin: 'FILE', isSynthetic: false,
    isFiscal: true, sourceMode: 'history', transactionDate: `${date}T12:00:00Z`, type, rawType: type, rawLabel: '', amountPrimary: '0', assetSymbol: symbol,
    createdAt: '', updatedAt: '', version: 1, fxStatus: 'eur',
    instrument: { id: `inst-${symbol}`, name: symbol, type: 'crypto', marketIdentifier: { symbol } } as Instrument,
    ...fields,
} as EnrichedTransaction);
const trade = (symbol: string, type: 'BUY' | 'SELL', date: string, quantity: number, price: number, fields: Partial<EnrichedTransaction> = {}): EnrichedTransaction =>
    coin(symbol, type, date, { quantity: String(quantity), priceUnit: String(price), amountPrimary: String(quantity * price), ...fields });
/** A row read on a blockchain: quantities only */
const chain = (symbol: string, type: UnifiedTransaction['type'], date: string, quantity: number, origin: Record<string, unknown> = {}, fields: Partial<EnrichedTransaction> = {}): EnrichedTransaction =>
    coin(symbol, type, date, { accountId: 'wallet', sourceOrigin: 'API', quantity: String(quantity), metadata: { chain: 'ethereum', txHash: `0x${seq}`, ...origin }, ...fields });

/** Prices by `SYMBOL day`, and what was asked */
const market = (prices: Record<string, number> = {}) => {
    const asked: string[] = [];
    return { asked, priceAt: (symbol: string, day: string) => { asked.push(`${symbol} ${day}`); return prices[`${symbol} ${day}`]; } };
};
const run = (rows: EnrichedTransaction[], prices: Record<string, number> = {}, year = '2025') => {
    const source = market(prices);
    const result = frCryptoGains(rows, year, source.priceAt);
    return { ...result, asked: [...new Set(source.asked)], causes: Object.fromEntries(result.causes) };
};

describe('value of the portfolio', () => {
    it('takes the coin sold at the price of its own sale: alone, it needs no other price', () => {
        const { events: [event], asked } = run([trade('BTC', 'BUY', '2025-01-01', 2, 10000), trade('BTC', 'SELL', '2025-06-01', 1, 30000)]);
        expect(event).toMatchObject({ acquisitionCost: 10000, taxableAmount: 20000, confidence: 'determined' });
        expect(event.missingData).toBeUndefined();
        expect(asked).toEqual([]);
    });

    it('asks for the market price of the other coins held, on the days of the cessions only', () => {
        const { events: [event], asked } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000), trade('ETH', 'BUY', '2025-01-02', 10, 1000), trade('BTC', 'SELL', '2025-06-01', 0.5, 20000),
        ], { 'ETH 2025-06-01': 2000 });
        // 1 × 20,000 + 10 × 2,000 = 40,000: a quarter of the 20,000 paid
        expect(event).toMatchObject({ acquisitionCost: 5000, taxableAmount: 5000, confidence: 'determined' });
        expect(asked).toEqual(['ETH 2025-06-01']);
    });

    it('a price nobody gives falls back to the last one seen, and stays a doubt for the cessions that follow', () => {
        const { events, missingPrices } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000), trade('ETH', 'BUY', '2025-01-02', 10, 1000),
            trade('BTC', 'SELL', '2025-06-01', 0.5, 20000), trade('BTC', 'SELL', '2025-07-01', 0.25, 20000),
        ], { 'ETH 2025-07-01': 1000 });
        expect(events.map(event => event.missingData)).toEqual([['portfolio_valuation_approximated'], ['portfolio_valuation_approximated']]);
        expect(events.map(event => event.confidence)).toEqual(['estimated', 'estimated']);
        expect(missingPrices).toEqual([{ symbol: 'ETH', day: '2025-06-01' }]);
    });

    it('a coin without any price at all makes the value incomplete', () => {
        const { events: [event], missingPrices } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000), chain('ETH', 'INCOME', '2025-01-02', 1, {}, { subType: 'AIRDROP' }), trade('BTC', 'SELL', '2025-06-01', 1, 20000),
        ]);
        expect(event.missingData).toEqual(['portfolio_valuation_incomplete']);
        expect(missingPrices).toEqual([{ symbol: 'ETH', day: '2025-06-01' }]);
    });

    it('computes nothing, and asks for nothing, in a year without a cession or after its last one', () => {
        const rows = [
            trade('BTC', 'BUY', '2025-01-01', 2, 10000), trade('ETH', 'BUY', '2025-01-02', 10, 1000), trade('BTC', 'SELL', '2025-06-01', 1, 20000),
            chain('ETH', 'WITHDRAW', '2025-09-01', 1),
        ];
        expect(run(rows, {}, '2024')).toMatchObject({ events: [], asked: [], missingPrices: [] });
        expect(run(rows).asked).toEqual(['ETH 2025-06-01']);
    });
});

describe('acquisition price already used', () => {
    it('keeps apart what earlier cessions and gifts took from the acquisition price (form 2086, line 221)', () => {
        const { events } = run([
            trade('BTC', 'BUY', '2024-01-01', 4, 10000), trade('BTC', 'SELL', '2024-06-01', 1, 20000), coin('BTC', 'WITHDRAW', '2024-07-01', { quantity: '1' }),
            trade('BTC', 'SELL', '2025-06-01', 1, 30000), trade('BTC', 'SELL', '2025-07-01', 1, 30000),
        ]);
        expect(events.map(event => event.explanationParams)).toEqual([
            expect.objectContaining({ totalCost: 20000, capitalUsed: 20000 }), expect.objectContaining({ totalCost: 10000, capitalUsed: 30000 }),
        ]);
    });
});

describe('coins read on a blockchain', () => {
    it('an exchange is neutral; a network fee takes coins, never the acquisition price', () => {
        const { events: [event] } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000),
            chain('BTC', 'SWAP', '2025-02-01', -0.5, { swapId: 's' }), chain('ETH', 'SWAP', '2025-02-01', 8, { swapId: 's' }),
            chain('ETH', 'EXPENSE', '2025-02-01', 0.5, {}, { subType: 'NETWORK_FEE' }),
            trade('ETH', 'SELL', '2025-06-01', 4, 3000),
        ], { 'BTC 2025-06-01': 25000 });
        // 7.5 × 3,000 + 0.5 × 25,000 = 35,000; 10,000 × 12,000 ÷ 35,000
        expect(event.acquisitionCost).toBeCloseTo(3428.57, 2);
        expect(event.confidence).toBe('determined');
    });

    it('exchanging every coin held keeps the acquisition price: the portfolio is never empty in between', () => {
        const { events: [event] } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000),
            chain('BTC', 'SWAP', '2025-02-01', -1, { swapId: 's' }), chain('ETH', 'SWAP', '2025-02-01', 8, { swapId: 's' }),
            trade('ETH', 'SELL', '2025-06-01', 4, 3000),
        ]);
        expect(event).toMatchObject({ acquisitionCost: 5000, taxableAmount: 7000, confidence: 'determined' });
    });

    it('moves between the user\'s accounts are neutral, and what the fees took is gone without its cost', () => {
        const { events: [event], causes } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000),
            coin('BTC', 'WITHDRAW', '2025-02-01', { quantity: '1' }), chain('BTC', 'DEPOSIT', '2025-02-01', 0.99),
            trade('BTC', 'SELL', '2025-06-01', 0.99, 20000),
        ]);
        expect(event).toMatchObject({ acquisitionCost: 10000, confidence: 'determined' });
        expect(causes).toEqual({});
    });

    it('coins placed in a contract stay in the portfolio; what comes back on top costs nothing', () => {
        const { events: [event] } = run([
            trade('ETH', 'BUY', '2025-01-01', 10, 1000),
            chain('ETH', 'WITHDRAW', '2025-02-01', 10, { placement: true }), chain('ETH', 'DEPOSIT', '2025-05-01', 12, { placement: true }),
            trade('ETH', 'SELL', '2025-06-01', 6, 2000),
        ]);
        expect(event).toMatchObject({ acquisitionCost: 5000, taxableAmount: 7000, confidence: 'determined' });
    });

    it('rewards and the deposit of a closed account come in at no cost and no doubt', () => {
        const { events: [event] } = run([
            trade('SOL', 'BUY', '2025-01-01', 8, 100),
            chain('SOL', 'INCOME', '2025-02-01', 1, {}, { subType: 'STAKING_REWARD' }), chain('SOL', 'DEPOSIT', '2025-03-01', 1, { feeRefund: true }),
            trade('SOL', 'SELL', '2025-06-01', 5, 200),
        ]);
        expect(event).toMatchObject({ acquisitionCost: 400, confidence: 'determined' });
    });
});

describe('what the journal does not say', () => {
    it('a deposit nobody explains cost what it was worth that day, to be proved', () => {
        const deposit = chain('ETH', 'DEPOSIT', '2025-01-10', 1);
        const { events: [event], causes } = run([deposit, trade('ETH', 'SELL', '2025-06-01', 1, 3500)], { 'ETH 2025-01-10': 3000 });
        expect(event).toMatchObject({ acquisitionCost: 3000, missingData: ['acquisition_cost_assumed'], confidence: 'estimated' });
        expect(causes).toEqual({ acquisition_cost_assumed: [deposit.id] });
    });

    it('without a price that day it cost nothing, and its price is asked for', () => {
        const { events: [event], missingPrices } = run([chain('ETH', 'DEPOSIT', '2025-01-10', 1), trade('ETH', 'SELL', '2025-06-01', 1, 3500)]);
        expect(event).toMatchObject({ acquisitionCost: 0, missingData: ['acquisition_cost_unknown'] });
        expect(missingPrices).toEqual([{ symbol: 'ETH', day: '2025-01-10' }]);
    });

    it.each([
        ['typed by the user', { sourceOrigin: 'MANUAL' as const }, undefined],
        ['corrected by the user', { version: 2 }, undefined],
        ['typed on a row read on-chain', { sourceOrigin: 'API' as const, metadata: { chain: 'ethereum', txHash: '0x' } }, undefined],
        ['read in a file: the price of that day, not a price paid', {}, ['acquisition_cost_assumed']],
    ])('the value of a deposit %s', (_, fields, missing) => {
        const deposit = coin('ETH', 'DEPOSIT', '2025-01-10', { quantity: '1', priceUnit: '2500', amountPrimary: '2500', ...fields });
        const { events: [event], asked } = run([deposit, trade('ETH', 'SELL', '2025-06-01', 1, 3500)], { 'ETH 2025-01-10': 3000 });
        expect(event.acquisitionCost).toBe(2500);
        expect(event.missingData).toEqual(missing);
        expect(asked).toEqual([]);
    });

    it('a purchase or a sale without an amount takes the market price of its day', () => {
        const [buy, sell] = [coin('ETH', 'BUY', '2025-01-10', { quantity: '2' }), coin('ETH', 'SELL', '2025-06-01', { quantity: '1' })];
        const { events: [event], causes } = run([buy, sell], { 'ETH 2025-01-10': 3000, 'ETH 2025-06-01': 4000 });
        expect(event).toMatchObject({ grossAmount: 4000, acquisitionCost: 3000, taxableAmount: 1000, missingData: ['acquisition_cost_assumed', 'sale_price_assumed'] });
        expect(causes).toEqual({ acquisition_cost_assumed: [buy.id], sale_price_assumed: [sell.id] });
    });

    it('a sale nobody can price is not computed', () => {
        const { events: [event], missingPrices } = run([trade('ETH', 'BUY', '2025-01-10', 1, 3000), coin('ETH', 'SELL', '2025-06-01', { quantity: '1' })]);
        expect(event).toMatchObject({ grossAmount: 0, taxableAmount: 0, missingData: ['sale_price_missing'], confidence: 'insufficient_data' });
        expect(missingPrices).toEqual([{ symbol: 'ETH', day: '2025-06-01' }]);
    });

    it('a sale of more than what was held values the portfolio at what was sold at least', () => {
        const { events: [event] } = run([trade('ETH', 'BUY', '2025-01-10', 1, 3000), trade('ETH', 'SELL', '2025-06-01', 2, 4000)]);
        expect(event).toMatchObject({ acquisitionCost: 3000, taxableAmount: 5000, missingData: ['quantity_exceeds_holdings'], confidence: 'estimated' });
    });

    it('coins sent to somebody leave with their share of the acquisition price, at the prices of that day', () => {
        const sent = coin('BTC', 'WITHDRAW', '2025-03-01', { quantity: '1' });
        const prices = { 'BTC 2025-03-01': 2000, 'ETH 2025-03-01': 200, 'ETH 2025-06-01': 200 };
        const { events: [event], causes } = run([
            trade('BTC', 'BUY', '2025-01-01', 2, 1000), trade('ETH', 'BUY', '2025-01-02', 10, 100), sent, trade('BTC', 'SELL', '2025-06-01', 1, 2000),
        ], prices);
        // A third of the portfolio left (2,000 of 6,000): 2,000 of the 3,000 paid remain, half of them go with the sale
        expect(event.acquisitionCost).toBeCloseTo(1000, 6);
        expect(event.missingData).toEqual(['crypto_withdrawal_unmatched']);
        expect(causes).toEqual({ crypto_withdrawal_unmatched: [sent.id] });
    });

    it('a coin held alone needs no price to know what part of it was sent', () => {
        const { events: [event], asked } = run([trade('BTC', 'BUY', '2025-01-01', 4, 1000), coin('BTC', 'WITHDRAW', '2025-03-01', { quantity: '1' }), trade('BTC', 'SELL', '2025-06-01', 3, 2000)]);
        expect(event.acquisitionCost).toBeCloseTo(3000, 6);
        expect(asked).toEqual([]);
    });

    it('counts the differences a statement or a wallet balance recorded, with the cost they carry', () => {
        const more = coin('ETH', 'SNAPSHOT_ADJUSTMENT', '2025-02-01', { isFiscal: false, isSynthetic: true, quantity: '2', amountPrimary: '-4000', metadata: { reconciliationType: 'increase', costDelta: 4000 } });
        const less = coin('ETH', 'BALANCE_ADJUSTMENT', '2025-03-01', { isFiscal: false, isSynthetic: true, quantity: '1', metadata: { reconciliationType: 'decrease', walletBalance: true } });
        const { events: [event], causes } = run([more, less, trade('ETH', 'SELL', '2025-06-01', 1, 3000)]);
        expect(event).toMatchObject({ acquisitionCost: 2000, missingData: ['crypto_history_incomplete'] });
        expect(causes).toEqual({ crypto_history_incomplete: [more.id, less.id] });
    });

    it('says when an amount it uses could not be converted', () => {
        const usd = { fxStatus: 'missing', originalCurrency: 'USD' } as const;
        const buy = trade('BTC', 'BUY', '2025-01-01', 1, 10000, usd);
        const statement = coin('BTC', 'SNAPSHOT_ADJUSTMENT', '2025-02-01', { isFiscal: false, quantity: '1', metadata: { reconciliationType: 'increase', costDelta: 10000 }, ...usd });
        const { causes } = run([buy, statement, trade('BTC', 'SELL', '2025-06-01', 1, 20000)]);
        expect(causes.fx_rate_missing).toEqual([buy.id, statement.id]);
    });

    it('never takes a number of coins for an amount of money', () => {
        // Statements with a single column: the amount is the quantity, no price is given
        const buy = coin('ETH', 'BUY', '2025-01-10', { amountPrimary: '2' });
        const { events: [event] } = run([buy, trade('ETH', 'SELL', '2025-06-01', 1, 4000)], { 'ETH 2025-01-10': 3000 });
        expect(event).toMatchObject({ acquisitionCost: 3000, missingData: ['acquisition_cost_assumed'] });
    });

    it('an exchange written without its direction moves nothing, and says so', () => {
        const legs = [coin('BTC', 'SWAP', '2025-02-01', { quantity: '0.5' }), coin('ETH', 'SWAP', '2025-02-01', { quantity: '8' })];
        const { events: [event], causes } = run([trade('BTC', 'BUY', '2025-01-01', 1, 10000), ...legs, trade('BTC', 'SELL', '2025-06-01', 0.5, 20000)]);
        expect(event).toMatchObject({ acquisitionCost: 5000, missingData: ['crypto_history_incomplete'] });
        expect(causes).toEqual({ crypto_history_incomplete: legs.map(leg => leg.id) });
    });

    it('an exchange with a coin the app does not follow leaves the portfolio incomplete', () => {
        const given = chain('ETH', 'SWAP', '2025-02-01', -1, { swapId: 's' });
        const { events: [event], causes } = run([trade('ETH', 'BUY', '2025-01-01', 2, 1000), given, trade('ETH', 'SELL', '2025-06-01', 1, 3000)]);
        expect(event).toMatchObject({ acquisitionCost: 2000, missingData: ['crypto_history_incomplete'] });
        expect(causes).toEqual({ crypto_history_incomplete: [given.id] });
    });

    it('forgets the doubts of a portfolio sold whole: what follows starts from nothing', () => {
        const { events, causes, missingPrices } = run([
            chain('ETH', 'DEPOSIT', '2023-01-10', 1), trade('ETH', 'SELL', '2023-06-01', 1, 2000),
            trade('BTC', 'BUY', '2025-01-01', 1, 10000), trade('BTC', 'SELL', '2025-06-01', 1, 20000), coin('SOL', 'DEPOSIT', '2025-07-01', { quantity: '1' }),
        ]);
        expect(events).toEqual([expect.objectContaining({ acquisitionCost: 10000, confidence: 'determined' })]);
        expect(causes).toEqual({});
        expect(missingPrices).toEqual([]);
    });

    it('points to the coins of the year that left without a word, cession or not: paying with them is a sale', () => {
        const rows = [
            trade('BTC', 'BUY', '2024-01-01', 3, 10000), coin('BTC', 'WITHDRAW', '2024-06-01', { quantity: '1' }), coin('BTC', 'WITHDRAW', '2025-02-01', { quantity: '1' }),
            coin('BTC', 'BALANCE_ADJUSTMENT', '2025-03-01', { isFiscal: false, quantity: '0.5', metadata: { reconciliationType: 'decrease' } }),
            coin('BTC', 'BALANCE_ADJUSTMENT', '2025-04-01', { isFiscal: false, quantity: '0.1', metadata: { reconciliationType: 'increase' } }),
        ];
        expect(run(rows)).toMatchObject({ events: [], asked: [], causes: { crypto_withdrawal_unmatched: [rows[2].id], crypto_history_incomplete: [rows[3].id] } });
    });

    it('never forgets coins sent away: they may still be the user\'s, and count in the portfolio', () => {
        const { events: [event] } = run([
            trade('BTC', 'BUY', '2025-01-01', 1, 10000), coin('BTC', 'WITHDRAW', '2025-02-01', { quantity: '1' }),
            trade('BTC', 'BUY', '2025-03-01', 1, 15000), trade('BTC', 'SELL', '2025-06-01', 1, 20000),
        ]);
        expect(event).toMatchObject({ acquisitionCost: 15000, missingData: ['crypto_withdrawal_unmatched'] });
    });
});

describe('an exchange of more coins than the journal holds', () => {
    const dollars = (quantity: number, fields: Partial<EnrichedTransaction> = {}): EnrichedTransaction =>
        coin('USDT', 'SWAP', '2025-02-01', { quantity: String(quantity), metadata: { swapId: 's' }, ...fields });
    const bitcoins = coin('BTC', 'SWAP', '2025-02-01', { quantity: '0.05', metadata: { swapId: 's' }, amountPrimary: '4275', priceUnit: '85500' });

    it('counts those nobody saw arrive at their value that day, and says so', () => {
        const given = dollars(-4750, { amountPrimary: '4275', priceUnit: '0.9' });
        const { events: [event], causes, asked } = run([given, bitcoins, trade('BTC', 'SELL', '2025-06-01', 0.05, 100000)]);
        // 5,000 for bitcoins paid with 4,750 USDT worth 4,275
        expect(event).toMatchObject({ grossAmount: 5000, acquisitionCost: 4275, taxableAmount: 725, confidence: 'estimated', missingData: ['exchange_exceeds_holdings'] });
        expect(causes).toEqual({ exchange_exceeds_holdings: [given.id] });
        expect(asked).toEqual([]);
    });

    it('only counts the part that is missing', () => {
        const { events: [event] } = run([
            trade('USDT', 'BUY', '2025-01-01', 1000, 0.8), dollars(-4750, { amountPrimary: '4275', priceUnit: '0.9' }), bitcoins, trade('BTC', 'SELL', '2025-06-01', 0.05, 100000),
        ]);
        // 800 paid for the first 1,000, then 3,750 × 0.9
        expect(event).toMatchObject({ acquisitionCost: 4175, missingData: ['exchange_exceeds_holdings'] });
    });

    it('takes the market price when the exchange has no value, and asks for it when nobody gives one', () => {
        const rows = [chain('ETH', 'SWAP', '2025-02-01', -2, { swapId: 's' }), chain('BTC', 'SWAP', '2025-02-01', 0.05, { swapId: 's' }), trade('BTC', 'SELL', '2025-06-01', 0.05, 100000)];
        expect(run(rows, { 'ETH 2025-02-01': 2000 }).events[0]).toMatchObject({ acquisitionCost: 4000, missingData: ['exchange_exceeds_holdings'] });
        const unknown = run(rows);
        expect(unknown.events[0]).toMatchObject({ acquisitionCost: 0, missingData: ['acquisition_cost_unknown', 'exchange_exceeds_holdings'] });
        expect(unknown.missingPrices).toEqual([{ symbol: 'ETH', day: '2025-02-01' }]);
    });
});

describe('fees an exchange takes in another coin', () => {
    const feeOf = (paidFor: EnrichedTransaction, quantity: number, fields: Partial<EnrichedTransaction> = {}): EnrichedTransaction =>
        coin('BNB', 'EXPENSE', paidFor.transactionDate.slice(0, 10), { subType: 'NETWORK_FEE', quantity: String(quantity), metadata: { feeOf: paidFor.id }, ...fields });

    it('reduce the price of the sale they pay for, at the price of the day', () => {
        const sold = trade('BTC', 'SELL', '2025-06-01', 0.5, 20000);
        const { events: [event] } = run([trade('BTC', 'BUY', '2025-01-01', 1, 10000), trade('BNB', 'BUY', '2025-01-02', 1, 500), sold, feeOf(sold, 0.01)], { 'BNB 2025-06-01': 600 });
        // 10,500 paid; 10,000 of the 20,600 the portfolio is worth
        expect(event.acquisitionCost).toBeCloseTo(5097.09, 2);
        expect(event).toMatchObject({ fees: 6, confidence: 'determined' });
        expect(event.taxableAmount).toBeCloseTo(10000 - 5097.087 - 6, 2);
    });

    it('take the value the file gives; without any price they reduce nothing, and nobody is asked for it', () => {
        const sold = trade('BTC', 'SELL', '2025-06-01', 1, 20000);
        const bought = trade('BTC', 'BUY', '2025-01-01', 1, 10000);
        expect(run([bought, sold, feeOf(sold, 0.01, { amountPrimary: '6', priceUnit: '600' })])).toMatchObject({ events: [{ fees: 6, taxableAmount: 9994 }], asked: [] });
        expect(run([bought, sold, feeOf(sold, 0.01)])).toMatchObject({ events: [{ fees: 0, taxableAmount: 10000, confidence: 'determined' }], missingPrices: [] });
    });

    it('add nothing to the acquisition price of what they helped to buy: nothing was paid in money', () => {
        const bought = trade('BTC', 'BUY', '2025-01-01', 1, 10000);
        const { events: [event] } = run([bought, feeOf(bought, 0.01, { amountPrimary: '6', priceUnit: '600' }), trade('BTC', 'SELL', '2025-06-01', 1, 20000)]);
        expect(event).toMatchObject({ acquisitionCost: 10000, fees: 0, taxableAmount: 10000 });
    });
});

describe('very large quantities', () => {
    it('do not turn the rounding of the machine into coins sold without being held', () => {
        // 100,000,000.1 + 200,000,000.2 is 300,000,000.29999995 once added up
        const { events } = run([
            trade('PEPE', 'BUY', '2025-01-10', 100000000.1, 0.00001), trade('PEPE', 'BUY', '2025-02-10', 200000000.2, 0.00001),
            trade('PEPE', 'SELL', '2025-06-10', 300000000.3, 0.00002),
        ]);
        expect(events).toEqual([expect.objectContaining({ confidence: 'determined', missingData: undefined })]);
    });

    it('leave nothing behind once sold whole: the next purchase starts from zero', () => {
        const { events } = run([
            trade('PEPE', 'BUY', '2025-01-10', 100000000.1, 0.00001), trade('PEPE', 'BUY', '2025-02-10', 200000000.2, 0.00001),
            chain('PEPE', 'DEPOSIT', '2025-03-01', 100000000.3),
            trade('PEPE', 'SELL', '2025-06-10', 400000000.6, 0.00002),
            trade('BTC', 'BUY', '2025-07-01', 1, 50000), trade('BTC', 'SELL', '2025-08-01', 1, 60000),
        ], { 'PEPE 2025-03-01': 0.00001 });
        // The deposit had no price paid: its doubt left with the coins
        expect(events[1]).toMatchObject({ taxableAmount: 10000, confidence: 'determined', missingData: undefined });
    });
});

describe('rewards of the year', () => {
    it('are worth what the row says, else the market price of their day, which nobody is asked for twice', () => {
        const rows = [
            chain('SOL', 'INCOME', '2024-12-31', 9, {}, { subType: 'STAKING_REWARD' }), chain('SOL', 'INCOME', '2025-02-01', 2, {}, { subType: 'STAKING_REWARD' }),
            coin('USDC', 'INCOME', '2025-05-01', { subType: 'INTEREST', quantity: '10', priceUnit: '0.9', amountPrimary: '9' }),
        ];
        const source = market({ 'SOL 2025-02-01': 100 });
        expect(frCryptoRewards(rows, '2025', source.priceAt)).toEqual([{ tx: rows[1], quantity: 2, value: 200 }, { tx: rows[2], quantity: 10, value: 9 }]);
        expect(source.asked).toEqual(['SOL 2025-02-01']);
    });

    it('count what a contract gave back on top, and leave out the value of those without a price', () => {
        const rows = [
            chain('ETH', 'WITHDRAW', '2024-02-01', 10, { placement: true }), chain('ETH', 'DEPOSIT', '2025-05-01', 10.5, { placement: true }),
            chain('ETH', 'INCOME', '2025-06-01', 1, {}, { subType: 'AIRDROP' }),
        ];
        expect(frCryptoRewards(rows, '2025', market({ 'ETH 2025-05-01': 2000 }).priceAt)).toEqual([
            { tx: rows[1], quantity: 0.5, value: 1000 }, { tx: rows[2], quantity: 1, value: undefined },
        ]);
    });
});

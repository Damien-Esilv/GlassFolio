import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, string>();
vi.mock('../../../../../src/services/storage/appStorage', () => ({
    appStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => { stored.set(key, value); },
    },
}));
const fetchYahoo = vi.fn();
vi.mock('../../../../../src/services/market/yahooClient', () => ({ fetchYahoo: (...args: unknown[]) => fetchYahoo(...args) }));
// Reference rate of the day: one dollar is 0.8 of any tax currency, and unknown before 2020
vi.mock('../../../../../src/services/currencyService', () => ({
    currencyService: {
        getHistoricalRatesTo: async () => (_currency: string, day: string) => (day < '2020-01-01' ? { rate: 0.5, estimated: true } : { rate: 0.8, estimated: false }),
    },
}));

import { loadCryptoPrices, manualPriceOn, setManualPrices } from '../../../../../src/services/tax/collect/historicalPrices';

const ts = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 1000;
const yahooAnswer = (currency: string, points: Array<[string, number]>) => ({
    ok: true,
    json: async () => ({ chart: { result: [{ meta: { currency }, timestamp: points.map(([day]) => ts(day)), indicators: { quote: [{ close: points.map(([, close]) => close) }] } }] } }),
});
/** Prices by coin id, in dollars, a few minutes after the end of each day */
const byIdAnswer = (coinId: string, points: Array<[string, number]>) => ({
    ok: true,
    json: async () => ({ coins: { [`coingecko:${coinId}`]: { prices: points.map(([day, price]) => ({ timestamp: ts(day) + 24 * 3600 + 400, price })) } } }),
});

describe('loadCryptoPrices', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        stored.clear();
        fetchYahoo.mockReset();
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.useFakeTimers({ toFake: ['Date'] });
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('reads Yahoo closes in the tax currency, keeps them in the vault and needs no network the next time', async () => {
        fetchYahoo.mockResolvedValue(yahooAnswer('EUR', [['2026-03-02', 60000], ['2026-03-03', 61000]]));
        const first = await loadCryptoPrices([{ symbol: 'btc', day: '2026-03-03' }], 'EUR');
        expect(first.priceAt('BTC', '2026-03-03')).toBe(61000);
        expect(fetchYahoo.mock.calls[0][0]).toBe('/v8/finance/chart/BTC-EUR');
        // Only the day asked for is kept
        expect(JSON.parse(stored.get('glassfolio_tax_prices') ?? '{}')).toEqual({ EUR: { BTC: { '2026-03-03': 61000 } } });

        fetchYahoo.mockClear();
        const again = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-03' }], 'EUR');
        expect(again.priceAt('BTC', '2026-03-03')).toBe(61000);
        expect(fetchYahoo).not.toHaveBeenCalled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a kept price answers for its own day only: another day is asked to the source', async () => {
        fetchYahoo.mockResolvedValueOnce(yahooAnswer('EUR', [['2026-03-03', 61000]]));
        await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-03' }], 'EUR');
        fetchYahoo.mockResolvedValueOnce(yahooAnswer('EUR', [['2026-03-03', 61000], ['2026-03-04', 62000], ['2026-03-05', 63000]]));
        const later = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-03' }, { symbol: 'BTC', day: '2026-03-05' }], 'EUR');
        expect(later.priceAt('BTC', '2026-03-05')).toBe(63000);
        expect(JSON.parse(stored.get('glassfolio_tax_prices') ?? '{}')).toEqual({ EUR: { BTC: { '2026-03-03': 61000, '2026-03-05': 63000 } } });
    });

    it('keeps the close of a few days before under the day asked, unless that day may still get its own', async () => {
        const recent = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        const before = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString().slice(0, 10);
        fetchYahoo.mockResolvedValue(yahooAnswer('EUR', [['2026-03-06', 59000], [before, 70000]]));
        const prices = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-08' }, { symbol: 'BTC', day: recent }], 'EUR');
        expect(prices.priceAt('BTC', recent)).toBe(70000);
        expect(JSON.parse(stored.get('glassfolio_tax_prices') ?? '{}')).toEqual({ EUR: { BTC: { '2026-03-08': 59000 } } });
    });

    it('prices a coin by its id at the reference rate of the day, never by a symbol another coin has at Yahoo', async () => {
        fetchYahoo.mockResolvedValue(yahooAnswer('EUR', [['2026-03-03', 0.0009]]));
        fetchMock.mockResolvedValue(byIdAnswer('arbitrum', [['2026-03-02', 0.3], ['2026-03-03', 0.4]]));
        const prices = await loadCryptoPrices([{ symbol: 'ARB', day: '2026-03-03' }], 'EUR');
        expect(prices.priceAt('ARB', '2026-03-03')).toBeCloseTo(0.32, 10);
        expect(fetchYahoo).not.toHaveBeenCalled();
        expect(String(fetchMock.mock.calls[0][0])).toContain('https://coins.llama.fi/chart/coingecko:arbitrum?');
    });

    it('takes the id source for a major coin when Yahoo does not answer', async () => {
        fetchYahoo.mockResolvedValue(null);
        fetchMock.mockResolvedValue(byIdAnswer('bitcoin', [['2026-03-03', 70000]]));
        const prices = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-03' }], 'GBP');
        expect(prices.priceAt('BTC', '2026-03-03')).toBe(56000);
    });

    it('reads a long history in slices, only where a day is asked', async () => {
        fetchMock.mockImplementation(async (url: string) => {
            const start = Number(new URL(url).searchParams.get('start'));
            const span = Number(new URL(url).searchParams.get('span'));
            expect(span).toBeLessThanOrEqual(500);
            const days = Array.from({ length: span }, (_, index) => new Date((start + index * 24 * 3600) * 1000).toISOString().slice(0, 10));
            return byIdAnswer('uniswap', days.map(day => [day, 10]));
        });
        const days = ['2021-05-02', '2021-06-01', '2025-11-20'];
        const prices = await loadCryptoPrices(days.map(day => ({ symbol: 'UNI', day })), 'EUR');
        expect(days.map(day => prices.priceAt('UNI', day))).toEqual([8, 8, 8]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('leaves out a day without a reference rate', async () => {
        fetchMock.mockImplementation(async (url: string) => (url.includes('llama') ? byIdAnswer('uniswap', [['2019-05-02', 10]]) : { ok: false }));
        const prices = await loadCryptoPrices([{ symbol: 'UNI', day: '2019-05-02' }], 'EUR');
        expect(prices.priceAt('UNI', '2019-05-02')).toBeUndefined();
    });

    it('uses the last close a few days before (a weekend), never one too old', async () => {
        fetchYahoo.mockResolvedValue(yahooAnswer('EUR', [['2026-03-06', 59000]]));
        const prices = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-08' }, { symbol: 'BTC', day: '2026-03-20' }], 'EUR');
        expect(prices.priceAt('BTC', '2026-03-08')).toBe(59000);
        expect(prices.priceAt('BTC', '2026-03-20')).toBeUndefined();
    });

    it("never keeps today's price: the day is not over", async () => {
        const today = new Date().toISOString().slice(0, 10);
        fetchYahoo.mockResolvedValue(yahooAnswer('EUR', [['2026-03-03', 61000], [today, 70000]]));
        const prices = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-03' }, { symbol: 'BTC', day: today }], 'EUR');
        expect(prices.priceAt('BTC', today)).toBe(70000);
        expect(JSON.parse(stored.get('glassfolio_tax_prices') ?? '{}')).toEqual({ EUR: { BTC: { '2026-03-03': 61000 } } });
    });

    it('ignores a Yahoo answer in another currency', async () => {
        fetchYahoo.mockResolvedValue(yahooAnswer('USD', [['2026-03-03', 65000]]));
        fetchMock.mockResolvedValue({ ok: false });
        const prices = await loadCryptoPrices([{ symbol: 'BTC', day: '2026-03-03' }], 'EUR');
        expect(prices.priceAt('BTC', '2026-03-03')).toBeUndefined();
    });

    it('falls back on CoinGecko when the id source has no answer', async () => {
        vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
        fetchMock.mockImplementation(async (url: string) => (url.includes('api.coingecko.com')
            ? { ok: true, json: async () => ({ prices: [[Date.parse('2026-03-03T08:00:00Z'), 2400], [Date.parse('2026-03-03T23:00:00Z'), 2450]] }) }
            : { ok: true, json: async () => ({ coins: {} }) }));
        const prices = await loadCryptoPrices([{ symbol: 'SOMETOKEN', day: '2026-03-03', coingeckoId: 'some-token' }], 'GBP');
        expect(prices.priceAt('SOMETOKEN', '2026-03-03')).toBe(2450);
        expect(fetchYahoo).not.toHaveBeenCalled();
        expect(String(fetchMock.mock.calls[1][0])).toContain('/coins/some-token/market_chart/range?vs_currency=gbp');
    });

    it('asks CoinGecko for the last year only: one older day would have the whole request refused', async () => {
        const now = new Date('2026-12-22T12:00:00Z');
        vi.setSystemTime(now);
        const asked: string[] = [];
        fetchMock.mockImplementation(async (url: string) => {
            if (!url.includes('api.coingecko.com')) return { ok: true, json: async () => ({ coins: {} }) };
            asked.push(url);
            const from = Number(new URL(url).searchParams.get('from'));
            if (from < now.getTime() / 1000 - 365 * 24 * 3600) return { ok: false, status: 401 };
            return { ok: true, json: async () => ({ prices: [[Date.parse('2026-11-02T23:00:00Z'), 3]] }) };
        });
        const prices = await loadCryptoPrices([
            { symbol: 'SOMETOKEN', day: '2024-10-10', coingeckoId: 'some-token' },
            { symbol: 'SOMETOKEN', day: '2026-11-02', coingeckoId: 'some-token' },
        ], 'EUR');
        expect(prices.priceAt('SOMETOKEN', '2026-11-02')).toBe(3);
        expect(prices.priceAt('SOMETOKEN', '2024-10-10')).toBeUndefined();

        asked.length = 0;
        await loadCryptoPrices([{ symbol: 'SOMETOKEN', day: '2024-10-10', coingeckoId: 'some-token' }], 'EUR');
        expect(asked).toEqual([]);
    });

    it('answers nothing, and keeps nothing, when no source does', async () => {
        fetchYahoo.mockResolvedValue(null);
        fetchMock.mockRejectedValue(new Error('offline'));
        const prices = await loadCryptoPrices([{ symbol: 'ETH', day: '2026-03-03' }], 'EUR');
        expect(prices.priceAt('ETH', '2026-03-03')).toBeUndefined();
        expect(stored.size).toBe(0);
    });

    it('a price typed by hand answers only where no market price does, and is not asked to the sources again (TGLA-358)', async () => {
        fetchYahoo.mockResolvedValue({ ok: false });
        fetchMock.mockResolvedValue({ ok: false });
        const first = await loadCryptoPrices([{ symbol: 'OBSCURE', day: '2026-03-03' }], 'EUR');
        expect(first.priceAt('OBSCURE', '2026-03-03')).toBeUndefined();

        setManualPrices([{ symbol: 'obscure', day: '2026-03-03', currency: 'eur', price: 0.42 }]);
        expect(manualPriceOn('OBSCURE', '2026-03-03', 'EUR')).toBe(0.42);
        fetchYahoo.mockClear();
        const priced = await loadCryptoPrices([{ symbol: 'OBSCURE', day: '2026-03-03' }], 'EUR');
        expect(priced.priceAt('OBSCURE', '2026-03-03')).toBe(0.42);
        expect(fetchYahoo).not.toHaveBeenCalled();

        stored.set('glassfolio_tax_prices', JSON.stringify({ EUR: { OBSCURE: { '2026-03-03': 0.5 } } }));
        expect((await loadCryptoPrices([{ symbol: 'OBSCURE', day: '2026-03-03' }], 'EUR')).priceAt('OBSCURE', '2026-03-03')).toBe(0.5);

        setManualPrices([{ symbol: 'OBSCURE', day: '2026-03-03', currency: 'EUR', price: 0 }]);
        expect(manualPriceOn('OBSCURE', '2026-03-03', 'EUR')).toBeUndefined();
        expect(() => setManualPrices([{ symbol: 'OBSCURE', day: '03/03/2026', currency: 'EUR', price: 1 }])).toThrow();
    });
});

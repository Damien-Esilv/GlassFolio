/**
 * Prices of a coin by its id (TGLA-358): a symbol does not name a coin. Yahoo's "ARB-USD" is another coin than Arbitrum,
 * and it does not quote "UNI-USD" at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coinIdOf, yahooQuotes } from '../../../../src/services/market/coinIds';
import { fetchCoinSeries, fetchCurrentCoinPrices } from '../../../../src/services/market/coinPrices';

const answer = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });

describe('which coin a symbol names', () => {
    it('is the id its instrument recorded, else the coin exchanges list under that symbol', () => {
        expect(coinIdOf('jup', 'jupiter')).toBe('jupiter');
        expect(coinIdOf('jup')).toBe('jupiter-exchange-solana');
        expect(coinIdOf('BTC')).toBe('bitcoin');
        expect(coinIdOf('TCY')).toBe('tcy');
        expect(coinIdOf('NOBODYKNOWS')).toBeUndefined();
    });

    it('Yahoo is asked by symbol only for a coin it names the same way, or one nothing else identifies', () => {
        expect(yahooQuotes('BTC')).toBe(true);
        expect(yahooQuotes('BTC', 'bitcoin')).toBe(true);
        expect(yahooQuotes('NOBODYKNOWS')).toBe(true);
        expect(yahooQuotes('ARB')).toBe(false);
        expect(yahooQuotes('UNI', 'uniswap')).toBe(false);
        // A token that took the symbol of a major coin
        expect(yahooQuotes('BTC', 'bitcoin-something-else')).toBe(false);
    });
});

describe('coin prices by id', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('reads a series of prices in US dollars', async () => {
        fetchMock.mockResolvedValue(answer({ coins: { 'coingecko:arbitrum': { symbol: 'ARB', confidence: 0.99, prices: [{ timestamp: 1_740_959_940, price: 0.4 }, { timestamp: 1_741_046_340, price: 0.36 }] } } }));
        const start = Date.parse('2025-03-02T23:59:00Z');
        expect(await fetchCoinSeries('arbitrum', start, 2, '1d')).toEqual([
            { timestamp: 1_740_959_940_000, price: 0.4 },
            { timestamp: 1_741_046_340_000, price: 0.36 },
        ]);
        const url = new URL(String(fetchMock.mock.calls[0][0]));
        expect(url.origin + url.pathname).toBe('https://coins.llama.fi/chart/coingecko:arbitrum');
        expect(url.searchParams.get('start')).toBe(String(start / 1000));
        expect(url.searchParams.get('span')).toBe('2');
        expect(url.searchParams.get('period')).toBe('1d');
    });

    it('answers nothing for a coin the source does not know, and null when the source fails', async () => {
        fetchMock.mockResolvedValueOnce(answer({ coins: {} }));
        expect(await fetchCoinSeries('unknown-coin', 0, 5, '1d')).toEqual([]);
        fetchMock.mockResolvedValueOnce(answer({ message: 'no' }, 502));
        expect(await fetchCoinSeries('arbitrum', 0, 5, '1d')).toBeNull();
        fetchMock.mockRejectedValueOnce(new Error('offline'));
        expect(await fetchCoinSeries('arbitrum', 0, 5, '1d')).toBeNull();
        fetchMock.mockResolvedValueOnce(answer({ coins: { 'coingecko:arbitrum': { prices: 'none' } } }));
        expect(await fetchCoinSeries('arbitrum', 0, 5, '1d')).toBeNull();
    });

    it('never puts anything but an id in the address', async () => {
        expect(await fetchCoinSeries('../../etc?x=1', 0, 5, '1d')).toBeNull();
        expect(await fetchCurrentCoinPrices(['a b', '..'])).toEqual({});
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reads the current price of several coins in one request', async () => {
        fetchMock.mockResolvedValue(answer({ coins: { 'coingecko:arbitrum': { price: 0.36 }, 'coingecko:tcy': { price: 0.12 } } }));
        expect(await fetchCurrentCoinPrices(['arbitrum', 'tcy', 'arbitrum', 'nothing'])).toEqual({ arbitrum: 0.36, tcy: 0.12 });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(String(fetchMock.mock.calls[0][0])).toBe('https://coins.llama.fi/prices/current/coingecko:arbitrum,coingecko:tcy,coingecko:nothing');
        fetchMock.mockRejectedValueOnce(new Error('offline'));
        expect(await fetchCurrentCoinPrices(['arbitrum'])).toEqual({});
    });
});

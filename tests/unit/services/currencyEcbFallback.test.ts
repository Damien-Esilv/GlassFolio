/**
 * Daily exchange rates when Yahoo does not answer (Epic E55): the European Central Bank's reference rates take over,
 * so a sale converted for the tax report keeps the rate of its own day.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/market/yahooClient', async importOriginal => ({
    ...(await importOriginal<typeof import('../../../src/services/market/yahooClient')>()),
    fetchYahoo: vi.fn(async () => null),
}));

import { currencyService } from '../../../src/services/currencyService';
import { fetchYahoo } from '../../../src/services/market/yahooClient';

const ECB_CSV = [
    'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE',
    'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-10-27,1.1600',
    'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-10-28,1.1650',
].join('\n');

describe('historical rates: ECB fallback', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockImplementation(async (url: string) => (String(url).includes('data-api.ecb.europa.eu')
            ? { ok: true, text: async () => ECB_CSV }
            : { ok: false, json: async () => ({}) }));
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('reads the ECB reference rate of the day when Yahoo gives nothing', async () => {
        const lookup = await currencyService.getHistoricalRatesToEur(['USD']);
        const rate = lookup('USD', '2025-10-28');
        expect(rate?.estimated).toBe(false);
        expect(rate?.rate).toBeCloseTo(1 / 1.165, 10);
        expect(String(fetchMock.mock.calls.find(([url]) => String(url).includes('ecb'))?.[0])).toContain('/EXR/D.USD.EUR.SP00.A?format=csvdata&detail=dataonly');
    });

    it('uses the previous working day for a weekend', async () => {
        const lookup = await currencyService.getHistoricalRatesToEur(['USD']);
        expect(lookup('USD', '2025-11-01')).toEqual({ rate: 1 / 1.165, estimated: false });
    });

    it('asks the ECB first for a tax conversion, and Yahoo only when the ECB does not quote the currency', async () => {
        const history = () => vi.mocked(fetchYahoo).mock.calls.filter(([, query]) => String(query).includes('range=max')).map(([path]) => String(path));
        vi.mocked(fetchYahoo).mockClear();
        const lookup = await currencyService.getHistoricalRatesTo('EUR', ['CHF'], 'reference');
        expect(lookup('CHF', '2025-10-28')).toEqual({ rate: 1 / 1.165, estimated: false });
        expect(history()).toEqual([]);

        fetchMock.mockImplementation(async () => ({ ok: false, status: 404, json: async () => ({}) }));
        await currencyService.getHistoricalRatesTo('EUR', ['ARS'], 'reference');
        expect(history()).toEqual(['/v8/finance/chart/ARSEUR%3DX']);
        // No such series: asking again would change nothing
        expect(ecbCalls('ARS')).toBe(1);
    });

    const ecbCalls = (currency: string): number => fetchMock.mock.calls.filter(([url]) => String(url).includes(`/EXR/D.${currency}.`)).length;
    const marketHistory = (currency: string, day: string, close: number): void => {
        vi.mocked(fetchYahoo).mockImplementation(async (path, query) => (path.includes(`${currency}EUR`) && String(query).includes('range=max')
            ? { ok: true, json: async () => ({ chart: { result: [{ timestamp: [Date.parse(`${day}T12:00:00Z`) / 1000], indicators: { quote: [{ close: [close] }] } }] } }) } as Response
            : null));
    };

    it('asks the ECB a second time when it is too slow or down', async () => {
        let calls = 0;
        fetchMock.mockImplementation(async (url: string) => {
            if (!String(url).includes('/EXR/D.SEK.')) return { ok: false, status: 404 };
            calls += 1;
            if (calls === 1) throw new DOMException('signal timed out', 'TimeoutError');
            return { ok: true, text: async () => ECB_CSV };
        });
        const lookup = await currencyService.getHistoricalRatesTo('EUR', ['SEK'], 'reference');
        expect(lookup('SEK', '2025-10-28')).toEqual({ rate: 1 / 1.165, estimated: false });
        expect(ecbCalls('SEK')).toBe(2);
    });

    it('says when a market close stands in for a reference rate the ECB could not give, and asks it again later', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            fetchMock.mockImplementation(async () => ({ ok: false, status: 504 }));
            marketHistory('NOK', '2025-10-28', 0.085);
            const lookup = await currencyService.getHistoricalRatesTo('EUR', ['NOK'], 'reference');
            expect(lookup('NOK', '2025-10-28')).toEqual({ rate: 0.085, estimated: false, standIn: true });
            expect(ecbCalls('NOK')).toBe(2);

            // Not at each computation while the ECB is down…
            await currencyService.getHistoricalRatesTo('EUR', ['NOK'], 'reference');
            expect(ecbCalls('NOK')).toBe(2);

            // …but a few minutes later
            vi.setSystemTime(Date.now() + 6 * 60_000);
            fetchMock.mockImplementation(async () => ({ ok: true, text: async () => ECB_CSV }));
            const official = await currencyService.getHistoricalRatesTo('EUR', ['NOK'], 'reference');
            expect(official('NOK', '2025-10-28')).toEqual({ rate: 1 / 1.165, estimated: false });
        } finally {
            vi.useRealTimers();
            vi.mocked(fetchYahoo).mockImplementation(async () => null);
        }
    });

    it('a currency the ECB does not quote has no reference rate: its market close is not a stand-in', async () => {
        fetchMock.mockImplementation(async () => ({ ok: false, status: 404 }));
        marketHistory('VND', '2025-10-28', 0.00003);
        const lookup = await currencyService.getHistoricalRatesTo('EUR', ['VND'], 'reference');
        expect(lookup('VND', '2025-10-28')).toEqual({ rate: 0.00003, estimated: false });
        vi.mocked(fetchYahoo).mockImplementation(async () => null);
    });

    it('never asks the ECB for something that is not a currency, such as bitcoin', async () => {
        await currencyService.getHistoricalRatesTo('EUR', ['BTC'], 'reference');
        expect(ecbCalls('BTC')).toBe(0);
    });
});

/** Exchange rates of a tax report (TGLA-358): the ECB's reference rates first, every one used is kept for good. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stored = new Map<string, string>();
vi.mock('../../../../../src/services/storage/appStorage', () => ({
    appStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => { stored.set(key, value); },
    },
}));
const fetchYahoo = vi.fn();
let realVault = true;
vi.mock('../../../../../src/services/db', () => ({ isRealUserVaultActive: () => realVault }));
vi.mock('../../../../../src/services/market/yahooClient', () => ({ fetchYahoo: (...args: unknown[]) => fetchYahoo(...args) }));

const ECB_CSV = ['TIME_PERIOD,OBS_VALUE', '2025-10-27,1.1600', '2025-10-28,1.2500'].join('\n');

describe('loadTaxRates', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        stored.clear();
        realVault = true;
        fetchYahoo.mockReset();
        fetchYahoo.mockResolvedValue(null);
        fetchMock.mockReset();
        fetchMock.mockImplementation(async (url: string) => (String(url).includes('data-api.ecb.europa.eu') && String(url).includes('D.USD.')
            ? { ok: true, text: async () => ECB_CSV } : { ok: false, json: async () => ({}) }));
        vi.stubGlobal('fetch', fetchMock);
        vi.resetModules();
    });
    afterEach(() => vi.unstubAllGlobals());

    const load = async (target: string, currencies: string[]) => {
        const { loadTaxRates } = await import('../../../../../src/services/tax/collect/historicalRates');
        return loadTaxRates(target, currencies);
    };

    it('reads the ECB first, keeps the rates it used, and then needs no network', async () => {
        const rates = await load('EUR', ['USD']);
        expect(rates.lookup('usd', '2025-10-28T09:00:00.000Z')).toEqual({ rate: 0.8, estimated: false });
        expect(rates.lookup('EUR', '2025-10-28')).toEqual({ rate: 1, estimated: false });
        // The ECB answered: Yahoo is not asked for its history (only for today's rate, the last resort)
        expect(fetchYahoo.mock.calls.some(([, query]) => String(query).includes('range=max'))).toBe(false);
        rates.keep();
        expect(JSON.parse(stored.get('glassfolio_tax_fx') ?? '{}')).toEqual({ EUR: { USD: { '2025-10-28': 0.8 } } });

        vi.resetModules();
        fetchMock.mockImplementation(async () => ({ ok: false, json: async () => ({}) }));
        fetchMock.mockClear();
        const offline = await load('EUR', ['USD']);
        expect(offline.lookup('USD', '2025-10-28')).toEqual({ rate: 0.8, estimated: false });
        expect(await offline.fetchMissing()).toBe(false);
        // The ECB can take twenty seconds to answer: nothing waits for it when every rate is known
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('never keeps an estimated rate', async () => {
        const rates = await load('EUR', ['USD']);
        expect(rates.lookup('USD', '2025-12-31')?.estimated).toBe(true);
        rates.keep();
        expect(stored.has('glassfolio_tax_fx')).toBe(false);
    });

    it('uses a market close while the ECB is down, but never keeps it as the rate of that day', async () => {
        fetchMock.mockImplementation(async () => ({ ok: false, status: 503 }));
        fetchYahoo.mockImplementation(async (path: string, query: string) => (path.includes('USDEUR') && query.includes('range=max')
            ? { ok: true, json: async () => ({ chart: { result: [{ timestamp: [Date.parse('2025-10-28T12:00:00Z') / 1000], indicators: { quote: [{ close: [0.81] }] } }] } }) }
            : null));
        const rates = await load('EUR', ['USD']);
        expect(rates.lookup('USD', '2025-10-28')).toMatchObject({ rate: 0.81, estimated: false });
        rates.keep();
        expect(stored.has('glassfolio_tax_fx')).toBe(false);
    });

    it('asks the ECB only once a day it does not have is needed', async () => {
        stored.set('glassfolio_tax_fx', JSON.stringify({ EUR: { USD: { '2025-10-28': 0.8 } } }));
        const rates = await load('EUR', ['USD']);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(rates.lookup('USD', '2025-10-27')).toBeUndefined();
        expect(await rates.fetchMissing()).toBe(true);
        expect(rates.lookup('USD', '2025-10-27')).toEqual({ rate: 1 / 1.16, estimated: false });
        // Read once: a rate nobody has is not asked for again
        expect(await rates.fetchMissing()).toBe(false);
    });

    it('takes the market closes for the demo account, which answer at once', async () => {
        realVault = false;
        fetchYahoo.mockImplementation(async (path: string, query: string) => (path.includes('USDEUR') && query.includes('range=max')
            ? { ok: true, json: async () => ({ chart: { result: [{ timestamp: [Date.parse('2025-10-28T12:00:00Z') / 1000], indicators: { quote: [{ close: [0.81] }] } }] } }) }
            : null));
        const rates = await load('EUR', ['USD']);
        expect(rates.lookup('USD', '2025-10-28')).toEqual({ rate: 0.81, estimated: false });
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes('ecb'))).toBe(false);
        rates.keep();
        expect(stored.has('glassfolio_tax_fx')).toBe(false);
    });
});

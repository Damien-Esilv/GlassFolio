/**
 * The report service (Epic E55 — TGLA-358, TGLA-361): it reads the market prices the calculation of the year asks for,
 * those only, and keeps a report as long as the data it comes from does not change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, FiscalProfile, Instrument, UnifiedTransaction } from '../../../../src/types/types.backend';

const market = vi.hoisted(() => ({ prices: {} as Record<string, number>, requests: [] as Array<Array<{ symbol: string; day: string; coingeckoId?: string }>> }));
vi.mock('../../../../src/services/tax/collect/historicalPrices', () => ({
    loadCryptoPrices: async (requests: Array<{ symbol: string; day: string; coingeckoId?: string }>) => {
        market.requests.push(requests);
        return { priceAt: (symbol: string, day: string) => market.prices[`${symbol} ${day}`] };
    },
    setManualPrices: (entries: Array<{ symbol: string; day: string; price: number }>) => entries.forEach(({ symbol, day, price }) => { market.prices[`${symbol} ${day}`] = price; }),
}));
const fx = vi.hoisted(() => ({ known: true }));
vi.mock('../../../../src/services/tax/collect/historicalRates', () => ({
    loadTaxRates: async () => ({
        lookup: () => (fx.known ? { rate: 1, estimated: false } : undefined),
        fetchMissing: async () => {
            const found = !fx.known;
            fx.known = true;
            return found;
        },
        keep: () => undefined,
    }),
}));

import { db } from '../../../../src/services/db';
import { householdService } from '../../../../src/services/tax/household/householdService';
import { businessYearService } from '../../../../src/services/tax/business/businessYearService';
import { taxReportService } from '../../../../src/services/tax/taxReportService';

const coin = (symbol: string, coingeckoId?: string): Instrument =>
    ({ id: symbol, name: symbol, type: 'crypto', marketIdentifier: { symbol, ...(coingeckoId ? { coingeckoId } : {}) } } as Instrument);
let seq = 0;
const row = (symbol: string, type: UnifiedTransaction['type'], date: string, quantity: number, fields: Partial<UnifiedTransaction> = {}): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId: 'wallet', instrumentId: symbol, batchId: 'b', rowHash: '', sourceOrigin: 'API', isSynthetic: false, isFiscal: true, sourceMode: 'history',
    transactionDate: `${date}T12:00:00Z`, type, rawType: type, rawLabel: '', amountPrimary: '0', quantity: String(quantity), assetSymbol: symbol,
    metadata: { chain: 'ethereum', txHash: `0x${seq}` }, createdAt: '', updatedAt: '', version: 1, ...fields,
} as UnifiedTransaction);
const exchange = (date: string, given: [string, number], received: [string, number]): UnifiedTransaction[] => {
    const metadata = { chain: 'ethereum', txHash: `0xswap${++seq}`, swapId: `swap-${seq}` };
    return [row(given[0], 'SWAP', date, -given[1], { metadata }), row(received[0], 'SWAP', date, received[1], { metadata })];
};
const journal = (...transactions: UnifiedTransaction[]): void => {
    vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue(transactions);
};

const UK: FiscalProfile = { jurisdiction: 'UK', byJurisdiction: { UK: { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 } } } as FiscalProfile;
const FR: FiscalProfile = { jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } } } as FiscalProfile;
const asked = (): string[] => market.requests.flat().map(({ symbol, day }) => `${symbol} ${day}`);

describe('taxReportService', () => {
    beforeEach(() => {
        market.prices = {};
        market.requests = [];
        fx.known = true;
        taxReportService.clearCache();
        vi.spyOn(db, 'getAccounts').mockReturnValue([{ id: 'wallet', ownerId: 'u', instituteId: 'i', name: 'Wallet', type: 'crypto_spot', defaultCurrency: 'EUR' } as Account]);
        vi.spyOn(db, 'getInstitutes').mockReturnValue([]);
        vi.spyOn(db, 'getInstruments').mockReturnValue([coin('ETH', 'ethereum'), coin('SOL', 'solana'), coin('GHOST')]);
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('reads the prices the calculation asks for, by the id of the coin, and computes with them', async () => {
        market.prices = { 'ETH 2025-05-01': 1000, 'ETH 2025-06-01': 1500, 'SOL 2025-06-01': 100 };
        journal(row('ETH', 'DEPOSIT', '2025-05-01', 2), ...exchange('2025-06-01', ['ETH', 1], ['SOL', 16]), row('SOL', 'DEPOSIT', '2023-01-01', 5));
        const report = await taxReportService.getTaxReport('2025-26', UK);
        expect(report.sections.find(section => section.id === 'crypto')!.lines).toEqual([expect.objectContaining({ symbol: 'ETH', proceeds: 1600, cost: 1000, result: 600 })]);
        expect(market.requests.flat()).toEqual(expect.arrayContaining([{ symbol: 'ETH', day: '2025-05-01', coingeckoId: 'ethereum' }]));
        // The deposit of 2023 costs nothing to the report of this year: SOL was not sold
        expect(asked()).not.toContain('SOL 2023-01-01');
        expect(report.missingPrices).toBeUndefined();
    });

    it('asks again when a price calls for another, and never twice for the same one', async () => {
        market.prices = { 'ETH 2025-01-10': 1000, 'ETH 2025-02-01': 1200, 'SOL 2025-02-01': 100, 'SOL 2025-01-10': 100, 'SOL 2025-06-01': 150 };
        const sold = row('ETH', 'SELL', '2025-06-01', 1, { priceUnit: '2000', amountPrimary: '2000' });
        // The share of the acquisition price that left with the ETH is only known once the deposits are priced
        journal(row('ETH', 'DEPOSIT', '2025-01-10', 3), row('SOL', 'DEPOSIT', '2025-01-10', 10), row('ETH', 'WITHDRAW', '2025-02-01', 1), sold);
        const report = await taxReportService.getTaxReport('2025', FR);
        expect(market.requests.length).toBeGreaterThan(1);
        expect(asked()).toContain('ETH 2025-02-01');
        expect(new Set(asked()).size).toBe(asked().length);
        // Paid: 3 × 1,000 + 10 × 100 = 4,000; gone: 1,200 of 4,600; sold: 2,000 of 5,500
        const left = 4000 * (1 - 1200 / 4600);
        expect(report.sections.find(section => section.id === 'crypto')!.lines[0].cost).toBeCloseTo((left * 2000) / 5500, 2);
        expect(report.missingPrices).toBeUndefined();
    });

    it('keeps a report until the data changes', async () => {
        market.prices = { 'ETH 2025-05-01': 1000 };
        const compute = vi.spyOn(db, 'getInstitutes');
        journal(row('ETH', 'DEPOSIT', '2025-05-01', 2), row('ETH', 'SELL', '2025-06-01', 1, { priceUnit: '2000', amountPrimary: '2000' }));
        const version = vi.spyOn(db, 'getDataVersion').mockReturnValue(1);
        const report = await taxReportService.getTaxReport('2025-26', UK);
        expect(await taxReportService.getTaxReport('2025-26', UK)).toBe(report);
        expect(compute).toHaveBeenCalledTimes(1);
        version.mockReturnValue(2);
        expect(await taxReportService.getTaxReport('2025-26', UK)).not.toBe(report);
    });

    it('asks again for a price nobody gave after a few minutes, or as soon as the user types it', async () => {
        vi.useFakeTimers({ now: new Date('2026-05-01T10:00:00Z'), toFake: ['Date'] });
        vi.spyOn(db, 'getDataVersion').mockReturnValue(1);
        journal(row('GHOST', 'BUY', '2025-05-01', 2, { priceUnit: '1', amountPrimary: '-2' }), row('GHOST', 'SELL', '2025-06-01', 1));
        const report = await taxReportService.getTaxReport('2025-26', UK);
        expect(report.missingPrices).toEqual([{ symbol: 'GHOST', day: '2025-06-01' }]);
        // Going from one tax page to the next does not call the sources each time
        expect(await taxReportService.getTaxReport('2025-26', UK)).toBe(report);
        expect(market.requests).toHaveLength(1);
        vi.setSystemTime(new Date('2026-05-01T10:06:00Z'));
        await taxReportService.getTaxReport('2025-26', UK);
        expect(market.requests).toHaveLength(2);

        taxReportService.setManualPrices([{ symbol: 'GHOST', day: '2025-06-01', currency: 'GBP', price: 5 }]);
        const priced = await taxReportService.getTaxReport('2025-26', UK);
        expect(priced.missingPrices).toBeUndefined();
        expect(priced.headline.gains).toBe(4);
    });

    it('asks for no price when the year has nothing to value', async () => {
        journal(row('ETH', 'DEPOSIT', '2025-05-01', 2), row('ETH', 'WITHDRAW', '2025-06-01', 1));
        await taxReportService.getTaxReport('2025', FR);
        await taxReportService.getTaxReport('2025-26', UK);
        expect(market.requests).toEqual([]);
    });

    it('computes again once a rate that was missing has been read', async () => {
        const dividend = row('GHOST', 'INCOME', '2025-05-01', 0, { amountPrimary: '100', originalCurrency: 'USD', subType: 'DIVIDEND', metadata: {} } as Partial<UnifiedTransaction>);
        journal(dividend);
        const known = await taxReportService.getTaxReport('2025', FR);
        taxReportService.clearCache();
        fx.known = false;
        const report = await taxReportService.getTaxReport('2025', FR);
        expect(report.headline).toEqual(known.headline);
        expect(report.dataQuality).toEqual(known.dataQuality);
        expect(report.dataQuality.totalLines).toBeGreaterThan(0);
        expect(report.sections.flatMap(section => section.lines).flatMap(line => line.missing)).not.toContain('fx_rate_missing');
    });

    it('takes the shares of the household and leaves out what the other holder declares', async () => {
        const holder = (id: string, holderId?: string): Account => ({ id, ownerId: 'u', instituteId: 'i', name: id, type: 'investment', wrapperType: 'CTO', defaultCurrency: 'EUR', ...(holderId ? { holderId } : {}) } as Account);
        vi.spyOn(db, 'getAccounts').mockReturnValue([holder('wallet'), holder('ours', 'joint'), holder('theirs', 'partner')]);
        const dividend = (accountId: string): UnifiedTransaction => row('GHOST', 'INCOME', '2025-05-01', 0, { accountId, amountPrimary: '100', subType: 'DIVIDEND', metadata: {} } as Partial<UnifiedTransaction>);
        journal(dividend('wallet'), dividend('ours'), dividend('theirs'));
        const alone = { status: 'single' as const, filing: 'own' as const, dependants: [] };
        const household = vi.spyOn(householdService, 'yearOf').mockReturnValue(null);
        vi.spyOn(householdService, 'members').mockReturnValue([{ id: 'partner', relation: 'partner', name: 'Alix' }]);
        // Without a household every account is the user's
        expect((await taxReportService.getTaxReport('2025', FR)).headline.taxableIncome).toBe(300);
        household.mockReturnValue(alone);
        expect((await taxReportService.getTaxReport('2025', FR)).headline.taxableIncome).toBe(150);
        household.mockReturnValue({ ...alone, status: 'married' });
        expect((await taxReportService.getTaxReport('2025', FR)).headline.taxableIncome).toBe(300);
        expect(taxReportService.profileOf(FR, '2025')).toMatchObject({ fiscalShares: 2, familyStatus: 'married' });
        // One return per adult in the United Kingdom
        expect((await taxReportService.getTaxReport('2025-26', UK)).headline.taxableIncome).toBe(150);
    });

    it("counts a business's profit with the earned income: the tax band and the advice depend on it (TGLA-413)", async () => {
        journal();
        const earned = async (year: string, profile: FiscalProfile): Promise<number> => (await taxReportService.getTaxReport(year, profile)).summary.figures.find(({ key }) => key === 'earnedTaxable')?.amount ?? 0;
        const before = { fr: await earned('2025', FR), uk: await earned('2025-26', UK) };
        await businessYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Design', kind: 'micro', amounts: { liberal: 20_000 } });
        expect(await earned('2025', FR) - before.fr).toBe(13_200);
        // The cheaper of the real costs and the trading allowance
        await businessYearService.save({ jurisdiction: 'UK', taxYear: '2025-26', name: 'Design', kind: 'trade', amounts: { turnover: 9_000, goods: 200 } });
        expect(await earned('2025-26', UK) - before.uk).toBe(8_000);
    });
});

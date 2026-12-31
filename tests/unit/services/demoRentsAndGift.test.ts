/**
 * What the demo shows of the rents and of the tax year (Epics E57 and E62): SCPI parts, a rent that did not come and a
 * large family transfer, each the same in the portfolio, on the bank account and in the return.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    buildDemoManualInstruments, buildDemoManualPositions, buildDemoManualTransactions, buildDemoValuationPoints, DEMO_SCPI_ID, DEMO_STUDIO_ID,
} from '../../../src/services/mockData.assets';
import { buildDemoRentals } from '../../../src/services/mockData.rentals';
import { rentAlertCandidates } from '../../../src/services/portfolio/rentAlerts';
import { rentService } from '../../../src/services/portfolio/rentService';
import { appStorage } from '../../../src/services/storage/appStorage';
import { windfallService } from '../../../src/services/tax/windfall/windfallService';
import { loadDemoData } from '../../../src/services/demoData';

const today = '2026-12-27';
const now = new Date(`${today}T10:00:00Z`);

describe('the rents and the gift of the demo', () => {
    beforeAll(loadDemoData);

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(now);
        appStorage.clear();
    });
    afterEach(() => {
        vi.useRealTimers();
        appStorage.clear();
    });

    it('holds SCPI parts, worth less than their price as they are given back', () => {
        const scpi = buildDemoManualInstruments(now).find(({ id }) => id === DEMO_SCPI_ID);
        expect(scpi?.details).toMatchObject({ kind: 'real_estate', nature: 'scpi', scpi: { holding: 'direct' } });
        const facts = scpi?.details?.kind === 'real_estate' ? scpi.details.scpi : undefined;
        const purchase = buildDemoManualTransactions(now).find(({ instrumentId }) => instrumentId === DEMO_SCPI_ID);
        const position = buildDemoManualPositions(now).find(({ instrumentId }) => instrumentId === DEMO_SCPI_ID);
        const values = buildDemoValuationPoints(now).filter(({ instrumentId }) => instrumentId === DEMO_SCPI_ID);
        expect(position).toMatchObject({ avgCost: facts?.subscriptionPrice, lastPrice: facts?.withdrawalPrice, quantity: Number(purchase?.quantity) });
        expect(Number(purchase?.priceUnit)).toBe(facts?.subscriptionPrice);
        expect(values[values.length - 1].value).toBe(facts?.withdrawalPrice);
    });

    it('sees the income of the SCPI on the bank account, at the rate of its statement', async () => {
        const scpi = (await rentService.list(today)).find(({ instrumentId }) => instrumentId === DEMO_SCPI_ID);
        expect(scpi?.income?.origin).toBe('bank');
        expect(scpi?.paidOut).toBe(true);
        const yearly = (scpi!.share * scpi!.scpi!.subscriptionPrice! * scpi!.scpi!.distributionRatePercent!) / 100;
        expect(scpi?.income?.monthly).toBeCloseTo(yearly / 12, 2);
        // The company took its costs off before paying: taking those of the return off again would count them twice
        expect(scpi?.balance).toMatchObject({ costs: 0, effort: -32 });
        expect(scpi?.costsYear).toBeUndefined();
    });

    it('declares the SCPI with the figures of its yearly statement', () => {
        const [first, last] = buildDemoRentals(now).filter(({ kind }) => kind === 'scpi');
        expect([first.taxYear, last.taxYear]).toEqual(['2024', '2025']);
        const { rents = 0, otherCosts = 0, foreignIncome = 0 } = last.amounts;
        // What is paid out is what is left after the costs of the company
        expect(rents - otherCosts).toBe(384);
        expect(foreignIncome).toBeLessThan(rents - otherCosts);
        // Its first income came months after the purchase
        expect(first.amounts.rents).toBeLessThan(rents);
    });

    it('misses one rent of the studio, last month, and says so once', async () => {
        const studio = (await rentService.list(today)).find(({ instrumentId }) => instrumentId === DEMO_STUDIO_ID);
        expect(studio?.months.filter(({ status }) => status === 'missing').map(({ month }) => month)).toEqual(['2026-11']);
        expect(studio?.months.filter(({ status }) => status === 'received').length).toBeGreaterThanOrEqual(10);
        const alerts = await rentAlertCandidates(now.toISOString());
        expect(alerts.map(({ params }) => params?.deadline)).toEqual(['2026-11-04']);
    });

    it('declares no rent for the month that was not paid', () => {
        const rentsOf = (at: string): number | undefined => buildDemoRentals(new Date(at)).find(({ kind, taxYear }) => kind === 'longTerm' && taxYear === '2025')?.amounts.rents;
        expect(rentsOf('2026-12-27T10:00:00Z')).toBe(12 * 520);
        // In January, last month is in the year to declare
        expect(rentsOf('2026-01-20T10:00:00Z')).toBe(11 * 520);
    });

    it('asks where one large family transfer comes from, and nothing else', async () => {
        const open = await windfallService.unexplained('FR', '2026');
        expect(open.map(({ amount }) => amount)).toEqual([3_000]);
        expect(open[0].label).toMatch(/cadeau/i);
    });

    it('keeps its figures whole on any day of the year', async () => {
        for (const day of ['2026-01-02', '2026-03-31', '2026-07-01', '2028-02-29']) {
            vi.setSystemTime(new Date(`${day}T10:00:00Z`));
            const assets = await rentService.list(day);
            const studio = assets.find(({ instrumentId }) => instrumentId === DEMO_STUDIO_ID);
            expect(studio?.months.filter(({ status }) => status === 'missing'), day).toHaveLength(1);
            expect(assets.find(({ instrumentId }) => instrumentId === DEMO_SCPI_ID)?.income?.origin, day).toBe('bank');
            for (const { transactionDate } of buildDemoManualTransactions(new Date())) expect(transactionDate <= new Date().toISOString(), day).toBe(true);
        }
    });
});

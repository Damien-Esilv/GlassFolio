/** The furnished studio of the demo (Epic E59 — TGLA-391): the same property in the portfolio, the loan, the bank and the return. */
import { describe, expect, it } from 'vitest';
import {
    buildDemoManualInstruments, buildDemoManualPositions, buildDemoManualTransactions, buildDemoValuationPoints, DEMO_STUDIO_ID,
} from '../../../src/services/mockData.assets';
import { buildDemoCashflowOperations } from '../../../src/services/mockData.cashflow';
import { buildDemoLiabilities } from '../../../src/services/mockData.liabilities';
import { buildDemoRentals } from '../../../src/services/mockData.rentals';
import { loanCostsOf, suggestOperations } from '../../../src/services/tax/rental/rentalYear';
import { buildSchedule } from '../../../src/services/liabilities/amortization';

const now = new Date('2026-12-24T10:00:00Z');

describe('the demo studio', () => {
    it('is a furnished flat bought with a loan, valued above its price', () => {
        const studio = buildDemoManualInstruments(now).find(({ id }) => id === DEMO_STUDIO_ID);
        expect(studio?.details).toMatchObject({ kind: 'real_estate', propertyType: 'rental', dwelling: 'apartment', letting: 'furnished' });
        const purchase = buildDemoManualTransactions(now).find(({ instrumentId }) => instrumentId === DEMO_STUDIO_ID);
        const position = buildDemoManualPositions(now).find(({ instrumentId }) => instrumentId === DEMO_STUDIO_ID);
        const values = buildDemoValuationPoints(now).filter(({ instrumentId }) => instrumentId === DEMO_STUDIO_ID);
        expect(position).toMatchObject({ avgCost: Number(purchase?.priceUnit), lastPrice: values[values.length - 1].value });
        expect(values[0]).toMatchObject({ date: purchase?.transactionDate.slice(0, 10), value: Number(purchase?.priceUnit) });
        const loan = buildDemoLiabilities(now).find(({ linkedInstrumentId }) => linkedInstrumentId === DEMO_STUDIO_ID);
        expect(loan?.principal).toBeLessThan(Number(purchase?.priceUnit));
        expect(loan?.startDate).toBe(purchase?.transactionDate.slice(0, 10));
    });

    it('brings in a rent every month, and its costs, on the bank account', () => {
        const operations = buildDemoCashflowOperations(now).map(({ id, transactionDate, amountPrimary, rawLabel }) => ({ id, date: transactionDate, amount: Number(amountPrimary), rawLabel }));
        const found = suggestOperations(operations);
        const rents = found.filter(({ field }) => field === 'rents');
        expect(rents.length).toBeGreaterThanOrEqual(11);
        expect(new Set(rents.map(({ amount }) => amount))).toEqual(new Set([520]));
        expect(new Set(found.map(({ field }) => field))).toEqual(new Set(['rents', 'propertyTax', 'condominium', 'insurance']));
        const loan = buildDemoLiabilities(now).find(({ linkedInstrumentId }) => linkedInstrumentId === DEMO_STUDIO_ID)!;
        const third = buildSchedule(loan).rows[2];
        const paid = operations.filter(({ rawLabel }) => rawLabel.includes('PRET STUDIO'));
        expect(new Set(paid.map(({ amount }) => -amount))).toEqual(new Set([Math.round((third.interest + third.principal + third.insurance) * 100) / 100]));
    });

    it('is declared for the two complete years, with the interest of its loan', () => {
        const rentals = buildDemoRentals(now);
        expect(rentals.map(({ taxYear, kind, instrumentId }) => [taxYear, kind, instrumentId])).toEqual([['2024', 'longTerm', DEMO_STUDIO_ID], ['2025', 'longTerm', DEMO_STUDIO_ID]]);
        const loan = buildDemoLiabilities(now).find(({ linkedInstrumentId }) => linkedInstrumentId === DEMO_STUDIO_ID)!;
        const { interest, insurance } = loanCostsOf(loan, { start: '2025-01-01', end: '2025-12-31' });
        expect(rentals[1].amounts).toMatchObject({ rents: 6_240, loanInterest: interest, loanInsurance: insurance });
        // Bought during the first year: fewer rents that year
        expect(rentals[0].amounts.rents).toBeLessThan(6_240);
    });
});

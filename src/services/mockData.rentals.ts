/**
 * Rents of the demo (Epic E59 — TGLA-391): a furnished studio, let since the spring it was bought, and SCPI parts
 * (TGLA-396). The two complete French years have their record, with the interest of the studio's own loan and the figures
 * of the SCPI's yearly statement; the bank operations of the year in course are there to fill the next one. Years are
 * relative to now. Demo vault only.
 */
import { DEMO_SCPI_ID, DEMO_STUDIO_ID } from './mockData.assets';
import { DEMO_UNPAID_RENT_MONTHS_AGO } from './mockData.cashflow';
import { buildDemoLiabilities } from './mockData.liabilities';
import { loanCostsOf, type RentalAmounts, type RentalYear } from './tax/rental/rentalYear';

const MONTHLY_RENT = 520;
/** Paid for the studio, notary fees included */
const PRICE_PAID = 88500;

export function buildDemoRentals(now: Date = new Date()): RentalYear[] {
    const year = now.getUTCFullYear();
    const loan = buildDemoLiabilities(now).find(({ linkedInstrumentId }) => linkedInstrumentId === DEMO_STUDIO_ID);
    const unpaid = new Date(Date.UTC(year, now.getUTCMonth() - DEMO_UNPAID_RENT_MONTHS_AGO, 1)).getUTCFullYear();
    const record = (taxYear: number, months: number, amounts: RentalAmounts): RentalYear => {
        const costs = loan ? loanCostsOf(loan, { start: `${taxYear}-01-01`, end: `${taxYear}-12-31` }) : { interest: 0, insurance: 0 };
        return {
            id: `demo-rental-${year - taxYear}`,
            jurisdiction: 'FR',
            taxYear: String(taxYear),
            name: 'Studio Villeurbanne',
            kind: 'longTerm',
            instrumentId: DEMO_STUDIO_ID,
            amounts: { rents: (taxYear === unpaid ? months - 1 : months) * MONTHLY_RENT, ...amounts, loanInterest: costs.interest, loanInsurance: costs.insurance, propertyPrice: PRICE_PAID },
            origins: { rents: 'cashflow', insurance: 'cashflow', condominium: 'cashflow', propertyTax: 'cashflow', loanInterest: 'loan', loanInsurance: 'loan', propertyPrice: 'portfolio' },
            updatedAt: now.toISOString(),
        };
    };
    const scpi = (taxYear: number, amounts: RentalAmounts): RentalYear => ({
        id: `demo-scpi-${year - taxYear}`,
        jurisdiction: 'FR',
        taxYear: String(taxYear),
        name: 'SCPI Exemple Pierre',
        kind: 'scpi',
        instrumentId: DEMO_SCPI_ID,
        amounts,
        origins: { rents: 'document', otherCosts: 'document', foreignIncome: 'document' },
        updatedAt: now.toISOString(),
    });
    return [
        record(year - 2, 8, { insurance: 110, condominium: 285 }),
        record(year - 1, 12, { insurance: 110, condominium: 380, propertyTax: 480 }),
        // Paid out: 96 a quarter, once the costs of the company are taken off; the parts earned nothing before July
        scpi(year - 2, { rents: 108, otherCosts: 12, foreignIncome: 19 }),
        scpi(year - 1, { rents: 432, otherCosts: 48, foreignIncome: 77 }),
    ];
}

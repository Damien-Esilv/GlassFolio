/**
 * Rents of the demo studio (Epic E59 — TGLA-391): a furnished flat, let since the spring it was bought. The two complete
 * French years have their record, with the interest of its own loan; the bank operations of the year in course are there
 * to fill the next one. Years are relative to now. Demo vault only.
 */
import { DEMO_STUDIO_ID } from './mockData.assets';
import { buildDemoLiabilities } from './mockData.liabilities';
import { loanCostsOf, type RentalAmounts, type RentalYear } from './tax/rental/rentalYear';

const MONTHLY_RENT = 520;
/** What the building is worth without its land, which never wears out */
const PRICE_WITHOUT_LAND = 70000;

export function buildDemoRentals(now: Date = new Date()): RentalYear[] {
    const year = now.getUTCFullYear();
    const loan = buildDemoLiabilities(now).find(({ linkedInstrumentId }) => linkedInstrumentId === DEMO_STUDIO_ID);
    const record = (taxYear: number, months: number, amounts: RentalAmounts): RentalYear => {
        const costs = loan ? loanCostsOf(loan, { start: `${taxYear}-01-01`, end: `${taxYear}-12-31` }) : { interest: 0, insurance: 0 };
        return {
            id: `demo-rental-${year - taxYear}`,
            jurisdiction: 'FR',
            taxYear: String(taxYear),
            name: 'Studio Villeurbanne',
            kind: 'longTerm',
            instrumentId: DEMO_STUDIO_ID,
            amounts: { rents: months * MONTHLY_RENT, ...amounts, loanInterest: costs.interest, loanInsurance: costs.insurance, propertyPrice: PRICE_WITHOUT_LAND },
            origins: { rents: 'cashflow', insurance: 'cashflow', condominium: 'cashflow', propertyTax: 'cashflow', loanInterest: 'loan', loanInsurance: 'loan', propertyPrice: 'manual' },
            updatedAt: now.toISOString(),
        };
    };
    return [
        record(year - 2, 8, { insurance: 110, condominium: 285 }),
        record(year - 1, 12, { insurance: 110, condominium: 380, propertyTax: 480 }),
    ];
}

/**
 * The demo vault's loans (Epic E09, TGLA-300): a 20-year amortizing mortgage taken three years ago, paid
 * from the demo checking account, the loan of the studio that is let (TGLA-391), and a 5-year car loan of 20 000 €
 * taken 14 months ago (TGLA-337).
 * The mortgage is paid from the demo checking account. It points at the demo apartment of the asset classes (Epic E34) by id;
 * without that apartment the loan simply stands alone. Dated relative to now. Demo vault only.
 */
import type { Liability } from '../types/liabilities';
import { yearsAgoISO } from '../utils/demoDates';
import { DEMO_STUDIO_ID, demoStudioBoughtAt } from './mockData.assets';
import { DEMO_CHECKING_ACCOUNT_ID } from './mockData.cashflow';

/** Id of the demo apartment (src/services/mockData.assets.ts on the asset classes branch). */
export const DEMO_APARTMENT_ID = 'instr-demo-apartment';

export function buildDemoLiabilities(now: Date = new Date()): Liability[] {
    const startedAt = yearsAgoISO(3, 0, 1, 10, 0, now);
    const carStartedAt = yearsAgoISO(1, 2, 5, 10, 0, now);
    return [
        {
            id: 'liab-demo-mortgage',
            ownerId: 'default-user',
            name: 'Prêt immobilier Lyon 6e',
            kind: 'amortizing',
            currency: 'EUR',
            principal: 160000,
            annualRate: 3.1,
            startDate: startedAt.slice(0, 10),
            durationMonths: 240,
            fees: 1200,
            share: 1,
            insurance: { mode: 'initial', annualRate: 0.3 },
            linkedInstrumentId: DEMO_APARTMENT_ID,
            paymentAccountId: DEMO_CHECKING_ACCOUNT_ID,
            lender: 'Crédit Agricole',
            events: [],
            createdAt: startedAt,
            updatedAt: startedAt,
        },
        {
            id: 'liab-demo-studio',
            ownerId: 'default-user',
            name: 'Prêt studio Villeurbanne',
            kind: 'amortizing',
            currency: 'EUR',
            principal: 70000,
            annualRate: 3.6,
            startDate: demoStudioBoughtAt(now).slice(0, 10),
            durationMonths: 240,
            fees: 700,
            share: 1,
            insurance: { mode: 'initial', annualRate: 0.3 },
            linkedInstrumentId: DEMO_STUDIO_ID,
            paymentAccountId: DEMO_CHECKING_ACCOUNT_ID,
            lender: 'Crédit Agricole',
            events: [],
            createdAt: demoStudioBoughtAt(now),
            updatedAt: demoStudioBoughtAt(now),
        },
        {
            id: 'liab-demo-car',
            ownerId: 'default-user',
            name: 'Crédit auto',
            kind: 'auto',
            currency: 'EUR',
            principal: 20000,
            annualRate: 5.2,
            startDate: carStartedAt.slice(0, 10),
            durationMonths: 60,
            fees: 150,
            share: 1,
            insurance: { mode: 'initial', annualRate: 0.4 },
            paymentAccountId: DEMO_CHECKING_ACCOUNT_ID,
            lender: 'Cetelem',
            events: [],
            createdAt: carStartedAt,
            updatedAt: carStartedAt,
        },
    ];
}

/**
 * Demo household (Epic E58 — TGLA-386): the demo user, married with two children, which makes the three shares of the
 * demo fiscal profile. Entered for the first year the demo has income in, so later years take it over; birth dates
 * are relative to now.
 */
import type { HouseholdMember, HouseholdYear } from './tax/household/household';
import { ukStartYear, ukTaxYearLabel } from './mockData.earnedIncome';

export function buildDemoHousehold(now: Date = new Date()): { members: HouseholdMember[]; years: Record<string, HouseholdYear> } {
    const year = now.getUTCFullYear();
    const situation: HouseholdYear = {
        status: 'married',
        filing: 'own',
        birthDate: `${year - 41}-05-14`,
        dependants: [{ memberId: 'demo-child-1', care: 'full', studying: true, schooling: 'lower_secondary' }, { memberId: 'demo-child-2', care: 'full' }],
    };
    return {
        members: [
            { id: 'partner', relation: 'partner', name: 'Camille', birthDate: `${year - 39}-09-02` },
            { id: 'demo-child-1', relation: 'child', name: 'Jules', birthDate: `${year - 13}-03-21` },
            { id: 'demo-child-2', relation: 'child', name: 'Inès', birthDate: `${year - 9}-11-08` },
        ],
        years: { [`FR:${year - 2}`]: situation, [`UK:${ukTaxYearLabel(ukStartYear(now) - 2)}`]: situation },
    };
}

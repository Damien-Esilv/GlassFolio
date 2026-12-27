/**
 * The household as British income tax sees it (Epic E58 — TGLA-378): every adult files their own return, so a partner
 * matters for the Marriage Allowance and the Blind Person's Allowance, and a child for the High Income Child Benefit
 * Charge. Where the user lived decides what is taxed here. Pure functions.
 */
import type { UkTaxProfile } from '../../../../types';
import { hasPartner, isUnion, partnerDied, partnerIdOf, SELF_ID, type HouseholdYear } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { HouseholdSpec } from '../types';
import { plansRepaid, STUDENT_LOAN_PLANS, type StudentLoan } from './studentLoan';

/** Marriage Allowance: a marriage or a civil partnership, the year of a death included; never two people living together. */
export const sharesAllowance = (year: HouseholdYear | null | undefined): boolean => year != null && (isUnion(year.status) || partnerDied(year));

/** The loans to repay, as the calculation reads them */
export function loanOf(year: HouseholdYear | null | undefined): Pick<StudentLoan, 'plan' | 'postgraduate'> | undefined {
    if (!year?.studentLoan) return undefined;
    const { plan, postgraduate } = year.studentLoan;
    return { plan: STUDENT_LOAN_PLANS.find(known => known === plan), postgraduate };
}

export const ukHousehold: HouseholdSpec<UkTaxProfile> = {
    questions: ['studying', 'studentLoan', 'blind', 'residence', 'death'],
    loanPlans: taxYear => {
        const entry = resolveRegistryEntry('UK', taxYear)?.entry;
        return entry?.countryCode === 'UK' ? plansRepaid(entry.params) : [];
    },
    applyTo: (profile, _members, { residence }) => (residence ? { ...profile, residence } : profile),
    returnMembers: () => [SELF_ID],
    returns: (_members, year) => [{ id: 'own', main: SELF_ID, members: [SELF_ID], household: year }],
    attachable: () => false,
    cares: () => ['full'],
    issues: (members, year) => (hasPartner(year) && !members.some(member => member.id === partnerIdOf(year)) ? [{ key: 'partnerMissing' }] : []),
    shares: () => null,
};

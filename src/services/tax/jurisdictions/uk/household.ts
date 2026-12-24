/**
 * The household as British income tax sees it (Epic E58 — TGLA-378): every adult files their own return, so a partner
 * matters for the Marriage Allowance and a child for the High Income Child Benefit Charge only. Pure functions.
 */
import type { UkTaxProfile } from '../../../../types';
import { hasPartner, isUnion, partnerDied, partnerIdOf, SELF_ID, type HouseholdYear } from '../../household/household';
import type { HouseholdSpec } from '../types';

/** Marriage Allowance: a marriage or a civil partnership, the year of a death included; never two people living together. */
export const sharesAllowance = (year: HouseholdYear | null | undefined): boolean => year != null && (isUnion(year.status) || partnerDied(year));

export const ukHousehold: HouseholdSpec<UkTaxProfile> = {
    questions: ['studying', 'death'],
    applyTo: profile => profile,
    returnMembers: () => [SELF_ID],
    returns: (_members, year) => [{ id: 'own', main: SELF_ID, members: [SELF_ID], household: year }],
    attachable: () => false,
    cares: () => ['full'],
    issues: (members, year) => (hasPartner(year) && !members.some(member => member.id === partnerIdOf(year)) ? [{ key: 'partnerMissing' }] : []),
    shares: () => null,
};

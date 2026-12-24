/**
 * The household as British income tax sees it (Epic E58 — TGLA-378): every adult files their own return, so a partner
 * matters for the Marriage Allowance and a child for the High Income Child Benefit Charge only. Pure functions.
 */
import type { UkTaxProfile } from '../../../../types';
import { SELF_ID } from '../../household/household';
import type { HouseholdSpec } from '../types';

export const ukHousehold: HouseholdSpec<UkTaxProfile> = {
    questions: ['studying'],
    applyTo: profile => profile,
    returnMembers: () => [SELF_ID],
    cares: () => ['full'],
    issues: (members, year) => (year.status === 'married' || year.status === 'civil_partnership') && !members.some(member => member.relation === 'partner') ? [{ key: 'partnerMissing' }] : [],
    shares: () => null,
};

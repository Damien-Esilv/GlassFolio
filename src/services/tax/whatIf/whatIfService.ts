/**
 * « What if… » (TGLA-400): prepares the year twice, as it is and as supposed, and lets the user's country compare the
 * two. Nothing is saved: the supposition only travels with the calculation.
 */
import type { FiscalProfile } from '../../../types/types.backend';
import { declarationService, type PreparedDeclaration } from '../declaration/declarationService';
import { earnedIncomeTotal } from '../engine/earnedIncome';
import { emptyHouseholdYear, isUnion, livesTogether, PARTNER_ID, partnerDied, partnerIdOf, SELF_ID } from '../household/household';
import { householdService } from '../household/householdService';
import { earnedIncomeService } from '../income/earnedIncomeService';
import { getJurisdiction } from '../jurisdictions';
import { taxReportService } from '../taxReportService';
import type { WhatIfBlock, WhatIfContext, WhatIfKind, WhatIfRequest, WhatIfResult, WhatIfYear } from './whatIf';

/** A partner nobody entered: never the id of a former one, whose income is still saved */
const SUPPOSED_PARTNER_ID = `${PARTNER_ID}-supposed`;
const MOST_CHILDREN = 10;

const round2 = (value: number): number => Math.round(value * 100) / 100 + 0;
const blocked = (reason: WhatIfBlock): WhatIfResult => ({ status: 'blocked', reason });

const yearOf = ({ declaration, returns }: PreparedDeclaration): WhatIfYear =>
    ({ declaration, returns, total: round2(returns.reduce((sum, { total }) => sum + total, 0)) });

function makesSense(request: WhatIfRequest): boolean {
    switch (request.kind) {
        case 'union': return request.partnerIncome === undefined || (Number.isFinite(request.partnerIncome) && request.partnerIncome >= 0);
        case 'child': return Number.isInteger(request.children) && request.children >= 1 && request.children <= MOST_CHILDREN;
        case 'retirement': return Number.isFinite(request.payment) && request.payment > 0;
    }
}

export const whatIfService = {
    /** What the user's country can work out; empty without one. */
    kinds(profile: FiscalProfile | undefined): readonly WhatIfKind[] {
        const resolved = taxReportService.resolveProfile(profile);
        return resolved ? getJurisdiction(resolved.jurisdiction).whatIf.kinds : [];
    },

    /** The app already knows the income of the partner the user lives with: it is not asked again. */
    knowsPartnerIncome(taxYear: string, profile: FiscalProfile | undefined): boolean {
        const resolved = taxReportService.resolveProfile(profile);
        const household = resolved ? householdService.yearOf(resolved.jurisdiction, taxYear) : null;
        return Boolean(resolved && household && livesTogether(household) && earnedIncomeService.yearSummary(resolved.jurisdiction, taxYear, [partnerIdOf(household)]).known);
    },

    async simulate(taxYear: string, profile: FiscalProfile | undefined, request: WhatIfRequest): Promise<WhatIfResult> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) return blocked('noCountry');
        const { jurisdiction } = resolved;
        const { whatIf, currency } = getJurisdiction(jurisdiction);
        if (!whatIf.kinds.includes(request.kind) || !makesSense(request)) return blocked('invalid');

        const entered = householdService.yearOf(jurisdiction, taxYear);
        if (!entered && whatIf.needsHousehold && request.kind !== 'retirement') return blocked('householdMissing');
        const household = entered ?? emptyHouseholdYear();
        if (household.filing === 'attached') return blocked('attached');
        if (partnerDied(household)) return blocked('yearOfDeath');
        if (request.kind === 'union' && isUnion(household.status)) return blocked('alreadyUnited');

        const together = livesTogether(household) || isUnion(household.status);
        const partnerId = together ? partnerIdOf(household) : SUPPOSED_PARTNER_ID;
        const known = together ? earnedIncomeService.yearSummary(jurisdiction, taxYear, [partnerId]) : null;
        const typed = request.kind === 'union' && !known?.known ? request.partnerIncome : undefined;
        if (request.kind === 'union' && !known?.known && typed === undefined) return blocked('partnerIncomeMissing');

        const today = await declarationService.load(taxYear, profile);
        if (!today.declaration.complete) return blocked('incomeMissing');
        const members = householdService.members();
        const total = known?.known ? earnedIncomeTotal(known) : typed;
        const context: WhatIfContext = {
            taxYear,
            subdivisionId: resolved.subdivisionId,
            household,
            members,
            birthDates: householdService.birthDates(jurisdiction, taxYear),
            earned: earnedIncomeService.yearSummary(jurisdiction, taxYear, [SELF_ID]),
            partner: {
                id: partnerId,
                members: members.some(({ id }) => id === partnerId) ? [] : [{ id: partnerId, relation: 'partner', name: '' }],
                income: typed === undefined ? [] : [{ kind: 'salary', amount: typed, source: 'manual', memberId: partnerId }],
                ...(total !== undefined ? { total } : {}),
            },
            today: yearOf(today),
            suppose: async supposed => yearOf(await declarationService.load(taxYear, profile, undefined, { supposed })),
        };
        const outcome = await whatIf.run(request, context);
        return { status: 'done', kind: request.kind, taxYear, currency, gain: round2(outcome.before - outcome.after + (outcome.received ?? 0)), ...outcome };
    },
};

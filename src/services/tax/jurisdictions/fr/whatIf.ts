/**
 * What a union, a child or a payment into a PER does to French income tax (TGLA-400). A union is compared with what
 * both pay today, each on their own return; a child adds shares, whose gain has a ceiling; a payment comes off the
 * income within the limit of the notice.
 */
import { ageOn, consistentYear, livesTogether, SELF_ID } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams } from '../../registry/schema';
import { amountOf, supposedChildren, type WhatIfContext, type WhatIfFact, type WhatIfOutcome, type WhatIfSpec, type WhatIfYear } from '../../whatIf/whatIf';
import { filesApart } from './household';

const URLS = {
    union: 'https://www.impots.gouv.fr/particulier/je-me-marie-ou-je-me-pacse',
    child: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F2705',
    retirement: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F34982',
} as const;

function paramsOf(taxYear: string): FrParams {
    const resolved = resolveRegistryEntry('FR', taxYear);
    if (!resolved || resolved.entry.countryCode !== 'FR') throw new Error(`No French rules for ${taxYear}`);
    return resolved.entry.params;
}

const nothingOwed = ({ before, after }: Pick<WhatIfOutcome, 'before' | 'after'>): WhatIfFact[] => (before <= 0 && after <= 0 ? [{ key: 'nothingOwed' }] : []);

async function union({ household, partner, today, suppose }: WhatIfContext): Promise<WhatIfOutcome> {
    const people = { members: partner.members, income: partner.income };
    // What the other one pays today, on a return of their own
    const apart = livesTogether(household) ? today : await suppose({ ...people, household: consistentYear({ ...household, cohabiting: true, partnerId: partner.id }) });
    const theirs = apart.returns.find(({ id }) => id === 'partner')?.total ?? 0;
    const before = livesTogether(household) ? today.total : today.total + theirs;
    const joint = await suppose({ ...people, household: consistentYear({ ...household, status: 'married', cohabiting: false, partnerId: partner.id }) });
    const after = joint.total;
    const facts: WhatIfFact[] = [
        { key: 'shares', params: { sharesBefore: today.declaration.shares ?? 1, sharesAfter: joint.declaration.shares ?? 1 } },
        ...nothingOwed({ before, after }),
        ...(after > before ? [{ key: 'unionCosts', tone: 'warning' as const }] : []),
        { key: 'unionYear' },
        { key: 'reportWithin60Days' },
        { key: 'aidsNotCounted' },
    ];
    return { before, after, facts, officialUrl: URLS.union };
}

/** Parents who file apart choose whose return counts the children: the cheapest way, whichever is taken today. */
function cheapestSplit({ declaration, total }: WhatIfYear): { total: number; claim?: string } {
    const options = declaration.choices.find(({ id }) => id === 'children')?.options.filter(option => option.total !== undefined) ?? [];
    const best = options.reduce<{ total: number; claim?: string }>((lowest, { value, total: cost = total }) => (cost < lowest.total ? { total: cost, claim: value } : lowest), { total: Infinity });
    return options.length > 0 ? best : { total };
}

async function child(count: number, { taxYear, household, today, suppose }: WhatIfContext): Promise<WhatIfOutcome> {
    const members = supposedChildren(count);
    const apart = filesApart(household);
    const dependants = members.map(({ id }) => ({ memberId: id, care: 'full' as const, ...(apart ? { childOf: 'both' as const } : {}) }));
    const supposed = await suppose({ members, household: { ...household, dependants: [...household.dependants, ...dependants] } });
    const before = cheapestSplit(today).total;
    const { total: after, claim } = cheapestSplit(supposed);
    const capped = supposed.declaration.tax.lines.some(({ key }) => key === 'quotientCap');
    const facts: WhatIfFact[] = [
        ...(apart ? claim ? [{ key: `childClaim.${claim}` }] : [] : [{ key: 'shares', params: { sharesBefore: today.declaration.shares ?? 1, sharesAfter: supposed.declaration.shares ?? 1 } }]),
        ...nothingOwed({ before, after }),
        ...(capped && !apart ? [{ key: 'halfShareCap', params: { amount: paramsOf(taxYear).familyQuotient.halfShareCap.value } }] : []),
        { key: 'childCareCredit' },
        { key: 'reportWithin60Days' },
        { key: 'aidsNotCounted' },
    ];
    return { before, after, facts, officialUrl: URLS.child };
}

async function retirement(payment: number, { taxYear, birthDates, today, suppose }: WhatIfContext): Promise<WhatIfOutcome> {
    const { floor, noReliefFromAge } = paramsOf(taxYear).credits.retirementSavings;
    const before = today.total;
    const born = birthDates[SELF_ID];
    if (noReliefFromAge && born && ageOn(born, `${taxYear}-01-01`) >= noReliefFromAge.value) {
        return { before, after: before, facts: [{ key: 'retirementAge', params: { age: noReliefFromAge.value }, tone: 'warning' }], officialUrl: URLS.retirement };
    }
    const paid = amountOf(today, 'retirement_savings') + payment;
    const supposed = await suppose({ amounts: { retirement_savings: paid } });
    const after = supposed.total;
    const cap = amountOf(supposed, 'retirement_savings_cap');
    const limit = cap > 0 ? cap : floor.value;
    const { marginalRate } = today.declaration.tax;
    const facts: WhatIfFact[] = [
        ...nothingOwed({ before, after }),
        { key: 'netCost', params: { amount: Math.round((payment - (before - after)) * 100) / 100 } },
        ...(marginalRate > 0 ? [{ key: 'taxedOnExit', params: { rate: marginalRate } }] : []),
        ...(paid > limit ? [{ key: 'aboveCap', params: { limit, excess: paid - limit }, tone: 'warning' as const }] : []),
        ...(cap > 0 ? [] : [{ key: 'capUnknown', params: { floor: floor.value }, tone: 'warning' as const }]),
        { key: 'moneyLocked' },
    ];
    return { before, after, facts, officialUrl: URLS.retirement };
}

export const frWhatIf: WhatIfSpec = {
    kinds: ['union', 'child', 'retirement'],
    needsHousehold: true,
    run(request, context) {
        switch (request.kind) {
            case 'union': return union(context);
            case 'child': return child(request.children, context);
            case 'retirement': return retirement(request.payment, context);
        }
    },
};

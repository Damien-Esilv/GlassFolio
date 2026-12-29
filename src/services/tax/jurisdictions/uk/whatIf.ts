/**
 * What a marriage, a child or a pension payment does to British income tax (TGLA-400). Everyone files alone, so a
 * marriage only opens the Marriage Allowance; a child brings Child Benefit, paid back by the higher earner above a
 * threshold; the provider adds the basic rate to a pension payment and the return gives the rest.
 */
import { taxYearWindow } from '../../core/taxYear';
import { earnedIncomeTotal } from '../../engine/earnedIncome';
import { round2 } from '../../engine/report';
import { consistentYear, daysOf } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkParams } from '../../registry/schema';
import { amountOf, type WhatIfContext, type WhatIfFact, type WhatIfOutcome, type WhatIfSpec } from '../../whatIf/whatIf';
import { computeUkBill } from './incomeTax';
import { isScottish } from './taxBands';

const URLS = {
    union: 'https://www.gov.uk/marriage-allowance',
    child: 'https://www.gov.uk/child-benefit',
    retirement: 'https://www.gov.uk/tax-on-your-private-pension/pension-tax-relief',
} as const;
const DAYS_A_WEEK = 7;

function paramsOf(taxYear: string): UkParams {
    const resolved = resolveRegistryEntry('UK', taxYear);
    if (!resolved || resolved.entry.countryCode !== 'UK') throw new Error(`No UK rules for ${taxYear}`);
    return resolved.entry.params;
}

async function union({ taxYear, subdivisionId, household, partner, today, suppose }: WhatIfContext): Promise<WhatIfOutcome> {
    const params = paramsOf(taxYear);
    const theirs = computeUkBill({ nonSavings: partner.total ?? 0, savings: 0, dividends: 0, scottish: isScottish(subdivisionId) }, params);
    const married = await suppose({ members: partner.members, income: partner.income, household: consistentYear({ ...household, status: 'married', cohabiting: false, partnerId: partner.id }) });
    const before = round2(today.total + theirs.total);
    const choice = married.declaration.choices.find(({ id }) => id === 'marriageAllowance');
    const saving = choice?.best ? choice.saving : 0;
    const transfer = params.marriageAllowance.transfer.value;
    // Someone who pays above the basic rate can neither give nor receive it
    const basicOnly = today.declaration.tax.marginalRate <= params.incomeTax.basicRate.value && theirs.marriageEligible;
    const fact = saving > 0 ? 'marriageAllowance' : basicOnly ? 'marriageAllowanceUnused' : 'marriageAllowanceBand';
    return {
        before,
        after: round2(before - saving),
        facts: [{ key: fact, params: { transfer, saving } }, { key: 'separateReturns' }, { key: 'benefitsNotCounted' }],
        officialUrl: URLS.union,
    };
}

async function child(count: number, { taxYear, subdivisionId, household, members, earned, partner, today, suppose }: WhatIfContext): Promise<WhatIfOutcome> {
    const params = paramsOf(taxYear);
    const rules = params.childBenefitCharge;
    const window = taxYearWindow('UK', taxYear)!;
    const weeks = Math.floor(daysOf(window) / DAYS_A_WEEK);
    const benefitOf = (children: number): number => (children > 0 ? round2(weeks * (rules.eldestWeekly.value + (children - 1) * rules.otherWeekly.value)) : 0);
    const children = household.dependants.filter(({ memberId }) => members.find(({ id }) => id === memberId)?.relation === 'child').length;
    const [now, then] = [benefitOf(children), benefitOf(children + count)];

    // The higher earner of the couple pays the charge, married or not
    const theirs = partner.total ?? 0;
    const partnerPays = theirs > earnedIncomeTotal(earned);
    const totalWith = async (benefit: number): Promise<number> => {
        if (partnerPays) return round2(today.total + computeUkBill({ nonSavings: theirs, savings: 0, dividends: 0, childBenefit: benefit, scottish: isScottish(subdivisionId) }, params).total);
        return (await suppose({ amounts: { child_benefit_received: benefit } })).total;
    };
    const before = await totalWith(now);
    const after = await totalWith(then);
    const received = round2(then - now);
    const charge = round2(after - before);
    const facts: WhatIfFact[] = [
        { key: 'childBenefit', params: { amount: received } },
        ...(charge > 0 ? [{ key: partnerPays ? 'childBenefitChargePartner' : 'childBenefitCharge', params: { amount: charge, threshold: rules.threshold.value }, tone: 'warning' as const }] : []),
        ...(charge > 0 && received - charge < 1 ? [{ key: 'childBenefitOptOut' }] : []),
        { key: 'childBenefitClaim' },
        { key: 'benefitsNotCounted' },
    ];
    return { before, after, received, facts, officialUrl: URLS.child };
}

async function retirement(payment: number, { taxYear, earned, today, suppose }: WhatIfContext): Promise<WhatIfOutcome> {
    const { pension, incomeTax } = paramsOf(taxYear);
    const net = 1 - incomeTax.basicRate.value;
    const already = amountOf(today, 'pension_payments_relief_at_source');
    // Relief goes up to the earnings of the year; a small payment gets it without any
    const limit = round2(Math.max(0, Math.max(earned.byKind.salary * net, pension.netWithoutEarnings.value) - already * net));
    const relieved = Math.min(payment, limit);
    const topUp = round2(relieved / net - relieved);
    const supposed = await suppose({ amounts: { pension_payments_relief_at_source: round2(already + relieved + topUp) } });
    const before = today.total;
    const after = supposed.total;
    const inThePot = round2(payment + topUp);
    const facts: WhatIfFact[] = [
        { key: 'topUp', params: { amount: topUp, gross: inThePot } },
        { key: 'netCost', params: { amount: round2(payment - (before - after)) } },
        ...(payment > limit ? [{ key: 'aboveEarnings', params: { limit }, tone: 'warning' as const }] : []),
        ...(already + inThePot > pension.annualAllowance.value ? [{ key: 'aboveAnnualAllowance', params: { limit: pension.annualAllowance.value }, tone: 'warning' as const }] : []),
        { key: 'pensionLocked' },
    ];
    return { before, after, received: topUp, facts, officialUrl: URLS.retirement };
}

export const ukWhatIf: WhatIfSpec = {
    kinds: ['union', 'child', 'retirement'],
    needsHousehold: false,
    run(request, context) {
        switch (request.kind) {
            case 'union': return union(context);
            case 'child': return child(request.children, context);
            case 'retirement': return retirement(request.payment, context);
        }
    },
};

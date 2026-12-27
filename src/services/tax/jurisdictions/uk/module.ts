/**
 * United Kingdom (Epic E55 — TGLA-352): tax year 6 April – 5 April, Self Assessment online by 31 January.
 * England, Wales and Northern Ireland share the rates handled here; Scotland's own income tax bands (which also set
 * its CGT band) are listed: gains, savings and dividends follow the UK bands there too, other income is estimated.
 */
import { z } from 'zod';
import type { UkTaxProfile } from '../../../../types';
import { isLet } from '../../../portfolio/realEstate';
import { listRegistryTaxYears } from '../../registry/loadRegistry';
import { taxYearContaining, taxYearWindow, taxYearsUntil } from '../../core/taxYear';
import type { Deadline, TaxJurisdictionModule } from '../types';
import { simulateUkGain } from './capitalGainsTax';
import { computeUkReport } from './compute';
import { ukDeclaration } from './declaration';
import { ukHousehold } from './household';
import { buildUkLevers } from './levers';
import { buildUkGuide } from './guide';
import { ukWhatIf } from './whatIf';
import { ukReminders } from './reminders';
import { ukWindfalls } from './windfalls';

export const UK_NATIONS = ['england', 'wales', 'northern_ireland', 'scotland'] as const;
export type UkNation = typeof UK_NATIONS[number];

export const UkTaxProfileSchema = z.object({
    otherTaxableIncome: z.number().nonnegative().finite(),
    capitalLossesBroughtForward: z.number().nonnegative().finite(),
}).strict() satisfies z.ZodType<UkTaxProfile>;

export const UK_PROFILE_DEFAULTS: UkTaxProfile = { otherTaxableIncome: 0, capitalLossesBroughtForward: 0 };

/** Self Assessment dates of a tax year (Taxes Management Act 1970, ss. 7, 8 and 59A–59B). */
function ukDeadlines(taxYear: string): Deadline[] {
    const window = taxYearWindow('UK', taxYear);
    if (!window) return [];
    const startYear = Number(taxYear.slice(0, 4));
    const next = startYear + 1;
    return [
        { id: 'year_end', date: window.end, labelKey: 'tax:jurisdictions.deadlines.uk.yearEnd' },
        { id: 'register', date: `${next}-10-05`, labelKey: 'tax:jurisdictions.deadlines.uk.register' },
        { id: 'paper', date: `${next}-10-31`, labelKey: 'tax:jurisdictions.deadlines.uk.paper' },
        { id: 'online', date: `${next + 1}-01-31`, labelKey: 'tax:jurisdictions.deadlines.uk.online' },
        { id: 'payment_on_account', date: `${next + 1}-07-31`, labelKey: 'tax:jurisdictions.deadlines.uk.paymentOnAccount' },
    ];
}

export const ukJurisdiction: TaxJurisdictionModule<UkTaxProfile> = {
    id: 'UK',
    available: true,
    currency: 'GBP',
    labelKey: 'tax:jurisdictions.UK',
    subdivision: {
        kind: 'region',
        labelKey: 'tax:jurisdictions.ukNation',
        infoKey: 'tax:jurisdictions.ukNationInfo',
        affects: ['rates'],
        options: () => UK_NATIONS.map(nation => ({ id: nation, labelKey: `tax:jurisdictions.ukNations.${nation}` })),
        isSupported: id => id !== 'scotland',
    },
    taxYear: {
        containing: dateIso => taxYearContaining('UK', dateIso),
        window: label => taxYearWindow('UK', label),
        supported: todayIso => {
            const known = listRegistryTaxYears('UK');
            return [...new Set([...known, ...taxYearsUntil('UK', known[0] ?? taxYearContaining('UK', todayIso), todayIso)])].sort();
        },
    },
    profile: {
        schema: UkTaxProfileSchema,
        defaults: UK_PROFILE_DEFAULTS,
        fields: [
            { key: 'capitalLossesBroughtForward', kind: 'amount', group: 'optional', step: 100, labelKey: 'tax:jurisdictions.ukProfile.lossesBroughtForward', infoKey: 'tax:jurisdictions.ukProfile.lossesBroughtForwardInfo' },
        ],
    },
    earnedIncome: {
        kinds: ['salary', 'pension', 'unemployment', 'other'],
        natures: {},
        actualExpenses: false,
        documents: ['uk_p60', 'uk_p45'],
        amountHintKey: 'tax:earnedIncome.amountHint.grossPay',
    },
    household: ukHousehold,
    declaration: ukDeclaration,
    windfalls: ukWindfalls,
    reminders: ukReminders,
    whatIf: ukWhatIf,
    rentalKinds: ['let', 'lodger'],
    rentalKindOf: details => (isLet(details) ? 'let' : null),
    rentalChargesApart: () => false,
    rentalFields: kind => (kind === 'lodger' ? ['rents'] : ['rents', 'management', 'insurance', 'repairs', 'condominium', 'otherCosts', 'loanInterest', 'earlierLosses']),
    wrappers: [
        { id: 'GIA', labelKey: 'tax:jurisdictions.wrappers.GIA', treatment: 'taxable' },
        { id: 'ISA', labelKey: 'tax:jurisdictions.wrappers.ISA', treatment: 'exempt' },
        { id: 'LISA', labelKey: 'tax:jurisdictions.wrappers.LISA', treatment: 'exempt' },
        { id: 'SIPP', labelKey: 'tax:jurisdictions.wrappers.SIPP', treatment: 'deferred' },
    ],
    forms: [
        { id: 'SA100', titleKey: 'tax:jurisdictions.forms.sa100', officialUrl: 'https://www.gov.uk/government/publications/self-assessment-tax-return-sa100' },
        { id: 'SA102', titleKey: 'tax:jurisdictions.forms.sa102', officialUrl: 'https://www.gov.uk/government/publications/self-assessment-employment-sa102' },
        { id: 'SA108', titleKey: 'tax:jurisdictions.forms.sa108', officialUrl: 'https://www.gov.uk/government/publications/self-assessment-capital-gains-summary-sa108' },
        { id: 'SA105', titleKey: 'tax:jurisdictions.forms.sa105', officialUrl: 'https://www.gov.uk/government/publications/self-assessment-uk-property-sa105' },
        { id: 'SA106', titleKey: 'tax:jurisdictions.forms.sa106', officialUrl: 'https://www.gov.uk/government/publications/self-assessment-foreign-sa106' },
    ],
    calendar: ukDeadlines,
    compute: (input, { taxYear, profile, subdivisionId, earnedIncome }) => computeUkReport(input, { taxYear, profile, nation: subdivisionId, earnedIncome }),
    simulateGain: simulateUkGain,
    levers: buildUkLevers,
    guide: buildUkGuide,
};

/**
 * The French return of a year, prepared from every source (Epic E58 — TGLA-380 to TGLA-383): the amount of each box,
 * the tax they lead to, and the cheapest of the options the law leaves. Pure: the service gathers the figures.
 *
 * Comparing two ways of declaring is comparing two sets of boxes: every combination of the independent options goes
 * through the whole calculation, so an option that looks good alone but raises another tax is seen.
 */
import type { FrTaxProfile } from '../../../../types/types.backend';
import {
    cheapest, mergeAmounts,
    type AppAmount, type DeclarationCheck, type DeclarationChoice, type DeclarationContext, type DeclarationField, type DeclarationSpec,
    type DeclarationTax, type DeclaredAmount, type ExpectedDocument, type MergedAmount, type SignedPair,
    windfallChecks, windfallIncome,
} from '../../declaration/declaration';
import { earnedIncomeOf } from '../../engine/earnedIncome';
import type { FormBox, FormSheet } from '../../engine/report';
import { ageOn, claimOf, daysOf, isPartnerId, isUnion, jointPartnerOf, livesAlone, livesTogether, partnerDied, partnerIdOf, SELF_ID, type HouseholdYear, type ReturnClaim } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams } from '../../registry/schema';
import { BUSINESS_BOXES, EARLIER_LOSSES, frBusinessChecks, frBusinessChoices } from './businessChoices';
import { BUSINESS_PEOPLE } from './businessIncome';
import { frBusinessAmounts } from './businessReturn';
import { frEarnedIncome, type FrEarnedIncome } from './earnedIncome';
import { filingFactsOf, frFilingDuty } from './filingDuty';
import { FR_FORM_URLS } from './formLinks';
import { countsAsVeteran, filesTogether, frHouseholdIssues, frReturns, frSharesOf, type FrShares } from './household';
import { computeFrIncomeTax, type FrReturn, type FrTaxResult } from './incomeTax';
import { frNotice } from './notice';
import { OVERSEAS_REDUCTIONS } from './overseasInvestment';
import { frRecords } from './records';
import { frRentalAmounts, type FrRentalAmounts, type RentalRegime } from './rentalReturn';

const SENIOR_AGE = 65;
/** Losses on securities are used over the ten following years */
const LOSS_YEARS = 10;
/** A gap of a euro is rounding, not a disagreement */
const ROUNDING = 1;

const SECURITIES: SignedPair = { concept: 'securities_net', gain: 'securities_net_gain', loss: 'securities_net_loss' };
const OVERSEAS: Readonly<Record<string, 'standard' | 'remote'>> = { 971: 'standard', 972: 'standard', 974: 'standard', 973: 'remote', 976: 'remote' };

const euro = (value: number): number => Math.round(value + 1e-7) + 0;

// ---- Boxes the user can fill ----

type FieldRule = readonly [concept: string, step: DeclarationField['step'], kind?: DeclarationField['kind']];

/** Boxes with one column per person: the user, their partner, two dependants */
const PERSONAL: readonly FieldRule[] = [
    ['salaries', 'income'], ['unemployment_benefits', 'income'], ['actual_expenses', 'income'], ['exempt_overtime', 'income'],
    ['pensions', 'income'], ['disability_pensions', 'income'], ['support_received', 'income'], ['withholding_tax', 'income'], ['tax_instalments', 'income'],
];
const SHARED: readonly FieldRule[] = [
    ['life_annuity_under_50', 'income'], ['life_annuity_from_50', 'income'], ['life_annuity_from_60', 'income'], ['life_annuity_from_70', 'income'],
    ['dividends_with_allowance', 'income'], ['other_investment_income', 'income'], ['advance_flat_tax_paid', 'income'],
    ['income_already_taxed_social_deductible_csg', 'income'], ['foreign_tax_credit', 'income'], ['life_insurance_income_over_8_years', 'income'],
    ['securities_net_gain', 'income'], ['securities_net_loss', 'income'], ['pea_early_gain', 'income'], ['crypto_net_gain', 'income'], ['crypto_net_loss', 'income'],
    ['deductible_csg', 'charges'], ['support_adult_child_1', 'charges'], ['support_adult_child_2', 'charges'], ['support_other', 'charges'],
    ['retirement_savings', 'charges'], ['retirement_savings_spouse', 'charges'], ['retirement_savings_cap', 'charges'], ['retirement_savings_cap_spouse', 'charges'],
    ['aid_donations', 'charges'], ['aid_donations_raised_cap', 'charges'], ['donations', 'charges'], ['home_services', 'charges'],
    ['union_dues', 'charges'], ['union_dues_spouse', 'charges'],
    ['childcare_child_1', 'charges'], ['childcare_child_2', 'charges'], ['childcare_child_3', 'charges'],
    ['childcare_shared_child_1', 'charges'], ['childcare_shared_child_2', 'charges'], ['childcare_shared_child_3', 'charges'],
    ['lower_secondary_children', 'charges', 'count'], ['upper_secondary_children', 'charges', 'count'], ['higher_education_children', 'charges', 'count'],
    ['lower_secondary_shared_children', 'charges', 'count'], ['upper_secondary_shared_children', 'charges', 'count'], ['higher_education_shared_children', 'charges', 'count'],
    ['credits_advance', 'charges'],
    ...[...OVERSEAS_REDUCTIONS, 'overseas_business_credit'].map((concept): FieldRule => [concept, 'charges']),
];
/** Worked out from the let properties and SCPI parts when there are some, typed otherwise (a sheet already filled) */
const BARE_LETTING = [
    'micro_property_income', 'foreign_micro_property_income', 'property_income', 'foreign_property_income', 'property_deficit_on_property_income', 'property_deficit_on_total_income',
    'earlier_property_deficits', 'income_with_french_tax_credit',
] as const;
/** Homes let bare and SCPI parts: property income, on the same lines */
const isPropertyIncome = ({ kind }: { kind: string }): boolean => kind === 'unfurnished' || kind === 'scpi';
const FURNISHED_BOXES = ['furnished_long_term_receipts', 'furnished_tourist_classified_receipts', 'furnished_tourist_unclassified_receipts', 'furnished_real_profit', 'furnished_real_deficit'];
const FURNISHED_LETTING = FURNISHED_BOXES.flatMap(concept => BUSINESS_PEOPLE.map(column => `${concept}${column}`));

const PERSONAL_CONCEPTS = new Set(PERSONAL.map(([concept]) => concept));
/** One column for all the dependants together */
const GROUPED_CONCEPTS = new Set([...BUSINESS_BOXES, ...FURNISHED_BOXES]);

// ---- One return ----

interface Amount extends MergedAmount {
    memberId?: string;
    derived?: DeclaredAmount['derived'];
}

interface Prepared {
    data: DeclarationContext;
    /** The person of the first column */
    main: string;
    shares: FrShares;
    couple: boolean;
    earned: FrEarnedIncome;
    /** Amounts no choice changes */
    fixed: Amount[];
    /** Boxes the businesses fill */
    business: Record<string, number>;
    /** Actual costs, by column */
    costs: Map<string, { amount: number; memberId: string; manual: boolean }>;
    rentalsOf(regimes: { unfurnished: RentalRegime; furnished: RentalRegime }): FrRentalAmounts;
    options: Record<string, string[]>;
    amountsOf(choice: Readonly<Record<string, string>>): Record<string, number>;
    taxOf(choice: Readonly<Record<string, string>>): FrTaxResult;
}

const costsChoice = (memberId: string, main: string): string => (memberId === main ? 'expenses' : `expenses:${memberId}`);

/** The column of the return a person's income goes in; a third dependant shares the last one, as the form asks. */
function columnOf(memberId: string, main: string, people: readonly string[]): string {
    if (memberId === main) return '';
    if (isPartnerId(memberId)) return '_spouse';
    return people.filter(id => id !== main && !isPartnerId(id)).indexOf(memberId) <= 0 ? '_dependant_1' : '_dependant_2';
}

/** The same on the 2042-C-PRO, where every dependant shares one column. */
const businessColumnOf = (memberId: string, main: string): string => (memberId === main ? '' : isPartnerId(memberId) ? '_spouse' : '_dependant_1');

/** Shares typed in the settings, while the household is not described. */
function profileShares(profile: Partial<FrTaxProfile>): FrShares {
    const base = profile.familyStatus === 'married' || profile.familyStatus === 'pacs' ? 2 : 1;
    const shares = Math.max(base, profile.fiscalShares ?? base);
    return { shares, base, ordinaryHalves: (shares - base) * 2, loneParentHalves: 0, disabilityHalves: 0, formerLoneParent: false, widowed: false, survivor: false };
}

const ONE_SHARE: FrShares = profileShares({ familyStatus: 'single', fiscalShares: 1 });

const isFrench = (context: DeclarationContext, instituteId: string | undefined): boolean =>
    context.institutions.some(({ id, country }) => id === instituteId && country?.toUpperCase() === 'FR');

/** What the report of the year puts in each box, by institution, and what French banks have most likely taken already. */
function investmentAmounts(context: DeclarationContext, params: FrParams): AppAmount[] {
    const instituteOf = new Map(context.accounts.map(account => [account.id, account.instituteId]));
    const parts = new Map<string, AppAmount>();
    const add = (concept: string, amount: number, instituteId: string | undefined, estimated?: boolean): void => {
        const key = `${concept}|${instituteId ?? ''}`;
        const part = parts.get(key) ?? { concept, amount: 0, ...(instituteId ? { instituteId } : {}), ...(estimated ? { estimated } : {}) };
        part.amount += amount;
        parts.set(key, part);
    };
    for (const line of context.report.sections.flatMap(section => section.lines)) {
        if (!line.box || line.kind === 'exempt') continue;
        const institute = line.accountId ? instituteOf.get(line.accountId) : undefined;
        add(line.box, line.result, institute);
        if (line.box !== 'dividends_with_allowance' && line.box !== 'other_investment_income') continue;
        if (isFrench(context, institute)) {
            add('income_already_taxed_social_deductible_csg', line.result, institute, true);
            add('advance_flat_tax_paid', line.result * params.pfu.incomeTax.value, institute, true);
        } else if (line.tax) add('foreign_tax_credit', line.tax, institute, true);
    }
    for (const box of context.report.forms.filter(form => form.formId === '2042-C').flatMap(form => form.boxes)) {
        if (box.boxId === '3AN') add('crypto_net_gain', box.amount, undefined);
        if (box.boxId === '3BN') add('crypto_net_loss', box.amount, undefined);
    }
    return [...parts.values()].filter(({ amount }) => amount !== 0);
}

function earnedAmounts(earned: FrEarnedIncome, main: string, estimated: boolean): AppAmount[] {
    const people = earned.people.map(person => person.memberId);
    return earned.people.flatMap(person => {
        const column = columnOf(person.memberId, main, people);
        const values: Array<[string, number]> = [
            ['salaries', person.salaries], ['unemployment_benefits', person.unemployment], ['pensions', person.pensions],
            ['disability_pensions', person.disabilityPensions], ['support_received', person.supportReceived], ['withholding_tax', person.taxWithheld],
        ];
        // Zero is an answer when an exemption covers the whole salary: the pre-filled amount must not come back
        return values.filter(([concept, amount]) => amount > 0 || (concept === 'salaries' && person.gross > 0))
            .map(([concept, amount]) => ({ concept: `${concept}${column}`, amount, ...(estimated ? { estimated } : {}) }));
    });
}

/** Part of the year's days a return covers: all of them, except the year of a death. */
const partOfYear = ({ period, taxYear }: DeclarationContext): number => (period ? daysOf(period) / daysOf({ start: `${taxYear}-01-01`, end: `${taxYear}-12-31` }) : 1);

/** Adult children the user pays support to, in the order of boxes 6EL and 6EM: whether each has a family only they help. */
const familiesHelped = ({ household, householdMembers }: DeclarationContext): boolean[] =>
    (household?.dependants ?? []).filter(({ memberId, care, supportPaid, livesWithUs }) => care === 'supported' && ((supportPaid ?? 0) > 0 || Boolean(livesWithUs))
        && householdMembers.find(member => member.id === memberId)?.relation === 'child').map(({ supportsFamily }) => Boolean(supportsFamily));

/** Schooling of the children, support paid to adults or to a child's other parent, from the household. */
function familyAmounts(context: DeclarationContext, params: FrParams): AppAmount[] {
    const { household } = context;
    if (!household || household.filing === 'attached') return [];
    const part = partOfYear(context);
    const totals = new Map<string, number>();
    const add = (concept: string, amount: number): void => { if (amount > 0) totals.set(concept, (totals.get(concept) ?? 0) + amount); };
    const levels = { lower_secondary: 'lower_secondary', upper_secondary: 'upper_secondary', higher: 'higher_education' } as const;
    let adults = 0;
    for (const dependant of household.dependants) {
        if (dependant.care === 'other_parent') add('support_other', (dependant.supportPaid ?? 0) * part);
        else if (dependant.care === 'supported') {
            const amount = ((dependant.supportPaid ?? 0) + (dependant.livesWithUs ? params.familySupport.hostedChildFlat.value : 0)) * part;
            const child = context.householdMembers.find(member => member.id === dependant.memberId)?.relation === 'child';
            if (child && amount > 0) adults += 1;
            if (!child) add('support_other', amount);
            else if (adults <= 2) add(`support_adult_child_${adults}`, Math.min(amount, params.familySupport.adultChildCap.value * (dependant.supportsFamily ? 2 : 1)));
        } else if (dependant.schooling && dependant.care !== 'attached_family') add(`${levels[dependant.schooling]}_${dependant.care === 'shared' ? 'shared_' : ''}children`, 1);
    }
    return [...totals].map(([concept, amount]) => ({ concept, amount, ...(part < 1 && concept.startsWith('support_') ? { estimated: true } : {}) }));
}

/** How many people of each kind the household counts: boxes F to R. */
function dependantCounts(context: DeclarationContext): Record<string, number> {
    const { household } = context;
    if (!household || household.filing === 'attached') return {};
    const isOther = (memberId: string): boolean => context.householdMembers.find(member => member.id === memberId)?.relation === 'other';
    const count = (test: (dependant: HouseholdYear['dependants'][number]) => boolean): number => household.dependants.filter(test).length;
    const family = household.dependants.filter(({ care }) => care === 'attached_family').reduce((sum, { familySize }) => sum + Math.max(1, familySize ?? 1), 0);
    const counts: Record<string, number> = {
        dependent_children: count(({ care, memberId }) => care === 'full' && !isOther(memberId)),
        disabled_children: count(({ care, memberId, disabled }) => care === 'full' && !isOther(memberId) && Boolean(disabled)),
        shared_children: count(({ care }) => care === 'shared'),
        disabled_shared_children: count(({ care, disabled }) => care === 'shared' && Boolean(disabled)),
        disabled_dependants: count(({ care, memberId }) => care === 'full' && isOther(memberId)),
        attached_adult_children: count(({ care }) => care === 'attached'),
        attached_family_members: family,
    };
    return Object.fromEntries(Object.entries(counts).filter(([, value]) => value > 0));
}

function seniorsOf(context: DeclarationContext, main: string, couple: boolean): number {
    const { household } = context;
    const senior = (id: string, disabled: boolean | undefined): boolean =>
        Boolean(disabled) || (context.birthDates[id] !== undefined && ageOn(context.birthDates[id], `${context.taxYear}-12-31`) >= SENIOR_AGE);
    return Number(senior(main, household?.disabled)) + Number(couple && senior(partnerIdOf(household ?? {}), household?.partnerDisabled));
}

/** Retirement savings paid from that age on are no longer deductible (since 2026): the user, then their partner. */
function retirementReliefEnded({ birthDates, household, taxYear }: DeclarationContext, main: string, params: FrParams): readonly [boolean, boolean] {
    const limit = params.credits.retirementSavings.noReliefFromAge?.value;
    const past = (id: string): boolean => limit !== undefined && birthDates[id] !== undefined && ageOn(birthDates[id], `${taxYear}-01-01`) >= limit;
    return [past(main), past(partnerIdOf(household ?? {}))];
}

function prepare(context: DeclarationContext, params: FrParams): Prepared {
    const { taxYear, answers, household, main = SELF_ID } = context;
    const data = context;
    const shares = (household ? frSharesOf(context.householdMembers, household, context.taxYear) : profileShares(context.profile)) ?? ONE_SHARE;
    // The survivor has the shares of a couple, and every allowance of a person alone
    const couple = shares.base === 2 && !shares.survivor;
    // A statement covers the whole year, and last year's notice was used by the couple: neither fits what follows a death
    const documents = context.period ? [] : context.documents;
    const previousNotice = context.period && context.period.start > `${taxYear}-01-01` ? undefined : context.previousNotice;
    const earned = frEarnedIncome(data.earnedIncome, params.earnedIncome, { youth: params.youth, taxYear, birthDates: context.birthDates });
    const people = data.earnedIncome.people.map(person => person.memberId);

    const present = { unfurnished: data.rentals.some(isPropertyIncome), furnished: data.rentals.some(rental => !isPropertyIncome(rental)) };
    const business = frBusinessAmounts(data.businesses, params, memberId => (couple || !isPartnerId(memberId) ? businessColumnOf(memberId, main) : ''));
    const derived = new Set<string>([
        ...(present.unfurnished ? BARE_LETTING : []), ...(present.furnished ? FURNISHED_LETTING : []), ...Object.keys(business),
        ...(data.businesses.length > 0 ? BUSINESS_BOXES.flatMap(concept => BUSINESS_PEOPLE.map(column => `${concept}${column}`)) : []),
    ]);
    const signed = (concept: string): string => (concept === SECURITIES.gain || concept === SECURITIES.loss ? SECURITIES.concept : concept);

    const app: AppAmount[] = [
        ...earnedAmounts(earned, main, data.earnedIncome.estimated || Boolean(data.earnedIncome.prorated)),
        ...investmentAmounts(context, params),
        ...familyAmounts(context, params),
        ...context.spotted,
        ...windfallIncome(context),
    ];
    const typed = answers.amounts;
    const manual = Object.fromEntries(Object.entries(typed).filter(([concept]) => !derived.has(concept) && !concept.startsWith('actual_expenses') && signed(concept) === concept));
    const merged = mergeAmounts({ app, documents, manual, keepApp: answers.keepApp.map(signed), signed: SECURITIES })
        .filter(({ concept }) => !derived.has(concept) && !concept.startsWith('actual_expenses'));

    // Securities: the losses of earlier years come off the gain, and what is left goes in one of the two boxes
    const reported = data.report.sections.flatMap(section => section.figures).find(({ key }) => key === 'lossesBroughtForward')?.amount ?? 0;
    const noticed = Object.entries(previousNotice?.facts?.securitiesLosses ?? {}).filter(([year]) => Number(year) >= Number(taxYear) - LOSS_YEARS).reduce((sum, [, amount]) => sum + amount, 0);
    const carried = reported > 0 ? reported : noticed;
    const boxed = (net: number): number => (net > 0 ? Math.max(0, net - carried) : net);
    const fixed: Amount[] = merged.flatMap(({ concept, ...rest }): Amount[] => {
        if (concept !== SECURITIES.concept) return [{ concept, ...rest }];
        const amount = boxed(rest.amount);
        const loss = amount < 0;
        const side = (value: number | undefined): number | undefined => (value === undefined ? undefined : Math.max(0, loss ? -boxed(value) : boxed(value)));
        return [{
            ...rest, concept: loss ? SECURITIES.loss : SECURITIES.gain, amount: Math.abs(amount),
            ...(rest.app !== undefined ? { app: side(rest.app) } : {}), ...(rest.statement !== undefined ? { statement: side(rest.statement) } : {}),
            ...(rest.prefilled !== undefined ? { prefilled: Math.max(0, loss ? -rest.prefilled : rest.prefilled) } : {}),
        }];
    });
    for (const concept of [SECURITIES.gain, SECURITIES.loss]) {
        if (typed[concept] === undefined) continue;
        const known = fixed.findIndex(item => item.concept === concept);
        const before = known >= 0 ? fixed.splice(known, 1)[0] : undefined;
        const gap = before && (before.app ?? before.amount) !== typed[concept] ? { app: before.app ?? before.amount } : {};
        fixed.push({ concept, amount: typed[concept], source: 'manual', ...gap });
    }
    const valueOf = (concept: string): number => fixed.find(item => item.concept === concept)?.amount ?? 0;
    // Limits printed on last year's notice, only useful to someone who paid into a plan
    ['', '_spouse'].forEach((who, index) => {
        const limit = previousNotice?.facts?.retirementCaps?.[index];
        if (limit !== undefined && valueOf('retirement_savings') + valueOf('retirement_savings_spouse') > 0 && !fixed.some(({ concept }) => concept === `retirement_savings_cap${who}`)) {
            fixed.push({ concept: `retirement_savings_cap${who}`, amount: limit, source: 'document', documents: [previousNotice?.issuer ?? ''] });
        }
    });

    const costs: Prepared['costs'] = new Map();
    for (const person of data.earnedIncome.people) {
        const column = columnOf(person.memberId, main, people);
        const byHand = typed[`actual_expenses${column}`];
        const amount = byHand ?? person.actualExpenses ?? 0;
        if (amount > 0) costs.set(column, { amount, memberId: person.memberId, manual: true });
    }

    const earlierDeficits = previousNotice?.facts?.propertyDeficits ?? 0;
    const cache = new Map<string, FrRentalAmounts>();
    const rentalsOf: Prepared['rentalsOf'] = regimes => {
        const key = `${regimes.unfurnished}|${regimes.furnished}`;
        const known = cache.get(key);
        if (known) return known;
        const result = frRentalAmounts(data.rentals, taxYear, regimes, couple);
        if (present.unfurnished && earlierDeficits > 0 && result.amounts.earlier_property_deficits === undefined) result.amounts.earlier_property_deficits = earlierDeficits;
        cache.set(key, result);
        return result;
    };

    const { microAvailable } = rentalsOf({ unfurnished: 'micro', furnished: 'micro' });
    const invested = [SECURITIES.gain, 'dividends_with_allowance', 'other_investment_income', 'pea_early_gain'].some(concept => valueOf(concept) > 0);
    const options: Record<string, string[]> = {
        ...(invested ? { investments: ['flat', 'scale'] } : {}),
        ...(valueOf('crypto_net_gain') > 0 ? { crypto: ['flat', 'scale'] } : {}),
        ...Object.fromEntries([...costs.values()].map(({ memberId }) => [costsChoice(memberId, main), ['standard', 'actual']])),
        ...(present.unfurnished && microAvailable.unfurnished ? { unfurnished: ['micro', 'real'] } : {}),
        ...(present.furnished && microAvailable.furnished ? { furnished: ['micro', 'real'] } : {}),
        // Limits as a share of the income only matter once the fixed ones are reached
        ...(OVERSEAS_REDUCTIONS.reduce((sum, concept) => sum + valueOf(concept), 0) > params.overseasInvestment.otherCap.value ? { overseas: ['fixed', 'share'] } : {}),
    };

    const base = { ...dependantCounts(context), ...Object.fromEntries([...fixed.map(({ concept, amount }) => [concept, amount] as const), ...Object.entries(business)].map(([concept, amount]) => [concept, euro(amount)])) };
    const other = earned.people.reduce((sum, person) => sum + person.other, 0);
    if (other > 0) base.other_income = euro(other);
    const amountsOf: Prepared['amountsOf'] = choice => ({
        ...base,
        ...(choice.overseas === 'share' ? { overseas_income_share_option: 1 } : {}),
        ...Object.fromEntries([...costs].filter(([, { memberId }]) => choice[costsChoice(memberId, main)] === 'actual').map(([column, { amount }]) => [`actual_expenses${column}`, euro(amount)])),
        ...Object.fromEntries(Object.entries(rentalsOf(regimesOf(choice)).amounts).map(([concept, amount]) => [concept, euro(amount)])),
    });
    const seniors = seniorsOf(context, main, couple);
    const taxOf: Prepared['taxOf'] = choice => computeFrIncomeTax({
        shares, couple, amounts: amountsOf(choice), progressiveScale: choice.investments === 'scale', cryptoProgressiveScale: choice.crypto === 'scale',
        overseas: OVERSEAS[context.subdivisionId ?? ''] ?? null, seniors, familiesHelped: familiesHelped(context),
        retirementReliefEnded: retirementReliefEnded(context, main, params),
    }, params);
    return { data, main, shares, couple, earned, fixed, business, costs, rentalsOf, options, amountsOf, taxOf };
}

/** Where micro is not open, only the actual regime is left: the amounts fall back to it by themselves. */
const regimesOf = (choice: Readonly<Record<string, string>>): { unfurnished: RentalRegime; furnished: RentalRegime } =>
    ({ unfurnished: choice.unfurnished === 'real' ? 'real' : 'micro', furnished: choice.furnished === 'real' ? 'real' : 'micro' });

const LEGAL: Readonly<Record<string, string>> = {
    investments: 'CGI, art. 200 A', crypto: 'CGI, art. 200 C', expenses: 'CGI, art. 83, 3°', unfurnished: 'CGI, art. 32', furnished: 'CGI, art. 50-0',
    overseas: 'CGI, art. 199 undecies D', filing: 'CGI, art. 6, 3', union: 'CGI, art. 6, 5', children: 'CGI, art. 194 et 196',
};

// ---- Choices made with someone else ----

const spread = (totals: readonly number[]): number => Math.max(...totals) - Math.min(...totals);
const bestOf = (options: ReadonlyArray<{ value: string; total?: number }>): string | undefined =>
    options.every(({ total }) => total !== undefined) ? options.reduce((best, one) => (Math.round(((best.total ?? 0) - (one.total ?? 0)) * 100) > 0 ? one : best)).value : undefined;

/** People an attached return brings to the parents' one; a child in shared custody counts for half. */
const peopleAttached = ({ status, dependants }: HouseholdYear): number =>
    1 + Number(isUnion(status)) + dependants.reduce((sum, { care }) => sum + (care === 'full' || care === 'attached' ? 1 : care === 'shared' ? 1 / 2 : 0), 0);

/** The figures of an attached person or couple, moved to the columns of their parents' dependants. */
function attachedConcept(concept: string): string {
    if (PERSONAL_CONCEPTS.has(concept)) return `${concept}_dependant_1`;
    const own = concept.replace(/_spouse$/, '');
    if (GROUPED_CONCEPTS.has(own)) return `${own}_dependant_1`;
    return own !== concept && PERSONAL_CONCEPTS.has(own) ? `${own}_dependant_2` : concept;
}

/** Alone, alone with support from the parents, or on the parents' return: their tax and the user's together. */
function filingChoice(context: DeclarationContext, prepared: Prepared, choice: Readonly<Record<string, string>>, attachable: boolean, params: FrParams): DeclarationChoice | null {
    const { household } = context;
    if (!household || !attachable || prepared.main !== SELF_ID || context.period) return null;
    // The user's own return, the one they would file if they were not attached
    const mine = household.filing === 'attached' ? prepare({ ...context, household: { ...household, filing: 'own' } }, params) : prepared;
    const amounts = mine.amountsOf(choice);
    const people = peopleAttached(household);
    const family = people > 1;
    const support = params.familySupport.adultChildCap.value * (family ? 2 : 1);
    const chosen = household.filing === 'attached' ? 'attached' : (amounts.support_received ?? 0) > 0 ? 'support' : 'own';
    const common = { id: 'filing', chosen, advisory: true, settledIn: 'household' as const, params: { support }, legalRef: LEGAL.filing, officialUrl: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F3085' };
    const { parents } = household;
    if (!parents) return { ...common, saving: 0, options: [{ value: 'own' }, { value: 'support' }, { value: 'attached' }] };

    const base: 1 | 2 = parents.couple ? 2 : 1;
    const parentShares = (extra: number): FrShares => {
        const shares = Math.max(base, parents.shares) + extra;
        return { ...ONE_SHARE, shares, base, ordinaryHalves: (shares - base) * 2 };
    };
    const parentsTax = (income: number, extra: number, more: Record<string, number> = {}): number =>
        computeFrIncomeTax({ shares: parentShares(extra), couple: parents.couple, amounts: { ...more, other_income: Math.max(0, income) }, progressiveScale: false, cryptoProgressiveScale: false }, params).total;
    const alone = (received: number): number => {
        const ret: FrReturn = { shares: mine.shares, couple: mine.couple, amounts: { ...amounts, support_received: received }, progressiveScale: choice.investments === 'scale', cryptoProgressiveScale: choice.crypto === 'scale' };
        return computeFrIncomeTax(ret, params).total;
    };
    // Someone on their own counts for a half share, a whole one from the third; a family for an allowance, never a share
    const extra = family ? 0 : parents.shares - base >= 1 ? 1 : 1 / 2;
    const counted = new Set([...Object.keys(dependantCounts({ ...context, household: { ...household, filing: 'own' } })), 'other_income', 'support_received', 'support_received_spouse']);
    const moved: Record<string, number> = {};
    for (const [concept, amount] of Object.entries(amounts)) {
        // Both of a couple can end up in the same column
        if (!counted.has(concept)) moved[attachedConcept(concept)] = (moved[attachedConcept(concept)] ?? 0) + amount;
    }
    const withThem = {
        ...moved,
        ...(family ? { attached_family_members: people } : { attached_adult_children: 1, ...(household.studying ? { higher_education_children: 1 } : {}) }),
    };
    const options = [
        { value: 'own', total: parentsTax(parents.taxableIncome, 0) + alone(0) },
        { value: 'support', total: parentsTax(parents.taxableIncome - support, 0) + alone(support) },
        { value: 'attached', total: parentsTax(parents.taxableIncome + (amounts.other_income ?? 0), extra, withThem) },
    ];
    return { ...common, options, best: bestOf(options), saving: spread(options.map(({ total }) => total)) };
}

/** What a return costs once every option it is free to take is the cheapest one. */
function lowestTotal(context: DeclarationContext, params: FrParams): number {
    const prepared = prepare(context, params);
    return cheapest(prepared.options, choice => prepared.taxOf(choice).total).total;
}

type Couple = NonNullable<DeclarationContext['couple']>;
type Claims = Readonly<Record<string, ReturnClaim>>;

/** Children both parents could count: only they may move from one return to the other. */
const movableChildren = (year: HouseholdYear): HouseholdYear['dependants'] =>
    year.dependants.filter(({ childOf, care }) => childOf === 'both' && (care === 'full' || care === 'attached' || care === 'attached_family'));

/** The two returns of a couple added up, once the children are shared out in a given way; their income follows them. */
function apartTotal(context: DeclarationContext, couple: Couple, claims: Claims, params: FrParams): number {
    const { year, own, partner } = couple;
    const dependants = year.dependants.map(dependant => (claims[dependant.memberId] ? { ...dependant, claimedBy: claims[dependant.memberId] } : dependant));
    const plans = frReturns(context.householdMembers, { ...year, separateReturns: true, dependants }, context.taxYear);
    const income = [own.earnedIncome, partner.earnedIncome];
    return plans.reduce((sum, plan) => {
        const side = plan.id === 'partner' ? partner : own;
        return sum + lowestTotal({ ...side, household: plan.household, members: plan.members, earnedIncome: earnedIncomeOf(income, plan.members) }, params);
    }, 0);
}

/** Every way to split some children between their parents, one at least on each side. */
function splits(ids: readonly string[]): Claims[] {
    const all = ids.reduce<Array<Record<string, ReturnClaim>>>((list, id) => list.flatMap(one => [{ ...one, [id]: 'self' as const }, { ...one, [id]: 'partner' as const }]), [{}]);
    return all.filter(claims => new Set(Object.values(claims)).size > 1);
}
/** Beyond that, trying every split would take too long for what it brings */
const MOST_SPLIT_CHILDREN = 5;

type ChildrenOption = { value: string; total: number; claims?: DeclarationChoice['options'][number]['claims'] };
/** Both returns ask the same question: it is worked out once for the couple */
const childrenOptionsOf = new WeakMap<Couple, ChildrenOption[]>();

/** Who counts the children of both parents, when they file apart: one, the other, some each, or a half each. */
function childrenOptions(context: DeclarationContext, couple: Couple, params: FrParams): ChildrenOption[] {
    const known = childrenOptionsOf.get(couple) ?? compareClaims(context, couple, params);
    childrenOptionsOf.set(couple, known);
    return known;
}

function compareClaims(context: DeclarationContext, couple: Couple, params: FrParams): ChildrenOption[] {
    const children = movableChildren(couple.year);
    if (children.length === 0) return [];
    const ids = children.map(({ memberId }) => memberId);
    const allTo = (claim: ReturnClaim): Claims => Object.fromEntries(ids.map(id => [id, claim]));
    const totalOf = (claims: Claims): number => apartTotal(context, couple, claims, params);
    const best = ids.length <= MOST_SPLIT_CHILDREN
        ? splits(ids).map(claims => ({ claims, total: totalOf(claims) })).reduce<{ claims: Claims; total: number } | null>((lowest, one) => (!lowest || one.total < lowest.total ? one : lowest), null)
        : null;
    return [
        { value: 'self', total: totalOf(allTo('self')) },
        { value: 'partner', total: totalOf(allTo('partner')) },
        ...(best ? [{ value: 'split', total: best.total, claims: ids.map(memberId => ({ memberId, claim: best.claims[memberId] })) }] : []),
        // An adult is attached to one of the two returns only
        ...(children.every(({ care }) => care === 'full') ? [{ value: 'shared', total: totalOf(allTo('shared')) }] : []),
    ];
}

function childrenChoice(context: DeclarationContext, params: FrParams): DeclarationChoice | null {
    const { couple } = context;
    if (!couple || (isUnion(couple.year.status) && !couple.year.separateReturns)) return null;
    const options = childrenOptions(context, couple, params);
    if (options.length === 0) return null;
    const current = new Set(movableChildren(couple.year).map(claimOf));
    return {
        id: 'children', options, best: bestOf(options), chosen: current.size === 1 ? [...current][0] : 'split', saving: spread(options.map(({ total }) => total)),
        advisory: true, settledIn: 'household', legalRef: LEGAL.children, officialUrl: 'https://www.impots.gouv.fr/particulier/questions/nous-sommes-concubins-qui-declare-les-enfants',
    };
}

function unionChoice(context: DeclarationContext, params: FrParams): DeclarationChoice | null {
    const { couple } = context;
    if (!couple?.joint) return null;
    const children = childrenOptions(context, couple, params).map(({ total }) => total);
    const options = [
        { value: 'joint', total: lowestTotal(couple.joint, params) },
        { value: 'separate', total: children.length > 0 ? Math.min(...children) : apartTotal(context, couple, {}, params) },
    ];
    return {
        id: 'union', options, best: bestOf(options), chosen: couple.year.separateReturns ? 'separate' : 'joint', saving: spread(options.map(({ total }) => total)),
        advisory: true, settledIn: 'household', legalRef: LEGAL.union,
    };
}

// ---- What to show ----

type RegistryBox = { formId: string; boxId: string; concept: string };
const TICK_KEY = 'tax:report.foreign.tick';

const boxLabel = ({ formId, boxId }: RegistryBox): string => `tax:report.boxes.${formId}.${boxId}`;

function fieldsOf(context: DeclarationContext, prepared: Prepared, boxOf: ReadonlyMap<string, RegistryBox>, shown: ReadonlySet<string>): DeclarationField[] {
    const people = prepared.data.earnedIncome.people.map(person => person.memberId);
    const members = [...new Set([prepared.main, ...(prepared.data.members ?? []), ...people, ...prepared.data.businesses.map(({ holderId }) => holderId ?? SELF_ID).filter(id => jointPartnerOf(id) === null)])];
    const columns = new Map<string, string>();
    for (const memberId of members) {
        const column = columnOf(memberId, prepared.main, members);
        if (!columns.has(column)) columns.set(column, memberId);
    }
    const letting = [
        ...(prepared.data.rentals.some(isPropertyIncome) ? [] : BARE_LETTING),
        ...(prepared.data.rentals.some(rental => !isPropertyIncome(rental)) ? [] : FURNISHED_LETTING.filter(concept => !concept.endsWith('_dependant_1') || columns.has('_dependant_1'))),
    ];
    const rules: Array<{ rule: FieldRule; memberId?: string }> = [
        ...PERSONAL.flatMap(([concept, step]) => [...columns].map(([column, memberId]) => ({ rule: [`${concept}${column}`, step] as const, memberId }))),
        ...BUSINESS_BOXES.flatMap(concept => BUSINESS_PEOPLE.flatMap(column => {
            const memberId = members.find(id => businessColumnOf(id, prepared.main) === column);
            const wanted = prepared.data.businesses.length === 0 ? memberId !== undefined : shown.has(`${concept}${column}`);
            return wanted ? [{ rule: [`${concept}${column}`, 'income'] as const, memberId }] : [];
        })),
        ...EARLIER_LOSSES.map(concept => ({ rule: [concept, 'income'] as const })),
        ...SHARED.map(rule => ({ rule })),
        ...[...new Set([...letting, ...[...BARE_LETTING, ...FURNISHED_LETTING].filter(concept => shown.has(concept))])].map(concept => ({ rule: [concept, 'income'] as const })),
    ];
    return rules.flatMap(({ rule: [concept, step, kind], memberId }) => {
        const box = boxOf.get(concept);
        if (!box || (concept.endsWith('_spouse') && !prepared.couple && !shown.has(concept))) return [];
        return [{ concept, formId: box.formId, boxId: box.boxId, labelKey: boxLabel(box), step, kind: kind ?? 'amount', ...(memberId && memberId !== prepared.main ? { memberId } : {}) }];
    });
}

/** Family situation: the boxes ticked or counted at the top of the 2042. */
function situationBoxes(context: DeclarationContext, boxOf: ReadonlyMap<string, RegistryBox>): FormBox[] {
    const { household } = context;
    if (!household || household.filing === 'attached') return [];
    const status = { single: 'never_married', married: 'married', civil_partnership: 'civil_partnership', divorced: 'divorced', widowed: 'widowed' }[household.status];
    const counts = dependantCounts(context);
    const inCharge = Object.keys(counts).length > 0;
    // The survivor already has the shares of the couple
    const alone = livesAlone(household) && !partnerDied(household);
    const ticks = [
        status,
        ...(household.unionDate && household.separateReturns ? ['separate_returns_option'] : []),
        ...(alone && inCharge ? ['single_parent'] : []),
        ...(alone && !inCharge && household.raisedChildAlone ? ['former_single_parent'] : []),
        ...(household.disabled ? ['disability'] : []),
        ...(countsAsVeteran(context.householdMembers, household, context.taxYear) ? [filesTogether(household) ? 'veteran_couple' : 'veteran'] : []),
        ...(household.warWidow && !filesTogether(household) ? ['war_widow'] : []),
    ];
    const dates = isUnion(household.status)
        ? [['union_date', household.unionDate], ['death_date', household.deathDate]] as const
        : [['separation_date', household.separationDate]] as const;
    const make = (concept: string, rest: Partial<FormBox>): FormBox[] => {
        const box = boxOf.get(concept);
        return box ? [{ boxId: box.boxId, labelKey: boxLabel(box), amount: 0, confidence: 'determined', steps: [], ...rest }] : [];
    };
    return [
        ...ticks.flatMap(concept => make(concept, { kind: 'text', textKey: TICK_KEY })),
        ...dates.flatMap(([concept, day]) => (day ? make(concept, { kind: 'text', text: day.split('-').reverse().join('/') }) : [])),
        ...Object.entries(counts).flatMap(([concept, amount]) => make(concept, { kind: 'count', amount })),
    ];
}

const FORM_ORDER = ['2042', '2042-C', '2042-RICI', '2042-C-PRO', '2044', '2042-IOM'];
/** Options a box of the return is ticked for */
const TICKED = [['investments', 'scale', 'progressive_scale_option'], ['crypto', 'scale', 'crypto_progressive_scale_option'], ['overseas', 'share', 'overseas_income_share_option']] as const;

function formsOf(context: DeclarationContext, amounts: readonly DeclaredAmount[], choice: Readonly<Record<string, string>>, sheets: FrRentalAmounts['sheets'], boxes: readonly RegistryBox[]): FormSheet[] {
    const boxOf = new Map(boxes.map(box => [box.concept, box]));
    const forms = new Map<string, FormSheet>();
    const sheet = (formId: string): FormSheet => {
        const existing = forms.get(formId) ?? { formId, officialUrl: FR_FORM_URLS[formId], boxes: [] };
        forms.set(formId, existing);
        return existing;
    };
    sheet('2042').boxes.push(...situationBoxes(context, boxOf));
    for (const { concept, formId, boxId, labelKey, amount, source, kind } of amounts) {
        if (amount === 0 && concept !== 'salaries') continue;
        sheet(formId).boxes.push({ boxId, labelKey, amount, confidence: source === 'estimate' ? 'estimated' : 'determined', steps: [], ...(kind === 'count' ? { kind } : {}) });
    }
    for (const [option, value, concept] of TICKED) {
        const box = boxOf.get(concept);
        if (choice[option] === value && box) sheet(box.formId).boxes.push({ boxId: box.boxId, labelKey: boxLabel(box), amount: 0, kind: 'text', textKey: TICK_KEY, confidence: 'determined', steps: [] });
    }
    const lineBoxes = new Map(boxes.filter(box => box.formId === '2044').map(box => [box.concept, box]));
    if (sheets.length > 0) {
        sheet('2044').rows = sheets.map(({ rentalId, name, lines }) => ({
            key: rentalId, title: name,
            boxes: Object.entries(lines).flatMap(([concept, amount]): FormBox[] => {
                const box = lineBoxes.get(concept);
                return box ? [{ boxId: box.boxId, labelKey: boxLabel(box), amount: euro(amount), confidence: 'determined', steps: [] }] : [];
            }),
        }));
    }
    // Forms the year's report fills on its own: digital assets one by one, objects, accounts abroad
    for (const form of context.report.forms) {
        if (form.formId === '2042') sheet('2042').boxes.push(...form.boxes.filter(box => box.kind === 'text'));
        else if (form.formId !== '2042-C') forms.set(form.formId, form);
    }
    const rank = (formId: string): number => (FORM_ORDER.includes(formId) ? FORM_ORDER.indexOf(formId) : FORM_ORDER.length);
    return [...forms.values()].filter(form => form.boxes.length > 0 || (form.rows?.length ?? 0) > 0).sort((a, b) => rank(a.formId) - rank(b.formId));
}

function expectedDocuments(context: DeclarationContext, earned: FrEarnedIncome): ExpectedDocument[] {
    const { documents, taxYear, report, accounts, institutions, rentals, properties } = context;
    const received = (kind: string): boolean => documents.some(document => document.kind === kind);
    const incomeAccounts = new Set(report.sections.flatMap(section => section.lines).filter(line => line.box && line.kind !== 'exempt').map(line => line.accountId));
    const paying = new Set(accounts.filter(account => incomeAccounts.has(account.id)).map(account => account.instituteId));
    const statements = documents.filter(document => document.kind === 'fr_ifu');
    const lettings = [
        ...properties.map(property => ({ name: property.name, kind: property.kind, hasLoan: property.hasLoan, rental: rentals.find(rental => rental.instrumentId === property.id) })),
        ...rentals.filter(rental => !properties.some(property => property.id === rental.instrumentId)).map(rental => ({ name: rental.name, kind: rental.kind, hasLoan: false, rental })),
    ];
    return [
        { kind: 'fr_prefilled', received: received('fr_prefilled') },
        { kind: 'fr_assessment', taxYear: String(Number(taxYear) - 1), received: context.previousNotice !== undefined },
        ...(earned.salaries + earned.people.reduce((sum, { gross }) => sum + gross, 0) > 0 ? [{ kind: 'fr_payslip' as const, received: !context.earnedIncome.estimated }] : []),
        ...institutions.filter(({ id }) => paying.has(id) && isFrench(context, id)).map(({ id, name }): ExpectedDocument => ({
            kind: 'fr_ifu', instituteId: id, name, received: statements.some(document => document.instituteId === id),
        })),
        ...statements.filter(({ instituteId }) => !instituteId || !paying.has(instituteId) || !isFrench(context, instituteId)).map(({ issuer }): ExpectedDocument => ({ kind: 'fr_ifu', name: issuer, received: true })),
        ...lettings.flatMap(({ name, kind, hasLoan, rental }): ExpectedDocument[] => [
            { kind: (rental?.kind ?? kind) === 'scpi' ? 'fr_scpi_statement' : 'fr_rental_statement', name, received: (rental?.amounts.rents ?? 0) > 0 },
            ...(hasLoan ? [{ kind: 'fr_loan_interest' as const, name, received: rental?.amounts.loanInterest !== undefined }] : []),
        ]),
    ];
}

function checksOf(context: DeclarationContext, prepared: Prepared, amounts: readonly DeclaredAmount[], provisional: boolean, params: FrParams, tax: FrTaxResult): DeclarationCheck[] {
    const { household, taxYear, report } = context;
    const { earned } = prepared;
    const checks: DeclarationCheck[] = [];
    const add = (key: string, tone: DeclarationCheck['tone'], step?: DeclarationCheck['step'], params_?: DeclarationCheck['params'], memberId?: string): void => {
        checks.push({ key, tone, ...(step ? { step } : {}), ...(params_ ? { params: params_ } : {}), ...(memberId ? { memberId } : {}) });
    };
    if (provisional) add('provisionalRules', 'info');
    if (!household) add('householdMissing', 'warning', 'household');
    else {
        if (!household.birthDate) add('birthDateMissing', 'warning', 'household', undefined, prepared.main);
        for (const issue of frHouseholdIssues(context.householdMembers, household, taxYear, params.youth)) add(issue.key, 'warning', 'household', undefined, issue.memberId);
        if (household.partnerDisabled && (prepared.couple || partnerDied(household))) add('partnerDisabilityBox', 'info', 'household');
        const people = peopleAttached(household);
        if (household.filing === 'attached' && people > 1) add('attachedFamily', 'info', 'household', { count: Math.floor(people), allowance: people * params.specialAllowances.attachedFamily.value });
        if (livesTogether(household)) add('cohabitingTwoReturns', 'info', 'household');
        if (household.separationDate) add('separationYear', 'info', 'household');
        if (context.period) {
            add('deathTwoReturns', 'info');
            const splitByDays = context.earnedIncome.prorated || context.rentals.length > 0 || household.dependants.some(({ supportPaid, livesWithUs }) => Boolean(supportPaid || livesWithUs));
            if (splitByDays) add('splitByDays', 'warning', 'income');
            if (context.documents.length > 0) add('documentsWholeYear', 'info', 'documents');
            if (partnerDied(household)) add('deathHeirs', 'info');
            if (household.dependants.some(({ care }) => care === 'attached' || care === 'attached_family')) add('adultOnOneReturn', 'info', 'household');
        }
        const adults = household.dependants.filter(({ care, memberId }) => care === 'supported' && context.householdMembers.some(member => member.id === memberId && member.relation === 'child'));
        if (adults.length > 2) add('moreThanTwoSupported', 'warning', 'charges');
    }
    if (!context.earnedIncome.known) {
        if (context.businesses.length === 0) add('incomeMissing', 'warning', 'income');
    } else if (context.earnedIncome.estimated) add('incomeEstimated', 'warning', 'income');
    for (const issue of earned.issues) add(issue.key, issue.key === 'trainingLimitShared' ? 'info' : 'warning', issue.key === 'studentAgeUnknown' ? 'household' : 'income', undefined, issue.memberId);

    const exempted = new Map<string, number>();
    for (const person of earned.people) {
        const exempt = person.exemptStudentJob + person.exemptTraining;
        if (exempt <= 0) continue;
        exempted.set(`salaries${columnOf(person.memberId, prepared.main, earned.people.map(item => item.memberId))}`, exempt);
        add('studentExemption', 'info', 'income', { declared: euro(person.salaries), exempt: euro(exempt), gross: euro(person.gross) }, person.memberId);
    }
    if (earned.people.some(person => person.other > 0)) add('otherIncomeBox', 'warning', 'income', { amount: euro(earned.people.reduce((sum, person) => sum + person.other, 0)) });

    for (const { concept, boxId, step, amount, source, app, prefilled, documents } of amounts) {
        const document = documents?.join(', ') ?? '';
        if (source === 'document' && app !== undefined && Math.abs(app - amount) > ROUNDING) add('documentDiffers', 'info', step, { box: boxId, app, amount, document });
        const explained = (exempted.get(concept) ?? 0) + amount;
        if (prefilled !== undefined && Math.abs(prefilled - amount) > ROUNDING && Math.abs(prefilled - explained) > ROUNDING) add('prefilledDiffers', 'warning', step, { box: boxId, prefilled, amount });
    }
    const valueOf = (concept: string): number => amounts.find(item => item.concept === concept)?.amount ?? 0;
    const { floor: { value: floor }, noReliefFromAge } = params.credits.retirementSavings;
    const ended = retirementReliefEnded(context, prepared.main, params);
    if (noReliefFromAge && ['retirement_savings', 'retirement_savings_spouse'].some((concept, index) => ended[index] && valueOf(concept) > 0)) {
        add('retirementAge', 'warning', 'documents', { age: noReliefFromAge.value });
    } else if (Math.max(valueOf('retirement_savings'), valueOf('retirement_savings_spouse')) > floor && valueOf('retirement_savings_cap') === 0) add('retirementCapUnknown', 'warning', 'documents', { floor });

    // Parts alone need no 2044, only a note with each company
    const companies = context.rentals.filter(({ kind }) => kind === 'scpi');
    if (companies.length > 0 && !context.rentals.some(({ kind }) => kind === 'unfurnished')) add('scpiNote', 'info', 'income', { names: companies.map(({ name }) => name).join(', ') });
    checks.push(...frBusinessChecks(context, prepared.main, prepared.shares.shares, params, tax), ...windfallChecks(context));
    const accounts = report.forms.find(form => form.formId === '3916')?.rows?.length ?? 0;
    if (accounts > 0) add('foreignAccounts', 'info', undefined, { count: accounts });
    const anomalies = report.anomalies.filter(({ severity }) => severity !== 'info').length;
    if (anomalies > 0) add('reportAnomalies', 'warning', undefined, { count: anomalies });
    return checks;
}

const toTax = (result: FrTaxResult): DeclarationTax => ({
    lines: result.lines, total: result.total, alreadyPaid: result.alreadyPaid, balance: result.balance, marginalRate: result.marginalRate, referenceIncome: result.referenceIncome,
});

export const frDeclaration: DeclarationSpec = {
    documents: [
        { kind: 'fr_prefilled', concepts: ['salaries', 'unemployment_benefits', 'pensions', 'withholding_tax', 'dividends_with_allowance', 'other_investment_income', 'advance_flat_tax_paid', 'income_already_taxed_social_deductible_csg', 'home_services', 'credits_advance'] },
        { kind: 'fr_ifu', concepts: ['dividends_with_allowance', 'other_investment_income', 'advance_flat_tax_paid', 'income_already_taxed_social_deductible_csg', 'foreign_tax_credit', 'life_insurance_income_over_8_years', 'securities_net_gain', 'securities_net_loss', 'pea_early_gain'] },
        { kind: 'fr_assessment', concepts: [] },
        { kind: 'fr_payslip', concepts: [] },
        { kind: 'fr_rental_statement', concepts: [] },
        { kind: 'fr_scpi_statement', concepts: [] },
        { kind: 'fr_loan_interest', concepts: [] },
    ],
    officialUrls: { file: 'https://www.impots.gouv.fr/accueil', firstTime: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F369' },
    notice: frNotice,
    records: frRecords,
    spotted: { donations_aid: 'aid_donations', donations: 'donations', home_services: 'home_services', childcare: 'childcare_child_1', per: 'retirement_savings' },

    build(context) {
        const resolved = resolveRegistryEntry('FR', context.taxYear);
        if (!resolved || resolved.entry.countryCode !== 'FR') throw new Error(`No French rules for ${context.taxYear}`);
        const { params, forms: boxes, status } = resolved.entry;
        const { household, answers } = context;
        const prepared = prepare(context, params);
        const duty = !household ? { status: 'unknown', attachable: false }
            : context.period ? { status: 'required', attachable: false } : frFilingDuty(filingFactsOf(context.householdMembers, household), context.taxYear, params.youth);

        // The cheapest of everything, then the cheapest once the user's own answers are kept
        const { options } = prepared;
        const totalOf = (choice: Readonly<Record<string, string>>): number => prepared.taxOf(choice).total;
        const free = cheapest(options, totalOf);
        const kept = Object.fromEntries(Object.entries(options).map(([id, values]) => [id, values.includes(answers.choices[id]) ? [answers.choices[id]] : values]));
        const { choice } = cheapest(kept, totalOf);
        const independent = Object.entries(options).map(([id, values]): DeclarationChoice => {
            const totals = values.map(value => ({ value, total: totalOf({ ...choice, [id]: value }) }));
            const [kind, memberId] = id.split(':');
            return { id, ...(memberId ? { memberId } : {}), options: totals, best: free.choice[id], chosen: choice[id], saving: spread(totals.map(({ total }) => total)), legalRef: LEGAL[kind] };
        });
        const attached = household?.filing === 'attached';
        const selfEmployed = attached ? [] : frBusinessChoices(context, prepared.main, prepared.shares.shares, params, businesses => {
            const { total, paidOnReceipts } = prepare({ ...context, businesses }, params).taxOf(choice);
            return total + paidOnReceipts;
        });
        const tax = prepared.taxOf(choice);
        const standard = Object.fromEntries(Object.entries(options).map(([id, values]) => [id, values[0]]));
        const shared = [unionChoice(context, params), childrenChoice(context, params), filingChoice(context, prepared, choice, duty.attachable && duty.status !== 'minor', params)].filter(item => item !== null);

        // An attached student has no return: their figures go in a dependant's column of their parents' one
        const conceptOf = (concept: string): string => (attached ? attachedConcept(concept) : concept);
        const boxOf = new Map(boxes.filter(box => box.formId !== '2044').map(box => [box.concept, box]));
        const rentals = prepared.rentalsOf(regimesOf(choice));
        const values: Amount[] = [
            ...prepared.fixed,
            ...[...prepared.costs].filter(([, { memberId }]) => choice[costsChoice(memberId, prepared.main)] === 'actual').map(([column, { amount }]): Amount => ({ concept: `actual_expenses${column}`, amount, source: 'manual' })),
            ...Object.entries(rentals.amounts).map(([concept, amount]): Amount => ({ concept, amount, source: 'app', derived: 'rental' })),
            ...Object.entries(prepared.business).map(([concept, amount]): Amount => ({ concept, amount, source: 'app', derived: 'business' })),
        ];
        const shown = new Set(values.map(({ concept }) => concept));
        const fields = fieldsOf(context, prepared, boxOf, shown).map(field => {
            const box = boxOf.get(conceptOf(field.concept));
            return box ? { ...field, boxId: box.boxId, labelKey: boxLabel(box) } : field;
        });
        const rounded = (value: number | undefined): number | undefined => (value === undefined ? undefined : euro(value));
        const amounts = fields.flatMap((field): DeclaredAmount[] => {
            const value = values.find(({ concept }) => concept === field.concept);
            if (!value) return [];
            const { app, statement, prefilled } = value;
            return [{
                ...field, ...value, amount: euro(value.amount),
                ...(app !== undefined ? { app: rounded(app) } : {}), ...(statement !== undefined ? { statement: rounded(statement) } : {}), ...(prefilled !== undefined ? { prefilled: rounded(prefilled) } : {}),
            }];
        });
        return {
            jurisdiction: 'FR',
            taxYear: context.taxYear,
            currency: 'EUR',
            duty,
            shares: attached ? null : prepared.shares.shares,
            amounts,
            fields,
            choices: [...shared, ...selfEmployed, ...independent],
            saving: Math.max(0, totalOf(standard) - free.total),
            tax: toTax(tax),
            complete: !attached && (context.earnedIncome.known || context.businesses.length > 0 || amounts.some(({ concept }) => PERSONAL_CONCEPTS.has(concept))),
            forms: formsOf(context, amounts, choice, rentals.sheets, boxes),
            documents: expectedDocuments(context, prepared.earned),
            checks: checksOf(context, prepared, amounts, status === 'provisional' || resolved.carriedOver, params, tax),
        };
    },
};

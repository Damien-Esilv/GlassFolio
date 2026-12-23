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
    type DeclarationTax, type DeclaredAmount, type ExpectedDocument, type MergedAmount, type ReturnData, type SignedPair,
} from '../../declaration/declaration';
import type { FormBox, FormSheet } from '../../engine/report';
import { ageOn, PARTNER_ID, SELF_ID, type HouseholdYear } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams } from '../../registry/schema';
import { frEarnedIncome, type FrEarnedIncome } from './earnedIncome';
import { frFilingDuty } from './filingDuty';
import { FR_FORM_URLS } from './formLinks';
import { frHouseholdIssues, frSharesOf, type FrShares } from './household';
import { computeFrIncomeTax, type FrReturn, type FrTaxResult } from './incomeTax';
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
];
/** Worked out from the let properties when there are some, typed otherwise (SCPI, a sheet already filled) */
const BARE_LETTING = ['micro_property_income', 'property_income', 'property_deficit_on_property_income', 'property_deficit_on_total_income', 'earlier_property_deficits'] as const;
const FURNISHED_LETTING = ['furnished_long_term_receipts', 'furnished_tourist_classified_receipts', 'furnished_tourist_unclassified_receipts', 'furnished_real_profit', 'furnished_real_deficit']
    .flatMap(concept => [concept, `${concept}_spouse`]);

const PERSONAL_CONCEPTS = new Set(PERSONAL.map(([concept]) => concept));

// ---- One return ----

interface Amount extends MergedAmount {
    memberId?: string;
    derived?: boolean;
}

interface Prepared {
    data: ReturnData;
    /** The person of the first column */
    main: string;
    shares: FrShares;
    couple: boolean;
    earned: FrEarnedIncome;
    /** Amounts no choice changes */
    fixed: Amount[];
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
    if (memberId === PARTNER_ID) return '_spouse';
    return people.filter(id => id !== main && id !== PARTNER_ID).indexOf(memberId) <= 0 ? '_dependant_1' : '_dependant_2';
}

/** Shares typed in the settings, while the household is not described. */
function profileShares(profile: Partial<FrTaxProfile>): FrShares {
    const base = profile.familyStatus === 'married' || profile.familyStatus === 'pacs' ? 2 : 1;
    const shares = Math.max(base, profile.fiscalShares ?? base);
    return { shares, base, ordinaryHalves: (shares - base) * 2, loneParentHalves: 0, disabilityHalves: 0, formerLoneParent: false, widowed: false };
}

const ONE_SHARE: FrShares = profileShares({ familyStatus: 'single', fiscalShares: 1 });

const isFrench = (context: DeclarationContext, instituteId: string | undefined): boolean =>
    context.institutions.some(({ id, country }) => id === instituteId && country?.toUpperCase() === 'FR');

/** What the report of the year puts in each box, by institution, and what French banks have most likely taken already. */
function investmentAmounts(context: DeclarationContext, data: ReturnData, params: FrParams): AppAmount[] {
    const instituteOf = new Map(context.accounts.map(account => [account.id, account.instituteId]));
    const parts = new Map<string, AppAmount>();
    const add = (concept: string, amount: number, instituteId: string | undefined, estimated?: boolean): void => {
        const key = `${concept}|${instituteId ?? ''}`;
        const part = parts.get(key) ?? { concept, amount: 0, ...(instituteId ? { instituteId } : {}), ...(estimated ? { estimated } : {}) };
        part.amount += amount;
        parts.set(key, part);
    };
    for (const line of data.report.sections.flatMap(section => section.lines)) {
        if (!line.box || line.kind === 'exempt') continue;
        const institute = line.accountId ? instituteOf.get(line.accountId) : undefined;
        add(line.box, line.result, institute);
        if (line.box !== 'dividends_with_allowance' && line.box !== 'other_investment_income') continue;
        if (isFrench(context, institute)) {
            add('income_already_taxed_social_deductible_csg', line.result, institute, true);
            add('advance_flat_tax_paid', line.result * params.pfu.incomeTax.value, institute, true);
        } else if (line.tax) add('foreign_tax_credit', line.tax, institute, true);
    }
    for (const box of data.report.forms.filter(form => form.formId === '2042-C').flatMap(form => form.boxes)) {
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

/** Schooling of the children, support paid to adults, from the household. */
function familyAmounts(context: DeclarationContext, household: HouseholdYear | null, params: FrParams): AppAmount[] {
    if (!household || household.filing === 'attached') return [];
    const totals = new Map<string, number>();
    const add = (concept: string, amount: number): void => { if (amount > 0) totals.set(concept, (totals.get(concept) ?? 0) + amount); };
    const levels = { lower_secondary: 'lower_secondary', upper_secondary: 'upper_secondary', higher: 'higher_education' } as const;
    let adults = 0;
    for (const dependant of household.dependants) {
        if (dependant.care === 'supported') {
            const amount = (dependant.supportPaid ?? 0) + (dependant.livesWithUs ? params.familySupport.hostedChildFlat.value : 0);
            const child = context.householdMembers.find(member => member.id === dependant.memberId)?.relation === 'child';
            if (child && amount > 0) adults += 1;
            if (!child) add('support_other', amount);
            else if (adults <= 2) add(`support_adult_child_${adults}`, Math.min(amount, params.familySupport.adultChildCap.value));
        } else if (dependant.schooling && dependant.care !== 'attached_family') add(`${levels[dependant.schooling]}_${dependant.care === 'shared' ? 'shared_' : ''}children`, 1);
    }
    return [...totals].map(([concept, amount]) => ({ concept, amount }));
}

/** How many people of each kind the household counts: boxes F to R. */
function dependantCounts(context: DeclarationContext, household: HouseholdYear | null): Record<string, number> {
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

function seniorsOf(context: DeclarationContext, household: HouseholdYear | null, couple: boolean): number {
    const senior = (id: string, disabled: boolean | undefined): boolean =>
        Boolean(disabled) || (context.birthDates[id] !== undefined && ageOn(context.birthDates[id], `${context.taxYear}-12-31`) >= SENIOR_AGE);
    return Number(senior(SELF_ID, household?.disabled)) + Number(couple && senior(PARTNER_ID, household?.partnerDisabled));
}

function prepare(context: DeclarationContext, data: ReturnData, household: HouseholdYear | null, main: string, params: FrParams): Prepared {
    const { taxYear, answers, previousNotice } = context;
    const own = main === SELF_ID;
    const shares = own ? (household ? frSharesOf(context.householdMembers, household) : profileShares(context.profile)) ?? ONE_SHARE : ONE_SHARE;
    const couple = shares.base === 2;
    const earned = frEarnedIncome(data.earnedIncome, params.earnedIncome, { youth: params.youth, taxYear, birthDates: context.birthDates });
    const people = data.earnedIncome.people.map(person => person.memberId);

    const present = { unfurnished: data.rentals.some(({ kind }) => kind === 'unfurnished'), furnished: data.rentals.some(({ kind }) => kind !== 'unfurnished') };
    const derived = new Set<string>([...(present.unfurnished ? BARE_LETTING : []), ...(present.furnished ? FURNISHED_LETTING : [])]);
    const signed = (concept: string): string => (concept === SECURITIES.gain || concept === SECURITIES.loss ? SECURITIES.concept : concept);

    const app: AppAmount[] = [
        ...earnedAmounts(earned, main, data.earnedIncome.estimated),
        ...investmentAmounts(context, data, params),
        ...(own ? [...familyAmounts(context, household, params), ...context.spotted] : []),
    ];
    const typed = own ? answers.amounts : {};
    const manual = Object.fromEntries(Object.entries(typed).filter(([concept]) => !derived.has(concept) && !concept.startsWith('actual_expenses') && signed(concept) === concept));
    const merged = mergeAmounts({ app, documents: own ? context.documents : [], manual, keepApp: answers.keepApp.map(signed), signed: SECURITIES })
        .filter(({ concept }) => !derived.has(concept) && !concept.startsWith('actual_expenses'));

    // Securities: the losses of earlier years come off the gain, and what is left goes in one of the two boxes
    const reported = data.report.sections.flatMap(section => section.figures).find(({ key }) => key === 'lossesBroughtForward')?.amount ?? 0;
    const noticed = own ? Object.entries(previousNotice?.facts?.securitiesLosses ?? {}).filter(([year]) => Number(year) >= Number(taxYear) - LOSS_YEARS).reduce((sum, [, amount]) => sum + amount, 0) : 0;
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
        const limit = own ? previousNotice?.facts?.retirementCaps?.[index] : undefined;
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

    const earlierDeficits = own ? previousNotice?.facts?.propertyDeficits ?? 0 : 0;
    const cache = new Map<string, FrRentalAmounts>();
    const rentalsOf: Prepared['rentalsOf'] = regimes => {
        const key = `${regimes.unfurnished}|${regimes.furnished}`;
        const known = cache.get(key);
        if (known) return known;
        const result = frRentalAmounts(data.rentals, taxYear, regimes);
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
    };

    const base = { ...(own ? dependantCounts(context, household) : {}), ...Object.fromEntries(fixed.map(({ concept, amount }) => [concept, euro(amount)])) };
    const other = earned.people.reduce((sum, person) => sum + person.other, 0);
    if (other > 0) base.other_income = euro(other);
    const amountsOf: Prepared['amountsOf'] = choice => ({
        ...base,
        ...Object.fromEntries([...costs].filter(([, { memberId }]) => choice[costsChoice(memberId, main)] === 'actual').map(([column, { amount }]) => [`actual_expenses${column}`, euro(amount)])),
        ...Object.fromEntries(Object.entries(rentalsOf(regimesOf(choice)).amounts).map(([concept, amount]) => [concept, euro(amount)])),
    });
    const seniors = own ? seniorsOf(context, household, couple) : 0;
    const taxOf: Prepared['taxOf'] = choice => computeFrIncomeTax({
        shares, couple, amounts: amountsOf(choice), progressiveScale: choice.investments === 'scale', cryptoProgressiveScale: choice.crypto === 'scale',
        overseas: OVERSEAS[context.subdivisionId ?? ''] ?? null, seniors,
    }, params);
    return { data, main, shares, couple, earned, fixed, costs, rentalsOf, options, amountsOf, taxOf };
}

/** Where micro is not open, only the actual regime is left: the amounts fall back to it by themselves. */
const regimesOf = (choice: Readonly<Record<string, string>>): { unfurnished: RentalRegime; furnished: RentalRegime } =>
    ({ unfurnished: choice.unfurnished === 'real' ? 'real' : 'micro', furnished: choice.furnished === 'real' ? 'real' : 'micro' });

const LEGAL: Readonly<Record<string, string>> = {
    investments: 'CGI, art. 200 A', crypto: 'CGI, art. 200 C', expenses: 'CGI, art. 83, 3°', unfurnished: 'CGI, art. 32', furnished: 'CGI, art. 50-0',
    filing: 'CGI, art. 6, 3', union: 'CGI, art. 6, 5',
};

// ---- Choices made with someone else ----

const spread = (totals: readonly number[]): number => Math.max(...totals) - Math.min(...totals);
const bestOf = (options: ReadonlyArray<{ value: string; total?: number }>): string | undefined =>
    options.every(({ total }) => total !== undefined) ? options.reduce((best, one) => (Math.round(((best.total ?? 0) - (one.total ?? 0)) * 100) > 0 ? one : best)).value : undefined;

/** Alone, alone with support from the parents, or on the parents' return: their tax and the user's together. */
function filingChoice(context: DeclarationContext, prepared: Prepared, choice: Readonly<Record<string, string>>, attachable: boolean, params: FrParams): DeclarationChoice | null {
    const { household } = context;
    if (!household || !attachable || household.status === 'married' || household.status === 'civil_partnership') return null;
    const amounts = prepared.amountsOf(choice);
    const support = params.familySupport.adultChildCap.value;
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
        const ret: FrReturn = { shares: ONE_SHARE, couple: false, amounts: { ...amounts, support_received: received }, progressiveScale: choice.investments === 'scale', cryptoProgressiveScale: choice.crypto === 'scale' };
        return computeFrIncomeTax(ret, params).total;
    };
    // Someone in charge counts for a half share, a whole one from the third
    const extra = parents.shares - base >= 1 ? 1 : 1 / 2;
    const moved = { ...Object.fromEntries(Object.entries(amounts).filter(([concept]) => concept !== 'other_income' && concept !== 'support_received').map(([concept, amount]) => [PERSONAL_CONCEPTS.has(concept) ? `${concept}_dependant_1` : concept, amount])),
        attached_adult_children: 1, ...(household.studying ? { higher_education_children: 1 } : {}) };
    const options = [
        { value: 'own', total: parentsTax(parents.taxableIncome, 0) + alone(0) },
        { value: 'support', total: parentsTax(parents.taxableIncome - support, 0) + alone(support) },
        { value: 'attached', total: parentsTax(parents.taxableIncome + (amounts.other_income ?? 0), extra, moved) },
    ];
    return { ...common, options, best: bestOf(options), saving: spread(options.map(({ total }) => total)) };
}

function unionChoice(context: DeclarationContext, params: FrParams): DeclarationChoice | null {
    const { union, household } = context;
    if (!union || !household) return null;
    const totalOf = (data: ReturnData, year: HouseholdYear, main: string): number => {
        const prepared = prepare(context, data, year, main, params);
        return cheapest(prepared.options, choice => prepared.taxOf(choice).total).total;
    };
    const options = [
        { value: 'joint', total: totalOf(union.joint, { ...household, separateReturns: false }, SELF_ID) },
        { value: 'separate', total: totalOf(union.own, { ...household, separateReturns: true }, SELF_ID) + totalOf(union.partner, household, PARTNER_ID) },
    ];
    return {
        id: 'union', options, best: bestOf(options), chosen: household.separateReturns ? 'separate' : 'joint', saving: spread(options.map(({ total }) => total)),
        advisory: true, settledIn: 'household', legalRef: LEGAL.union,
    };
}

// ---- What to show ----

type RegistryBox = { formId: string; boxId: string; concept: string };
const TICK_KEY = 'tax:report.foreign.tick';

const boxLabel = ({ formId, boxId }: RegistryBox): string => `tax:report.boxes.${formId}.${boxId}`;

function fieldsOf(context: DeclarationContext, prepared: Prepared, boxOf: ReadonlyMap<string, RegistryBox>, shown: ReadonlySet<string>): DeclarationField[] {
    const people = prepared.data.earnedIncome.people.map(person => person.memberId);
    const members = [...new Set([prepared.main, ...(prepared.data.members ?? []), ...people])];
    const columns = new Map<string, string>();
    for (const memberId of members) {
        const column = columnOf(memberId, prepared.main, members);
        if (!columns.has(column)) columns.set(column, memberId);
    }
    const letting = [
        ...(prepared.data.rentals.some(({ kind }) => kind === 'unfurnished') ? [] : BARE_LETTING),
        ...(prepared.data.rentals.some(({ kind }) => kind !== 'unfurnished') ? [] : FURNISHED_LETTING),
    ];
    const rules: Array<{ rule: FieldRule; memberId?: string }> = [
        ...PERSONAL.flatMap(([concept, step]) => [...columns].map(([column, memberId]) => ({ rule: [`${concept}${column}`, step] as const, memberId }))),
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
    const counts = dependantCounts(context, household);
    const inCharge = Object.keys(counts).length > 0;
    const alone = household.status !== 'married' && household.status !== 'civil_partnership' && Boolean(household.livesAlone);
    const ticks = [
        status,
        ...(household.unionDate && household.separateReturns ? ['separate_returns_option'] : []),
        ...(alone && inCharge ? ['single_parent'] : []),
        ...(alone && !inCharge && household.raisedChildAlone ? ['former_single_parent'] : []),
        ...(household.disabled ? ['disability'] : []),
    ];
    const make = (concept: string, rest: Partial<FormBox>): FormBox[] => {
        const box = boxOf.get(concept);
        return box ? [{ boxId: box.boxId, labelKey: boxLabel(box), amount: 0, confidence: 'determined', steps: [], ...rest }] : [];
    };
    return [...ticks.flatMap(concept => make(concept, { kind: 'text', textKey: TICK_KEY })), ...Object.entries(counts).flatMap(([concept, amount]) => make(concept, { kind: 'count', amount }))];
}

const FORM_ORDER = ['2042', '2042-C', '2042-RICI', '2042-C-PRO', '2044'];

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
    for (const [option, concept] of [['investments', 'progressive_scale_option'], ['crypto', 'crypto_progressive_scale_option']] as const) {
        const box = boxOf.get(concept);
        if (choice[option] === 'scale' && box) sheet(box.formId).boxes.push({ boxId: box.boxId, labelKey: boxLabel(box), amount: 0, kind: 'text', textKey: TICK_KEY, confidence: 'determined', steps: [] });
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
        ...properties.map(property => ({ name: property.name, hasLoan: property.hasLoan, rental: rentals.find(rental => rental.instrumentId === property.id) })),
        ...rentals.filter(rental => !properties.some(property => property.id === rental.instrumentId)).map(rental => ({ name: rental.name, hasLoan: false, rental })),
    ];
    return [
        { kind: 'fr_prefilled', received: received('fr_prefilled') },
        { kind: 'fr_assessment', taxYear: String(Number(taxYear) - 1), received: context.previousNotice !== undefined },
        ...(earned.salaries + earned.people.reduce((sum, { gross }) => sum + gross, 0) > 0 ? [{ kind: 'fr_payslip' as const, received: !context.earnedIncome.estimated }] : []),
        ...institutions.filter(({ id }) => paying.has(id) && isFrench(context, id)).map(({ id, name }): ExpectedDocument => ({
            kind: 'fr_ifu', instituteId: id, name, received: statements.some(document => document.instituteId === id),
        })),
        ...statements.filter(({ instituteId }) => !instituteId || !paying.has(instituteId) || !isFrench(context, instituteId)).map(({ issuer }): ExpectedDocument => ({ kind: 'fr_ifu', name: issuer, received: true })),
        ...lettings.flatMap(({ name, hasLoan, rental }): ExpectedDocument[] => [
            { kind: 'fr_rental_statement', name, received: (rental?.amounts.rents ?? 0) > 0 },
            ...(hasLoan ? [{ kind: 'fr_loan_interest' as const, name, received: rental?.amounts.loanInterest !== undefined }] : []),
        ]),
    ];
}

function checksOf(context: DeclarationContext, prepared: Prepared, amounts: readonly DeclaredAmount[], provisional: boolean, params: FrParams): DeclarationCheck[] {
    const { household, taxYear, report } = context;
    const { earned } = prepared;
    const checks: DeclarationCheck[] = [];
    const add = (key: string, tone: DeclarationCheck['tone'], step?: DeclarationCheck['step'], params_?: DeclarationCheck['params'], memberId?: string): void => {
        checks.push({ key, tone, ...(step ? { step } : {}), ...(params_ ? { params: params_ } : {}), ...(memberId ? { memberId } : {}) });
    };
    if (provisional) add('provisionalRules', 'info');
    if (!household) add('householdMissing', 'warning', 'household');
    else {
        if (!household.birthDate) add('birthDateMissing', 'warning', 'household', undefined, SELF_ID);
        for (const issue of frHouseholdIssues(context.householdMembers, household, taxYear, params.youth)) add(issue.key, 'warning', 'household', undefined, issue.memberId);
        if (household.partnerDisabled && prepared.couple) add('partnerDisabilityBox', 'info', 'household');
        const adults = household.dependants.filter(({ care, memberId }) => care === 'supported' && context.householdMembers.some(member => member.id === memberId && member.relation === 'child'));
        if (adults.length > 2) add('moreThanTwoSupported', 'warning', 'charges');
    }
    if (!context.earnedIncome.known) add('incomeMissing', 'warning', 'income');
    else if (context.earnedIncome.estimated) add('incomeEstimated', 'warning', 'income');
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
    const floor = params.credits.retirementSavings.floor.value;
    if (Math.max(valueOf('retirement_savings'), valueOf('retirement_savings_spouse')) > floor && valueOf('retirement_savings_cap') === 0) add('retirementCapUnknown', 'warning', 'documents', { floor });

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
        { kind: 'fr_loan_interest', concepts: [] },
    ],
    officialUrls: { file: 'https://www.impots.gouv.fr/accueil', firstTime: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F369' },
    spotted: { donations_aid: 'aid_donations', donations: 'donations', home_services: 'home_services', childcare: 'childcare_child_1', per: 'retirement_savings' },

    build(context) {
        const resolved = resolveRegistryEntry('FR', context.taxYear);
        if (!resolved || resolved.entry.countryCode !== 'FR') throw new Error(`No French rules for ${context.taxYear}`);
        const { params, forms: boxes, status } = resolved.entry;
        const { household, answers } = context;
        const prepared = prepare(context, context, household, SELF_ID, params);
        const duty = household
            ? frFilingDuty({ birthDate: household.birthDate, studying: Boolean(household.studying), disabled: Boolean(household.disabled), filing: household.filing }, context.taxYear, params.youth)
            : { status: 'unknown', attachable: false };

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
        const standard = Object.fromEntries(Object.entries(options).map(([id, values]) => [id, values[0]]));
        const shared = [unionChoice(context, params), filingChoice(context, prepared, choice, duty.attachable && duty.status !== 'minor', params)].filter(item => item !== null);

        // An attached student has no return: their figures go in a dependant's column of their parents' one
        const attached = household?.filing === 'attached';
        const conceptOf = (concept: string): string => (attached && PERSONAL_CONCEPTS.has(concept) ? `${concept}_dependant_1` : concept);
        const boxOf = new Map(boxes.filter(box => box.formId !== '2044').map(box => [box.concept, box]));
        const rentals = prepared.rentalsOf(regimesOf(choice));
        const values: Amount[] = [
            ...prepared.fixed,
            ...[...prepared.costs].filter(([, { memberId }]) => choice[costsChoice(memberId, SELF_ID)] === 'actual').map(([column, { amount }]): Amount => ({ concept: `actual_expenses${column}`, amount, source: 'manual' })),
            ...Object.entries(rentals.amounts).map(([concept, amount]): Amount => ({ concept, amount, source: 'app', derived: true })),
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
            choices: [...shared, ...independent],
            saving: Math.max(0, totalOf(standard) - free.total),
            tax: toTax(prepared.taxOf(choice)),
            complete: !attached && (context.earnedIncome.known || amounts.some(({ concept }) => PERSONAL_CONCEPTS.has(concept))),
            forms: formsOf(context, amounts, choice, rentals.sheets, boxes),
            documents: expectedDocuments(context, prepared.earned),
            checks: checksOf(context, prepared, amounts, status === 'provisional' || resolved.carriedOver, params),
        };
    },
};

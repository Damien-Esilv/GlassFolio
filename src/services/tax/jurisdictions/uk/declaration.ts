/**
 * The British return of a year, prepared from every source (Epic E58 — TGLA-380 to TGLA-383): one adult, one return.
 * The shape is the one every country fills; the choices are few: costs or allowance for a let property, and the
 * Marriage Allowance between partners. Pure: the service gathers the figures.
 */
import type { UkTaxProfile } from '../../../../types';
import {
    cheapest, mergeAmounts,
    type AppAmount, type DeclarationCheck, type DeclarationChoice, type DeclarationContext, type DeclarationField, type DeclarationSpec,
    type DeclaredAmount, type ExpectedDocument,
    windfallChecks, windfallIncome,
} from '../../declaration/declaration';
import { earnedIncomeTotal } from '../../engine/earnedIncome';
import { round2, type FormBox, type FormSheet, type TaxLine } from '../../engine/report';
import { livesTogether, partnerDied, SELF_ID } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkParams } from '../../registry/schema';
import { capitalGainsTax } from './capitalGainsTax';
import { sharesAllowance, ukHousehold } from './household';
import { computeUkBill, type MarriageAllowanceClaim, type UkBill, type UkYear } from './incomeTax';
import { ukNotice } from './notice';
import { ukRecords } from './records';
import { ukRentalReturn, type UkRentalMethod } from './rentalReturn';

type FieldRule = readonly [concept: string, step: DeclarationField['step'], kind?: DeclarationField['kind']];

const FIELDS: readonly FieldRule[] = [
    ['employment_pay', 'income'], ['employment_tax_taken_off', 'income'],
    ['state_pension', 'income'], ['other_pensions', 'income'], ['other_pensions_tax_taken_off', 'income'], ['jobseekers_allowance', 'income'],
    ['uk_interest_untaxed', 'income'], ['uk_interest_taxed', 'income'], ['foreign_interest_small', 'income'],
    ['uk_dividends', 'income'], ['other_dividends', 'income'], ['foreign_dividends_small', 'income'],
    ['other_taxable_income', 'income'], ['other_income_tax_taken_off', 'income'],
    ['employment_travel_expenses', 'charges'], ['employment_fixed_deductions', 'charges'], ['employment_professional_fees', 'charges'], ['employment_other_expenses', 'charges'],
    ['pension_payments_relief_at_source', 'charges'], ['gift_aid_payments', 'charges'], ['child_benefit_received', 'charges'], ['child_benefit_children', 'charges', 'count'],
];
const WORK_COSTS = ['employment_travel_expenses', 'employment_fixed_deductions', 'employment_professional_fees', 'employment_other_expenses'];
const TAX_PAID = ['employment_tax_taken_off', 'other_pensions_tax_taken_off', 'other_income_tax_taken_off'];
/** Above the limit of the main return, foreign income goes on the SA106 */
const FOREIGN = new Set(['foreign_interest_small', 'foreign_dividends_small']);
const FORM_ORDER = ['SA100', 'SA102', 'SA105', 'SA106', 'SA108'];
const FORM_URLS: Readonly<Record<string, string>> = {
    SA100: 'https://www.gov.uk/government/publications/self-assessment-tax-return-sa100',
    SA102: 'https://www.gov.uk/government/publications/self-assessment-employment-sa102',
    SA105: 'https://www.gov.uk/government/publications/self-assessment-uk-property-sa105',
};

type RegistryBox = { formId: string; boxId: string; concept: string };
/** The first boxes of the SA100 are named by concept in the texts, the later ones by number */
const BY_CONCEPT = new Set(['uk_interest_untaxed', 'foreign_interest_small', 'uk_dividends', 'other_dividends', 'foreign_dividends_small', 'other_taxable_income']);
const boxLabel = ({ formId, boxId, concept }: RegistryBox): string => `tax:report.boxes.${formId}.${BY_CONCEPT.has(concept) ? concept : boxId}`;

function appAmounts(context: DeclarationContext, params: UkParams): AppAmount[] {
    const { earnedIncome, report } = context;
    const own = earnedIncome.people.find(person => person.memberId === SELF_ID);
    const estimated = earnedIncome.estimated ? { estimated: true } : {};
    const withheldIn = (own?.byKind.salary ?? 0) > 0 ? 'employment_tax_taken_off' : 'other_pensions_tax_taken_off';
    const earned: AppAmount[] = own ? [
        { concept: 'employment_pay', amount: own.byKind.salary, ...estimated },
        { concept: withheldIn, amount: own.taxWithheld, ...estimated },
        { concept: 'other_pensions', amount: own.byKind.pension, ...estimated },
        { concept: 'jobseekers_allowance', amount: own.byKind.unemployment, ...estimated },
        { concept: 'other_taxable_income', amount: own.byKind.other, ...estimated },
    ] : [];
    const totals = new Map<string, number>();
    for (const line of report.sections.flatMap(section => section.lines)) {
        if (line.box && line.kind !== 'exempt') totals.set(line.box, (totals.get(line.box) ?? 0) + line.result);
    }
    // Miscellaneous income is tax-free up to the trading allowance: the box takes what is above it
    const misc = totals.get('other_taxable_income');
    if (misc !== undefined) totals.set('other_taxable_income', Math.max(0, misc - params.incomeTax.tradingAllowance.value));
    return [...earned, ...[...totals].map(([concept, amount]) => ({ concept, amount })), ...windfallIncome(context)].filter(({ amount }) => amount > 0);
}

/** Capital Gains Tax of the report's disposals, once the income of the return has used its part of the basic rate band. */
function gainsTax(context: DeclarationContext, remainingBasicBand: number, params: UkParams): number {
    const disposals: TaxLine[] = context.report.sections
        .filter(section => section.id === 'securities' || section.id === 'crypto' || section.id === 'chattels')
        .flatMap(section => section.lines.filter(line => line.kind === 'disposal'));
    if (disposals.length === 0) return 0;
    const { capitalLossesBroughtForward = 0 } = context.profile as Partial<UkTaxProfile>;
    return capitalGainsTax(disposals, { params, start: context.report.period.start, broughtForward: capitalLossesBroughtForward, remainingBasicBand }).cgt.tax;
}

export const ukDeclaration: DeclarationSpec = {
    documents: [
        { kind: 'uk_p60', concepts: [] },
        { kind: 'uk_p45', concepts: [] },
        { kind: 'uk_rental_statement', concepts: [] },
        { kind: 'uk_mortgage_interest', concepts: [] },
        { kind: 'uk_sa302', concepts: [] },
        { kind: 'uk_p800', concepts: [] },
    ],
    officialUrls: { file: 'https://www.gov.uk/log-in-file-self-assessment-tax-return', firstTime: 'https://www.gov.uk/register-for-self-assessment' },
    notice: ukNotice,
    records: ukRecords,
    spotted: {},

    build(context) {
        const resolved = resolveRegistryEntry('UK', context.taxYear);
        if (!resolved || resolved.entry.countryCode !== 'UK') throw new Error(`No UK rules for ${context.taxYear}`);
        const { params, forms: boxes, status } = resolved.entry;
        const { household, answers, rentals, earnedIncome, report } = context;
        const boxOf = new Map(boxes.map(box => [box.concept, box]));

        const known = new Set(FIELDS.map(([concept]) => concept));
        const manual = Object.fromEntries(Object.entries(answers.amounts).filter(([concept]) => known.has(concept)));
        const merged = mergeAmounts({ app: appAmounts(context, params), documents: [], manual, keepApp: answers.keepApp });
        const valueOf = (concept: string): number => merged.find(item => item.concept === concept)?.amount ?? 0;
        const sum = (concepts: readonly string[]): number => concepts.reduce((total, concept) => total + valueOf(concept), 0);

        const yearOf = (method: UkRentalMethod, claim: MarriageAllowanceClaim): UkYear => {
            const letting = ukRentalReturn(rentals, context.taxYear, method);
            return {
                nonSavings: Math.max(0, valueOf('employment_pay') - sum(WORK_COSTS)) + sum(['state_pension', 'other_pensions', 'jobseekers_allowance', 'other_taxable_income']),
                propertyProfit: letting.profit,
                financeCosts: letting.financeCosts,
                // Taxed interest is entered net: the tax taken at the basic rate is added back, then counted as paid
                savings: sum(['uk_interest_untaxed', 'foreign_interest_small']) + valueOf('uk_interest_taxed') / (1 - params.incomeTax.basicRate.value),
                dividends: sum(['uk_dividends', 'other_dividends', 'foreign_dividends_small']),
                reliefAtSource: valueOf('pension_payments_relief_at_source'),
                giftAid: valueOf('gift_aid_payments'),
                childBenefit: valueOf('child_benefit_received'),
                marriageAllowance: claim,
                taxPaid: sum(TAX_PAID) + valueOf('uk_interest_taxed') / (1 - params.incomeTax.basicRate.value) - valueOf('uk_interest_taxed'),
            };
        };
        // After a death, the part a survivor had given comes back to them for the year
        const givesNothing = household ? partnerDied(household) : false;
        const billOf = (method: UkRentalMethod, claim: MarriageAllowanceClaim): UkBill => {
            const year = yearOf(method, givesNothing && claim === 'give' ? 'none' : claim);
            const { income } = computeUkBill(year, params);
            return computeUkBill({ ...year, capitalGainsTax: gainsTax(context, income.remainingBasicBand, params) }, params);
        };

        // ---- Choices ----
        const wanted = answers.choices.marriageAllowance;
        const claim: MarriageAllowanceClaim = wanted === 'give' || wanted === 'receive' ? wanted : 'none';
        const lets = rentals.filter(rental => rental.kind !== 'lodger');
        const methods: UkRentalMethod[] = ['actual', 'allowance'];
        const free = lets.length > 0 ? cheapest({ letting: methods }, ({ letting }) => billOf(letting as UkRentalMethod, claim).total).choice.letting as UkRentalMethod : 'actual';
        const method = methods.find(value => value === answers.choices.letting) ?? free;
        const choices: DeclarationChoice[] = [];

        const bill = billOf(method, claim);
        if (sharesAllowance(household) && earnedIncome.known && billOf(method, 'none').marriageEligible) {
            const common = { id: 'marriageAllowance', chosen: claim, params: { transfer: params.marriageAllowance.transfer.value }, legalRef: 'ITA 2007, ss. 55A–55E', officialUrl: 'https://www.gov.uk/marriage-allowance' };
            const partner = context.partnerIncome?.known ? earnedIncomeTotal(context.partnerIncome) : undefined;
            if (partner === undefined) choices.push({ ...common, options: [{ value: 'none' }, { value: 'give' }, { value: 'receive' }], saving: 0, advisory: true });
            else {
                const partnerBill = (marriageAllowance: MarriageAllowanceClaim): UkBill => computeUkBill({ nonSavings: partner, savings: 0, dividends: 0, marriageAllowance }, params);
                if (partnerBill('none').marriageEligible) {
                    const direction = partner < bill.income.adjustedNetIncome ? 'receive' : 'give';
                    const options = [
                        { value: 'none', total: round2(billOf(method, 'none').total + partnerBill('none').total) },
                        { value: direction, total: round2(billOf(method, direction).total + partnerBill(direction === 'receive' ? 'give' : 'receive').total) },
                    ];
                    const saving = round2(options[0].total - options[1].total);
                    if (saving > 0) choices.push({ ...common, options, best: direction, saving });
                }
            }
        }
        if (lets.length > 0) {
            const options = methods.map(value => ({ value, total: billOf(value, claim).total }));
            choices.push({ id: 'letting', options, best: free, chosen: method, saving: round2(Math.abs(options[0].total - options[1].total)), legalRef: 'ITTOIA 2005, ss. 783A–783BQ', officialUrl: 'https://www.gov.uk/guidance/tax-free-allowances-on-property-and-trading-income' });
        }

        // ---- Boxes ----
        const fields = FIELDS.flatMap(([concept, step, kind]): DeclarationField[] => {
            const box = boxOf.get(concept);
            return box ? [{ concept, formId: box.formId, boxId: box.boxId, labelKey: boxLabel(box), step, kind: kind ?? 'amount' }] : [];
        });
        const letting = ukRentalReturn(rentals, context.taxYear, method).amounts;
        const lettingFields = Object.keys(letting).flatMap((concept): DeclarationField[] => {
            const box = boxOf.get(concept);
            return box ? [{ concept, formId: box.formId, boxId: box.boxId, labelKey: boxLabel(box), step: 'income', kind: concept === 'properties_let' ? 'count' : 'amount' }] : [];
        });
        const amounts: DeclaredAmount[] = [
            ...fields.flatMap(field => merged.filter(({ concept }) => concept === field.concept).map((item): DeclaredAmount => ({ ...field, ...item }))),
            ...lettingFields.map((field): DeclaredAmount => ({ ...field, amount: letting[field.concept], source: 'app', derived: true })),
        ];

        const sheets = new Map<string, FormSheet>();
        const foreignLimit = params.selfAssessment.foreignIncomeOnMainReturn.value;
        for (const { concept, formId, boxId, labelKey, amount, source, kind } of amounts) {
            if (amount === 0 || (FOREIGN.has(concept) && amount > foreignLimit)) continue;
            const sheet = sheets.get(formId) ?? { formId, officialUrl: FORM_URLS[formId], boxes: [] };
            sheets.set(formId, sheet);
            const box: FormBox = { boxId, labelKey, amount, confidence: source === 'estimate' ? 'estimated' : 'determined', steps: [], ...(kind === 'count' ? { kind } : {}) };
            sheet.boxes.push(box);
        }
        for (const form of report.forms) if (form.formId !== 'SA100') sheets.set(form.formId, form);

        // ---- Checks and documents ----
        const checks: DeclarationCheck[] = [];
        if (status === 'provisional' || resolved.carriedOver) checks.push({ key: 'provisionalRules', tone: 'info' });
        if (context.subdivisionId === 'scotland') checks.push({ key: 'ukScotland', tone: 'warning' });
        if (!household) checks.push({ key: 'householdMissing', tone: 'warning', step: 'household' });
        else for (const issue of ukHousehold.issues(context.householdMembers, household, context.taxYear)) checks.push({ key: issue.key, tone: 'warning', step: 'household' });
        if (household?.studying) checks.push({ key: 'ukStudent', tone: 'info', step: 'income' });
        if (!earnedIncome.known) checks.push({ key: 'incomeMissing', tone: 'warning', step: 'income' });
        else if (earnedIncome.estimated) checks.push({ key: 'incomeEstimated', tone: 'warning', step: 'income' });
        if (household && livesTogether(household)) checks.push({ key: 'ukCohabiting', tone: 'info', step: 'household' });
        const threshold = params.childBenefitCharge.threshold.value;
        if (bill.income.adjustedNetIncome > threshold && context.householdMembers.some(({ relation }) => relation === 'child') && answers.amounts.child_benefit_received === undefined) {
            // The higher income of the two pays it back, married or not
            const theirs = context.partnerIncome?.known ? earnedIncomeTotal(context.partnerIncome) : 0;
            if (theirs > bill.income.adjustedNetIncome) checks.push({ key: 'ukChildBenefitPartner', tone: 'info' });
            else checks.push({ key: 'ukChildBenefit', tone: 'warning', step: 'charges', params: { threshold } });
        }
        const withheld = report.sections.flatMap(section => section.lines).filter(line => line.box && line.kind === 'income').reduce((total, line) => total + (line.tax ?? 0), 0);
        if (withheld > 0) checks.push({ key: 'ukForeignTax', tone: 'info', step: 'income', params: { amount: round2(withheld) } });
        checks.push(...windfallChecks(context));
        const anomalies = report.anomalies.filter(({ severity }) => severity !== 'info').length;
        if (anomalies > 0) checks.push({ key: 'reportAnomalies', tone: 'warning', params: { count: anomalies } });

        const own = earnedIncome.people.find(person => person.memberId === SELF_ID);
        const documents: ExpectedDocument[] = [
            ...((own?.byKind.salary ?? 0) + (own?.byKind.pension ?? 0) > 0 ? [{ kind: 'uk_p60' as const, received: !earnedIncome.estimated }] : []),
            ...lets.flatMap((rental): ExpectedDocument[] => [
                { kind: 'uk_rental_statement', name: rental.name, received: (rental.amounts.rents ?? 0) > 0 },
                { kind: 'uk_mortgage_interest', name: rental.name, received: rental.amounts.loanInterest !== undefined },
            ]),
            ...context.properties.filter(property => !rentals.some(rental => rental.instrumentId === property.id)).map((property): ExpectedDocument => ({ kind: 'uk_rental_statement', name: property.name, received: false })),
        ];

        // Taxes Management Act 1970, s. 7: whoever owes tax that nobody took at source has to say so
        const complete = earnedIncome.known || merged.some(({ concept }) => concept === 'employment_pay' || concept === 'other_pensions' || concept === 'state_pension');
        const duty = !complete ? 'unknown' : bill.balance >= 1 ? 'ukRequired' : bill.balance <= -1 ? 'ukRefund' : 'ukNotRequired';
        const paid = round2(bill.total - bill.balance);
        const rank = (formId: string): number => (FORM_ORDER.includes(formId) ? FORM_ORDER.indexOf(formId) : FORM_ORDER.length);
        return {
            jurisdiction: 'UK',
            taxYear: context.taxYear,
            currency: 'GBP',
            duty: { status: duty, attachable: false },
            shares: null,
            amounts,
            fields,
            choices,
            saving: round2(Math.max(0, choices.reduce((total, { options, best }) => total + Math.max(0, (options[0].total ?? 0) - (options.find(({ value }) => value === best)?.total ?? options[0].total ?? 0)), 0))),
            tax: {
                lines: bill.lines, total: bill.total, alreadyPaid: paid > 0 ? [{ key: 'withheld', amount: paid }] : [], balance: bill.balance,
                marginalRate: bill.marginalRate, paymentsOnAccount: bill.paymentsOnAccount,
            },
            complete,
            forms: [...sheets.values()].sort((a, b) => rank(a.formId) - rank(b.formId)),
            documents,
            checks,
        };
    },
};

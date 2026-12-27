/**
 * The British return of a year, prepared from every source (Epic E58 — TGLA-380 to TGLA-383, completed by Epic E63):
 * one adult, one return. The shape is the one every country fills; the choices are the Marriage Allowance between
 * partners, costs or allowance for a let property and for a trade, what a loss of the year is set against, and the
 * regime of new residents. Pure: the service gathers the figures.
 */
import type { UkTaxProfile } from '../../../../types';
import { hasFlag } from '../../business/businessYear';
import { taxYearWindow } from '../../core/taxYear';
import {
    cheapest, mergeAmounts,
    type AppAmount, type DeclarationCheck, type DeclarationChoice, type DeclarationContext, type DeclarationField, type DeclarationSpec,
    type DeclaredAmount, type ExpectedDocument, type MergedAmount,
    windfallChecks, windfallIncome,
} from '../../declaration/declaration';
import { earnedIncomeTotal } from '../../engine/earnedIncome';
import { round2, type FormBox, type FormSheet, type TaxLine } from '../../engine/report';
import { livesTogether, partnerDied, SELF_ID } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkParams } from '../../registry/schema';
import { ukBusinessReturn, type UkBusinessReturn, type UkTradeMethod } from './businessReturn';
import { capitalGainsTax } from './capitalGainsTax';
import { foreignPages, needsForeignPages } from './foreignPages';
import { loanOf, sharesAllowance, ukHousehold } from './household';
import { computeUkBill, type MarriageAllowanceClaim, type UkBill } from './incomeTax';
import { ukNotice } from './notice';
import { boxLabel, businessSheets, formUrl, pageBoxes, residencePage } from './pages';
import { ukRecords } from './records';
import { ukRentalReturn, type UkRentalMethod } from './rentalReturn';
import { RELIEFS, ukYearOf } from './returnYear';
import { studentLoanRepayments } from './studentLoan';
import { isScottish, poundsDown, poundsUp } from './taxBands';

type FieldRule = readonly [concept: string, step: DeclarationField['step'], kind?: DeclarationField['kind']];

const FIELDS: readonly FieldRule[] = [
    ['employment_pay', 'income'], ['employment_tax_taken_off', 'income'],
    ['state_pension', 'income'], ['other_pensions', 'income'], ['other_pensions_tax_taken_off', 'income'],
    ['incapacity_benefit', 'income'], ['incapacity_benefit_tax_taken_off', 'income'], ['jobseekers_allowance', 'income'], ['other_state_benefits', 'income'],
    ['uk_interest_untaxed', 'income'], ['uk_interest_taxed', 'income'], ['foreign_interest_small', 'income'],
    ['uk_dividends', 'income'], ['other_dividends', 'income'], ['foreign_dividends_small', 'income'],
    ['other_taxable_income', 'income'], ['other_income_tax_taken_off', 'income'],
    ['trust_discretionary', 'income'], ['trust_non_savings', 'income'], ['trust_savings', 'income'], ['trust_dividends', 'income'],
    ['estate_non_savings', 'income'], ['estate_savings', 'income'], ['estate_dividends', 'income'],
    ['employment_travel_expenses', 'charges'], ['employment_fixed_deductions', 'charges'], ['employment_professional_fees', 'charges'], ['employment_other_expenses', 'charges'],
    ['student_loan_deducted', 'charges'], ['postgraduate_loan_deducted', 'charges'],
    ['pension_payments_relief_at_source', 'charges'], ['gift_aid_payments', 'charges'], ['child_benefit_received', 'charges'], ['child_benefit_children', 'charges', 'count'],
    ['winter_fuel_payment', 'charges'],
];
/** Small amounts go on the main return, larger ones on the SA106 */
const FOREIGN = new Set(['foreign_interest_small', 'foreign_dividends_small']);
const FORM_ORDER = ['SA100', 'SA102', 'SA103S', 'SA103F', 'SA104S', 'SA105', 'SA106', 'SA107', 'SA108', 'SA109'];

/** What the law leaves to choose, the usual answer first */
const OPTIONS = {
    letting: ['actual', 'allowance'],
    trading: ['actual', 'allowance'],
    businessLoss: ['carryForward', 'otherIncome'],
    foreignRegime: ['worldwide', 'claim'],
} as const;
type OptionId = keyof typeof OPTIONS;
interface Options {
    letting: UkRentalMethod;
    trading: UkTradeMethod;
    businessLoss: 'carryForward' | 'otherIncome';
    foreignRegime: 'worldwide' | 'claim';
}
const USUAL: Options = { letting: 'actual', trading: 'actual', businessLoss: 'carryForward', foreignRegime: 'worldwide' };

const incomeLines = ({ report }: DeclarationContext): TaxLine[] => report.sections.flatMap(section => section.lines).filter(line => line.box && line.kind !== 'exempt');
const disposalsOf = ({ report }: DeclarationContext): TaxLine[] => report.sections
    .filter(section => section.id === 'securities' || section.id === 'crypto' || section.id === 'chattels')
    .flatMap(section => section.lines.filter(line => line.kind === 'disposal'));

/** What the app knows, but for the coins received: how much of them is taxed depends on the trading allowance. */
function appAmounts(context: DeclarationContext, params: UkParams): AppAmount[] {
    const { earnedIncome, household } = context;
    const own = earnedIncome.people.find(person => person.memberId === SELF_ID);
    const estimated = earnedIncome.estimated ? { estimated: true } : {};
    const pay = own?.byKind.salary ?? 0;
    const earned: AppAmount[] = own ? [
        { concept: 'employment_pay', amount: pay, ...estimated },
        { concept: pay > 0 ? 'employment_tax_taken_off' : 'other_pensions_tax_taken_off', amount: own.taxWithheld, ...estimated },
        { concept: 'other_pensions', amount: own.byKind.pension, ...estimated },
        { concept: 'jobseekers_allowance', amount: own.byKind.unemployment, ...estimated },
        { concept: 'other_taxable_income', amount: own.byKind.other, ...estimated },
    ] : [];
    // An employer takes the loan from the pay alone
    const taken = studentLoanRepayments(loanOf(household), { earned: pay, unearned: 0, deductions: 0 }, params);
    const totals = new Map<string, number>();
    for (const { box, result } of incomeLines(context)) if (box && box !== 'other_taxable_income') totals.set(box, (totals.get(box) ?? 0) + result);
    return [
        ...earned,
        { concept: 'student_loan_deducted', amount: taken.studentLoan, estimated: true },
        { concept: 'postgraduate_loan_deducted', amount: taken.postgraduateLoan, estimated: true },
        ...[...totals].map(([concept, amount]) => ({ concept, amount })),
        ...windfallIncome(context),
    ].filter(({ amount }) => amount > 0);
}

/** Capital Gains Tax of the report's disposals, once the income of the return has used its part of the basic rate band. */
function gainsTax(context: DeclarationContext, remainingBasicBand: number, params: UkParams, claimsRegime: boolean): number {
    const disposals = disposalsOf(context).filter(line => !claimsRegime || !line.foreign);
    // A non-resident is taxed on British property only, which has its own return within 60 days
    if (disposals.length === 0 || context.household?.residence?.status === 'abroad') return 0;
    const { capitalLossesBroughtForward = 0 } = context.profile as Partial<UkTaxProfile>;
    return capitalGainsTax(disposals, { params, start: context.report.period.start, broughtForward: capitalLossesBroughtForward, remainingBasicBand, withoutExemptAmount: claimsRegime }).cgt.tax;
}

/** What a blind person cannot use of their allowances, which goes to their husband, wife or civil partner (ITA 2007, s. 39). */
const blindSurplus = (income: number, { incomeTax: { personalAllowance, blindPersonsAllowance } }: UkParams): number =>
    Math.max(0, Math.min(blindPersonsAllowance.value, Math.floor(personalAllowance.value + blindPersonsAllowance.value - income)));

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
        const { household, answers, rentals, businesses, earnedIncome, report } = context;
        const window = taxYearWindow('UK', context.taxYear)!;
        const boxOf = new Map(boxes.map(box => [box.concept, box]));
        const residence = household?.residence;
        const scottish = isScottish(context.subdivisionId);
        const loan = loanOf(household);

        // ---- Amounts ----
        const open = FIELDS.filter(([concept]) => (concept === 'student_loan_deducted' ? Boolean(loan?.plan) : concept === 'postgraduate_loan_deducted' ? Boolean(loan?.postgraduate) : true));
        const known = new Set(open.map(([concept]) => concept));
        const manual = Object.fromEntries(Object.entries(answers.amounts).filter(([concept]) => known.has(concept)));
        const app = appAmounts(context, params);
        const misc = incomeLines(context).filter(({ box }) => box === 'other_taxable_income').reduce((total, { result }) => total + result, 0);
        const businessOf = (method: UkTradeMethod, lossUsed = 0): UkBusinessReturn => ukBusinessReturn(businesses, { params, window, method, misc, lossUsed });
        /** The amounts and the businesses, by the way the trades deduct their costs */
        const sources = Object.fromEntries(OPTIONS.trading.map(method => {
            const business = businessOf(method);
            const coins = business.miscTaxable > 0 ? [{ concept: 'other_taxable_income', amount: business.miscTaxable }] : [];
            const merged = mergeAmounts({ app: [...app, ...coins], documents: [], manual, keepApp: answers.keepApp })
                .map((item): MergedAmount => ({ ...item, amount: (RELIEFS.has(item.concept) ? poundsUp : poundsDown)(item.amount) }));
            return [method, { business, merged }];
        })) as Record<UkTradeMethod, { business: UkBusinessReturn; merged: MergedAmount[] }>;

        // ---- What the household changes ----
        const couple = sharesAllowance(household);
        const partner = context.partnerIncome?.known ? earnedIncomeTotal(context.partnerIncome) : undefined;
        const fromBlindPartner = couple && household?.partnerBlind && partner !== undefined ? blindSurplus(partner, params) : 0;
        const blindAllowance = (household?.blind ? params.incomeTax.blindPersonsAllowance.value : 0) + fromBlindPartner;
        // After a death, the part a survivor had given comes back to them for the year
        const givesNothing = household ? partnerDied(household) : false;

        const billOf = (options: Options, claim: MarriageAllowanceClaim): UkBill => {
            const { business, merged } = sources[options.trading];
            const amounts = new Map(merged.map(({ concept, amount }) => [concept, amount]));
            const claimsRegime = options.foreignRegime === 'claim';
            const abroad = residence?.status === 'abroad';
            const year = ukYearOf(concept => amounts.get(concept) ?? 0, params, {
                marriageAllowance: givesNothing && claim === 'give' ? 'none' : claim,
                scottish, blindAllowance, studentLoan: loan, foreignRelief: claimsRegime,
                ...(abroad || claimsRegime ? { residence: { resident: !abroad, allowances: abroad && Boolean(residence?.allowances) } } : {}),
                letting: ukRentalReturn(rentals, context.taxYear, options.letting),
                business: {
                    ...business,
                    // SA103 notes: a loss cannot be set against the other income the year the regime is claimed
                    losses: options.businessLoss === 'otherIncome' && !claimsRegime ? business.losses : 0,
                    class4Exempt: business.class4Exempt || abroad,
                },
            });
            const { income } = computeUkBill(year, params);
            return computeUkBill({ ...year, capitalGainsTax: gainsTax(context, income.remainingBasicBand, params, claimsRegime) }, params);
        };

        // ---- Choices ----
        const wanted = answers.choices.marriageAllowance;
        const claim: MarriageAllowanceClaim = wanted === 'give' || wanted === 'receive' ? wanted : 'none';
        const lets = rentals.filter(rental => rental.kind !== 'lodger');
        const foreignIncome = [...FOREIGN].reduce((total, concept) => total + (sources.actual.merged.find(item => item.concept === concept)?.amount ?? 0), 0);
        const foreignGains = disposalsOf(context).some(line => line.foreign);
        const offered: Record<OptionId, boolean> = {
            letting: lets.length > 0,
            trading: businesses.some(({ kind }) => kind === 'trade'),
            businessLoss: sources.actual.business.losses > 0,
            foreignRegime: Boolean(residence?.newcomer) && residence?.status !== 'abroad' && boxOf.has('foreign_income_claim') && (foreignIncome > 0 || foreignGains),
        };
        const allowed = (id: OptionId): readonly string[] => {
            const values: readonly string[] = OPTIONS[id];
            return !offered[id] ? [USUAL[id]] : values.includes(answers.choices[id]) ? [answers.choices[id]] : values;
        };
        const picked = cheapest({ letting: allowed('letting'), trading: allowed('trading'), businessLoss: allowed('businessLoss'), foreignRegime: allowed('foreignRegime') }, choice => billOf(choice as unknown as Options, claim).total).choice as unknown as Options;
        const { business } = sources[picked.trading];
        const choices: DeclarationChoice[] = [];

        const bill = billOf(picked, claim);
        if (couple && earnedIncome.known && billOf(picked, 'none').marriageEligible) {
            const common = { id: 'marriageAllowance', chosen: claim, params: { transfer: params.marriageAllowance.transfer.value }, legalRef: 'ITA 2007, ss. 55A–55E', officialUrl: 'https://www.gov.uk/marriage-allowance' };
            if (partner === undefined) choices.push({ ...common, options: [{ value: 'none' }, { value: 'give' }, { value: 'receive' }], saving: 0, advisory: true });
            else {
                const partnerBill = (marriageAllowance: MarriageAllowanceClaim): UkBill => computeUkBill({ nonSavings: partner, savings: 0, dividends: 0, marriageAllowance, scottish }, params);
                if (partnerBill('none').marriageEligible) {
                    const direction = partner < bill.income.adjustedNetIncome ? 'receive' : 'give';
                    const options = [
                        { value: 'none', total: round2(billOf(picked, 'none').total + partnerBill('none').total) },
                        { value: direction, total: round2(billOf(picked, direction).total + partnerBill(direction === 'receive' ? 'give' : 'receive').total) },
                    ];
                    const saving = round2(options[0].total - options[1].total);
                    if (saving > 0) choices.push({ ...common, options, best: direction, saving });
                }
            }
        }
        const choose = (id: OptionId, about: Pick<DeclarationChoice, 'params' | 'legalRef' | 'officialUrl'>): void => {
            const options = OPTIONS[id].map(value => ({ value, total: billOf({ ...picked, [id]: value }, claim).total }));
            const best = options.reduce((low, option) => (option.total < low.total ? option : low));
            choices.push({ id, options, best: best.value, chosen: picked[id], saving: round2(Math.abs(options[0].total - options[1].total)), ...about });
        };
        const allowances = 'https://www.gov.uk/guidance/tax-free-allowances-on-property-and-trading-income';
        if (offered.letting) choose('letting', { legalRef: 'ITTOIA 2005, ss. 783A–783BQ', officialUrl: allowances });
        if (offered.trading) choose('trading', { params: { allowance: params.incomeTax.tradingAllowance.value }, legalRef: 'ITTOIA 2005, ss. 783A–783AR', officialUrl: allowances });
        // A trade that takes the allowance has no loss, and the regime of new residents allows none against the income
        if (business.losses > 0 && picked.foreignRegime !== 'claim') choose('businessLoss', { params: { amount: business.losses }, legalRef: 'ITA 2007, ss. 24A, 64, 83', officialUrl: 'https://www.gov.uk/government/publications/losses-hs227-self-assessment-helpsheet' });
        if (offered.foreignRegime) choose('foreignRegime', { legalRef: 'ITTOIA 2005, ss. 845A–845H; TCGA 1992, Sch. D1', officialUrl: 'https://www.gov.uk/guidance/check-if-you-can-claim-the-4-year-foreign-income-and-gains-regime' });

        // ---- Boxes ----
        const { merged } = sources[picked.trading];
        const fields = open.flatMap(([concept, step, kind]): DeclarationField[] => {
            const box = boxOf.get(concept);
            return box ? [{ concept, formId: box.formId, boxId: box.boxId, labelKey: boxLabel(box), step, kind: kind ?? 'amount' }] : [];
        });
        const letting = ukRentalReturn(rentals, context.taxYear, picked.letting).amounts;
        const lettingFields = Object.keys(letting).flatMap((concept): DeclarationField[] => {
            const box = boxOf.get(concept);
            return box ? [{ concept, formId: box.formId, boxId: box.boxId, labelKey: boxLabel(box), step: 'income', kind: concept === 'properties_let' ? 'count' : 'amount' }] : [];
        });
        const amounts: DeclaredAmount[] = [
            ...fields.flatMap(field => merged.filter(({ concept }) => concept === field.concept).map((item): DeclaredAmount => ({ ...field, ...item }))),
            ...lettingFields.map((field): DeclaredAmount => ({ ...field, amount: letting[field.concept], source: 'app', derived: 'rental' })),
        ];

        const claimsRegime = picked.foreignRegime === 'claim';
        const amountOf = (concept: string): number => merged.find(item => item.concept === concept)?.amount ?? 0;
        const foreign = { interest: amountOf('foreign_interest_small'), dividends: amountOf('foreign_dividends_small') };
        const withheld = incomeLines(context).filter(({ kind }) => kind === 'income').reduce((total, line) => total + (line.tax ?? 0), 0);
        const apart = foreignIncome > 0 && (claimsRegime || needsForeignPages(foreign, params));

        const sheets = new Map<string, FormSheet>();
        const put = (formId: string, added: readonly FormBox[]): void => {
            if (added.length === 0) return;
            const sheet = sheets.get(formId);
            sheets.set(formId, { ...(sheet ?? { formId, officialUrl: formUrl(formId) }), boxes: [...(sheet?.boxes ?? []), ...added] });
        };
        for (const { concept, formId, boxId, labelKey, amount, source, kind } of amounts) {
            if (amount === 0 || (apart && FOREIGN.has(concept))) continue;
            put(formId, [{ boxId, labelKey, amount, confidence: source === 'estimate' ? 'estimated' : 'determined', steps: [], ...(kind === 'count' ? { kind } : {}) }]);
        }
        const ownSurplus = household?.blind && couple ? blindSurplus(bill.income.adjustedNetIncome, params) : 0;
        put('SA100', pageBoxes('SA100', {
            ...(household?.blind ? { blind_person: true } : {}), ...(fromBlindPartner > 0 ? { blind_surplus_from_partner: true } : {}), ...(ownSurplus > 0 ? { blind_surplus_to_partner: true } : {}),
            ...(loan ? { student_loan_due: true } : {}),
        }, boxes));
        put('SA109', pageBoxes('SA109', residencePage(residence, { income: claimsRegime && foreignIncome > 0, gains: claimsRegime && foreignGains }), boxes));
        const businessPages = businessOf(picked.trading, bill.lossesUsed).pages;
        for (const sheet of businessSheets(businessPages, boxes)) sheets.set(sheet.formId, sheet);
        if (apart) sheets.set('SA106', foreignPages(foreign, withheld, params));
        for (const form of report.forms) if (form.formId === 'SA108') sheets.set(form.formId, form);

        // ---- Checks and documents ----
        const checks: DeclarationCheck[] = [];
        if (status === 'provisional' || resolved.carriedOver) checks.push({ key: 'provisionalRules', tone: 'info' });
        if (!household) checks.push({ key: 'householdMissing', tone: 'warning', step: 'household' });
        else for (const issue of ukHousehold.issues(context.householdMembers, household, context.taxYear)) checks.push({ key: issue.key, tone: 'warning', step: 'household' });
        if (household?.studying) checks.push({ key: 'ukStudent', tone: 'info', step: 'income' });
        if (!earnedIncome.known && businesses.length === 0) checks.push({ key: 'incomeMissing', tone: 'warning', step: 'income' });
        else if (earnedIncome.estimated) checks.push({ key: 'incomeEstimated', tone: 'warning', step: 'income' });
        if (household && livesTogether(household)) checks.push({ key: 'ukCohabiting', tone: 'info', step: 'household' });
        const threshold = params.childBenefitCharge.threshold.value;
        if (bill.income.adjustedNetIncome > threshold && context.householdMembers.some(({ relation }) => relation === 'child') && answers.amounts.child_benefit_received === undefined) {
            // The higher income of the two pays it back, married or not
            if ((partner ?? 0) > bill.income.adjustedNetIncome) checks.push({ key: 'ukChildBenefitPartner', tone: 'info' });
            else checks.push({ key: 'ukChildBenefit', tone: 'warning', step: 'charges', params: { threshold } });
        }
        if (withheld > 0) checks.push({ key: 'ukForeignTax', tone: 'info', step: 'income', params: { amount: round2(withheld) } });
        if (couple && household?.partnerBlind && partner === undefined) checks.push({ key: 'ukBlindPartner', tone: 'warning', step: 'income' });
        if (ownSurplus > 0) checks.push({ key: 'ukBlindGive', tone: 'info', params: { amount: ownSurplus } });
        if (merged.some(({ concept, source }) => source === 'estimate' && concept.endsWith('_loan_deducted'))) checks.push({ key: 'ukStudentLoanDeducted', tone: 'warning', step: 'charges' });
        if (business.class2Weeks === 0 && businesses.some(item => hasFlag(item, 'voluntaryClass2'))) checks.push({ key: 'ukClass2Counted', tone: 'info', params: { threshold: params.nationalInsurance.smallProfitsThreshold.value } });
        if (residence?.status === 'abroad') checks.push({ key: 'ukAbroad', tone: 'info', step: 'household' });
        else if (residence?.status) checks.push({ key: 'ukSplitYear', tone: 'info', step: 'income' });
        if (claimsRegime) checks.push({ key: 'ukForeignRegime', tone: 'info' });
        if (sheets.has('SA109')) checks.push({ key: 'ukResidencePaper', tone: 'warning', step: 'summary' });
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
        const complete = earnedIncome.known || businesses.length > 0 || merged.some(({ concept }) => concept === 'employment_pay' || concept === 'other_pensions' || concept === 'state_pension');
        // Whoever runs a business above the trading allowance has to say so too, tax or not
        const duty = !complete ? 'unknown' : businessPages.length > 0 ? 'ukBusiness' : bill.balance >= 1 || claimsRegime ? 'ukRequired' : bill.balance <= -1 ? 'ukRefund' : 'ukNotRequired';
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

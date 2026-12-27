/**
 * Preparing a tax return (Epic E58): the neutral shape every country fills, and how the figures of several sources
 * become one amount per box. Order when they differ: typed by hand, then a document, then what the app computed, then
 * an estimate. The pre-filled return is never added to anything: it is what the administration knows, shown beside.
 * Pure types and functions; texts are i18n keys under `tax:prepare`.
 */
import type { TaxItemKind } from '../../cashflow/taxItems';
import type { CalcStep, FormSheet, TaxReport } from '../engine/report';
import type { EarnedIncomeYear } from '../engine/earnedIncome';
import type { TaxDocument } from '../documents/taxDocumentService';
import type { TaxDocumentKind } from '../documents/taxDocument';
import type { HouseholdMember, HouseholdYear, ReturnClaim, ReturnPeriod } from '../household/household';
import type { BusinessYear } from '../business/businessYear';
import type { RentalKind, RentalYear } from '../rental/rentalYear';
import type { WindfallView } from '../windfall/windfall';
import type { JurisdictionId } from '../jurisdictions/types';
import type { NoticeSpec } from '../notice/notice';
import type { RecordsSpec } from '../records/records';

export type AmountSource = 'manual' | 'document' | 'app' | 'estimate';

/** A figure the app worked out, by concept of the registry's boxes. */
export interface AppAmount {
    concept: string;
    amount: number;
    estimated?: boolean;
    /** Institution it comes from: a statement of that institution replaces it */
    instituteId?: string;
}

export interface MergedAmount {
    concept: string;
    amount: number;
    source: AmountSource;
    /** What the app had worked out, when another figure is used */
    app?: number;
    /** What the documents give, when the user kept the app's figure */
    statement?: number;
    /** Who issued the documents behind it */
    documents?: string[];
    /** What the pre-filled return shows */
    prefilled?: number;
}

/** A box where a gain and a loss exclude each other, worked out as one signed amount. */
export interface SignedPair {
    concept: string;
    gain: string;
    loss: string;
}

const round2 = (value: number): number => Math.round(value * 100) / 100 + 0;

/** Kinds whose amounts add up, one document per payer */
const STATEMENTS: ReadonlySet<TaxDocumentKind> = new Set<TaxDocumentKind>(['fr_ifu']);

function documentAmount(document: TaxDocument, concept: string, signed: SignedPair | undefined): number | undefined {
    if (signed?.concept !== concept) return document.amounts[concept];
    const gain = document.amounts[signed.gain];
    const loss = document.amounts[signed.loss];
    return gain === undefined && loss === undefined ? undefined : (gain ?? 0) - (loss ?? 0);
}

export function mergeAmounts({ app, documents, manual, keepApp, signed }: {
    app: readonly AppAmount[];
    documents: readonly TaxDocument[];
    manual: Readonly<Record<string, number>>;
    /** Concepts whose app figure the user prefers to the document's */
    keepApp: readonly string[];
    signed?: SignedPair;
}): MergedAmount[] {
    const statements = documents.filter(document => STATEMENTS.has(document.kind));
    const prefilled = documents.find(document => document.kind === 'fr_prefilled');
    const nameOf = (concept: string): string => (signed && (concept === signed.gain || concept === signed.loss) ? signed.concept : concept);
    const concepts = new Set([
        ...app.map(({ concept }) => concept),
        ...[...statements, ...(prefilled ? [prefilled] : [])].flatMap(document => Object.keys(document.amounts).map(nameOf)),
        ...Object.keys(manual),
    ]);
    return [...concepts].map(concept => {
        const parts = app.filter(part => part.concept === concept);
        const found = statements.flatMap(document => {
            const amount = documentAmount(document, concept, signed);
            return amount === undefined ? [] : [{ document, amount }];
        });
        const replaced = new Set(found.map(({ document }) => document.instituteId).filter(Boolean));
        const total = (list: ReadonlyArray<{ amount: number }>): number => round2(list.reduce((sum, { amount }) => sum + amount, 0));
        const appTotal = total(parts);
        const statement = round2(total(found) + total(parts.filter(part => !part.instituteId || !replaced.has(part.instituteId))));
        const known = prefilled ? documentAmount(prefilled, concept, signed) : undefined;
        const typed = manual[concept];

        let amount = appTotal;
        let source: AmountSource = parts.some(part => part.estimated) ? 'estimate' : 'app';
        if (typed !== undefined) [amount, source] = [typed, 'manual'];
        else if (found.length > 0 && !(keepApp.includes(concept) && parts.length > 0)) [amount, source] = [statement, 'document'];
        else if (parts.length === 0) [amount, source] = [known ?? 0, 'document'];
        return {
            concept,
            amount: round2(amount),
            source,
            ...(parts.length > 0 && round2(amount) !== appTotal ? { app: appTotal } : {}),
            ...(found.length > 0 && source === 'app' && statement !== appTotal ? { statement } : {}),
            ...(found.length > 0 ? { documents: found.map(({ document }) => document.issuer) } : {}),
            ...(known !== undefined ? { prefilled: round2(known) } : {}),
        };
    });
}

// ---- What a country returns ----

/** The steps of the page, in order. */
export const DECLARATION_STEPS = ['start', 'household', 'documents', 'income', 'charges', 'checks', 'best', 'summary'] as const;
export type DeclarationStep = typeof DECLARATION_STEPS[number];

/** A box the user can fill or correct. */
export interface DeclarationField {
    concept: string;
    formId: string;
    boxId: string;
    /** `tax:report.boxes.*` */
    labelKey: string;
    step: 'income' | 'charges';
    kind: 'amount' | 'count';
    /** Child, partner… whose box it is; the user when absent */
    memberId?: string;
}

export interface DeclaredAmount extends MergedAmount, Omit<DeclarationField, 'concept'> {
    /** Worked out from the let properties or the businesses: corrected there, not here */
    derived?: 'rental' | 'business';
}

export interface DeclarationChoiceOption {
    value: string;
    /** Total due for the year with this option, the other choices unchanged; absent when it cannot be worked out */
    total?: number;
    /** Who counts each child, when the option splits them */
    claims?: Array<{ memberId: string; claim: ReturnClaim }>;
}

/** A choice the law leaves: `tax:prepare.choices.<id>`. */
export interface DeclarationChoice {
    id: string;
    memberId?: string;
    options: DeclarationChoiceOption[];
    /** The cheapest; absent when the figures it needs are missing */
    best?: string;
    chosen: string;
    /** What the cheapest saves over the dearest option */
    saving: number;
    /** An agreement with someone else: never picked for the user */
    advisory?: boolean;
    /** Step where the answer is given, when it is not beside the choice */
    settledIn?: DeclarationStep;
    params?: Record<string, string | number>;
    legalRef?: string;
    officialUrl?: string;
}

/** One line of a tax calculation: `tax:prepare.tax.<key>`. */
export interface TaxResultLine {
    key: string;
    amount: number;
    steps: CalcStep[];
}

export interface DeclarationTax {
    lines: TaxResultLine[];
    total: number;
    alreadyPaid: Array<{ key: string; amount: number }>;
    /** To pay when positive, refunded when negative */
    balance: number;
    marginalRate: number;
    /** France: revenu fiscal de référence */
    referenceIncome?: number;
    /** Instalments asked for the next year (United Kingdom) */
    paymentsOnAccount?: number;
}

export interface ExpectedDocument {
    kind: TaxDocumentKind;
    /** Tax year the document is about, when it is not the one declared */
    taxYear?: string;
    instituteId?: string;
    /** Bank, property… it is about */
    name?: string;
    received: boolean;
}

/** `tax:prepare.checks.<key>` */
export interface DeclarationCheck {
    key: string;
    tone: 'warning' | 'info';
    params?: Record<string, string | number>;
    memberId?: string;
    /** Where it is settled */
    step?: DeclarationStep;
}

export interface Declaration {
    jurisdiction: JurisdictionId;
    taxYear: string;
    currency: 'EUR' | 'GBP';
    /** `tax:prepare.duty.<status>` */
    duty: { status: string; attachable: boolean };
    shares: number | null;
    amounts: DeclaredAmount[];
    /** Every box the user may fill, those of `amounts` included */
    fields: DeclarationField[];
    choices: DeclarationChoice[];
    /** What the cheapest legal combination saves over ticking nothing */
    saving: number;
    tax: DeclarationTax;
    /** False while the income of the year is unknown: the total is not the user's tax yet */
    complete: boolean;
    forms: FormSheet[];
    documents: ExpectedDocument[];
    checks: DeclarationCheck[];
}

// ---- What a country receives ----

/** The figures of one return. */
export interface ReturnData {
    report: TaxReport;
    earnedIncome: EarnedIncomeYear;
    rentals: RentalYear[];
    businesses: BusinessYear[];
    /** Members it covers; null while the household is unknown */
    members: readonly string[] | null;
}

export interface DeclarationAnswers {
    /** Amounts typed by hand, by concept */
    amounts: Record<string, number>;
    /** Concepts whose app figure is preferred to the document's */
    keepApp: string[];
    /** Option taken by choice; the cheapest when absent */
    choices: Record<string, string>;
}

export interface DeclarationContext extends ReturnData {
    taxYear: string;
    profile: object;
    subdivisionId?: string | null;
    householdMembers: readonly HouseholdMember[];
    /** As this return states it: the partner's one is written from their side */
    household: HouseholdYear | null;
    /** The person of its first column; the user when absent */
    main?: string;
    /** The part of the year it covers, the year of a death */
    period?: ReturnPeriod;
    birthDates: Readonly<Record<string, string>>;
    documents: readonly TaxDocument[];
    /** The tax notice of the year before */
    previousNotice?: TaxDocument;
    /** The one before that: some rights depend on it */
    noticeTwoYearsBefore?: TaxDocument;
    /** Businesses of the two years before: some limits look back */
    earlierBusinesses?: readonly BusinessYear[];
    /** Charges and credits spotted in the cash flow */
    spotted: readonly AppAmount[];
    /** Money received once: hardly ever income, sometimes declared apart */
    windfalls: readonly WindfallView[];
    accounts: ReadonlyArray<{ id: string; instituteId: string; wrapper: string }>;
    institutions: ReadonlyArray<{ id: string; name: string; type: string; country?: string }>;
    /** Let properties of the portfolio, and the loans that financed them */
    properties: ReadonlyArray<{ id: string; name: string; hasLoan: boolean; kind: RentalKind }>;
    answers: DeclarationAnswers;
    /** Income of the partner who files apart (United Kingdom), when known */
    partnerIncome?: EarnedIncomeYear;
    /** A couple who files, or may file, two returns: each of them, and the joint one the year of a union */
    couple?: { year: HouseholdYear; own: DeclarationContext; partner: DeclarationContext; joint?: DeclarationContext };
}

/** What a jurisdiction does with a year's figures. */
export interface DeclarationSpec {
    build(context: DeclarationContext): Declaration;
    /** Documents the page can read or let the user copy, with the boxes to type */
    documents: ReadonlyArray<{ kind: TaxDocumentKind; concepts: readonly string[] }>;
    /** The administration's own calculation, compared with the app's (TGLA-401) */
    notice: NoticeSpec;
    /** The papers that prove a return, and how long to keep them (TGLA-403) */
    records: RecordsSpec;
    /** Box of each charge the cash flow spots, where the country has one */
    spotted: Partial<Record<TaxItemKind, string>>;
    /** Where the return is filed, and how to do it the first time */
    officialUrls: { file: string; firstTime: string };
}

/** The part of the money received once that is income: the interest of a loan. */
export const windfallIncome = ({ windfalls }: DeclarationContext): AppAmount[] => windfalls.flatMap(({ advice }) => advice.income ?? []);

/** Gifts, estates and sales have forms of their own: the ones left to declare. */
export function windfallChecks({ windfalls }: DeclarationContext): DeclarationCheck[] {
    const count = windfalls.filter(({ windfall, advice }) => advice.declare && !windfall.declared).length;
    return count > 0 ? [{ key: 'windfallsToDeclare', tone: 'warning', step: 'income', params: { count } }] : [];
}

/** Every combination of the options of independent choices. */
export function combinations(options: Readonly<Record<string, readonly string[]>>): Array<Record<string, string>> {
    return Object.entries(options).reduce<Array<Record<string, string>>>(
        (all, [id, values]) => all.flatMap(one => values.map(value => ({ ...one, [id]: value }))),
        [{}],
    );
}

/** The cheapest combination; at equal cost, the first one: nothing to tick, nothing to keep up for years. */
export function cheapest(options: Readonly<Record<string, readonly string[]>>, totalOf: (combination: Record<string, string>) => number): { choice: Record<string, string>; total: number } {
    return combinations(options)
        .map(choice => ({ choice, total: totalOf(choice) }))
        .reduce((best, one) => (one.total < best.total - 0.005 ? one : best));
}

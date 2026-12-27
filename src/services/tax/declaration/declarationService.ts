/**
 * Preparing the return of a year (Epic E58 — TGLA-384): gathers what the app knows (report, income, household, let
 * properties, documents, cash flow), lets the user's country build the return, and keeps what the user answers in
 * `glassfolio_tax_declarations`: amounts typed, options taken, steps confirmed. A step confirmed on figures that have
 * changed since opens again. Nothing is ever filed by the app.
 */
import type { FiscalProfile } from '../../../types/types.backend';
import { cashflowPlanningService } from '../../cashflow/cashflowPlanningService';
import { db, delay } from '../../db';
import { liabilityService } from '../../liabilities/liabilityService';
import { buildLedger, QTY_EPSILON } from '../../portfolio/positionLedger';
import { realEstateDetailsOf } from '../../portfolio/realEstate';
import { localDay } from '../../portfolio/valuationHistory';
import { taxDocumentService } from '../documents/taxDocumentService';
import { daysOf, hasPartner, holderShare, isPartnerId, isUnion, partnerIdOf, SELF_ID, type HouseholdMember, type HouseholdYear } from '../household/household';
import { householdService } from '../household/householdService';
import { earnedIncomeService } from '../income/earnedIncomeService';
import type { TaxReport } from '../engine/report';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import type { ReturnId, ReturnPlan } from '../jurisdictions/types';
import { listRegistryBoxes } from '../registry/loadRegistry';
import type { RentalAmounts, RentalYear } from '../rental/rentalYear';
import { appliedChanges, supposing, type RateChange } from '../registry/rateCorrections';
import { rentalYearService } from '../rental/rentalYearService';
import { TaxProfileMissingError, taxReportService, type ReturnScope } from '../taxReportService';
import type { Supposition } from '../whatIf/whatIf';
import { windfallService } from '../windfall/windfallService';
import { recordsToKeep, type RecordToKeep } from '../records/records';
import { yearStore, type YearRecord } from '../yearStore';
import type { AppAmount, Declaration, DeclarationAnswers, DeclarationContext, DeclarationStep } from './declaration';

export const DECLARATIONS_STORAGE_KEY = 'glassfolio_tax_declarations';

/** Steps the user confirms; the first one explains, the last one sums up. */
export const CONFIRMED_STEPS = ['household', 'documents', 'income', 'charges', 'checks', 'best'] as const satisfies readonly DeclarationStep[];
export type ConfirmedStep = typeof CONFIRMED_STEPS[number];

interface DeclarationRecord extends YearRecord, DeclarationAnswers {
    jurisdiction: JurisdictionId;
    /** Print of the figures each step was confirmed on */
    confirmed: Partial<Record<ConfirmedStep, string>>;
    /** Day the last step was confirmed */
    completedAt?: string;
    /** Papers put away, by rule */
    recordsKept?: string[];
}

export interface DeclarationProgress {
    state: 'none' | 'started' | 'ready';
    steps: Array<{ id: ConfirmedStep; status: 'todo' | 'confirmed' | 'changed' }>;
    confirmed: number;
    /** Points the user has to settle */
    toCheck: number;
    completedAt?: string;
}

export interface PreparedDeclaration {
    declaration: Declaration;
    answers: DeclarationAnswers;
    progress: DeclarationProgress;
    /** The return shown, among those of the year: two when a couple files apart, or when one of them died */
    returnId: ReturnId;
    /** Whose income and accounts it covers, and which part of the year */
    scope: ReturnScope;
    returns: Array<{ id: ReturnId; name: string; state: DeclarationProgress['state']; total: number; completedAt?: string }>;
    /** The report it starts from: disposals, anomalies, prices to complete */
    report: TaxReport;
    /** Let properties of the portfolio, and the institutions a statement can come from */
    properties: DeclarationContext['properties'];
    institutions: DeclarationContext['institutions'];
    /** The papers that prove this return */
    records: RecordToKeep[];
}

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null;
const store = yearStore<DeclarationRecord>(DECLARATIONS_STORAGE_KEY, item => isObject(item.amounts) && Array.isArray(item.keepApp) && isObject(item.choices) && isObject(item.confirmed));

/** The two returns of a year each keep their own answers; the first one keeps the place the only one has */
const SECOND_RETURNS: ReadonlySet<ReturnId> = new Set<ReturnId>(['partner', 'after']);

function recordOf(jurisdiction: JurisdictionId, taxYear: string, returnId?: ReturnId): DeclarationRecord {
    const id = `${jurisdiction}:${taxYear}${returnId && SECOND_RETURNS.has(returnId) ? `:${returnId}` : ''}`;
    return store.ofYear(jurisdiction, taxYear).find(record => record.id === id) ?? { id, jurisdiction, taxYear, amounts: {}, keepApp: [], choices: {}, confirmed: {} };
}

/** A short print of some figures (FNV-1a): enough to see that they changed. */
function printOf(value: unknown): string {
    let hash = 0x811c9dc5;
    for (const character of JSON.stringify(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193);
    return (hash >>> 0).toString(36);
}

/** What the user looked at when confirming a step. */
function figuresOf(declaration: Declaration, step: Exclude<ConfirmedStep, 'documents'>, household: unknown): unknown {
    const { amounts, checks, choices, tax, shares } = declaration;
    switch (step) {
        case 'household': return [household, shares];
        case 'checks': return checks.map(({ key, params, memberId }) => [key, params, memberId]);
        case 'best': return [choices.map(({ id, chosen }) => [id, chosen]), tax.total];
        default: return amounts.filter(amount => amount.step === step).map(({ concept, amount }) => [concept, amount]);
    }
}

/**
 * What a step is confirmed on. For the documents, one print for each still awaited: a figure typed at a later step can
 * stand for one of them, and only a document awaited since then opens the step again.
 */
function confirmationOf(declaration: Declaration, step: ConfirmedStep, household: unknown): string {
    if (step !== 'documents') return printOf(figuresOf(declaration, step, household));
    return declaration.documents.filter(({ received }) => !received).map(({ kind, instituteId, name }) => printOf([kind, instituteId ?? name])).join(' ');
}

function stillConfirmed(step: ConfirmedStep, confirmedOn: string, now: string): boolean {
    if (step !== 'documents') return confirmedOn === now;
    const seen = new Set(confirmedOn.split(' '));
    return now === '' || now.split(' ').every(print => seen.has(print));
}

function progressOf(declaration: Declaration, record: DeclarationRecord, household: unknown): DeclarationProgress {
    const steps = CONFIRMED_STEPS.map(id => {
        const confirmedOn = record.confirmed[id];
        return { id, status: confirmedOn === undefined ? 'todo' as const : stillConfirmed(id, confirmedOn, confirmationOf(declaration, id, household)) ? 'confirmed' as const : 'changed' as const };
    });
    const confirmed = steps.filter(({ status }) => status === 'confirmed').length;
    const ready = confirmed === steps.length;
    return {
        state: ready ? 'ready' : Object.keys(record.confirmed).length > 0 ? 'started' : 'none',
        steps,
        confirmed,
        toCheck: declaration.checks.filter(({ tone }) => tone === 'warning').length,
        ...(ready && record.completedAt ? { completedAt: record.completedAt } : {}),
    };
}

/** A return just confirmed or changed, its state among the year's returns included. */
function withProgress(prepared: PreparedDeclaration, progress: DeclarationProgress): PreparedDeclaration {
    const { state, completedAt } = progress;
    const returns = prepared.returns.map(item => (item.id === prepared.returnId ? { id: item.id, name: item.name, total: item.total, state, ...(completedAt ? { completedAt } : {}) } : item));
    return { ...prepared, progress, returns };
}

/** Let properties of a return: those its members hold, half of what both partners own when they file apart, and the days it covers. */
function rentalsFor(rentals: readonly RentalYear[], members: readonly string[] | null, partOfYear: number): RentalYear[] {
    if (!members) return [...rentals];
    return rentals.flatMap(rental => {
        const held = holderShare(rental.holderId, members);
        const share = held * partOfYear;
        if (share === 0) return [];
        if (share === 1) return [rental];
        const amounts = Object.fromEntries(Object.entries(rental.amounts).map(([field, amount]) => [field, Math.round(amount * share * 100) / 100])) as RentalAmounts;
        return [{ ...rental, amounts, ...(held < 1 ? { holderId: members[0] } : {}) }];
    });
}

/** Let properties the members of a return hold in the portfolio, and whether a loan is linked to each. */
async function letProperties(jurisdiction: JurisdictionId, members: readonly string[] | null): Promise<DeclarationContext['properties'][number][]> {
    const { rentalKindOf } = getJurisdiction(jurisdiction);
    const instruments = db.getInstruments().flatMap(instrument => {
        const kind = rentalKindOf(realEstateDetailsOf(instrument));
        return kind ? [{ id: instrument.id, name: instrument.name, kind }] : [];
    });
    if (instruments.length === 0) return [];
    const holders = new Map(db.getAccounts().map(({ id, holderId }) => [id, holderId]));
    const held = new Set([...buildLedger(db.getUnifiedTransactions()).values()]
        .filter(entry => entry.state.quantity > QTY_EPSILON && (!members || holderShare(holders.get(entry.lastTx.accountId), members) > 0)).map(entry => entry.lastTx.instrumentId));
    const loans = new Set((await liabilityService.list()).map(({ liability }) => liability.linkedInstrumentId));
    return instruments.filter(({ id }) => held.has(id)).map(instrument => ({ ...instrument, hasLoan: loans.has(instrument.id) }));
}

/** What a year is prepared with instead of what is saved: nothing of it is kept. */
export interface Instead {
    /** Rates, rather than the ones in force: what a change does (TGLA-393) */
    rates?: readonly RateChange[];
    /** People, income and amounts of something that has not happened yet (TGLA-400) */
    supposed?: Supposition;
}

/** What every return of a year has in common */
interface YearToDeclare {
    jurisdiction: JurisdictionId;
    taxYear: string;
    profile: FiscalProfile | undefined;
    resolved: NonNullable<ReturnType<typeof taxReportService.resolveProfile>>;
    household: HouseholdYear | null;
    householdMembers: HouseholdMember[];
    instead: Instead;
}

/** What a return covers; everything while the household is unknown. */
const scopeOf = (plan: ReturnPlan | null): ReturnScope => ({
    members: plan?.members ?? null, household: plan?.household ?? null,
    ...(plan && plan.main !== SELF_ID ? { main: plan.main } : {}), ...(plan?.period ? { period: plan.period } : {}),
});

/** Everything one return of the year is prepared from. */
async function gather(plan: ReturnPlan | null, year: YearToDeclare): Promise<DeclarationContext> {
    const { jurisdiction, taxYear, profile, resolved, household, householdMembers, instead: { rates, supposed } } = year;
    const module = getJurisdiction(jurisdiction);
    const window = module.taxYear.window(taxYear)!;
    const scope: ReturnScope = { ...scopeOf(plan), ...(rates ? { rates } : {}), ...(supposed?.income ? { income: supposed.income } : {}) };
    const spotting = module.declaration.spotted;
    const [report, properties, items] = await Promise.all([
        taxReportService.getTaxReport(taxYear, profile, scope),
        letProperties(jurisdiction, scope.members),
        Object.keys(spotting).length > 0 ? cashflowPlanningService.getTaxItems(taxYear, profile ?? {}, module.currency, scope) : null,
    ]);
    const spotted = (items?.items ?? []).flatMap((item): AppAmount[] => {
        const concept = spotting[item.kind];
        // Above its cap, an aid donation is already counted with the general ones
        const amount = item.kind === 'donations_aid' ? item.base : item.paid;
        return concept && amount > 0 ? [{ concept, amount, estimated: true }] : [];
    });
    const accounts = db.getAccounts();
    const mine = accounts.filter(({ holderId }) => !scope.members || holderShare(holderId, scope.members) > 0);
    // Documents are the user's, but for the statements of an institution where only their partner has an account
    const theirs = plan?.id === 'partner';
    const isPartners = (instituteId?: string): boolean => {
        const there = accounts.filter(account => account.instituteId === instituteId);
        return there.length > 0 && there.every(({ holderId }) => holderId !== undefined && isPartnerId(holderId));
    };
    const separate = theirs || (plan?.id === 'own' && Boolean(household) && !scope.members?.some(isPartnerId));
    const documents = taxDocumentService.ofYear(jurisdiction, taxYear).filter(({ instituteId }) => !separate || isPartners(instituteId) === theirs);
    const previous = module.taxYear.containing(new Date(Date.parse(`${window.start}T00:00:00Z`) - 24 * 3600 * 1000).toISOString().slice(0, 10));
    const earlier = theirs ? [] : taxDocumentService.ofYear(jurisdiction, previous);
    const partnerId = household ? partnerIdOf(household) : null;
    const partnerIncome = household && partnerId && hasPartner(household) && !scope.members?.includes(partnerId) && !theirs ? earnedIncomeService.yearSummary(jurisdiction, taxYear, [partnerId], undefined, supposed?.income) : undefined;
    const record = recordOf(jurisdiction, taxYear, plan?.id);
    return {
        report,
        earnedIncome: earnedIncomeService.yearSummary(jurisdiction, taxYear, scope.members, plan?.period, supposed?.income),
        rentals: rentalsFor(rentalYearService.ofYear(jurisdiction, taxYear), scope.members, plan?.period ? daysOf(plan.period) / daysOf(window) : 1),
        members: scope.members,
        taxYear,
        profile: taxReportService.profileOf(profile, taxYear, scope) ?? resolved.profile,
        subdivisionId: resolved.subdivisionId,
        householdMembers,
        household: scope.household,
        ...(plan ? { main: plan.main } : {}),
        ...(plan?.period ? { period: plan.period } : {}),
        birthDates: householdService.birthDates(jurisdiction, taxYear),
        documents,
        previousNotice: earlier.find(({ kind }) => kind === 'fr_assessment') ?? earlier.find(({ kind }) => kind === 'fr_return'),
        spotted,
        windfalls: windfallService.ofYear(jurisdiction, taxYear, scope.members, plan?.period),
        accounts: mine.map(({ id, instituteId, wrapperType }) => ({ id, instituteId, wrapper: wrapperType ?? '' })),
        institutions: db.getInstitutes().map(({ id, name, type, country }) => ({ id, name, type, ...(country ? { country } : {}) })),
        properties,
        // Amounts supposed are the user's own, on the return they are in the first column of
        answers: { amounts: { ...record.amounts, ...(theirs ? {} : supposed?.amounts) }, keepApp: record.keepApp, choices: record.choices },
        ...(partnerIncome ? { partnerIncome } : {}),
    };
}

export const declarationService = {
    /**
     * A return of a year from everything known today, with the user's answers and how far they are. A year can have two
     * (a couple who files apart, a death): `returnId` picks one, the first by default. `instead`: see rateEffect.ts and
     * whatIfService.ts.
     */
    async load(taxYear: string, profile: FiscalProfile | undefined, returnId?: ReturnId, instead: Instead = {}): Promise<PreparedDeclaration> {
        const { rates, supposed } = instead;
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) throw new TaxProfileMissingError();
        const { jurisdiction } = resolved;
        const module = getJurisdiction(jurisdiction);
        if (!module.taxYear.window(taxYear)) throw new Error(`Unknown tax year ${taxYear}`);
        const household = supposed?.household ?? householdService.yearOf(jurisdiction, taxYear);
        const householdMembers = [...householdService.members(), ...(supposed?.members ?? [])];
        const year: YearToDeclare = { jurisdiction, taxYear, profile, resolved, household, householdMembers, instead };
        const plansOf = (facts: HouseholdYear): ReturnPlan[] => module.household.returns(householdMembers, facts, taxYear);

        const plans = household ? plansOf(household) : [];
        // Two people of one home are compared together, whichever way they file
        const apart = household ? plansOf({ ...household, separateReturns: true }) : [];
        const joint = household?.unionDate && isUnion(household.status) ? plansOf({ ...household, separateReturns: false })[0] : undefined;
        const compared = apart.length === 2 && apart[1].id === 'partner';
        const contexts = await Promise.all((compared ? [...apart, ...(joint ? [joint] : [])] : plans.length > 0 ? plans : [null]).map(plan => gather(plan, year)));
        const couple = compared && household ? { year: household, own: contexts[0], partner: contexts[1], ...(joint ? { joint: contexts[2] } : {}) } : undefined;
        const filed = compared && plans.length === 1 && joint ? [contexts[2]] : compared ? contexts.slice(0, 2) : contexts;

        const nameOf = (plan: ReturnPlan): string => (plan.id === 'partner' ? householdMembers.find(({ id }) => id === plan.main)?.name ?? '' : '');
        const all = filed.map((context, index) => {
            const plan = plans[index];
            const declaration = supposing(rates ?? appliedChanges(), () => module.declaration.build({ ...context, ...(couple ? { couple } : {}) }));
            return { id: plan?.id ?? 'own', name: plan ? nameOf(plan) : '', context, declaration, progress: progressOf(declaration, recordOf(jurisdiction, taxYear, plan?.id), household) };
        });
        const shown = all.find(({ id }) => id === returnId) ?? all[0];
        return {
            declaration: shown.declaration,
            answers: shown.context.answers,
            progress: shown.progress,
            returnId: shown.id,
            scope: scopeOf(plans.find(({ id }) => id === shown.id) ?? null),
            returns: all.map(({ id, name, declaration, progress: { state, completedAt } }) => ({ id, name, state, total: declaration.tax.total, ...(completedAt ? { completedAt } : {}) })),
            report: shown.context.report,
            properties: shown.context.properties,
            institutions: shown.context.institutions,
            records: recordsToKeep(module.declaration.records, shown.declaration, shown.context, recordOf(jurisdiction, taxYear, shown.id).recordsKept ?? []),
        };
    },

    /** An amount typed for a box, or null to go back to what the app and the documents say. False when it is refused. */
    async setAmount(jurisdiction: JurisdictionId, taxYear: string, concept: string, amount: number | null, returnId?: ReturnId): Promise<boolean> {
        await delay(80);
        if (!getJurisdiction(jurisdiction).taxYear.window(taxYear) || !listRegistryBoxes(jurisdiction, taxYear).some(box => box.concept === concept)) return false;
        if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return false;
        const record = recordOf(jurisdiction, taxYear, returnId);
        const { [concept]: _previous, ...amounts } = record.amounts;
        store.put({ ...record, amounts: amount === null ? amounts : { ...amounts, [concept]: Math.round(amount * 100) / 100 } });
        return true;
    },

    /** Ticks a paper the user has put away, or takes the tick off. False for a paper the country does not know. */
    async keepRecord(jurisdiction: JurisdictionId, taxYear: string, id: string, kept: boolean, returnId?: ReturnId): Promise<boolean> {
        await delay(50);
        if (!getJurisdiction(jurisdiction).declaration.records.rules.some(rule => rule.id === id)) return false;
        const record = recordOf(jurisdiction, taxYear, returnId);
        const others = (record.recordsKept ?? []).filter(item => item !== id);
        store.put({ ...record, recordsKept: kept ? [...others, id] : others });
        return true;
    },

    /** Prefers the app's figure of a box to the document's, or the other way round. */
    async keepAppAmount(jurisdiction: JurisdictionId, taxYear: string, concept: string, keep: boolean, returnId?: ReturnId): Promise<void> {
        await delay(50);
        const record = recordOf(jurisdiction, taxYear, returnId);
        const others = record.keepApp.filter(item => item !== concept);
        store.put({ ...record, keepApp: keep ? [...others, concept] : others });
    },

    /**
     * Takes an option of a choice, or null for the cheapest one. The boxes it moves are the user's own doing: the steps
     * already confirmed stay so, except the choices themselves.
     */
    async choose(taxYear: string, profile: FiscalProfile | undefined, id: string, value: string | null, returnId?: ReturnId): Promise<PreparedDeclaration> {
        await delay(50);
        const { declaration: { jurisdiction }, progress, returnId: shown } = await declarationService.load(taxYear, profile, returnId);
        const record = recordOf(jurisdiction, taxYear, shown);
        const { [id]: _previous, ...choices } = record.choices;
        store.put({ ...record, choices: value === null ? choices : { ...choices, [id]: value } });
        const prepared = await declarationService.load(taxYear, profile, returnId);
        const household = householdService.yearOf(jurisdiction, taxYear);
        const kept = progress.steps.filter(step => step.id !== 'best' && step.status === 'confirmed').map(step => [step.id, confirmationOf(prepared.declaration, step.id, household)] as const);
        const current = recordOf(jurisdiction, taxYear, shown);
        const next: DeclarationRecord = { ...current, confirmed: { ...current.confirmed, ...Object.fromEntries(kept) } };
        store.put(next);
        return withProgress(prepared, progressOf(prepared.declaration, next, household));
    },

    /** Confirms a step on the figures of the moment, or opens it again. */
    async confirm(taxYear: string, profile: FiscalProfile | undefined, step: ConfirmedStep, confirmed: boolean = true, returnId?: ReturnId): Promise<PreparedDeclaration> {
        const prepared = await declarationService.load(taxYear, profile, returnId);
        const { declaration: { jurisdiction }, returnId: shown } = prepared;
        const household = householdService.yearOf(jurisdiction, taxYear);
        const record = recordOf(jurisdiction, taxYear, shown);
        const { [step]: _previous, ...others } = record.confirmed;
        const { completedAt: _completedAt, ...kept } = record;
        const next: DeclarationRecord = { ...kept, confirmed: confirmed ? { ...others, [step]: confirmationOf(prepared.declaration, step, household) } : others };
        if (progressOf(prepared.declaration, next, household).state === 'ready') next.completedAt = localDay();
        store.put(next);
        return withProgress(prepared, progressOf(prepared.declaration, next, household));
    },
};

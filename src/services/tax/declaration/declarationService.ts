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
import { holderShare, JOINT_ID, PARTNER_ID, SELF_ID } from '../household/household';
import { householdService } from '../household/householdService';
import { earnedIncomeService } from '../income/earnedIncomeService';
import type { TaxReport } from '../engine/report';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { listRegistryBoxes } from '../registry/loadRegistry';
import type { RentalAmounts, RentalYear } from '../rental/rentalYear';
import { rentalYearService } from '../rental/rentalYearService';
import { TaxProfileMissingError, taxReportService } from '../taxReportService';
import { yearStore, type YearRecord } from '../yearStore';
import type { AppAmount, Declaration, DeclarationAnswers, DeclarationContext, DeclarationStep, ReturnData } from './declaration';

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
    /** The report it starts from: disposals, anomalies, prices to complete */
    report: TaxReport;
    /** Let properties of the portfolio, and the institutions a statement can come from */
    properties: DeclarationContext['properties'];
    institutions: DeclarationContext['institutions'];
}

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null;
const store = yearStore<DeclarationRecord>(DECLARATIONS_STORAGE_KEY, item => isObject(item.amounts) && Array.isArray(item.keepApp) && isObject(item.choices) && isObject(item.confirmed));

function recordOf(jurisdiction: JurisdictionId, taxYear: string): DeclarationRecord {
    return store.ofYear(jurisdiction, taxYear)[0] ?? { id: `${jurisdiction}:${taxYear}`, jurisdiction, taxYear, amounts: {}, keepApp: [], choices: {}, confirmed: {} };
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

/** Let properties of a return: those its members hold, and half of what both partners own when they file apart. */
function rentalsFor(rentals: readonly RentalYear[], members: readonly string[] | null): RentalYear[] {
    if (!members) return [...rentals];
    return rentals.flatMap(rental => {
        const share = holderShare(rental.holderId, members);
        if (share === 0) return [];
        if (share === 1) return [rental];
        const amounts = Object.fromEntries(Object.entries(rental.amounts).map(([field, amount]) => [field, Math.round(amount * share * 100) / 100])) as RentalAmounts;
        return [{ ...rental, amounts, ...(rental.holderId === JOINT_ID ? { holderId: members[0] } : {}) }];
    });
}

/** Let properties held in the portfolio, and whether a loan is linked to each. */
async function letProperties(): Promise<DeclarationContext['properties'][number][]> {
    const instruments = db.getInstruments().filter(instrument => realEstateDetailsOf(instrument)?.propertyType === 'rental');
    if (instruments.length === 0) return [];
    const held = new Set([...buildLedger(db.getUnifiedTransactions()).values()].filter(entry => entry.state.quantity > QTY_EPSILON).map(entry => entry.lastTx.instrumentId));
    const loans = new Set((await liabilityService.list()).map(({ liability }) => liability.linkedInstrumentId));
    return instruments.filter(({ id }) => held.has(id)).map(({ id, name }) => ({ id, name, hasLoan: loans.has(id) }));
}

export const declarationService = {
    /** The return of a year from everything known today, with the user's answers and how far they are. */
    async load(taxYear: string, profile: FiscalProfile | undefined): Promise<PreparedDeclaration> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) throw new TaxProfileMissingError();
        const { jurisdiction, subdivisionId } = resolved;
        const module = getJurisdiction(jurisdiction);
        const window = module.taxYear.window(taxYear);
        if (!window) throw new Error(`Unknown tax year ${taxYear}`);
        const spec = module.declaration;
        const household = householdService.yearOf(jurisdiction, taxYear);
        const householdMembers = householdService.members();
        const allRentals = rentalYearService.ofYear(jurisdiction, taxYear);
        const dataOf = async (members: readonly string[] | null, only?: readonly string[]): Promise<ReturnData> => ({
            report: await taxReportService.getTaxReport(taxYear, profile, only),
            earnedIncome: earnedIncomeService.yearSummary(jurisdiction, taxYear, members),
            rentals: rentalsFor(allRentals, members),
            members,
        });
        const couple = household?.status === 'married' || household?.status === 'civil_partnership';
        const apart = Boolean(couple && household?.unionDate && household.filing === 'own' && module.household.questions.includes('separateReturns'));
        const dependants = household ? module.household.returnMembers({ ...household, separateReturns: true, unionDate: household.unionDate ?? window.start }) : [];
        const together = [SELF_ID, PARTNER_ID, ...dependants.filter(id => id !== SELF_ID && id !== PARTNER_ID)];

        const [data, properties, items, union] = await Promise.all([
            dataOf(taxReportService.returnMembers(jurisdiction, taxYear)),
            letProperties(),
            Object.keys(spec.spotted).length > 0 ? cashflowPlanningService.getTaxItems(taxYear, profile ?? {}, module.currency) : null,
            apart
                ? Promise.all([dataOf(together, together), dataOf(dependants, dependants), dataOf([PARTNER_ID], [PARTNER_ID])]).then(([joint, own, partner]) => ({ joint, own, partner }))
                : undefined,
        ]);
        const spotted = (items?.items ?? []).flatMap((item): AppAmount[] => {
            const concept = spec.spotted[item.kind];
            // Above its cap, an aid donation is already counted with the general ones
            const amount = item.kind === 'donations_aid' ? item.base : item.paid;
            return concept && amount > 0 ? [{ concept, amount, estimated: true }] : [];
        });
        const previous = module.taxYear.containing(new Date(Date.parse(`${window.start}T00:00:00Z`) - 24 * 3600 * 1000).toISOString().slice(0, 10));
        const earlier = taxDocumentService.ofYear(jurisdiction, previous);
        const partnerIncome = couple && !data.members?.includes(PARTNER_ID) ? earnedIncomeService.yearSummary(jurisdiction, taxYear, [PARTNER_ID]) : undefined;
        const record = recordOf(jurisdiction, taxYear);
        const answers: DeclarationAnswers = { amounts: record.amounts, keepApp: record.keepApp, choices: record.choices };
        const institutions = db.getInstitutes().map(({ id, name, type, country }) => ({ id, name, type, ...(country ? { country } : {}) }));
        const declaration = spec.build({
            ...data,
            taxYear,
            profile: taxReportService.profileOf(profile, taxYear) ?? resolved.profile,
            subdivisionId,
            householdMembers,
            household,
            birthDates: householdService.birthDates(jurisdiction, taxYear),
            documents: taxDocumentService.ofYear(jurisdiction, taxYear),
            previousNotice: earlier.find(({ kind }) => kind === 'fr_assessment') ?? earlier.find(({ kind }) => kind === 'fr_return'),
            spotted,
            accounts: db.getAccounts().map(({ id, instituteId, wrapperType }) => ({ id, instituteId, wrapper: wrapperType ?? '' })),
            institutions,
            properties,
            answers,
            ...(partnerIncome ? { partnerIncome } : {}),
            ...(union ? { union } : {}),
        });
        return { declaration, answers, progress: progressOf(declaration, record, household), report: data.report, properties, institutions };
    },

    /** An amount typed for a box, or null to go back to what the app and the documents say. False when it is refused. */
    async setAmount(jurisdiction: JurisdictionId, taxYear: string, concept: string, amount: number | null): Promise<boolean> {
        await delay(80);
        if (!getJurisdiction(jurisdiction).taxYear.window(taxYear) || !listRegistryBoxes(jurisdiction, taxYear).some(box => box.concept === concept)) return false;
        if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return false;
        const record = recordOf(jurisdiction, taxYear);
        const { [concept]: _previous, ...amounts } = record.amounts;
        store.put({ ...record, amounts: amount === null ? amounts : { ...amounts, [concept]: Math.round(amount * 100) / 100 } });
        return true;
    },

    /** Prefers the app's figure of a box to the document's, or the other way round. */
    async keepAppAmount(jurisdiction: JurisdictionId, taxYear: string, concept: string, keep: boolean): Promise<void> {
        await delay(50);
        const record = recordOf(jurisdiction, taxYear);
        const others = record.keepApp.filter(item => item !== concept);
        store.put({ ...record, keepApp: keep ? [...others, concept] : others });
    },

    /**
     * Takes an option of a choice, or null for the cheapest one. The boxes it moves are the user's own doing: the steps
     * already confirmed stay so, except the choices themselves.
     */
    async choose(taxYear: string, profile: FiscalProfile | undefined, id: string, value: string | null): Promise<PreparedDeclaration> {
        await delay(50);
        const { declaration: { jurisdiction }, progress } = await declarationService.load(taxYear, profile);
        const record = recordOf(jurisdiction, taxYear);
        const { [id]: _previous, ...choices } = record.choices;
        store.put({ ...record, choices: value === null ? choices : { ...choices, [id]: value } });
        const prepared = await declarationService.load(taxYear, profile);
        const household = householdService.yearOf(jurisdiction, taxYear);
        const kept = progress.steps.filter(step => step.id !== 'best' && step.status === 'confirmed').map(step => [step.id, confirmationOf(prepared.declaration, step.id, household)] as const);
        const current = recordOf(jurisdiction, taxYear);
        const next: DeclarationRecord = { ...current, confirmed: { ...current.confirmed, ...Object.fromEntries(kept) } };
        store.put(next);
        return { ...prepared, progress: progressOf(prepared.declaration, next, household) };
    },

    /** Confirms a step on the figures of the moment, or opens it again. */
    async confirm(taxYear: string, profile: FiscalProfile | undefined, step: ConfirmedStep, confirmed: boolean = true): Promise<PreparedDeclaration> {
        const prepared = await declarationService.load(taxYear, profile);
        const { jurisdiction } = prepared.declaration;
        const household = householdService.yearOf(jurisdiction, taxYear);
        const record = recordOf(jurisdiction, taxYear);
        const { [step]: _previous, ...others } = record.confirmed;
        const { completedAt: _completedAt, ...kept } = record;
        const next: DeclarationRecord = { ...kept, confirmed: confirmed ? { ...others, [step]: confirmationOf(prepared.declaration, step, household) } : others };
        if (progressOf(prepared.declaration, next, household).state === 'ready') next.completedAt = localDay();
        store.put(next);
        return { ...prepared, progress: progressOf(prepared.declaration, next, household) };
    },
};

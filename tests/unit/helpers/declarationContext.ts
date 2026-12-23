/** A year to declare with nothing in it, for the tests of each country's declaration (Epic E58). */
import type { DeclarationContext } from '../../../src/services/tax/declaration/declaration';
import { CONFIRMED_STEPS, type PreparedDeclaration } from '../../../src/services/tax/declaration/declarationService';
import { summarizeEarnedIncome, type EarnedIncomeEntry } from '../../../src/services/tax/engine/earnedIncome';
import type { TaxLine, TaxReport } from '../../../src/services/tax/engine/report';
import type { HouseholdMember, HouseholdYear } from '../../../src/services/tax/household/household';
import type { TaxDocument } from '../../../src/services/tax/documents/taxDocumentService';
import type { RentalYear } from '../../../src/services/tax/rental/rentalYear';
import { getJurisdiction, type JurisdictionId } from '../../../src/services/tax/jurisdictions';

export const line = (box: string, result: number, accountId = 'broker-account', over: Partial<TaxLine> = {}): TaxLine => ({
    id: `${box}-${result}-${accountId}`, transactionIds: [], date: '2025-06-01', symbol: 'X', name: 'X', accountId, kind: 'income', proceeds: result, cost: 0, fees: 0, result,
    confidence: 'determined', steps: [], missing: [], box, ...over,
});

export function report(jurisdiction: JurisdictionId, taxYear: string, lines: TaxLine[] = [], over: Partial<TaxReport> = {}): TaxReport {
    const window = getJurisdiction(jurisdiction).taxYear.window(taxYear)!;
    return {
        jurisdiction, taxYear, currency: jurisdiction === 'FR' ? 'EUR' : 'GBP', period: { start: window.start, end: window.end }, engineVersion: 0,
        registry: { countryCode: jurisdiction, taxYear } as unknown as TaxReport['registry'],
        sections: lines.length > 0 ? [{ id: 'income', figures: [], lines, notes: [] }] : [], forms: [],
        headline: { gains: 0, losses: 0, net: 0, taxableIncome: 0, estimatedTax: 0 }, summary: { figures: [], steps: [] }, anomalies: [],
        dataQuality: { totalLines: 0, determined: 0, estimated: 0, insufficient: 0, complex: 0 }, carryforwards: [], ...over,
    };
}

export const salary = (amount: number, over: Partial<EarnedIncomeEntry> = {}): EarnedIncomeEntry => ({ kind: 'salary', amount, source: 'manual', ...over });
export const document = (over: Partial<TaxDocument>): TaxDocument => ({ id: 'd', jurisdiction: 'FR', taxYear: '2025', kind: 'fr_ifu', issuer: 'Banque', amounts: {}, savedAt: '', ...over });
export const rental = (over: Partial<RentalYear> = {}): RentalYear => ({ id: 'r', jurisdiction: 'FR', taxYear: '2025', name: 'Studio', kind: 'unfurnished', amounts: {}, updatedAt: '', ...over });

export interface ContextInput extends Partial<Omit<DeclarationContext, 'household' | 'householdMembers'>> {
    jurisdiction?: JurisdictionId;
    income?: EarnedIncomeEntry[];
    costs?: Record<string, number>;
    lines?: TaxLine[];
    household?: Partial<HouseholdYear> | null;
    householdMembers?: HouseholdMember[];
}

export function declarationContext({ jurisdiction = 'FR', income = [], costs, lines = [], household, householdMembers = [], ...over }: ContextInput = {}): DeclarationContext {
    const taxYear = over.taxYear ?? (jurisdiction === 'FR' ? '2025' : '2025-26');
    const year: HouseholdYear | null = household === null ? null : { status: 'single', filing: 'own', birthDate: '1990-05-05', dependants: [], ...household };
    const module = getJurisdiction(jurisdiction);
    return {
        taxYear,
        profile: module.profile.defaults,
        subdivisionId: jurisdiction === 'FR' ? '75' : 'england',
        report: report(jurisdiction, taxYear, lines),
        earnedIncome: summarizeEarnedIncome(income, costs),
        rentals: [],
        members: year ? module.household.returnMembers(year) : null,
        householdMembers,
        household: year,
        birthDates: Object.fromEntries([...(year?.birthDate ? [['self', year.birthDate]] : []), ...householdMembers.flatMap(member => (member.birthDate ? [[member.id, member.birthDate]] : []))]),
        documents: [],
        spotted: [],
        accounts: [{ id: 'broker-account', instituteId: 'broker', wrapper: 'CTO' }, { id: 'abroad-account', instituteId: 'abroad', wrapper: 'CTO' }],
        institutions: [{ id: 'broker', name: 'Courtier Paris', type: 'broker', country: 'FR' }, { id: 'abroad', name: 'Broker Dublin', type: 'broker', country: 'IE' }],
        properties: [],
        answers: { amounts: {}, keepApp: [], choices: {} },
        ...over,
    };
}

/** What the page receives, built by the country's own module from a context. */
export function preparedDeclaration(input: ContextInput = {}): PreparedDeclaration {
    const context = declarationContext(input);
    return {
        declaration: getJurisdiction(input.jurisdiction ?? 'FR').declaration.build(context),
        answers: context.answers,
        progress: { state: 'none', steps: CONFIRMED_STEPS.map(id => ({ id, status: 'todo' })), confirmed: 0, toCheck: 0 },
        report: context.report,
        properties: context.properties,
        institutions: context.institutions,
    };
}

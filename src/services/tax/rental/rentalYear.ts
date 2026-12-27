/**
 * A let property over one tax year (Epic E58 — TGLA-381): the figures a return needs, wherever they come from — the
 * letting agent's statement, operations of the bank, the loan's schedule or its certificate, or typed by hand.
 * Neutral types and pure functions; each country turns the figures into the boxes of its own forms.
 */
import type { Liability } from '../../../types/liabilities';
import { normalizeText } from '../../cashflow/text';
import { buildSchedule } from '../../liabilities/amortization';
import type { JurisdictionId } from '../jurisdictions/types';

/** France: unfurnished, furnished by kind, or SCPI parts. United Kingdom: a let property, or a room in the home. */
export const RENTAL_KINDS = ['unfurnished', 'longTerm', 'touristClassified', 'touristUnclassified', 'scpi', 'let', 'lodger'] as const;
export type RentalKind = typeof RENTAL_KINDS[number];

/** What a property brings in and costs in the year, for the user's share of it. */
export const RENTAL_FIELDS = [
    'rents', 'management', 'insurance', 'repairs', 'energyWorks', 'propertyTax', 'condominium', 'otherCosts',
    'loanInterest', 'loanInsurance', 'earlierLosses', 'propertyPrice', 'foreignIncome',
] as const;
export type RentalField = typeof RENTAL_FIELDS[number];

export type RentalAmounts = Partial<Record<RentalField, number>>;
export type RentalOrigin = 'manual' | 'document' | 'cashflow' | 'loan' | 'portfolio';

export interface RentalYear {
    id: string;
    jurisdiction: JurisdictionId;
    taxYear: string;
    name: string;
    kind: RentalKind;
    /** Property of the portfolio it is, when it is there */
    instrumentId?: string;
    /** Someone of the household, or both partners; the user when absent */
    holderId?: string;
    amounts: RentalAmounts;
    origins?: Partial<Record<RentalField, RentalOrigin>>;
    /** Bank operations the figures come from */
    operationIds?: string[];
    documentName?: string;
    updatedAt: string;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export const sumOf = (amounts: RentalAmounts, fields: readonly RentalField[]): number => round2(fields.reduce((sum, field) => sum + Math.max(0, amounts[field] ?? 0), 0));

/** Lines of the forms documents name, by figure of the property */
const DOCUMENT_FIELDS: Readonly<Record<string, RentalField>> = {
    gross_rents: 'rents',
    management_costs: 'management',
    insurance_premiums: 'insurance',
    repair_costs: 'repairs',
    property_taxes: 'propertyTax',
    condominium_provisions: 'condominium',
    loan_interest: 'loanInterest',
    loan_insurance: 'loanInsurance',
    company_gross_income: 'rents',
    company_costs: 'otherCosts',
    company_loan_interest: 'loanInterest',
    income_with_french_tax_credit: 'foreignIncome',
    property_income: 'rents',
    property_professional_fees: 'management',
    property_repairs: 'repairs',
    property_rent_rates_insurance: 'insurance',
    residential_finance_costs: 'loanInterest',
};

/** The figures of a letting agent's statement or an interest certificate. */
export function fromDocument(amounts: Readonly<Record<string, number>>): RentalAmounts {
    const found: RentalAmounts = {};
    for (const [concept, amount] of Object.entries(amounts)) {
        const field = DOCUMENT_FIELDS[concept];
        if (field) found[field] = amount;
    }
    return found;
}

/** Interest and insurance paid on a loan over a period, for the user's share of the loan. */
export function loanCostsOf(loan: Liability, period: { start: string; end: string }): { interest: number; insurance: number } {
    const rows = buildSchedule(loan).rows.filter(row => row.date.slice(0, 10) >= period.start && row.date.slice(0, 10) <= period.end);
    const share = loan.share > 0 ? loan.share : 1;
    return {
        interest: round2(rows.reduce((sum, row) => sum + row.interest, 0) * share),
        insurance: round2(rows.reduce((sum, row) => sum + row.insurance, 0) * share),
    };
}

export interface RentalSuggestion {
    operationId: string;
    date: string;
    label: string;
    /** Always positive */
    amount: number;
    field: RentalField;
}

type Hint = readonly [field: RentalField, direction: 'in' | 'out', words: readonly string[]];

/** Words of a bank statement that point to a let property; the user ticks what is really about it. */
const HINTS: readonly Hint[] = [
    ['rents', 'in', ['LOYER', 'LOYERS', 'LOCATAIRE', 'RENT', 'RENTS', 'TENANT', 'AIRBNB', 'BOOKING', 'ABRITEL', 'VRBO', 'LEBONCOIN VACANCES', 'GERANCE']],
    ['propertyTax', 'out', ['TAXE FONCIERE', 'TAXES FONCIERES']],
    ['condominium', 'out', ['SYNDIC', 'COPROPRIETE', 'CHARGES COPRO', 'SERVICE CHARGE', 'GROUND RENT']],
    ['insurance', 'out', ['ASSURANCE PNO', 'PROPRIETAIRE NON OCCUPANT', 'LOYERS IMPAYES', 'LANDLORD INSURANCE']],
    ['management', 'out', ['HONORAIRES GESTION', 'FRAIS DE GESTION LOCATIVE', 'GESTION LOCATIVE', 'LETTING FEE', 'MANAGEMENT FEE']],
];

/** Operations of the bank that look like the rents and costs of a let property, oldest first. */
export function suggestOperations(operations: ReadonlyArray<{ id: string; date: string; amount: number; rawLabel: string }>): RentalSuggestion[] {
    return operations.flatMap(operation => {
        const label = ` ${normalizeText(operation.rawLabel)} `;
        const direction = operation.amount >= 0 ? 'in' : 'out';
        const hint = HINTS.find(([, way, words]) => way === direction && words.some(word => label.includes(` ${word} `)));
        return hint ? [{ operationId: operation.id, date: operation.date.slice(0, 10), label: operation.rawLabel, amount: round2(Math.abs(operation.amount)), field: hint[0] }] : [];
    });
}

/** The sum of the operations ticked, by figure. */
export function sumSuggestions(suggestions: readonly RentalSuggestion[]): RentalAmounts {
    const totals: RentalAmounts = {};
    for (const { field, amount } of suggestions) totals[field] = round2((totals[field] ?? 0) + amount);
    return totals;
}

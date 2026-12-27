/**
 * A business over one tax year (Epic E63 — TGLA-413): what it takes and what it costs, for the self-employed of both
 * countries. Neutral types; each country turns the figures into the boxes of its own forms. A French micro-business is
 * one record with up to three kinds of receipts; a partnership only gives the user's share.
 */
import type { JurisdictionId } from '../jurisdictions/types';
import { sumOf } from '../yearAmounts';

/** France: micro-business, trade or profession with accounts, farm. United Kingdom: a trade, or a share of a partnership. */
export const BUSINESS_KINDS = ['micro', 'commercial', 'liberal', 'microFarm', 'farm', 'trade', 'partnership'] as const;
export type BusinessKind = typeof BUSINESS_KINDS[number];

/** Figures by what they are, in the order they are asked for. Always positive: a loss has its own name. */
export const BUSINESS_FIELD_GROUPS = {
    income: ['sales', 'services', 'liberal', 'turnover', 'otherIncome', 'receipts', 'receiptsLastYear', 'receiptsTwoYearsAgo', 'timber', 'share', 'shareLoss', 'partnershipInterest'],
    costs: [
        'goods', 'subcontractors', 'staff', 'vehicle', 'premises', 'repairs', 'office', 'advertising', 'fees', 'interest', 'bankCharges', 'badDebts',
        'contributions', 'taxes', 'otherCosts', 'depreciation',
    ],
    equipment: ['equipment', 'zeroEmissionCars', 'mainPool', 'specialPool', 'equipmentSold'],
    other: ['ownUse', 'earlierLosses', 'taxWithheld', 'otherTaxWithheld'],
} as const;
export type BusinessFieldGroup = keyof typeof BUSINESS_FIELD_GROUPS;
export type BusinessField = typeof BUSINESS_FIELD_GROUPS[BusinessFieldGroup][number];
export const BUSINESS_FIELDS: readonly BusinessField[] = Object.values(BUSINESS_FIELD_GROUPS).flat();

/**
 * Answers that change the tax. France: `flatTax` (versement libératoire), `occasional` (not the usual job),
 * `noContributions` (Urssaf takes nothing on it, so the return does). United
 * Kingdom: `accruals` (traditional accounting), `voluntaryClass2`, `class4Exempt`.
 */
export const BUSINESS_FLAGS = ['flatTax', 'occasional', 'noContributions', 'accruals', 'voluntaryClass2', 'class4Exempt'] as const;
export type BusinessFlag = typeof BUSINESS_FLAGS[number];

export type BusinessAmounts = Partial<Record<BusinessField, number>>;

export interface BusinessYear {
    id: string;
    jurisdiction: JurisdictionId;
    taxYear: string;
    name: string;
    kind: BusinessKind;
    /** Someone of the household, or both partners; the user when absent */
    holderId?: string;
    amounts: BusinessAmounts;
    flags?: BusinessFlag[];
    /** Only when it began or stopped during the year (YYYY-MM-DD) */
    startDate?: string;
    endDate?: string;
    updatedAt: string;
}

/** What a country asks about a business. */
export interface BusinessSpec {
    /** The usual one first */
    kinds: readonly BusinessKind[];
    fields(kind: BusinessKind): readonly BusinessField[];
    flags(kind: BusinessKind): readonly BusinessFlag[];
    /** What they add to the taxable income of a year, a loss being negative: enough for a tax band, the return works it out in full */
    profit(businesses: readonly BusinessYear[], taxYear: string): number;
}

/** What the business brought in over the year, before any cost: the figure its line shows */
export const receiptsOf = ({ amounts }: Pick<BusinessYear, 'amounts'>): number =>
    sumOf(amounts, ['sales', 'services', 'liberal', 'turnover', 'otherIncome', 'receipts', 'share']) - sumOf(amounts, ['shareLoss']);

export const hasFlag = ({ flags }: BusinessYear, flag: BusinessFlag): boolean => flags?.includes(flag) ?? false;

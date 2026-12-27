/**
 * Made-up households, entered box by box in the tax administration's own simulator for 2025 income
 * (simulateur-ir-ifi.impots.gouv.fr, "modèle complet", read on 23 December 2026). Our figures must be the same to the
 * euro (Epic E58 — TGLA-386).
 */
import { describe, expect, it } from 'vitest';
import { frShares } from '../../../../../src/services/tax/jurisdictions/fr/household';
import { computeFrIncomeTax, type FrReturn, type FrTaxResult } from '../../../../../src/services/tax/jurisdictions/fr/incomeTax';
import { getRegistryEntry, listRegistryBoxes } from '../../../../../src/services/tax/registry/loadRegistry';
import type { FrParams } from '../../../../../src/services/tax/registry/schema';

interface Situation {
    couple?: true;
    /** Exclusive children, then children in shared custody */
    children?: [number, number];
    livesAlone?: true;
    formerSingleParent?: true;
    disabled?: true;
    overseas?: 'standard' | 'remote';
    seniors?: number;
    /** Widowed, with someone in charge */
    widowed?: true;
    /** People of an attached family: box N */
    attachedFamily?: number;
}
interface Official { taxable: number; reference: number; social?: number; balance: number }
type Case = [name: string, situation: Situation, boxes: Record<string, number>, official: Official];

const params = getRegistryEntry('FR', '2025')!.params as FrParams;
const conceptOf = new Map(listRegistryBoxes('FR', '2025').filter(({ boxId }) => /^\d[A-Z]{2}$/.test(boxId)).map(({ boxId, concept }) => [boxId, concept]));

function compute(situation: Situation, boxes: Record<string, number>): FrTaxResult {
    const [exclusive, shared] = situation.children ?? [0, 0];
    const couple = situation.couple ?? false;
    const amounts: Record<string, number> = { dependent_children: exclusive, shared_children: shared, ...(situation.attachedFamily ? { attached_family_members: situation.attachedFamily } : {}) };
    for (const [box, amount] of Object.entries(boxes)) {
        if (!conceptOf.has(box)) throw new Error(`Box ${box} is not in the registry`);
        amounts[conceptOf.get(box)!] = amount;
    }
    const ret: FrReturn = {
        shares: frShares({
            couple, exclusive, shared, survivor: false, widowedWithDependants: situation.widowed ?? false, disabledExclusive: 0, disabledShared: 0, disabledOthers: 0, partnerDisabled: false,
            livesAlone: situation.livesAlone ?? false, formerSingleParent: situation.formerSingleParent ?? false, disabled: situation.disabled ?? false,
        }),
        couple,
        amounts,
        progressiveScale: Boolean(boxes['2OP']),
        cryptoProgressiveScale: Boolean(boxes['3CN']),
        overseas: situation.overseas ?? null,
        seniors: situation.seniors,
    };
    return computeFrIncomeTax(ret, params);
}

function check(cases: Case[]): void {
    it.each(cases)('%s', (_name, situation, boxes, { taxable, reference, social = 0, balance }) => {
        const result = compute(situation, boxes);
        expect({ taxable: result.taxableIncome, reference: result.referenceIncome, social: result.socialContributions, balance: result.balance })
            .toEqual({ taxable, reference, social, balance });
    });
}

describe('households', () => check([
    ['student on their own', {}, { '1AJ': 3_595, '2TR': 45, '2CK': 6, '8HV': 312 }, { taxable: 3_086, reference: 3_131, balance: -312 }],
    ['couple with an attached student and a pupil', { couple: true, children: [2, 0] }, { '1AJ': 55_000, '1BJ': 30_000, '1CJ': 3_595, '7EC': 1, '7EF': 1 }, { taxable: 79_586, reference: 79_586, balance: 6_134 }],
    ['parents who support their child instead', { couple: true }, { '1AJ': 55_000, '1BJ': 30_000, '6EL': 6_000 }, { taxable: 70_500, reference: 70_500, balance: 7_358 }],
    ['child who receives that support', {}, { '1AJ': 3_000, '1AO': 6_000 }, { taxable: 7_891, reference: 7_891, balance: 0 }],
    ['couple with two children, childcare and donations', { couple: true, children: [2, 0] }, { '1AJ': 45_960, '1BJ': 25_100, '7UF': 200, '7GA': 3_000, '8HV': 3_973 }, { taxable: 63_954, reference: 63_954, balance: -2_430 }],
    ['couple with three children', { couple: true, children: [3, 0] }, { '1AJ': 90_000, '1BJ': 60_000 }, { taxable: 135_000, reference: 135_000, balance: 19_480 }],
    ['one child in shared custody, living alone', { children: [0, 1], livesAlone: true }, { '1AJ': 38_000 }, { taxable: 34_200, reference: 34_200, balance: 1_787 }],
    ['the same with childcare', { children: [0, 1], livesAlone: true }, { '1AJ': 38_000, '7GE': 2_000 }, { taxable: 34_200, reference: 34_200, balance: 912 }],
    ['two children in shared custody, living alone', { children: [0, 2], livesAlone: true }, { '1AJ': 42_000 }, { taxable: 37_800, reference: 37_800, balance: 1_436 }],
    ['one child in shared custody, not living alone', { children: [0, 1] }, { '1AJ': 42_000 }, { taxable: 37_800, reference: 37_800, balance: 3_540 }],
    ['lone parent of two children', { children: [2, 0], livesAlone: true }, { '1AJ': 52_000 }, { taxable: 46_800, reference: 46_800, balance: 1_947 }],
    ['alone after raising a child alone', { livesAlone: true, formerSingleParent: true }, { '1AJ': 36_000 }, { taxable: 32_400, reference: 32_400, balance: 1_638 }],
    ['holder of a disability card', { disabled: true }, { '1AJ': 35_000 }, { taxable: 31_500, reference: 31_500, balance: 1_356 }],
    ['year of a Pacs, together', { couple: true }, { '1AJ': 42_000, '1BJ': 12_000 }, { taxable: 48_600, reference: 48_600, balance: 2_575 }],
    ['year of a Pacs, the first partner alone', {}, { '1AJ': 42_000 }, { taxable: 37_800, reference: 37_800, balance: 4_444 }],
    ['year of a Pacs, the second partner alone', {}, { '1AJ': 12_000 }, { taxable: 10_800, reference: 10_800, balance: 0 }],
    ['Guadeloupe, Martinique, Réunion', { overseas: 'standard' }, { '1AJ': 45_000 }, { taxable: 40_500, reference: 40_500, balance: 3_678 }],
    ['Guyane, Mayotte', { overseas: 'remote' }, { '1AJ': 45_000 }, { taxable: 40_500, reference: 40_500, balance: 3_152 }],
    ['retired person', { seniors: 1 }, { '1AS': 18_000 }, { taxable: 13_378, reference: 13_378, balance: 0 }],
]));

/** Read on 24 December 2026. The simulator has no box Z: the two returns of a year with a death are checked on the brochure's own rules. */
describe('every kind of family (TGLA-388)', () => check([
    ['two people living together, the parent who declares their child', { children: [1, 0] }, { '1AJ': 38_000 }, { taxable: 34_200, reference: 34_200, balance: 1_787 }],
    ['two people living together, two children, over the cap', { children: [2, 0] }, { '1AJ': 62_000 }, { taxable: 55_800, reference: 55_800, balance: 6_230 }],
    ['separated, pays for a child who lives with their other parent', {}, { '1AJ': 42_000, '6GU': 2_400 }, { taxable: 35_400, reference: 35_400, balance: 3_724 }],
    ['separated, receives that support and lives alone with the child', { children: [1, 0], livesAlone: true }, { '1AJ': 26_000, '1AO': 2_400 }, { taxable: 25_346, reference: 25_346, balance: 0 }],
    ['divorce settlement paid over two years', {}, { '1AJ': 60_000, '7WN': 10_000, '7WO': 20_000 }, { taxable: 54_000, reference: 54_000, balance: 6_804 }],
    ['divorce settlement over the limit', {}, { '1AJ': 90_000, '7WN': 40_000, '7WO': 50_000 }, { taxable: 81_000, reference: 81_000, balance: 11_304 }],
    ['divorce settlement carried over', {}, { '1AJ': 60_000, '7WP': 8_000 }, { taxable: 54_000, reference: 54_000, balance: 7_304 }],
    ['widowed with a child', { widowed: true, children: [1, 0] }, { '1AJ': 45_000 }, { taxable: 40_500, reference: 40_500, balance: 940 }],
    ['widowed with a child, over the cap', { widowed: true, children: [1, 0] }, { '1AJ': 95_000 }, { taxable: 85_500, reference: 85_500, balance: 11_424 }],
    ['widowed with two children, over the cap', { widowed: true, children: [2, 0] }, { '1AJ': 95_000 }, { taxable: 85_500, reference: 85_500, balance: 9_617 }],
    ['blended family: two children, a third in shared custody', { couple: true, children: [2, 1] }, { '1AJ': 48_000, '1BJ': 31_000 }, { taxable: 71_100, reference: 71_100, balance: 3_355 }],
]));

describe('a young couple (TGLA-389)', () => check([
    ['attached to the parents of one of them, without income', { couple: true, attachedFamily: 2 }, { '1AJ': 55_000, '1BJ': 30_000 }, { taxable: 62_790, reference: 62_790, balance: 5_045 }],
    ['attached with their baby', { couple: true, attachedFamily: 3 }, { '1AJ': 55_000, '1BJ': 30_000 }, { taxable: 55_935, reference: 55_935, balance: 3_601 }],
    ['attached with their own salaries', { couple: true, attachedFamily: 2 }, { '1AJ': 55_000, '1BJ': 30_000, '1CJ': 3_595, '1DJ': 9_000 }, { taxable: 73_976, reference: 73_976, balance: 8_401 }],
    ['parents who help them, the in-laws too', { couple: true }, { '1AJ': 55_000, '1BJ': 30_000, '6EL': 13_710 }, { taxable: 69_645, reference: 69_645, balance: 7_101 }],
    ['the couple who receives that help', { couple: true }, { '1AJ': 3_595, '1BJ': 9_000, '1AO': 6_855 }, { taxable: 17_355, reference: 17_355, balance: 0 }],
    ['on their own return', { couple: true }, { '1AJ': 12_000, '1BJ': 24_000 }, { taxable: 32_400, reference: 32_400, balance: 0 }],
]));

describe('salaries, charges, reductions and credits', () => check([
    ['actual costs', {}, { '1AJ': 40_000, '1AK': 7_000 }, { taxable: 33_000, reference: 33_000, balance: 3_004 }],
    ['unemployment benefits', {}, { '1AJ': 10_000, '1AP': 9_000 }, { taxable: 17_100, reference: 17_100, balance: 0 }],
    // Exempt overtime counts in the reference income after the same 10 % as the salary
    ['exempt overtime', {}, { '1AJ': 30_000, '1GH': 3_000 }, { taxable: 27_000, reference: 29_700, balance: 1_564 }],
    ['exempt overtime with actual costs', {}, { '1AJ': 30_000, '1GH': 3_000, '1AK': 5_000 }, { taxable: 25_000, reference: 28_000, balance: 1_244 }],
    ['exempt overtime above the limit of the 10 %', {}, { '1AJ': 150_000, '1GH': 5_000 }, { taxable: 135_445, reference: 139_975, balance: 39_333 }],
    ['retirement savings', {}, { '1AJ': 60_000, '6NS': 4_000, '6PS': 5_000 }, { taxable: 50_000, reference: 54_000, balance: 8_104 }],
    ['retirement savings over the limit', {}, { '1AJ': 60_000, '6NS': 8_000, '6PS': 5_000 }, { taxable: 49_000, reference: 54_000, balance: 7_804 }],
    ['home help and aid donations', {}, { '1AJ': 35_000, '7DB': 4_000, '7UD': 300 }, { taxable: 31_500, reference: 31_500, balance: 329 }],
    ['aid donations over the limit', {}, { '1AJ': 60_000, '7UD': 1_500, '7UF': 500 }, { taxable: 54_000, reference: 54_000, balance: 7_894 }],
    ['trade union dues', {}, { '1AJ': 30_000, '7AC': 500 }, { taxable: 27_000, reference: 27_000, balance: 1_366 }],
]));

describe('investments and rents', () => check([
    ['securities at the flat rate', { couple: true }, { '1AJ': 60_000, '2DC': 320, '2TR': 41, '2BH': 361, '2CK': 46, '3VG': 1_100 }, { taxable: 54_000, reference: 55_461, social: 205, balance: 3_734 }],
    ['securities under the scale', { couple: true }, { '1AJ': 60_000, '2DC': 320, '2TR': 41, '2BH': 361, '2CK': 46, '3VG': 1_100, '2OP': 1 }, { taxable: 55_308, reference: 55_436, social: 205, balance: 3_691 }],
    ['digital assets at the flat rate', {}, { '1AJ': 20_000, '3AN': 5_000 }, { taxable: 18_000, reference: 23_000, social: 930, balance: 1_696 }],
    ['digital assets under the scale', {}, { '1AJ': 20_000, '3AN': 5_000, '3CN': 1 }, { taxable: 23_000, reference: 23_000, social: 930, balance: 1_854 }],
    ['foreign tax credit, up to the tax', {}, { '1AJ': 10_000, '2DC': 500, '2AB': 75 }, { taxable: 9_000, reference: 9_500, social: 94, balance: 94 }],
    ['early withdrawal from a PEA', {}, { '1AJ': 30_000, '3VT': 2_000 }, { taxable: 27_000, reference: 29_000, social: 372, balance: 2_192 }],
    ['life insurance, contributions not levied', {}, { '1AJ': 30_000, '2CH': 6_000 }, { taxable: 28_400, reference: 28_400, social: 1_116, balance: 2_903 }],
    ['life insurance, contributions already levied', {}, { '1AJ': 30_000, '2CH': 6_000, '2BH': 6_000 }, { taxable: 28_400, reference: 28_400, balance: 1_787 }],
    ['the same with dividends not levied', {}, { '1AJ': 30_000, '2CH': 6_000, '2BH': 6_000, '2DC': 1_000 }, { taxable: 28_400, reference: 29_400, social: 186, balance: 2_101 }],
    ['the same under the scale', {}, { '1AJ': 30_000, '2CH': 6_000, '2BH': 6_000, '2DC': 1_000, '2OP': 1 }, { taxable: 28_592, reference: 28_992, social: 186, balance: 2_004 }],
    ['life annuity', {}, { '1AJ': 30_000, '1AW': 5_000 }, { taxable: 30_500, reference: 30_500, social: 652, balance: 2_906 }],
    ['allowance over 65, investments at the flat rate left out', { seniors: 1 }, { '1AS': 18_000, '3VG': 20_000 }, { taxable: 13_378, reference: 33_378, social: 3_720, balance: 6_280 }],
    ['allowance over 65, investments under the scale counted', { seniors: 1 }, { '1AS': 18_000, '2DC': 3_000, '2OP': 1 }, { taxable: 16_589, reference: 17_789, social: 558, balance: 558 }],
    ['rents under micro-foncier', {}, { '1AJ': 40_000, '4BE': 9_600 }, { taxable: 42_720, reference: 42_720, social: 1_156, balance: 7_076 }],
    ['rents at actual costs', {}, { '1AJ': 40_000, '4BA': 2_926 }, { taxable: 38_926, reference: 38_926, social: 503, balance: 5_285 }],
    ['rental loss', {}, { '1AJ': 40_000, '4BC': 5_000 }, { taxable: 31_000, reference: 31_000, balance: 2_404 }],
    ['furnished letting, long term', {}, { '1AJ': 30_000, '5NI': 8_000 }, { taxable: 31_000, reference: 31_000, social: 744, balance: 3_148 }],
    ['furnished letting, unclassified tourist', {}, { '1AJ': 30_000, '5NH': 8_000 }, { taxable: 32_600, reference: 32_600, social: 1_042, balance: 3_926 }],
    ['furnished letting at actual costs', {}, { '1AJ': 30_000, '5NA': 8_000 }, { taxable: 35_000, reference: 35_000, social: 1_488, balance: 5_092 }],
]));

describe('high incomes', () => check([
    ['contribution on high incomes', {}, { '1AJ': 400_000, '3VG': 100_000 }, { taxable: 385_445, reference: 485_445, social: 18_600, balance: 188_437 }],
    ['minimum tax, single', {}, { '1AJ': 20_000, '3VG': 600_000 }, { taxable: 18_000, reference: 618_000, social: 111_600, balance: 235_200 }],
    ['minimum tax, couple with two children', { couple: true, children: [2, 0] }, { '1AJ': 30_000, '3VG': 900_000 }, { taxable: 27_000, reference: 927_000, social: 167_400, balance: 337_300 }],
    ['couple above the minimum already', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, '3VG': 400_000 }, { taxable: 470_890, reference: 870_890, social: 74_400, balance: 301_675 }],
]));

/** Under 61 €, neither is claimed: the income tax, looked at before its credits, and the social contributions, on their own. */
describe('small amounts', () => check([
    ['neither is claimed', {}, { '3VG': 300 }, { taxable: 0, reference: 300, balance: 0 }],
    ['the contributions only', {}, { '3VG': 470 }, { taxable: 0, reference: 470, social: 87, balance: 87 }],
    ['both', {}, { '3VG': 476 }, { taxable: 0, reference: 476, social: 89, balance: 150 }],
    ['the tax only', {}, { '1AJ': 19_300, '3VG': 300, '2OP': 1 }, { taxable: 17_670, reference: 17_670, balance: 73 }],
    ['tax withheld on a tax not claimed is given back', {}, { '1AJ': 19_500, '8HV': 100 }, { taxable: 17_550, reference: 17_550, balance: -100 }],
    ['a credit below the tax gives nothing back', {}, { '1AJ': 19_500, '7DB': 60 }, { taxable: 17_550, reference: 17_550, balance: 0 }],
    ['a credit above the tax gives back the rest', {}, { '1AJ': 19_500, '7DB': 200 }, { taxable: 17_550, reference: 17_550, balance: -46 }],
    ['a tax above the limit stays due after its credits', {}, { '1AJ': 19_700, '7DB': 60 }, { taxable: 17_730, reference: 17_730, balance: 52 }],
    ['the advance paid to the bank settles the tax', {}, { '2TR': 200, '2CK': 26 }, { taxable: 0, reference: 200, balance: 0 }],
    ['an advance above the tax is given back', {}, { '2TR': 200, '2CK': 60 }, { taxable: 0, reference: 200, balance: -34 }],
    ['the advance comes back under the scale', {}, { '2TR': 200, '2CK': 26, '2OP': 1 }, { taxable: 200, reference: 200, balance: -26 }],
    ['a foreign tax credit comes after the limit', {}, { '1AJ': 19_700, '2AB': 30 }, { taxable: 17_730, reference: 17_730, balance: 52 }],
]));

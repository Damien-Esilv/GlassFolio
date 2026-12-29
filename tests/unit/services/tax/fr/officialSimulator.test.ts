/**
 * Made-up households, entered box by box in the tax administration's own simulator for 2025 income
 * (simulateur-ir-ifi.impots.gouv.fr, "modèle complet", read on 23 December 2026). Our figures must be the same to the
 * euro (Epic E58 — TGLA-386). Businesses, veterans, investments overseas and the limit on
 * all reductions were read on 27 December 2026 (Epic E63).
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
    partnerDisabled?: true;
    /** Disabled children in shared custody */
    disabledShared?: number;
    /** Boxes W or S, and G */
    veteran?: true;
    warWidow?: true;
}
interface Official { taxable: number; reference: number; social?: number; balance: number }
type Case = [name: string, situation: Situation, boxes: Record<string, number>, official: Official];

const rulesOf = (year: string) => ({
    params: getRegistryEntry('FR', year)!.params as FrParams,
    conceptOf: new Map(listRegistryBoxes('FR', year).filter(({ boxId }) => /^[\dH][A-Z]{2}$/.test(boxId)).map(({ boxId, concept }) => [boxId, concept])),
});
const RULES = { 2024: rulesOf('2024'), 2025: rulesOf('2025') };

function compute(situation: Situation, boxes: Record<string, number>, year: keyof typeof RULES = 2025): FrTaxResult {
    const { params, conceptOf } = RULES[year];
    const [exclusive, shared] = situation.children ?? [0, 0];
    const couple = situation.couple ?? false;
    const amounts: Record<string, number> = { dependent_children: exclusive, shared_children: shared, ...(situation.attachedFamily ? { attached_family_members: situation.attachedFamily } : {}) };
    for (const [box, amount] of Object.entries(boxes)) {
        if (!conceptOf.has(box)) throw new Error(`Box ${box} is not in the registry`);
        amounts[conceptOf.get(box)!] = amount;
    }
    const ret: FrReturn = {
        shares: frShares({
            couple, exclusive, shared, survivor: false, widowedWithDependants: situation.widowed ?? false, disabledExclusive: 0, disabledShared: situation.disabledShared ?? 0, disabledOthers: 0, partnerDisabled: situation.partnerDisabled ?? false,
            livesAlone: situation.livesAlone ?? false, formerSingleParent: situation.formerSingleParent ?? false, disabled: situation.disabled ?? false,
            veteran: situation.veteran ?? false, warWidow: situation.warWidow ?? false,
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

function check(cases: Case[], year: keyof typeof RULES = 2025): void {
    it.each(cases)('%s', (_name, situation, boxes, { taxable, reference, social = 0, balance }) => {
        const result = compute(situation, boxes, year);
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
    ['one child in shared custody, capped, 60001 €', { children: [0, 1] }, { '1AJ': 60_001 }, { taxable: 54_001, reference: 54_001, balance: 8_400 }],
    ['one child in shared custody, capped, 60003 €', { children: [0, 1] }, { '1AJ': 60_003 }, { taxable: 54_003, reference: 54_003, balance: 8_401 }],
    ['one child in shared custody, capped, 61002 €', { children: [0, 1] }, { '1AJ': 61_002 }, { taxable: 54_902, reference: 54_902, balance: 8_671 }],
    ['one child in shared custody, capped, 70003 €', { children: [0, 1] }, { '1AJ': 70_003 }, { taxable: 63_003, reference: 63_003, balance: 11_101 }],
    ['the same with a disability card, 60001 €', { children: [0, 1], disabledShared: 1 }, { '1AJ': 60_001 }, { taxable: 54_001, reference: 54_001, balance: 6_596 }],
    ['the same with a disability card, 60003 €', { children: [0, 1], disabledShared: 1 }, { '1AJ': 60_003 }, { taxable: 54_003, reference: 54_003, balance: 6_597 }],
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

describe('micro-businesses (TGLA-414)', () => check([
    ['sales of goods alone', {}, { '5KO': 40_000 }, { taxable: 11_600, reference: 11_600, balance: 0 }],
    ['services alone', {}, { '5KP': 30_000 }, { taxable: 15_000, reference: 15_000, balance: 0 }],
    ['liberal profession alone', {}, { '5HQ': 25_000 }, { taxable: 16_500, reference: 16_500, balance: 0 }],
    ['three kinds of receipts and a salary', {}, { '1AJ': 20_000, '5KO': 10_000, '5KP': 5_000, '5HQ': 3_000 }, { taxable: 25_380, reference: 25_380, balance: 1_305 }],
    ['minimum allowance', {}, { '1AJ': 30_000, '5KP': 500 }, { taxable: 27_195, reference: 27_195, balance: 1_594 }],
    ['receipts below the minimum allowance', {}, { '1AJ': 30_000, '5KO': 300, '5KP': 400 }, { taxable: 27_095, reference: 27_095, balance: 1_578 }],
    ['minimum allowance for each kind', {}, { '1AJ': 30_000, '5KO': 350, '5KP': 400, '5HQ': 800 }, { taxable: 27_635, reference: 27_635, balance: 1_665 }],
    ['rounding of the allowances', {}, { '1AJ': 30_000, '5KO': 12_345, '5HQ': 777 }, { taxable: 31_052, reference: 31_052, balance: 2_420 }],
    ['occasional activities', {}, { '1AJ': 20_000, '5NO': 10_000, '5NP': 8_000, '5KU': 5_000 }, { taxable: 28_200, reference: 28_200, balance: 1_755 }],
    ['occasional activity without Urssaf', {}, { '1AJ': 20_000, '5HY': 8_000, '5KU': 12_122 }, { taxable: 26_001, reference: 26_001, social: 1_488, balance: 2_892 }],
    ['minimum allowance for each person', { couple: true }, { '1AJ': 30_000, '5KP': 400, '5LP': 400 }, { taxable: 27_190, reference: 27_190, balance: 0 }],
    ['usual and occasional receipts share the minimum', {}, { '1AJ': 30_000, '5KP': 400, '5NP': 200 }, { taxable: 27_295, reference: 27_295, balance: 1_610 }],
    ['usual and occasional receipts together', {}, { '1AJ': 30_000, '5KP': 200, '5NP': 2_000 }, { taxable: 28_100, reference: 28_100, balance: 1_739 }],
    ['partner without Urssaf', { couple: true }, { '1AJ': 30_000, '5IQ': 9_000, '5LU': 4_000, '5IY': 2_640 }, { taxable: 35_580, reference: 35_580, social: 491, balance: 986 }],
    ['attached child under the scale', { couple: true, children: [1, 0] }, { '1AJ': 40_000, '1BJ': 20_000, '5MP': 8_000 }, { taxable: 58_000, reference: 58_000, balance: 3_150 }],
]));

describe('micro-businesses taxed on their receipts (TGLA-414)', () => check([
    ['minimum allowance shared with the other receipts', {}, { '1AJ': 30_000, '5KP': 500, '5TB': 500 }, { taxable: 27_195, reference: 27_500, balance: 1_616 }],
    ['two kinds under the minimum', {}, { '1AJ': 30_000, '5TB': 400, '5TE': 500 }, { taxable: 27_000, reference: 27_290, balance: 1_584 }],
    ['three kinds of receipts mixed', {}, { '1AJ': 30_000, '5KP': 5_001, '5NP': 333, '5TB': 7_777 }, { taxable: 29_667, reference: 33_555, balance: 2_803 }],
    ['sales', {}, { '1AJ': 30_000, '5TA': 30_000 }, { taxable: 27_000, reference: 35_700, balance: 2_885 }],
    ['services', {}, { '1AJ': 30_000, '5TB': 20_000 }, { taxable: 27_000, reference: 37_000, balance: 3_068 }],
    ['liberal profession', {}, { '1AJ': 30_000, '5TE': 20_000 }, { taxable: 27_000, reference: 40_200, balance: 3_468 }],
    ['no other income', {}, { '5TE': 20_000 }, { taxable: 0, reference: 13_200, balance: 0 }],
    ['with dividends and a donation', {}, { '1AJ': 30_000, '5TE': 20_000, '2DC': 1_000, '7UF': 200 }, { taxable: 27_000, reference: 41_200, social: 186, balance: 3_650 }],
    ['couple with children, one kind each', { couple: true, children: [2, 0] }, { '1AJ': 40_000, '5TE': 15_000, '5UB': 22_000, '7GA': 2_000 }, { taxable: 36_000, reference: 56_900, balance: -249 }],
    ['receipts under the minimum allowance', {}, { '1AJ': 30_000, '5TB': 250 }, { taxable: 27_000, reference: 27_000, balance: 1_564 }],
    ['two kinds and another under the scale', {}, { '1AJ': 15_000, '5TA': 60_000, '5TB': 20_000, '5KP': 4_000 }, { taxable: 15_500, reference: 42_900, balance: 2_158 }],
    ['capped family quotient', { couple: true, children: [2, 0] }, { '1AJ': 70_000, '1BJ': 40_000, '5TE': 40_000 }, { taxable: 99_000, reference: 125_400, balance: 15_958 }],
    ['French Guiana', { overseas: 'remote' }, { '1AJ': 30_000, '5TE': 20_000 }, { taxable: 27_000, reference: 40_200, balance: 2_081 }],
    ['dividends under the scale', {}, { '1AJ': 30_000, '5TE': 20_000, '2DC': 3_000, '2OP': 1 }, { taxable: 28_800, reference: 43_200, social: 558, balance: 4_469 }],
    ['allowance over 65', { seniors: 1 }, { '1AS': 16_000, '5TE': 12_000 }, { taxable: 11_578, reference: 20_909, balance: 0 }],
    ['high income', {}, { '1AJ': 240_000, '5TE': 60_000 }, { taxable: 225_445, reference: 265_045, balance: 81_866 }],
    ['dividends alone beside it', {}, { '5TE': 20_000, '2DC': 3_000 }, { taxable: 0, reference: 16_200, social: 558, balance: 942 }],
    ['loss larger than the other income', {}, { '5TE': 20_000, '5KF': 5_000 }, { taxable: 0, reference: 8_200, balance: 0 }],
    ['deductible CSG', {}, { '1AJ': 20_000, '5TE': 30_000, '6GU': 1_000 }, { taxable: 17_000, reference: 36_800, balance: 1_883 }],
    ['rents', {}, { '1AJ': 30_000, '5TE': 20_000, '4BE': 2_000 }, { taxable: 28_400, reference: 41_600, social: 241, balance: 4_053 }],
    ['salary in a higher band', {}, { '1AJ': 40_000, '5TE': 20_000 }, { taxable: 36_000, reference: 49_200, balance: 5_754 }],
    ['donations are limited by the income under the scale', {}, { '1AJ': 50_000, '5TE': 20_000, '7UF': 11_000 }, { taxable: 45_000, reference: 58_200, balance: 2_228 }],
    ['high income with dividends', {}, { '1AJ': 240_000, '5TE': 60_000, '2DC': 20_000 }, { taxable: 225_445, reference: 285_045, social: 3_720, balance: 88_667 }],
    ['very high income', {}, { '1AJ': 600_000, '5TA': 150_000, '3VG': 50_000 }, { taxable: 585_445, reference: 678_945, social: 9_300, balance: 271_017 }],
    ['minimum tax of a couple', { couple: true }, { '1AJ': 20_000, '5TE': 50_000, '3VG': 900_000 }, { taxable: 18_000, reference: 951_000, social: 167_400, balance: 344_000 }],
    ['attached child', { couple: true, children: [1, 0] }, { '1AJ': 40_000, '1BJ': 20_000, '5VB': 8_000 }, { taxable: 54_000, reference: 58_000, balance: 2_831 }],
    ['loss beside a salary', {}, { '1AJ': 30_000, '5KF': 5_000, '5TE': 20_000 }, { taxable: 22_000, reference: 35_200, balance: 2_290 }],
    ['attached child under both regimes', { couple: true, children: [1, 0] }, { '1AJ': 40_000, '5TE': 10_000, '5VE': 9_000, '5MP': 2_000 }, { taxable: 37_000, reference: 49_540, balance: 967 }],
]));

describe('businesses with accounts (TGLA-414)', () => check([
    ['trade profit', {}, { '5KC': 30_000 }, { taxable: 30_000, reference: 30_000, balance: 2_104 }],
    ['trade loss off a salary', {}, { '1AJ': 40_000, '5KF': 8_000 }, { taxable: 28_000, reference: 28_000, balance: 1_723 }],
    ['liberal loss off a salary', {}, { '1AJ': 40_000, '5QE': 8_000 }, { taxable: 28_000, reference: 28_000, balance: 1_723 }],
    ['liberal profit', {}, { '5QC': 30_000 }, { taxable: 30_000, reference: 30_000, balance: 2_104 }],
    ['loss larger than the salary', {}, { '1AJ': 20_000, '5KF': 30_000 }, { taxable: 0, reference: 0, balance: 0 }],
    ['profit and loss of a couple', { couple: true }, { '5KC': 20_000, '5LF': 5_000, '1BJ': 20_000 }, { taxable: 33_000, reference: 33_000, balance: 83 }],
    ['occasional profit', {}, { '1AJ': 30_000, '5NC': 6_000 }, { taxable: 33_000, reference: 33_000, balance: 3_004 }],
    ['occasional loss stays apart', {}, { '1AJ': 30_000, '5NF': 6_000 }, { taxable: 27_000, reference: 27_000, balance: 1_564 }],
    ['earlier occasional trade loss', {}, { '1AJ': 30_000, '5NC': 6_000, '5RW': 2_000 }, { taxable: 31_000, reference: 31_000, balance: 2_404 }],
    ['earlier occasional liberal loss', {}, { '1AJ': 30_000, '5JG': 6_000, '5MT': 2_500 }, { taxable: 30_500, reference: 30_500, balance: 2_254 }],
    ['occasional liberal loss stays apart', {}, { '1AJ': 30_000, '5JJ': 6_000 }, { taxable: 27_000, reference: 27_000, balance: 1_564 }],
    ['occasional loss of one off the profit of the other', { couple: true }, { '1AJ': 30_000, '5NC': 6_000, '5OF': 4_000 }, { taxable: 29_000, reference: 29_000, balance: 0 }],
    ['occasional loss off occasional receipts', { couple: true }, { '1AJ': 30_000, '5NP': 6_000, '5OF': 4_000 }, { taxable: 27_000, reference: 27_000, balance: 0 }],
    ['the same for a liberal activity', { couple: true }, { '1AJ': 30_000, '5JG': 6_000, '5RG': 4_000 }, { taxable: 29_000, reference: 29_000, balance: 0 }],
    ['occasional loss off the occasional part of the receipts', {}, { '1AJ': 20_000, '5KP': 8_000, '5NF': 3_000, '5NP': 2_000 }, { taxable: 22_000, reference: 22_000, balance: 765 }],
    ['occasional loss and a furnished letting stay apart', { couple: true }, { '1AJ': 30_000, '5NC': 3_000, '5NI': 4_000, '5OF': 5_000 }, { taxable: 29_000, reference: 29_000, social: 372, balance: 372 }],
    ['earlier loss off a profit', {}, { '5KC': 30_000, '6FL': 4_000 }, { taxable: 26_000, reference: 26_000, balance: 1_404 }],
    ['earlier loss larger than the income', {}, { '1AJ': 30_000, '6FL': 40_000 }, { taxable: 0, reference: 0, balance: 0 }],
    ['earlier loss beside receipts', {}, { '1AJ': 30_000, '5KP': 10_000, '6FL': 4_000 }, { taxable: 28_000, reference: 28_000, balance: 1_723 }],
]));

describe('farms (TGLA-416)', () => check([
    ['micro-BA alone', {}, { '5XB': 60_000 }, { taxable: 7_800, reference: 7_800, balance: 0 }],
    ['profit', {}, { '1AJ': 20_000, '5HC': 15_000 }, { taxable: 33_000, reference: 33_000, balance: 3_004 }],
    ['loss off a salary', {}, { '1AJ': 40_000, '5HF': 8_000 }, { taxable: 28_000, reference: 28_000, balance: 1_723 }],
    ['loss above the income limit', {}, { '1AJ': 160_000, '5HF': 8_000 }, { taxable: 145_445, reference: 145_445, balance: 43_433 }],
    ['earlier loss', {}, { '1AJ': 30_000, '5HC': 9_000, '5QQ': 4_000 }, { taxable: 32_000, reference: 32_000, balance: 2_704 }],
    ['timber', {}, { '1AJ': 30_000, '5HD': 700 }, { taxable: 27_700, reference: 27_700, balance: 1_675 }],
    ['micro-BA and timber', {}, { '1AJ': 30_000, '5XB': 2_000, '5HD': 700 }, { taxable: 27_960, reference: 27_960, balance: 1_717 }],
    ['loss of one off the profit of the other', { couple: true }, { '1AJ': 160_000, '5HF': 8_000, '5IC': 5_000 }, { taxable: 145_445, reference: 145_445, balance: 29_841 }],
    ['just under the income limit', {}, { '1AJ': 143_000, '5HF': 8_000 }, { taxable: 120_700, reference: 120_700, balance: 33_288 }],
    ['just over it', {}, { '1AJ': 143_200, '5HF': 8_000 }, { taxable: 128_880, reference: 128_880, balance: 36_641 }],
    ['earlier loss larger than the profit', {}, { '1AJ': 30_000, '5HC': 3_000, '5QQ': 4_000 }, { taxable: 27_000, reference: 27_000, balance: 1_564 }],
    ['earlier loss off micro-BA', {}, { '1AJ': 30_000, '5XB': 60_000, '5QQ': 4_000 }, { taxable: 30_800, reference: 30_800, balance: 2_344 }],
    ['rents count in the limit', {}, { '1AJ': 143_000, '4BE': 2_000, '5HF': 8_000 }, { taxable: 130_100, reference: 130_100, social: 241, balance: 37_383 }],
    ['dividends count in the limit', {}, { '1AJ': 143_000, '2DC': 3_000, '5HF': 8_000 }, { taxable: 128_700, reference: 131_700, social: 558, balance: 37_510 }],
    ['trade loss comes off before the limit', {}, { '1AJ': 150_000, '5KF': 20_000, '5HF': 8_000 }, { taxable: 107_445, reference: 107_445, balance: 27_853 }],
    ['loss and micro-BA of a couple', { couple: true }, { '1AJ': 30_000, '5HF': 8_000, '5YB': 100_000 }, { taxable: 32_000, reference: 32_000, balance: 0 }],
    ['charges do not lower the limit, under it', {}, { '1AJ': 143_000, '5HF': 8_000, '6GU': 2_000 }, { taxable: 118_700, reference: 118_700, balance: 32_468 }],
    ['charges do not lower the limit, over it', {}, { '1AJ': 144_000, '5HF': 8_000, '6GU': 2_000 }, { taxable: 127_600, reference: 127_600, balance: 36_117 }],
    ['minimum allowance', {}, { '1AJ': 30_000, '5XB': 1_500 }, { taxable: 27_195, reference: 27_195, balance: 1_594 }],
    ['receipts below the minimum allowance', {}, { '1AJ': 30_000, '5XB': 200 }, { taxable: 27_000, reference: 27_000, balance: 1_564 }],
    ['dividends at the flat rate, under the limit', {}, { '1AJ': 140_000, '5HF': 8_000, '2DC': 2_000 }, { taxable: 118_000, reference: 120_000, social: 372, balance: 32_809 }],
    ['dividends at the flat rate, over the limit', {}, { '1AJ': 140_000, '5HF': 8_000, '2DC': 3_000 }, { taxable: 126_000, reference: 129_000, social: 558, balance: 36_403 }],
    ['dividends under the scale, under the limit', {}, { '1AJ': 140_000, '5HF': 8_000, '2DC': 4_000, '2OP': 1 }, { taxable: 120_400, reference: 122_000, social: 744, balance: 33_909 }],
    ['dividends under the scale, over the limit', {}, { '1AJ': 140_000, '5HF': 8_000, '2DC': 5_000, '2OP': 1 }, { taxable: 129_000, reference: 131_000, social: 930, balance: 37_621 }],
    ['receipts taxed apart are left out of the limit', {}, { '1AJ': 140_000, '5HF': 8_000, '5TE': 10_000 }, { taxable: 118_000, reference: 124_600, balance: 33_039 }],
    ['gains count in the limit', {}, { '1AJ': 140_000, '3VG': 3_000, '5HF': 8_000 }, { taxable: 126_000, reference: 129_000, social: 558, balance: 36_403 }],
    ['loss larger than the micro-BA of the same person', {}, { '1AJ': 30_000, '5KC': 10_000, '5HF': 3_000, '5XB': 10_000, '5QQ': 500 }, { taxable: 35_300, reference: 35_300, balance: 3_694 }],
]));

describe('veterans and war widows (TGLA-415)', () => check([
    ['single veteran', { seniors: 1, veteran: true }, { '1AS': 30_000 }, { taxable: 25_589, reference: 25_589, balance: 412 }],
    ['single veteran, capped', { seniors: 1, veteran: true }, { '1AS': 90_000 }, { taxable: 85_561, reference: 85_561, balance: 15_324 }],
    ['couple with a veteran', { couple: true, seniors: 2, veteran: true }, { '1AS': 30_000, '1BS': 20_000 }, { taxable: 45_561, reference: 45_561, balance: 1_163 }],
    ['couple with a veteran, capped', { couple: true, seniors: 2, veteran: true }, { '1AS': 90_000, '1BS': 50_000 }, { taxable: 135_561, reference: 135_561, balance: 23_428 }],
    ['disability card of one of them instead', { couple: true, seniors: 2, veteran: true, disabled: true }, { '1AS': 90_000, '1BS': 50_000 }, { taxable: 135_561, reference: 135_561, balance: 23_428 }],
    ['disability cards of both instead', { couple: true, seniors: 2, veteran: true, disabled: true, partnerDisabled: true }, { '1AS': 90_000, '1BS': 50_000 }, { taxable: 135_561, reference: 135_561, balance: 19_980 }],
    ['war widow', { seniors: 1, warWidow: true }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 6_324 }],
    ['war widow and veteran', { seniors: 1, warWidow: true, veteran: true }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 6_324 }],
    ['raised a child alone too', { seniors: 1, veteran: true, livesAlone: true, formerSingleParent: true }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 6_324 }],
    ['disability card too', { seniors: 1, veteran: true, disabled: true }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 6_324 }],
    ['widowed veteran with a child', { seniors: 1, veteran: true, widowed: true, children: [1, 0] }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 2_922 }],
    ['widowed war widow with a child', { seniors: 1, warWidow: true, widowed: true, children: [1, 0] }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 2_922 }],
    ['couple with a veteran and a child', { couple: true, seniors: 2, veteran: true, children: [1, 0] }, { '1AS': 90_000, '1BS': 50_000 }, { taxable: 135_561, reference: 135_561, balance: 21_461 }],
    ['lone veteran with an attached child', { seniors: 1, veteran: true, livesAlone: true, children: [1, 0] }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 5_510 }],
    ['veteran with a child in shared custody', { seniors: 1, veteran: true, children: [0, 1] }, { '1AS': 60_000 }, { taxable: 55_561, reference: 55_561, balance: 8_868 }],
    ['couple with a veteran whose partner has a disability card', { couple: true, seniors: 2, veteran: true, partnerDisabled: true }, { '1AS': 30_000, '1BS': 20_000 }, { taxable: 45_561, reference: 45_561, balance: 1_163 }],
    ['widowed veteran with dividends', { seniors: 1, veteran: true }, { '1AS': 30_000, '2DC': 2_000 }, { taxable: 25_589, reference: 27_589, social: 372, balance: 1_040 }],
    ['veteran with receipts taxed apart', { seniors: 1, veteran: true }, { '1AS': 16_000, '5TE': 8_000 }, { taxable: 11_578, reference: 18_269, balance: 0 }],
]));

describe('limit on all reductions and credits (TGLA-418)', () => check([
    ['home help and childcare above it', { couple: true, children: [2, 0] }, { '1AJ': 70_000, '1BJ': 60_000, '7DB': 15_000, '7GA': 3_500, '7GB': 3_500 }, { taxable: 117_000, reference: 117_000, balance: 7_694 }],
    ['donations and union dues left out', { couple: true, children: [2, 0] }, { '1AJ': 70_000, '1BJ': 60_000, '7DB': 15_000, '7GA': 3_500, '7GB': 3_500, '7UF': 1_000, '7AC': 300 }, { taxable: 117_000, reference: 117_000, balance: 6_836 }],
    ['credits larger than the tax', { couple: true, children: [2, 0] }, { '1AJ': 30_000, '1BJ': 25_000, '7DB': 15_000, '7GA': 3_500, '7GB': 3_500 }, { taxable: 49_500, reference: 49_500, balance: -9_134 }],
    ['below it', { couple: true }, { '1AJ': 70_000, '1BJ': 60_000, '7DB': 15_000 }, { taxable: 117_000, reference: 117_000, balance: 15_308 }],
]));

describe('investments overseas (TGLA-417)', () => check([
    ['social housing', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 40_033 }],
    ['leased, 66 % passed on', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLT': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 40_033 }],
    ['leased, 56 % passed on', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLS': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 40_033 }],
    ['own business above the limit', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLU': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 42_033 }],
    ['home', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVG': 9_000 }, { taxable: 225_445, reference: 225_445, balance: 51_033 }],
    ['home above the limit', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVG': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 42_033 }],
    ['works', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVO': 9_000 }, { taxable: 225_445, reference: 225_445, balance: 51_033 }],
    ['credit of a business', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HJA': 9_000 }, { taxable: 225_445, reference: 225_445, balance: 51_033 }],
    ['with home help and childcare', { couple: true, children: [2, 0] }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 40_000, '7DB': 15_000, '7GA': 3_500, '7GB': 3_500 }, { taxable: 225_445, reference: 225_445, balance: 10_419 }],
    ['social housing and leased equipment', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 40_000, 'HLS': 25_000 }, { taxable: 225_445, reference: 225_445, balance: 2_815 }],
    ['social housing of an earlier year', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYI': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 40_033 }],
    ['leased equipment of an earlier year', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HKS': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 40_033 }],
    ['leased equipment above the limit', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLS': 45_000 }, { taxable: 225_445, reference: 225_445, balance: 16_833 }],
    ['the same with the limit as a share of income', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLS': 45_000, 'HQA': 1 }, { taxable: 225_445, reference: 225_445, balance: 16_833 }],
    ['own business with the limit as a share of income', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLU': 25_000, 'HQA': 1 }, { taxable: 225_445, reference: 225_445, balance: 42_033 }],
    ['more social housing than tax', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 60_000 }, { taxable: 225_445, reference: 225_445, balance: 0 }],
    ['more leased equipment than tax', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLT': 60_000 }, { taxable: 225_445, reference: 225_445, balance: 2_433 }],
    ['own business and home help', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLU': 9_000, '7DB': 12_000 }, { taxable: 225_445, reference: 225_445, balance: 45_033 }],
    ['home, works and business', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVG': 9_000, 'HVO': 5_000, 'HLU': 9_000 }, { taxable: 225_445, reference: 225_445, balance: 42_033 }],
    ['more than the tax: social housing', { couple: true }, { '1AJ': 50_000, '1BJ': 40_000, 'HYJ': 20_000 }, { taxable: 81_000, reference: 81_000, balance: 0 }],
    ['more than the tax: leased equipment', { couple: true }, { '1AJ': 50_000, '1BJ': 40_000, 'HLT': 20_000 }, { taxable: 81_000, reference: 81_000, balance: 0 }],
    ['more than the tax: with a donation', { couple: true }, { '1AJ': 50_000, '1BJ': 40_000, 'HYJ': 20_000, '7UF': 1_000 }, { taxable: 81_000, reference: 81_000, balance: 0 }],
    ['more than the tax: own business', { couple: true }, { '1AJ': 50_000, '1BJ': 40_000, 'HLU': 12_000 }, { taxable: 81_000, reference: 81_000, balance: 0 }],
    ['credit larger than the tax', { couple: true }, { '1AJ': 50_000, '1BJ': 40_000, 'HJA': 20_000 }, { taxable: 81_000, reference: 81_000, balance: -9_492 }],
    ['credits come after the reductions', { couple: true }, { '1AJ': 50_000, '1BJ': 40_000, 'HLU': 4_000, 'HYJ': 10_000, '7DB': 4_000 }, { taxable: 81_000, reference: 81_000, balance: -2_000 }],
    ['leased equipment is used before the own business', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLT': 60_000, 'HLU': 10_000 }, { taxable: 225_445, reference: 225_445, balance: 2_433 }],
    ['earlier social housing and own business', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYI': 40_000, 'HLU': 30_000 }, { taxable: 225_445, reference: 225_445, balance: 14_033 }],
    ['limit of 30 600 €, leased equipment', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HLT': 100_000 }, { taxable: 470_890, reference: 470_890, balance: 87_548 }],
    ['limit of 30 600 €, own business', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HLU': 40_000 }, { taxable: 470_890, reference: 470_890, balance: 146_948 }],
    ['limit of 40 000 €, social housing', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HYJ': 150_000 }, { taxable: 470_890, reference: 470_890, balance: 53_615 }],
    ['limit of 30 600 €, 56 % passed on', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HLS': 80_000 }, { taxable: 470_890, reference: 470_890, balance: 108_003 }],
    ['the two limits together', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HYJ': 100_000, 'HLT': 60_000 }, { taxable: 470_890, reference: 470_890, balance: 75_783 }],
    ['56 % passed on is used before the own business', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLS': 50_000, 'HLU': 15_000 }, { taxable: 225_445, reference: 225_445, balance: 14_033 }],
    ['earlier years are used first', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HKS': 50_000, 'HLT': 20_000 }, { taxable: 225_445, reference: 225_445, balance: 7_411 }],
    ['66 % passed on is used before 56 %', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLS': 40_000, 'HLT': 40_000 }, { taxable: 225_445, reference: 225_445, balance: 4_415 }],
    ['social housing, donation and home help', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 30_000, '7UF': 3_000, '7DB': 10_000 }, { taxable: 225_445, reference: 225_445, balance: 23_053 }],
    ['a home is used before social housing', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVG': 10_000, 'HYJ': 60_000 }, { taxable: 225_445, reference: 225_445, balance: 7_010 }],
    ['an earlier business is used before leased equipment', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HKU': 10_000, 'HLT': 55_000 }, { taxable: 225_445, reference: 225_445, balance: 9_011 }],
    ['works are used before leased equipment', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVO': 10_000, 'HLT': 55_000 }, { taxable: 225_445, reference: 225_445, balance: 9_011 }],
    ['earlier leased equipment is used before the earlier business', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HKU': 10_000, 'HKT': 55_000 }, { taxable: 225_445, reference: 225_445, balance: 5_733 }],
    ['social housing is used before earlier years', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 20_000, 'HKT': 50_000 }, { taxable: 225_445, reference: 225_445, balance: 1_611 }],
    ['share of income, own business', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HLU': 60_000, 'HQA': 1 }, { taxable: 470_890, reference: 470_890, balance: 146_948 }],
    ['share of income worse than the limit', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HLT': 100_000, 'HQA': 1 }, { taxable: 470_890, reference: 470_890, balance: 87_548 }],
    ['the same for social housing', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HYJ': 150_000, 'HQA': 1 }, { taxable: 470_890, reference: 470_890, balance: 53_615 }],
    ['the same for both', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HYJ': 60_000, 'HLT': 60_000, 'HQA': 1 }, { taxable: 470_890, reference: 470_890, balance: 80_489 }],
    ['the same with an own business', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HYJ': 60_000, 'HLU': 60_000, 'HQA': 1 }, { taxable: 470_890, reference: 470_890, balance: 104_948 }],
    ['the same at 56 %', { couple: true }, { '1AJ': 300_000, '1BJ': 200_000, 'HLS': 80_000, 'HQA': 1 }, { taxable: 470_890, reference: 470_890, balance: 108_003 }],
    ['donations are used first', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HLT': 60_000, '7UF': 3_000 }, { taxable: 225_445, reference: 225_445, balance: 1_738 }],
    ['donations, then a home', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HVG': 9_000, 'HLT': 60_000, '7UF': 3_000 }, { taxable: 225_445, reference: 225_445, balance: 7_678 }],
    ['credit of a business out of the limit', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYJ': 30_000, 'HJA': 5_000, '7DB': 10_000 }, { taxable: 225_445, reference: 225_445, balance: 20_033 }],
    ['every kind at once', { couple: true }, { '1AJ': 150_000, '1BJ': 100_000, 'HYI': 10_000, 'HYJ': 20_000, 'HKT': 20_000, 'HLU': 5_000 }, { taxable: 225_445, reference: 225_445, balance: 7_833 }],
]));

// The simulator of the year before (« 2025 », income of 2024), read on 27 December 2026
describe('income of 2024', () => check([
    ['micro-business and micro-farm', {}, { '1AJ': 30_000, '5KO': 10_000, '5KP': 5_000, '5HQ': 3_000, '5XB': 10_000 }, { taxable: 35_680, reference: 35_680, balance: 3_869 }],
    ['flat tax paid with the contributions', {}, { '1AJ': 30_000, '5TE': 20_000 }, { taxable: 27_000, reference: 40_200, balance: 3_509 }],
], 2024));

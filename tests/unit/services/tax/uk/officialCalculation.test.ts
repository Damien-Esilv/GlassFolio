/**
 * British returns compared with HMRC's own calculation (Epic E63): invented people, to the penny. The expected amounts
 * come from the formulas of the « Test Case Generator » that HMRC publishes for software developers (Self Assessment
 * technical specifications for individual returns, 2025-26 v1.5.4 and 2024-25 v2.4.0), read without running its macros.
 */
import { describe, expect, it } from 'vitest';
import { computeUkBill, type UkYear } from '../../../../../src/services/tax/jurisdictions/uk/incomeTax';
import type { StudentLoanPlan } from '../../../../../src/services/tax/jurisdictions/uk/studentLoan';
import { computeCgt } from '../../../../../src/services/tax/jurisdictions/uk/taxBands';
import { grossTrustIncome, grossUp } from '../../../../../src/services/tax/jurisdictions/uk/trusts';
import { getRegistryEntry } from '../../../../../src/services/tax/registry/loadRegistry';
import type { UkParams } from '../../../../../src/services/tax/registry/schema';

/** What is written on the return, in whole pounds */
interface Figures {
    scottish?: boolean; nonResident?: boolean; nationalAllowance?: boolean; blind?: boolean; blindFromPartner?: number;
    pay?: number; payTax?: number; statePension?: number; pension?: number; pensionTax?: number; jobseekers?: number; other?: number;
    incapacity?: number; incapacityTax?: number; otherBenefits?: number; winterFuel?: number;
    untaxedInterest?: number; taxedInterest?: number; dividends?: number; property?: number; financeCosts?: number;
    trade?: number; partnership?: number; tradeLoss?: number; cis?: number; exempt?: boolean; class2?: boolean;
    reliefAtSource?: number; giftAid?: number; childBenefit?: number; gives?: boolean; receives?: boolean;
    loan?: 1 | 2 | 4; loanDeducted?: number; postgraduate?: boolean; postgraduateDeducted?: number; shares?: number; residential?: number;
    trustDiscretionary?: number; trustNonSavings?: number; trustSavings?: number; trustDividends?: number;
    estateNonSavings?: number; estateSavings?: number; estateDividends?: number;
}

/** `due` may be a refund; `account`: each payment on account of the next year. What is not there is nil. */
interface Expected { tax?: number; class4?: number; class2?: number; loan?: number; postgraduate?: number; gains?: number; due?: number; account?: number }

type Case = readonly [name: string, figures: Figures, expected: Expected];

const YEAR_2025: readonly Case[] = [
    ['pay 20,000', { pay: 20_000, payTax: 1_486 }, { tax: 1_486 }],
    ['pay 60,000', { pay: 60_000, payTax: 11_432 }, { tax: 11_432 }],
    ['pay 110,000', { pay: 110_000, payTax: 33_432 }, { tax: 33_432 }],
    ['pay 150,000', { pay: 150_000, payTax: 53_703 }, { tax: 53_703 }],
    ['pay 30,000, interest 2,500', { pay: 30_000, payTax: 3_486, untaxedInterest: 2_500 }, { tax: 3_786, due: 300 }],
    ['pay 48,000, interest 4,000', { pay: 48_000, payTax: 7_086, untaxedInterest: 4_000 }, { tax: 8_032, due: 946 }],
    ['interest 25,000 only', { untaxedInterest: 25_000 }, { tax: 1_286, due: 1_286, account: 643 }],
    ['state pension 9,000, interest 12,000', { statePension: 9_000, untaxedInterest: 12_000 }, { tax: 486, due: 486 }],
    ['pay 14,000, interest 6,000', { pay: 14_000, payTax: 286, untaxedInterest: 6_000 }, { tax: 572, due: 286 }],
    ['pay 30,000, dividends 5,000', { pay: 30_000, payTax: 3_486, dividends: 5_000 }, { tax: 3_879.75, due: 393.75 }],
    ['pay 45,000, dividends 12,000', { pay: 45_000, payTax: 6_486, dividends: 12_000 }, { tax: 9_174.74, due: 2_688.74, account: 1_344.37 }],
    ['dividends 40,000 only', { dividends: 40_000 }, { tax: 2_356.37, due: 2_356.37, account: 1_178.18 }],
    ['pay 12,570, dividends 60,000', { pay: 12_570, dividends: 60_000 }, { tax: 10_781.25, due: 10_781.25, account: 5_390.62 }],
    ['pay 130,000, interest 3,000, dividends 20,000', { pay: 130_000, payTax: 44_703, untaxedInterest: 3_000, dividends: 20_000 }, { tax: 53_726.25, due: 9_023.25 }],
    ['pay 10,000, interest 9,000, dividends 45,000', { pay: 10_000, untaxedInterest: 9_000, dividends: 45_000 }, { tax: 7_512.24, due: 7_512.24, account: 3_756.12 }],
    ['pay 16,000, interest 8,000, dividends 30,000', { pay: 16_000, payTax: 686, untaxedInterest: 8_000, dividends: 30_000 }, { tax: 5_385.74, due: 4_699.74, account: 2_349.87 }],
    ['pay 11,000, taxed interest 800', { pay: 11_000, taxedInterest: 800 }, { due: -200 }],
    ['pension 35,000, tax 4,486', { statePension: 11_973, pension: 23_027, pensionTax: 4_486 }, { tax: 4_486 }],
    ['pay 58,000, relief at source 5,000', { pay: 58_000, payTax: 10_632, reliefAtSource: 5_000 }, { tax: 9_632, due: -1_000 }],
    ['pay 105,000, gift aid 2,000', { pay: 105_000, payTax: 30_432, giftAid: 2_000 }, { tax: 29_432, due: -1_000 }],
    ['pay 70,000, child benefit 2,251', { pay: 70_000, payTax: 15_432, childBenefit: 2_251 }, { tax: 16_557, due: 1_125 }],
    ['pay 82,000, child benefit 1,354', { pay: 82_000, payTax: 20_232, childBenefit: 1_354 }, { tax: 21_586, due: 1_354 }],
    ['pay 65,000, relief 3,000, child benefit 1,354', { pay: 65_000, payTax: 13_432, reliefAtSource: 3_000, childBenefit: 1_354 }, { tax: 12_967, due: -465 }],
    ['pay 11,000 gives', { pay: 11_000, gives: true }, {}],
    ['pay 12,000 gives, interest 3,000', { pay: 12_000, gives: true, untaxedInterest: 3_000 }, { tax: 138, due: 138 }],
    ['pay 28,000 receives', { pay: 28_000, payTax: 3_086, receives: true }, { tax: 2_834, due: -252 }],
    ['pay 12,900 receives', { pay: 12_900, payTax: 66, receives: true }, { due: -66 }],
    ['pay 40,000, property 9,000', { pay: 40_000, payTax: 5_486, property: 9_000 }, { tax: 7_286, due: 1_800, account: 900 }],
    ['pay 45,000, property 9,000, finance 6,000', { pay: 45_000, payTax: 6_486, property: 9_000, financeCosts: 6_000 }, { tax: 7_832, due: 1_346 }],
    ['property 20,000, finance 12,000', { property: 20_000, financeCosts: 12_000 }, {}],
    ['pay 30,000, shares 10,000', { pay: 30_000, payTax: 3_486, shares: 10_000 }, { tax: 3_486, gains: 1_260, due: 1_260 }],
    ['pay 48,000, shares 20,000', { pay: 48_000, payTax: 7_086, shares: 20_000 }, { tax: 7_086, gains: 3_943.8, due: 3_943.8 }],
    ['pay 48,000, residential 40,000', { pay: 48_000, payTax: 7_086, residential: 40_000 }, { tax: 7_086, gains: 8_743.8, due: 8_743.8 }],
    ['pay 20,000, other 4,000', { pay: 20_000, payTax: 1_486, other: 4_000 }, { tax: 2_286, due: 800 }],
    ['pay 21,333, interest 1,777, dividends 1,999', { pay: 21_333, payTax: 1_752, untaxedInterest: 1_777, dividends: 1_999 }, { tax: 2_039.16, due: 287.16 }],
    ['pay 99,999, interest 1,501, dividends 777', { pay: 99_999, payTax: 27_431, untaxedInterest: 1_501, dividends: 777 }, { tax: 28_380.68, due: 949.68 }],
    ['jobseekers 3,000, pay 18,000', { pay: 18_000, payTax: 1_086, jobseekers: 3_000 }, { tax: 1_686, due: 600 }],
    ['pension 50,000, interest 1,400, dividends 900', { pension: 50_000, pensionTax: 7_486, untaxedInterest: 1_400, dividends: 900 }, { tax: 7_927, due: 441 }],
    ['Scotland, pay 14,500', { scottish: true, pay: 14_500, payTax: 366 }, { tax: 366.7, due: 0.7 }],
    ['Scotland, pay 25,000', { scottish: true, pay: 25_000, payTax: 2_400 }, { tax: 2_457.73, due: 57.73 }],
    ['Scotland, pay 40,000', { scottish: true, pay: 40_000, payTax: 5_500 }, { tax: 5_582.82, due: 82.82 }],
    ['Scotland, pay 60,000', { scottish: true, pay: 60_000, payTax: 13_000 }, { tax: 13_213.8, due: 213.8 }],
    ['Scotland, pay 90,000', { scottish: true, pay: 90_000, payTax: 26_000 }, { tax: 26_263.8, due: 263.8 }],
    ['Scotland, pay 160,000', { scottish: true, pay: 160_000, payTax: 62_000 }, { tax: 64_466.1, due: 2_466.1 }],
    ['Scotland, pay 45,000, interest 3,000, dividends 4,000', { scottish: true, pay: 45_000, payTax: 7_000, untaxedInterest: 3_000, dividends: 4_000 }, { tax: 8_152.54, due: 1_152.54 }],
    ['Scotland, pay 55,000, relief at source 6,000', { scottish: true, pay: 55_000, payTax: 11_000, reliefAtSource: 6_000 }, { tax: 9_793.8, due: -1_206.2 }],
    ['Scotland, pay 30,000, gift aid 800', { scottish: true, pay: 30_000, payTax: 3_500, giftAid: 800 }, { tax: 3_472.82, due: -27.18 }],
    ['Scotland, pay 24,000 receives', { scottish: true, pay: 24_000, payTax: 2_200, receives: true }, { tax: 2_005.73, due: -194.27 }],
    ['Scotland, pay 50,000, property 9,000, finance 4,000', { scottish: true, pay: 50_000, payTax: 9_500, property: 9_000, financeCosts: 4_000 }, { tax: 11_993.8, due: 2_493.8, account: 1_246.9 }],
    ['Scotland, pay 46,000, shares 12,000', { scottish: true, pay: 46_000, payTax: 7_500, shares: 12_000 }, { tax: 7_333.8, gains: 1_903.8, due: 1_737.6 }],
    ['blind, pay 30,000', { pay: 30_000, payTax: 2_860, blind: true }, { tax: 2_860 }],
    ['blind, pay 112,000, interest 500', { pay: 112_000, payTax: 33_000, blind: true, untaxedInterest: 500 }, { tax: 33_480, due: 480 }],
    ['blind partner gives 1,500, pay 22,000', { pay: 22_000, payTax: 1_886, blindFromPartner: 1_500 }, { tax: 1_586, due: -300 }],
    ['plan 1, pay 30,000, property 4,000', { pay: 30_000, payTax: 3_486, property: 4_000, loan: 1, loanDeducted: 354 }, { tax: 4_286, loan: 360, due: 1_160 }],
    ['plan 2, pay 40,000, interest 1,900', { pay: 40_000, payTax: 5_486, untaxedInterest: 1_900, loan: 2, loanDeducted: 1_037 }, { tax: 5_666, due: 180 }],
    ['plan 2, pay 40,000, interest 2,001', { pay: 40_000, payTax: 5_486, untaxedInterest: 2_001, loan: 2, loanDeducted: 1_037 }, { tax: 5_686.2, loan: 180, due: 380.2 }],
    ['Scotland, plan 4, trade 45,000', { scottish: true, trade: 45_000, loan: 4 }, { tax: 6_913.8, class4: 1_945.8, loan: 1_102, due: 9_961.6, account: 4_429.8 }],
    ['plan 2 and postgraduate, trade 50,000', { trade: 50_000, loan: 2, postgraduate: true }, { tax: 7_486, class4: 2_245.8, loan: 1_937, postgraduate: 1_740, due: 13_408.8, account: 4_865.9 }],
    ['postgraduate, pay 35,000, dividends 6,000', { pay: 35_000, payTax: 4_486, dividends: 6_000, postgraduate: true, postgraduateDeducted: 840 }, { tax: 4_967.25, postgraduate: 360, due: 841.25 }],
    ['plan 1, trade 40,000, relief at source 3,000', { trade: 40_000, reliefAtSource: 3_000, loan: 1 }, { tax: 5_486, class4: 1_645.8, loan: 984, due: 8_115.8, account: 3_565.9 }],
    ['trade 11,000', { trade: 11_000 }, {}],
    ['trade 30,000', { trade: 30_000 }, { tax: 3_486, class4: 1_045.8, due: 4_531.8, account: 2_265.9 }],
    ['trade 70,000', { trade: 70_000 }, { tax: 15_432, class4: 2_656.6, due: 18_088.6, account: 9_044.3 }],
    ['trade 130,000', { trade: 130_000 }, { tax: 44_703, class4: 3_856.6, due: 48_559.6, account: 24_279.8 }],
    ['pay 25,000 and trade 15,000', { pay: 25_000, payTax: 2_486, trade: 15_000 }, { tax: 5_486, class4: 145.8, due: 3_145.8, account: 1_572.9 }],
    ['pay 45,000 and trade 20,000', { pay: 45_000, payTax: 6_486, trade: 20_000 }, { tax: 13_432, class4: 148.6, due: 7_094.6, account: 3_547.3 }],
    ['pay 80,000 and trade 30,000', { pay: 80_000, payTax: 19_432, trade: 30_000 }, { tax: 33_432, class4: 348.6, due: 14_348.6, account: 7_174.3 }],
    ['pay 20,000 and trade 60,000', { pay: 20_000, payTax: 1_486, trade: 60_000 }, { tax: 19_432, class4: 2_060.33, due: 20_006.33, account: 10_003.16 }],
    ['trade 35,000 above pension age', { trade: 35_000, statePension: 11_973, exempt: true }, { tax: 6_880.6, due: 6_880.6, account: 3_440.3 }],
    ['trade 5,000, voluntary Class 2', { trade: 5_000, pay: 9_000, class2: true }, { tax: 286, class2: 185.5, due: 471.5 }],
    ['trade 40,000, CIS 6,000', { trade: 40_000, cis: 6_000 }, { tax: 5_486, class4: 1_645.8, due: 1_131.8 }],
    ['pay 50,000, trade loss 8,000', { pay: 50_000, payTax: 7_486, tradeLoss: 8_000 }, { tax: 5_886, due: -1_600 }],
    ['pay 108,000, trade loss 12,000', { pay: 108_000, payTax: 32_232, tradeLoss: 12_000 }, { tax: 25_832, due: -6_400 }],
    ['partner share 28,000, interest 1,200', { partnership: 28_000, untaxedInterest: 1_200 }, { tax: 3_126, class4: 925.8, due: 4_051.8, account: 2_025.9 }],
    ['discretionary trust 5,500, pay 20,000', { pay: 20_000, payTax: 1_486, trustDiscretionary: 5_500 }, { tax: 3_486, due: -2_500 }],
    ['trust 800 / 400 / 365, pay 30,000', { pay: 30_000, payTax: 3_486, trustNonSavings: 800, trustSavings: 400, trustDividends: 365 }, { tax: 3_686, due: -135 }],
    ['estate 1,600 / 800 / 3,700, pay 55,000', { pay: 55_000, payTax: 9_432, estateNonSavings: 1_600, estateSavings: 800, estateDividends: 3_700 }, { tax: 11_631.47, due: 1_244.67 }],
    ['gift aid 1,000 without tax', { pay: 12_000, giftAid: 1_000 }, { tax: 250, due: 250 }],
    ['non-resident, property 24,000, allowances', { nonResident: true, nationalAllowance: true, property: 24_000 }, { tax: 2_286, due: 2_286, account: 1_143 }],
    ['non-resident, property 24,000, no allowance', { nonResident: true, property: 24_000 }, { tax: 4_800, due: 4_800, account: 2_400 }],
    ['non-resident, property 15,000, interest 6,000, dividends 20,000, allowances', { nonResident: true, nationalAllowance: true, property: 15_000, untaxedInterest: 6_000, dividends: 20_000 }, { tax: 928.25, due: 928.25 }],
    ['non-resident, property 40,000, interest 9,000, dividends 30,000, allowances', { nonResident: true, nationalAllowance: true, property: 40_000, untaxedInterest: 9_000, dividends: 30_000 }, { tax: 8_460, due: 8_460, account: 4_230 }],
    ['state pension 11,000, pension 26,000, winter fuel 200', { statePension: 11_000, pension: 26_000, pensionTax: 4_880, winterFuel: 200 }, { tax: 5_086, due: 206 }],
    ['state pension 11,000, pension 24,000, winter fuel 200', { statePension: 11_000, pension: 24_000, pensionTax: 4_480, winterFuel: 200 }, { tax: 4_486, due: 6 }],
    ['Scotland, state pension 11,000, pension 40,000, winter fuel 305', { scottish: true, statePension: 11_000, pension: 40_000, pensionTax: 8_000, winterFuel: 305 }, { tax: 9_738.8, due: 1_738.8 }],
    ['plan 1, pay 24,000, incapacity benefit 6,000', { pay: 24_000, payTax: 2_286, incapacity: 6_000, loan: 1 }, { tax: 3_486, due: 1_200, account: 600 }],
    ['plan 1, pay 24,000, other benefits 6,000', { pay: 24_000, payTax: 2_286, otherBenefits: 6_000, loan: 1 }, { tax: 3_486, loan: 354, due: 1_554, account: 600 }],
    ['plan 1, pay 24,000, every benefit', { pay: 24_000, payTax: 2_286, otherBenefits: 6_000, incapacity: 3_000, incapacityTax: 100, jobseekers: 2_500, loan: 1 }, { tax: 4_586, loan: 579, due: 2_779, account: 1_100 }],
    ['non-resident, property 24,000, benefits 15,000', { nonResident: true, nationalAllowance: true, property: 24_000, incapacity: 6_000, otherBenefits: 9_000 }, { tax: 4_800, due: 4_800, account: 2_400 }],
];

const YEAR_2024: readonly Case[] = [
    ['pay 60,000', { pay: 60_000, payTax: 11_432 }, { tax: 11_432 }],
    ['pay 48,000, interest 4,000', { pay: 48_000, payTax: 7_086, untaxedInterest: 4_000 }, { tax: 8_032, due: 946 }],
    ['pay 45,000, dividends 12,000', { pay: 45_000, payTax: 6_486, dividends: 12_000 }, { tax: 9_174.74, due: 2_688.74, account: 1_344.37 }],
    ['pay 10,000, interest 9,000, dividends 45,000', { pay: 10_000, untaxedInterest: 9_000, dividends: 45_000 }, { tax: 7_512.24, due: 7_512.24, account: 3_756.12 }],
    ['pay 70,000, child benefit 2,251', { pay: 70_000, payTax: 15_432, childBenefit: 2_251 }, { tax: 16_557, due: 1_125 }],
    ['Scotland, pay 25,000', { scottish: true, pay: 25_000, payTax: 2_400 }, { tax: 2_462.94, due: 62.94 }],
    ['Scotland, pay 60,000', { scottish: true, pay: 60_000, payTax: 13_000 }, { tax: 13_228.31, due: 228.31 }],
    ['Scotland, pay 160,000', { scottish: true, pay: 160_000, payTax: 62_000 }, { tax: 64_480.61, due: 2_480.61 }],
    ['blind, pay 30,000', { pay: 30_000, payTax: 2_860, blind: true }, { tax: 2_872, due: 12 }],
    ['plan 2, pay 40,000, interest 2,001', { pay: 40_000, payTax: 5_486, untaxedInterest: 2_001, loan: 2, loanDeducted: 1_037 }, { tax: 5_686.2, loan: 286, due: 486.2 }],
    ['Scotland, plan 4, trade 45,000', { scottish: true, trade: 45_000, loan: 4 }, { tax: 6_928.31, class4: 1_945.8, loan: 1_224, due: 10_098.11, account: 4_437.05 }],
    ['plan 1, trade 40,000, relief at source 3,000', { trade: 40_000, reliefAtSource: 3_000, loan: 1 }, { tax: 5_486, class4: 1_645.8, loan: 1_080, due: 8_211.8, account: 3_565.9 }],
    ['trade 30,000', { trade: 30_000 }, { tax: 3_486, class4: 1_045.8, due: 4_531.8, account: 2_265.9 }],
    ['trade 70,000', { trade: 70_000 }, { tax: 15_432, class4: 2_656.6, due: 18_088.6, account: 9_044.3 }],
    ['pay 45,000 and trade 20,000', { pay: 45_000, payTax: 6_486, trade: 20_000 }, { tax: 13_432, class4: 148.6, due: 7_094.6, account: 3_547.3 }],
    ['partner share 28,000, interest 1,200', { partnership: 28_000, untaxedInterest: 1_200 }, { tax: 3_126, class4: 925.8, due: 4_051.8, account: 2_025.9 }],
    ['discretionary trust 5,500, pay 20,000', { pay: 20_000, payTax: 1_486, trustDiscretionary: 5_500 }, { tax: 3_486, due: -2_500 }],
];

function yearOf(figures: Figures, params: UkParams): UkYear {
    const { pay = 0, property = 0, trade = 0, partnership = 0, taxedInterest = 0 } = figures;
    const trusts = grossTrustIncome({
        discretionary: figures.trustDiscretionary, nonSavings: (figures.trustNonSavings ?? 0) + (figures.estateNonSavings ?? 0),
        savings: (figures.trustSavings ?? 0) + (figures.estateSavings ?? 0), dividends: (figures.trustDividends ?? 0) + (figures.estateDividends ?? 0),
    }, params);
    const interest = grossUp(taxedInterest, params.incomeTax.basicRate.value);
    const unearned = (figures.jobseekers ?? 0) + (figures.other ?? 0) + trusts.nonSavings;
    const pensions = (figures.statePension ?? 0) + (figures.pension ?? 0);
    const benefits = (figures.incapacity ?? 0) + (figures.otherBenefits ?? 0);
    return {
        nonSavings: pay + pensions + benefits + unearned,
        pay,
        unearned,
        loanExempt: figures.incapacity,
        stateBenefits: (figures.statePension ?? 0) + (figures.jobseekers ?? 0) + benefits,
        savingsTaxPaid: interest.tax,
        propertyProfit: property,
        financeCosts: figures.financeCosts,
        tradeProfits: trade + partnership,
        tradeLosses: figures.tradeLoss,
        savings: (figures.untaxedInterest ?? 0) + interest.amount + trusts.savings,
        dividends: (figures.dividends ?? 0) + trusts.dividends,
        reliefAtSource: figures.reliefAtSource,
        giftAid: figures.giftAid,
        childBenefit: figures.childBenefit,
        winterFuel: figures.winterFuel,
        marriageAllowance: figures.gives ? 'give' : figures.receives ? 'receive' : 'none',
        scottish: figures.scottish,
        blindAllowance: (figures.blind ? params.incomeTax.blindPersonsAllowance.value : 0) + (figures.blindFromPartner ?? 0),
        residence: figures.nonResident ? { resident: false, allowances: figures.nationalAllowance ?? false } : undefined,
        class4Exempt: figures.exempt,
        class2Weeks: figures.class2 ? 53 : 0,
        studentLoan: figures.loan || figures.postgraduate ? {
            plan: figures.loan ? `plan${figures.loan}` as StudentLoanPlan : undefined, postgraduate: figures.postgraduate,
            deducted: figures.loanDeducted, postgraduateDeducted: figures.postgraduateDeducted,
        } : undefined,
        taxPaid: (figures.payTax ?? 0) + (figures.pensionTax ?? 0) + (figures.incapacityTax ?? 0) + (figures.cis ?? 0) + interest.tax + trusts.taxPaid,
    };
}

function billOf(figures: Figures, params: UkParams): Expected {
    const year = yearOf(figures, params);
    const gains = (figures.shares ?? 0) + (figures.residential ?? 0);
    const last = <T,>(items: readonly T[]): T => items[items.length - 1];
    const { tax: capitalGainsTax } = computeCgt({
        segments: [{ key: 'year', gains, basicRate: last(params.capitalGains.basicRate.value).rate, higherRate: last(params.capitalGains.higherRate.value).rate }],
        lossesInYear: 0, broughtForward: 0, annualExemptAmount: params.capitalGains.annualExemptAmount.value,
        remainingBasicBand: computeUkBill(year, params).income.remainingBasicBand,
    });
    const bill = computeUkBill({ ...year, capitalGainsTax }, params);
    const all = {
        tax: bill.incomeTax, class4: bill.class4, class2: bill.class2, loan: bill.studentLoan, postgraduate: bill.postgraduateLoan,
        gains: capitalGainsTax, due: bill.balance, account: bill.paymentsOnAccount,
    };
    return Object.fromEntries(Object.entries(all).filter(([, amount]) => amount !== 0));
}

describe.each([['2025-26', YEAR_2025], ['2024-25', YEAR_2024]] as const)("HMRC's own calculation, %s", (taxYear, cases) => {
    const params = getRegistryEntry('UK', taxYear)!.params as UkParams;
    it.each(cases)('%s', (_name, figures, expected) => {
        expect(billOf(figures, params)).toEqual(expected);
    });
});

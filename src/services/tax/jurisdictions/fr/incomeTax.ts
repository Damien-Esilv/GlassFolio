/**
 * The whole French income tax of a household (Epic E58 — TGLA-382), in the order of the official calculation sheet
 * (2041-FDC; brochure pratique, p. 369 to 382). It reads the boxes of the return by concept, so what it computes is
 * what the boxes say: comparing two ways of declaring is comparing two sets of boxes.
 *
 * Pure functions; every rate, cap and threshold comes from the registry. Amounts are rounded to the euro where the
 * sheet rounds them.
 */
import type { CalcStep } from '../../engine/report';
import type { FrParams } from '../../registry/schema';
import { BUSINESS_PEOPLE, businessIncome, farmIncome } from './businessIncome';
import type { FrShares } from './household';
import { overseasReduction } from './overseasInvestment';

export interface FrReturn {
    shares: FrShares;
    couple: boolean;
    /** Amounts of the boxes, by registry concept, before any deduction or allowance. `other_income` has no box: taxed in full */
    amounts: Readonly<Record<string, number>>;
    /** Box 2OP: securities gains, dividends and interest under the progressive scale */
    progressiveScale: boolean;
    /** Box 3CN: digital assets under the progressive scale, a choice of its own */
    cryptoProgressiveScale: boolean;
    /** Home on 31 December in an overseas department: the reduction of its zone */
    overseas?: 'standard' | 'remote' | null;
    /** Adult children (boxes 6EL and 6EM) who have a family the user is the only one to help: their limit is doubled */
    familiesHelped?: readonly boolean[];
    /** People over 65 or holding a disability card among the user and their partner */
    seniors?: number;
    /** The user, then their partner: past the age from which retirement savings are no longer deductible (2026) */
    retirementReliefEnded?: readonly [boolean, boolean];
}

/** One line of the calculation: `tax:prepare.tax.<key>`, with the steps behind it. */
export interface TaxResultLine {
    key: string;
    amount: number;
    steps: CalcStep[];
}

export interface FrTaxResult {
    /** What the progressive scale applies to */
    taxableIncome: number;
    /** Tax on the last euro of the scale */
    marginalRate: number;
    /** Income tax after reductions and credits; negative when credits are refunded */
    incomeTax: number;
    /** Social contributions the notice asks for: those not levied by the bank */
    socialContributions: number;
    highIncomeContribution: number;
    highIncomeMinimum: number;
    /** Revenu fiscal de référence */
    referenceIncome: number;
    /** Tax paid during the year on the receipts of a micro-business (versement libératoire): on top of the notice */
    paidOnReceipts: number;
    /** Reductions of investments overseas the tax could not take: for the next years */
    overseasCarried: number;
    /** Losses larger than the income of the year: deductible for the six following ones */
    deficitCarried: number;
    /** Everything due for the year, before what is already paid */
    total: number;
    alreadyPaid: Array<{ key: 'withheld' | 'instalments' | 'advanceFlatTax' | 'creditsAdvance'; amount: number }>;
    /** To pay when positive, refunded when negative */
    balance: number;
    lines: TaxResultLine[];
}

export const PEOPLE = ['', '_spouse', '_dependant_1', '_dependant_2'] as const;

/** Rounds to the euro, a half going up, as the sheet does; the tiny correction removes binary noise. */
const euro = (value: number): number => Math.round(value + 1e-7) + 0;

const flat = (base: number, rate: number, minimum: number, maximum: number): number =>
    (base <= 0 ? 0 : Math.min(Math.max(base * rate, Math.min(minimum, base)), maximum));

type Bracket = { from: number; to: number | null; rate: number };

/** Tax of a scale on an amount. */
export function scaleTax(amount: number, brackets: readonly Bracket[]): number {
    return brackets.reduce((sum, { from, to, rate }) => sum + Math.max(0, Math.min(amount, to ?? Number.POSITIVE_INFINITY) - from) * rate, 0);
}

function rateAt(amount: number, brackets: readonly Bracket[]): number {
    return brackets.reduce((rate, bracket) => (amount > bracket.from ? bracket.rate : rate), 0);
}

/** Income of each category after its own deduction or allowance. */
function netIncome(ret: FrReturn, params: FrParams) {
    const of = (concept: string): number => Math.max(0, ret.amounts[concept] ?? 0);
    const earned = params.earnedIncome;
    let salaries = 0;
    let deductions = 0;
    let exemptOvertime = 0;
    let pensionAllowance = 0;
    let pensions = 0;
    for (const who of PEOPLE) {
        const base = of(`salaries${who}`) + of(`unemployment_benefits${who}`);
        const actual = of(`actual_expenses${who}`);
        const tenPercent = (amount: number): number => flat(amount, earned.salaryDeductionRate.value, earned.salaryDeductionMinimum.value, earned.salaryDeductionMaximum.value);
        salaries += base;
        deductions += euro(actual > 0 ? Math.min(actual, base) : tenPercent(base));
        // Exempt, but part of the reference income, after its share of the same 10 %
        const overtime = of(`exempt_overtime${who}`);
        if (overtime > 0) exemptOvertime += overtime - (actual > 0 ? 0 : euro(tenPercent(base + overtime) * overtime / (base + overtime)));
        const received = of(`pensions${who}`) + of(`disability_pensions${who}`) + of(`support_received${who}`);
        pensions += received;
        pensionAllowance += flat(received, earned.pensionAllowanceRate.value, earned.pensionAllowanceMinimum.value, Number.POSITIVE_INFINITY);
    }
    pensionAllowance = euro(Math.min(pensionAllowance, earned.pensionAllowanceMaximum.value));
    const annuities = of('life_annuity_under_50') * params.lifeAnnuity.under50.value + of('life_annuity_from_50') * params.lifeAnnuity.from50.value
        + of('life_annuity_from_60') * params.lifeAnnuity.from60.value + of('life_annuity_from_70') * params.lifeAnnuity.from70.value;

    // Earlier losses come off rental income under either regime
    const property = Math.max(0, of('micro_property_income') * (1 - params.rentalIncome.microAllowance.value)
        + of('property_income') - of('earlier_property_deficits'));
    const letting = params.furnishedLetting;
    const furnished = BUSINESS_PEOPLE.reduce((sum, who) => sum
        + of(`furnished_long_term_receipts${who}`) * (1 - letting.longTermAllowance.value)
        + of(`furnished_tourist_classified_receipts${who}`) * (1 - letting.touristClassifiedAllowance.value)
        + of(`furnished_tourist_unclassified_receipts${who}`) * (1 - letting.touristUnclassifiedAllowance.value)
        + of(`furnished_real_profit${who}`), 0);

    const dividends = of('dividends_with_allowance');
    const interest = of('other_investment_income');
    const gains = of('securities_net_gain');
    const insurance = Math.max(0, of('life_insurance_income_over_8_years') - (ret.couple ? params.lifeInsurance.allowanceCouple : params.lifeInsurance.allowanceSingle).value);
    // Taxed withdrawal: the notice asks for its social contributions too
    const pea = of('pea_early_gain');
    const crypto = of('crypto_net_gain');
    const dividendAllowance = dividends * params.incomeTax.dividendAllowanceRate.value;
    const deductibleCsg = of('income_already_taxed_social_deductible_csg') * params.socialContributions.deductibleCsg.value;
    const scaled = (ret.progressiveScale ? dividends - dividendAllowance + interest + gains + pea - deductibleCsg : 0) + (ret.cryptoProgressiveScale ? crypto : 0);
    const flatTaxed = (ret.progressiveScale ? 0 : dividends + interest + gains + pea) + (ret.cryptoProgressiveScale ? 0 : crypto);

    const business = businessIncome(ret.amounts, params);
    const otherThanFarm = salaries - deductions + pensions - pensionAllowance + annuities + property + furnished + insurance + of('other_income') + scaled
        - of('property_deficit_on_total_income') + business.scaled;
    const total = euro(otherThanFarm + farmIncome(ret.amounts, otherThanFarm + flatTaxed, params) - of('earlier_global_deficits'));
    return {
        /** Losses can take it below zero: what is taxed apart is then reduced by the rest */
        total,
        business,
        deductions: deductions + pensionAllowance + business.allowances,
        property,
        furnished,
        dividends,
        interest,
        gains: gains + pea,
        crypto,
        annuities,
        insurance: of('life_insurance_income_over_8_years'),
        exemptOvertime,
        flatTaxed,
        // The reference income counts dividends in full, whichever way they are taxed
        dividendAllowance: ret.progressiveScale ? dividendAllowance : 0,
    };
}

/** Charges taken off the total income (CGI, art. 156, II). */
function charges(ret: FrReturn, params: FrParams): { total: number; retirement: number } {
    const of = (concept: string): number => Math.max(0, ret.amounts[concept] ?? 0);
    const capOf = (child: number): number => params.familySupport.adultChildCap.value * (ret.familiesHelped?.[child] ? 2 : 1);
    const support = Math.min(of('support_adult_child_1'), capOf(0)) + Math.min(of('support_adult_child_2'), capOf(1)) + of('support_other');
    // Without the notice's limit, the floor everyone has: never more than what is certain
    const limitOf = (who: string): number => ret.amounts[`retirement_savings_cap${who}`] ?? params.credits.retirementSavings.floor.value;
    const [ownEnded, partnerEnded] = ret.retirementReliefEnded ?? [false, false];
    const own = ownEnded ? 0 : of('retirement_savings');
    const partner = ret.couple && !partnerEnded ? of('retirement_savings_spouse') : 0;
    const retirement = ret.couple && of('retirement_savings_shared_cap') > 0
        ? Math.min(own + partner, limitOf('') + limitOf('_spouse'))
        : Math.min(own, limitOf('')) + Math.min(partner, limitOf('_spouse'));
    return { total: of('deductible_csg') + support + retirement, retirement };
}

/** The allowance of people over 65 or disabled, by income. */
function seniorAllowance(income: number, seniors: number, rules: FrParams['specialAllowances']): number {
    if (income <= rules.seniorIncomeLimit.value) return rules.senior.value * seniors;
    return income <= rules.seniorReducedIncomeLimit.value ? rules.seniorReduced.value * seniors : 0;
}

/** Tax of the scale once the benefit of the extra shares is capped (CGI, art. 197, I-2). */
function quotientTax(income: number, shares: FrShares, params: FrParams): { uncapped: number; tax: number; capped: boolean } {
    const brackets = params.incomeTax.brackets.value;
    const quotient = params.familyQuotient;
    const uncapped = scaleTax(income / shares.shares, brackets) * shares.shares;
    if (shares.shares <= shares.base) return { uncapped, tax: uncapped, capped: false };
    const withoutExtra = scaleTax(income / shares.base, brackets) * shares.base;
    // A quarter share halves the cap, which is then rounded to the euro
    const benefit = euro(shares.ordinaryHalves * quotient.halfShareCap.value
        + shares.loneParentHalves * quotient.singleParentCap.value / 2
        + (shares.formerLoneParent ? quotient.formerSingleParentCap.value : 0));
    const floor = withoutExtra - benefit;
    if (floor <= uncapped) return { uncapped, tax: uncapped, capped: false };
    const complement = euro(shares.disabilityHalves * quotient.disabilityComplement.value + (shares.widowed ? quotient.widowedComplement.value : 0));
    return { uncapped, tax: Math.max(uncapped, floor - complement), capped: true };
}

/** Reductions: never more than the tax (CGI, art. 200, 199 quater F and 199 octodecies). */
function reductions(ret: FrReturn, netTotal: number, params: FrParams): number {
    const of = (concept: string): number => Math.max(0, ret.amounts[concept] ?? 0);
    const { donations, schooling } = params.credits;
    const caps = donations.aidCap.value;
    // Box 7UD keeps the first cap of the year; box 7UQ has the raised one, what was given before it included
    const aid = Math.min(of('aid_donations'), caps[0].amount);
    const raised = Math.min(of('aid_donations_raised_cap'), Math.max(0, caps[caps.length - 1].amount - aid));
    const beyond = of('aid_donations') + of('aid_donations_raised_cap') - aid - raised;
    const general = Math.min(of('donations') + beyond, netTotal * donations.incomeShareCap.value);
    const levels = [['lower_secondary', schooling.lowerSecondary.value], ['upper_secondary', schooling.upperSecondary.value], ['higher_education', schooling.higherEducation.value]] as const;
    const school = levels.reduce((sum, [level, amount]) => sum + of(`${level}_children`) * amount + of(`${level}_shared_children`) * amount / 2, 0);
    // Over two calendar years, the cap is shared in proportion to what each one pays; the notice gives what is left
    const settlement = params.credits.divorceSettlement;
    const paid = of('divorce_settlement_paid');
    const planned = Math.max(paid, of('divorce_settlement_total'));
    const settled = euro(planned > settlement.cap.value ? settlement.cap.value * paid / planned : paid) + Math.min(of('divorce_settlement_carried'), settlement.cap.value);
    return euro((aid + raised) * donations.aidRate.value) + euro(general * donations.rate.value) + euro(school) + euro(settled * settlement.rate.value);
}

/** Refundable credits (CGI, art. 199 sexdecies, 200 quater B and 199 quater C): the first two count in the limit on all reductions. */
function credits(ret: FrReturn, params: FrParams): { capped: number; others: number } {
    const of = (concept: string): number => Math.max(0, ret.amounts[concept] ?? 0);
    const { homeServices, childcare, unionDues } = params.credits;
    const dependants = ['dependent_children', 'attached_adult_children', 'attached_family_members', 'disabled_dependants'].reduce((sum, concept) => sum + of(concept), 0) + of('shared_children') / 2;
    const homeCap = Math.min(homeServices.cap.value + homeServices.perDependant.value * dependants, homeServices.maximumCap.value);
    const home = Math.min(of('home_services'), homeCap) * homeServices.rate.value;
    const care = [1, 2, 3].reduce((sum, rank) => sum
        + Math.min(of(`childcare_child_${rank}`), childcare.capPerChild.value)
        + Math.min(of(`childcare_shared_child_${rank}`), childcare.capPerChild.value / 2), 0) * childcare.rate.value;
    // Actual costs already include the dues
    const dues = ['', '_spouse'].reduce((sum, who) => (of(`actual_expenses${who}`) > 0 ? sum
        : sum + Math.min(of(`union_dues${who}`), (of(`salaries${who}`) + of(`unemployment_benefits${who}`) + of(`pensions${who}`)) * unionDues.salaryShareCap.value) * unionDues.rate.value), 0);
    return { capped: euro(home) + euro(care), others: euro(dues) };
}

/**
 * The contribution on high incomes, and the minimum tax that tops it up (CGI, art. 223 sexies and 224). Receipts taxed
 * apart set the rate of the first without paying it; what they paid counts for the second.
 */
function highIncome(reference: number, incomeTax: number, business: { taxedApart: number; paidOnReceipts: number }, ret: FrReturn, params: FrParams): { contribution: number; minimum: number } {
    const rules = params.highIncome;
    const contribution = reference > 0 ? euro(scaleTax(reference, (ret.couple ? rules.couple : rules.single).value) * (reference - business.taxedApart) / reference) : 0;
    const floor = rules.minimumTax;
    if (!floor) return { contribution, minimum: 0 };
    const threshold = (ret.couple ? floor.coupleThreshold : floor.singleThreshold).value;
    if (reference <= threshold) return { contribution, minimum: 0 };
    const dependants = ['dependent_children', 'attached_adult_children', 'attached_family_members'].reduce((sum, concept) => sum + (ret.amounts[concept] ?? 0), 0);
    let target = reference * floor.rate.value;
    const smoothingLimit = (ret.couple ? floor.smoothingCoupleLimit : floor.smoothingSingleLimit).value;
    if (reference <= smoothingLimit) target = Math.min(target, (reference - threshold) * floor.smoothingRate.value);
    const paid = Math.max(0, incomeTax) + business.paidOnReceipts + contribution + dependants * floor.dependantIncrease.value + (ret.couple ? floor.coupleIncrease.value : 0);
    return { contribution, minimum: Math.max(0, euro(target - paid)) };
}

export function computeFrIncomeTax(ret: FrReturn, params: FrParams): FrTaxResult {
    const of = (concept: string): number => Math.max(0, ret.amounts[concept] ?? 0);
    const lines: TaxResultLine[] = [];
    const add = (key: string, amount: number, params_: Record<string, string | number> = {}): void => {
        lines.push({ key, amount, steps: [{ key: `prepare.${key}`, params: params_ }] });
    };

    const income = netIncome(ret, params);
    add('netIncome', Math.max(0, income.total), { deductions: euro(income.deductions) });
    const deducted = charges(ret, params);
    const taxableOf = (net: number): { afterCharges: number; allowances: number; taxable: number } => {
        const afterCharges = Math.max(0, net - deducted.total);
        const allowances = seniorAllowance(afterCharges, ret.seniors ?? 0, params.specialAllowances)
            + of('attached_family_members') * params.specialAllowances.attachedFamily.value;
        return { afterCharges, allowances, taxable: Math.max(0, euro(afterCharges - allowances)) };
    };
    const { afterCharges, allowances, taxable: taxableIncome } = taxableOf(income.total);
    add('taxableIncome', taxableIncome, { charges: euro(deducted.total), allowances });

    // Receipts already taxed count to find the rate, then only the rest pays it (CGI, art. 151-0 and 197 C)
    const { taxedApart } = income.business;
    const wholeIncome = taxedApart > 0 ? taxableOf(income.total + taxedApart).taxable : taxableIncome;
    const toPay = wholeIncome > 0 ? Math.min(1, taxableIncome / wholeIncome) : 0;
    const quotient = quotientTax(wholeIncome, ret.shares, params);
    // The tax on the whole is rounded before the part to pay is taken from it
    const scaleDue = toPay < 1 ? euro(quotient.tax) * toPay : quotient.tax;
    let tax = euro(scaleDue);
    const uncapped = euro(toPay < 1 ? euro(quotient.uncapped) * toPay : quotient.uncapped);
    const marginalRate = rateAt(wholeIncome / ret.shares.shares, params.incomeTax.brackets.value);
    add('grossTax', uncapped, { shares: ret.shares.shares, marginalRate });
    if (taxedApart > 0 && taxableIncome > 0) lines[lines.length - 1].steps.push({ key: 'prepare.effectiveRate', params: { whole: wholeIncome } });
    if (quotient.capped) add('quotientCap', tax - uncapped);

    if (ret.overseas && tax > 0) {
        const rules = params.overseasReduction;
        const [rate, cap] = ret.overseas === 'remote' ? [rules.remoteRate.value, rules.remoteCap.value] : [rules.rate.value, rules.cap.value];
        const cut = Math.min(euro(tax * rate), cap);
        tax -= cut;
        add('overseas', -cut, { rate, cap });
    }

    const discount = params.taxDiscount;
    const discountBase = (ret.couple ? discount.couple : discount.single).value;
    const cut = Math.min(tax, Math.max(0, euro(discountBase - tax * discount.rate.value)));
    if (cut > 0) {
        tax -= cut;
        add('discount', -cut);
    }

    const reduced = Math.min(tax, reductions(ret, afterCharges, params));
    if (reduced > 0) {
        tax -= reduced;
        add('reductions', -reduced);
    }
    const overseas = overseasReduction(ret.amounts, tax, taxableIncome, params);
    if (overseas.used > 0) {
        tax -= overseas.used;
        add('overseasInvestment', -overseas.used);
    }
    // What goes over the limit on all reductions and credits is added back (CGI, art. 200-0 A)
    const refundable = credits(ret, params);
    const caps = params.reductionCaps;
    const withinGeneral = Math.min(refundable.capped, caps.general.value);
    const over = euro(refundable.capped - withinGeneral + Math.max(0, withinGeneral + overseas.kept - caps.overseas.value));
    if (over > 0) {
        tax += over;
        add('reductionCap', over, { limit: overseas.kept > 0 ? caps.overseas.value : caps.general.value });
    }
    // Income taxed abroad whose treaty gives a credit equal to the French tax: the average rate, never the money back
    const treaty = Math.min(of('income_with_french_tax_credit'), Math.max(0, income.total));
    const relieved = treaty > 0 && taxableIncome > 0 ? Math.min(tax, euro(scaleDue * Math.min(1, treaty / taxableIncome))) : 0;
    if (relieved > 0) {
        tax -= relieved;
        add('treatyCredit', -relieved, { income: euro(treaty) });
    }
    const flatTax = euro(income.flatTaxed * params.pfu.incomeTax.value);
    if (flatTax > 0) {
        tax += flatTax;
        add('flatTax', flatTax, { rate: params.pfu.incomeTax.value, base: euro(income.flatTaxed) });
    }
    // The limit under which nothing is claimed looks at the tax before any credit
    const claimed = tax >= discount.collectionThreshold.value;
    const foreign = Math.min(tax, euro(of('foreign_tax_credit')));
    if (foreign > 0) {
        tax -= foreign;
        add('foreignTaxCredit', -foreign);
    }
    const given = refundable.capped + refundable.others + euro(of('overseas_business_credit'));
    if (given > 0) {
        tax -= given;
        add('credits', -given);
    }
    // What the bank already took settles the tax first: only the rest is let go
    const letGo = claimed ? 0 : Math.max(0, tax - euro(of('advance_flat_tax_paid')));
    if (letGo > 0) {
        tax -= letGo;
        add('notCollected', -letGo, { threshold: discount.collectionThreshold.value });
    }
    add('incomeTax', tax);

    const social = params.socialContributions;
    const toLevy = Math.max(0, income.dividends + income.interest + income.insurance - of('income_already_taxed_social_deductible_csg'));
    // Asked for by the notice, investment income follows the rate of gains, not the one the bank applied during the year
    const withoutUrssaf = BUSINESS_PEOPLE.reduce((sum, who) => sum + of(`self_employed_social_base${who}`), 0);
    const wealth = toLevy + income.annuities + income.gains + income.crypto + income.furnished + withoutUrssaf;
    // The credit of a treaty covers the social contributions of the rents too
    const property = Math.max(0, income.property - treaty);
    // The notice rounds each contribution on its own
    const dueContributions = euro(wealth * (social.csgCapitalGains.value + social.crds.value))
        + euro(property * (social.csgReducedCategories.value + social.crds.value))
        + euro((wealth + property) * social.solidarityLevy.value);
    if (dueContributions > 0) add('socialContributions', dueContributions);
    const smallContributions = dueContributions > 0 && dueContributions < discount.collectionThreshold.value;
    if (smallContributions) add('socialNotCollected', -dueContributions, { threshold: discount.collectionThreshold.value });
    const socialContributions = smallContributions ? 0 : dueContributions;

    const referenceIncome = euro(wholeIncome + income.flatTaxed + income.dividendAllowance + deducted.retirement + income.exemptOvertime);
    const high = highIncome(referenceIncome, tax, income.business, ret, params);
    if (high.contribution > 0) add('highIncomeContribution', high.contribution, { referenceIncome });
    if (high.minimum > 0) add('highIncomeMinimum', high.minimum, { rate: params.highIncome.minimumTax?.rate.value ?? 0 });

    const sumOf = (concept: string): number => euro(PEOPLE.reduce((sum, who) => sum + of(`${concept}${who}`), 0));
    const alreadyPaid = ([
        { key: 'withheld', amount: sumOf('withholding_tax') },
        { key: 'instalments', amount: sumOf('tax_instalments') },
        { key: 'advanceFlatTax', amount: euro(of('advance_flat_tax_paid')) },
        // Received in January: given back in the balance
        { key: 'creditsAdvance', amount: 0 - euro(of('credits_advance')) },
    ] satisfies FrTaxResult['alreadyPaid']).filter(({ amount }) => amount !== 0);
    const total = tax + socialContributions + high.contribution + high.minimum;
    return {
        taxableIncome,
        marginalRate,
        incomeTax: tax,
        socialContributions,
        highIncomeContribution: high.contribution,
        highIncomeMinimum: high.minimum,
        referenceIncome,
        paidOnReceipts: income.business.paidOnReceipts,
        overseasCarried: overseas.carried,
        deficitCarried: Math.max(0, -income.total),
        total,
        alreadyPaid,
        balance: total - alreadyPaid.reduce((sum, { amount }) => sum + amount, 0),
        lines,
    };
}

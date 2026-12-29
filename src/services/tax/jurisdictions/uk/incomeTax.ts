/**
 * The whole British bill of a year (Epic E58 — TGLA-382, completed by Epic E63): income tax on every income, Scottish
 * bands and non-residents included, the reliefs given as a reduction, the High Income Child Benefit Charge, National
 * Insurance of the self-employed, student loans, Capital Gains Tax, what is already paid and the payments on account of
 * the next year. Pure; every rate and threshold comes from the registry, and `officialCalculation.test.ts` compares
 * the result with HMRC's own calculation.
 */
import { round2, type CalcStep } from '../../engine/report';
import type { TaxResultLine } from '../../declaration/declaration';
import type { UkParams } from '../../registry/schema';
import { class2Contributions, class4Contributions } from './nationalInsurance';
import { studentLoanRepayments, type StudentLoan } from './studentLoan';
import { computeUkIncomeTax, penceDown, penceUp, type UkIncomeInput, type UkIncomeResult } from './taxBands';

export type MarriageAllowanceClaim = 'none' | 'give' | 'receive';

export interface UkYear {
    /** Pay, pensions, benefits and miscellaneous income, after their own allowances and expenses */
    nonSavings: number;
    /** Part of `nonSavings`: pay, after its expenses */
    pay?: number;
    /** Part of `nonSavings`: benefits, trusts and miscellaneous income, which a student loan counts apart */
    unearned?: number;
    /** Part of `nonSavings`: Incapacity Benefit and Employment and Support Allowance, which a student loan ignores */
    loanExempt?: number;
    /** Part of `nonSavings`: State Pension and benefits, which a non-resident may leave out */
    stateBenefits?: number;
    /** Taxable profit of the property business */
    propertyProfit?: number;
    /** Residential finance costs: a reduction at the basic rate, never an expense */
    financeCosts?: number;
    /** Profits of every trade and partnership, after the losses brought forward */
    tradeProfits?: number;
    /** Trading losses of the year set against the other income */
    tradeLosses?: number;
    savings: number;
    dividends: number;
    /** Pension payments with relief at source, the tax relief the provider adds included: what box 1 of the SA100 asks for */
    reliefAtSource?: number;
    /** Gift Aid donations, as paid */
    giftAid?: number;
    /** Child benefit received by the user or their partner over the year */
    childBenefit?: number;
    /** Winter Fuel Payment, or its Scottish equivalent, received by the user */
    winterFuel?: number;
    marriageAllowance?: MarriageAllowanceClaim;
    scottish?: boolean;
    /** Blind Person's Allowance, the part a partner could not use included */
    blindAllowance?: number;
    /** Absent: resident, with every allowance. `allowances`: a non-resident who may claim them; false too for the foreign income regime */
    residence?: { resident: boolean; allowances: boolean };
    /** Foreign income left out of the tax by the regime of new residents: benefits are still paid back on it */
    foreignRelieved?: number;
    /** Tax taken off the savings, part of `taxPaid` */
    savingsTaxPaid?: number;
    class4Exempt?: boolean;
    /** Weeks of Class 2 the user chooses to pay */
    class2Weeks?: number;
    studentLoan?: StudentLoan;
    capitalGainsTax?: number;
    /** Taken at source: pay, pensions, savings, trusts, construction industry */
    taxPaid?: number;
}

export interface UkBill {
    income: UkIncomeResult;
    lines: TaxResultLine[];
    incomeTax: number;
    class4: number;
    class2: number;
    studentLoan: number;
    postgraduateLoan: number;
    /** Part of the losses of the year that lowered the income */
    lossesUsed: number;
    total: number;
    balance: number;
    marginalRate: number;
    /** Each of the two payments on account of the next year */
    paymentsOnAccount: number;
    /** No tax above the basic rate: what the Marriage Allowance asks of both partners */
    marriageEligible: boolean;
}

export function computeUkBill(year: UkYear, params: UkParams): UkBill {
    const basicRate = params.incomeTax.basicRate.value;
    const property = Math.max(0, year.propertyProfit ?? 0);
    const profits = Math.max(0, year.tradeProfits ?? 0);
    const nonSavings = year.nonSavings + property + profits;
    // Finance Act 2004, s. 190: relief up to the earnings of the year, or up to a floor
    const pensions = Math.min(Math.max(0, year.reliefAtSource ?? 0), Math.max(params.pension.earningsFloor.value, (year.pay ?? year.nonSavings) + profits));
    const grossGifts = Math.ceil(round2(Math.max(0, year.giftAid ?? 0) / (1 - basicRate)));
    // ITA 2007, s. 24A: losses taken off the other income are capped
    const lossCap = Math.max(params.selfEmployment.lossReliefCap.value, params.selfEmployment.lossReliefShare.value * (nonSavings + year.savings + year.dividends - pensions));
    const losses = Math.min(Math.max(0, year.tradeLosses ?? 0), Math.floor(lossCap), Math.floor(nonSavings + year.savings + year.dividends));
    const resident = year.residence?.resident ?? true;
    const withoutAllowances = year.residence !== undefined && !year.residence.allowances;
    const transfer = params.marriageAllowance.transfer.value;
    const base: UkIncomeInput = {
        otherIncome: nonSavings, miscIncome: 0, savings: year.savings, dividends: year.dividends, bandExtension: pensions + grossGifts,
        scottish: resident && year.scottish, blindAllowance: year.blindAllowance, losses, withoutAllowances,
    };
    const own = computeUkIncomeTax(base, params);
    const marriageEligible = own.basicRateOnly && !withoutAllowances;
    const claim = marriageEligible ? year.marriageAllowance ?? 'none' : 'none';
    const income = claim === 'give' ? computeUkIncomeTax({ ...base, allowanceGiven: transfer }, params) : own;

    const lines: TaxResultLine[] = [];
    const add = (key: string, amount: number, stepParams: CalcStep['params'] = {}): void => {
        lines.push({ key, amount: round2(amount), steps: [{ key: `prepare.${key}`, params: stepParams }] });
    };
    // ITTOIA 2005, s. 274A: the lowest of the costs, the profit, and the income above the allowance other than savings and dividends
    const relievable = (otherIncome: number, allowances: number): number => Math.min(Math.max(0, year.financeCosts ?? 0), property, Math.max(0, otherIncome - losses - allowances));
    // ITTOIA 2005, s. 399: a non-resident's dividends count as taxed at the ordinary rate, never refunded
    const dividendCredit = resident ? 0 : penceDown(year.dividends * params.dividends.ordinaryRate.value);

    let tax = income.nonSavingsTax + income.savingsTax + income.dividendTax;
    const costs = relievable(nonSavings, income.allowances);
    const finance = Math.min(tax, penceUp(costs * basicRate));
    const received = claim === 'receive' ? Math.min(tax - finance, penceUp(transfer * basicRate)) : 0;
    tax -= finance + received;

    // ITA 2007, s. 811: a non-resident may leave out savings, dividends and benefits, with every allowance
    const chargeable = nonSavings - Math.max(0, year.stateBenefits ?? 0);
    const without = resident ? null : computeUkIncomeTax({ ...base, otherIncome: chargeable, savings: 0, dividends: 0, withoutAllowances: true }, params);
    const limited = without === null ? Number.POSITIVE_INFINITY
        : without.nonSavingsTax - Math.min(without.nonSavingsTax, penceUp(relievable(chargeable, 0) * basicRate)) + (year.savingsTaxPaid ?? 0) + dividendCredit;
    if (without !== null && limited < tax) {
        add('ukNonResident', limited - dividendCredit, { income: round2(without.taxableIncome) });
        tax = limited - dividendCredit;
    } else {
        add('ukTaxable', income.taxableIncome, { allowance: income.allowances });
        if (income.nonSavingsTax > 0) add(base.scottish ? 'ukScottish' : 'ukNonSavings', income.nonSavingsTax);
        if (income.savingsTax > 0) add('ukSavings', income.savingsTax, { allowance: income.personalSavingsAllowance });
        if (income.dividendTax > 0) add('ukDividends', income.dividendTax, { allowance: params.dividends.allowance.value });
        if (finance > 0) add('ukFinanceCosts', -finance, { costs: round2(costs), rate: basicRate });
        if (received > 0) add('ukMarriageAllowance', -received, { transfer, rate: basicRate });
        const credited = Math.min(tax, dividendCredit);
        if (credited > 0) add('ukDividendCredit', -credited, { rate: params.dividends.ordinaryRate.value });
        tax -= credited;
    }

    // ITA 2007, s. 424: the charity claims the basic rate back, so at least that much tax has to be paid
    const gains = Math.max(0, year.capitalGainsTax ?? 0);
    const giftCharge = Math.max(0, Math.floor(round2(grossGifts * basicRate)) - tax - gains);
    if (giftCharge > 0) {
        tax += giftCharge;
        add('ukGiftAidCharge', giftCharge, { gifts: grossGifts });
    }
    const adjusted = income.adjustedNetIncome + Math.max(0, year.foreignRelieved ?? 0);
    const rules = params.childBenefitCharge;
    const benefit = Math.max(0, year.childBenefit ?? 0);
    const steps = Math.floor(Math.max(0, adjusted - rules.threshold.value) / rules.stepAmount.value);
    const charge = Math.floor(benefit * Math.min(1, steps * rules.stepRate.value) + 1e-9);
    if (charge > 0) {
        tax += charge;
        add('ukChildBenefitCharge', charge, { income: adjusted, threshold: rules.threshold.value });
    }
    const heating = Math.floor(Math.max(0, year.winterFuel ?? 0));
    const heatingLimit = params.winterFuelCharge?.threshold.value;
    if (heating > 0 && heatingLimit !== undefined && adjusted > heatingLimit) {
        tax += heating;
        add('ukWinterFuelCharge', heating, { income: adjusted, threshold: heatingLimit });
    }
    const incomeTax = round2(tax);
    add('incomeTax', incomeTax);

    const class4 = round2(class4Contributions({ profits, pay: year.pay, exempt: year.class4Exempt }, params));
    const limits = params.nationalInsurance;
    if (class4 > 0) add('ukClass4', class4, { profits: round2(profits), from: limits.lowerProfitsLimit.value, to: limits.upperProfitsLimit.value });
    const class2 = class2Contributions(profits, year.class2Weeks ?? 0, params);
    if (class2 > 0) add('ukClass2', class2, { weeks: year.class2Weeks ?? 0, weekly: limits.class2Weekly.value });
    const unearned = Math.max(0, year.unearned ?? 0);
    const { studentLoan, postgraduateLoan } = studentLoanRepayments(year.studentLoan, {
        earned: year.nonSavings - unearned - Math.max(0, year.loanExempt ?? 0) + profits, unearned: unearned + property + year.savings + year.dividends, deductions: losses + pensions,
    }, params);
    if (studentLoan > 0) add('ukStudentLoan', studentLoan, { threshold: params.studentLoan[year.studentLoan?.plan ?? 'plan1']?.value ?? 0, rate: params.studentLoan.rate.value });
    if (postgraduateLoan > 0) add('ukPostgraduateLoan', postgraduateLoan, { threshold: params.studentLoan.postgraduate.value, rate: params.studentLoan.postgraduateRate.value });
    if (gains > 0) add('ukCapitalGains', gains);

    const paid = round2(Math.max(0, year.taxPaid ?? 0));
    // Class 2, student loans and Capital Gains Tax never count for the payments on account
    const counted = round2(incomeTax + class4);
    const due = round2(counted - paid);
    const small = due < params.selfAssessment.paymentOnAccountFrom.value;
    // The tax a non-resident's dividends are treated as having borne counts as taken at source
    const mostAtSource = counted > 0 && due < (counted + dividendCredit) * (1 - params.selfAssessment.taxedAtSourceShare.value);
    const total = round2(counted + class2 + studentLoan + postgraduateLoan + gains);
    return {
        income,
        lines,
        incomeTax,
        class4,
        class2,
        studentLoan,
        postgraduateLoan,
        lossesUsed: losses,
        total,
        balance: round2(total - paid),
        marginalRate: income.marginalRate,
        paymentsOnAccount: small || mostAtSource ? 0 : penceDown(due / 2),
        marriageEligible,
    };
}

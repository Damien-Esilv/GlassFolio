/**
 * The whole British bill of a year (Epic E58 — TGLA-382), for England, Wales and Northern Ireland: income tax on every
 * income, the reliefs given as a reduction, the High Income Child Benefit Charge, Capital Gains Tax, what is already
 * paid and the payments on account of the next year. Pure; every rate and threshold comes from the registry.
 */
import { round2, type CalcStep } from '../../engine/report';
import type { TaxResultLine } from '../../declaration/declaration';
import type { UkParams } from '../../registry/schema';
import { computeUkIncomeTax, type UkIncomeResult } from './taxBands';

export type MarriageAllowanceClaim = 'none' | 'give' | 'receive';

export interface UkYear {
    /** Pay, pensions, benefits and miscellaneous income, after their own allowances and expenses */
    nonSavings: number;
    /** Taxable profit of the property business */
    propertyProfit?: number;
    /** Residential finance costs: a reduction at the basic rate, never an expense */
    financeCosts?: number;
    savings: number;
    dividends: number;
    /** Pension payments with relief at source, the tax relief the provider adds included: what box 1 of the SA100 asks for */
    reliefAtSource?: number;
    /** Gift Aid donations, as paid */
    giftAid?: number;
    /** Child benefit received by the user or their partner over the year */
    childBenefit?: number;
    marriageAllowance?: MarriageAllowanceClaim;
    capitalGainsTax?: number;
    /** Taken at source: pay, pensions, savings */
    taxPaid?: number;
}

export interface UkBill {
    income: UkIncomeResult;
    lines: TaxResultLine[];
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
    const extension = Math.max(0, year.reliefAtSource ?? 0) + Math.max(0, year.giftAid ?? 0) / (1 - basicRate);
    const transfer = params.marriageAllowance.transfer.value;
    const base = { otherIncome: year.nonSavings + property, miscIncome: 0, savings: year.savings, dividends: year.dividends, bandExtension: extension };
    const own = computeUkIncomeTax(base, params);
    const marriageEligible = own.band === 'basic';
    const claim = marriageEligible ? year.marriageAllowance ?? 'none' : 'none';
    const income = claim === 'give' ? computeUkIncomeTax({ ...base, allowanceGiven: transfer }, params) : own;

    const lines: TaxResultLine[] = [];
    const add = (key: string, amount: number, stepParams: CalcStep['params'] = {}): void => {
        lines.push({ key, amount: round2(amount), steps: [{ key: `prepare.${key}`, params: stepParams }] });
    };
    add('ukTaxable', income.taxableIncome, { allowance: income.personalAllowance });
    if (income.nonSavingsTax > 0) add('ukNonSavings', income.nonSavingsTax);
    if (income.savingsTax > 0) add('ukSavings', income.savingsTax, { allowance: income.personalSavingsAllowance });
    if (income.dividendTax > 0) add('ukDividends', income.dividendTax, { allowance: params.dividends.allowance.value });
    let tax = income.nonSavingsTax + income.savingsTax + income.dividendTax;

    // ITTOIA 2005, s. 274A: the lowest of the costs, the profit, and the income above the allowance other than savings and dividends
    const relievable = Math.min(Math.max(0, year.financeCosts ?? 0), property, Math.max(0, base.otherIncome - income.personalAllowance));
    const finance = Math.min(tax, relievable * basicRate);
    if (finance > 0) {
        tax -= finance;
        add('ukFinanceCosts', -finance, { costs: round2(relievable), rate: basicRate });
    }
    const received = claim === 'receive' ? Math.min(tax, transfer * basicRate) : 0;
    if (received > 0) {
        tax -= received;
        add('ukMarriageAllowance', -received, { transfer, rate: basicRate });
    }

    const rules = params.childBenefitCharge;
    const benefit = Math.max(0, year.childBenefit ?? 0);
    const steps = Math.floor(Math.max(0, income.adjustedNetIncome - rules.threshold.value) / rules.stepAmount.value);
    const charge = Math.floor(benefit * Math.min(1, steps * rules.stepRate.value) + 1e-9);
    if (charge > 0) {
        tax += charge;
        add('ukChildBenefitCharge', charge, { income: income.adjustedNetIncome, threshold: rules.threshold.value });
    }
    const incomeTax = round2(tax);
    add('incomeTax', incomeTax);
    const gains = Math.max(0, year.capitalGainsTax ?? 0);
    if (gains > 0) add('ukCapitalGains', gains);

    const paid = round2(Math.max(0, year.taxPaid ?? 0));
    const due = round2(incomeTax - paid);
    // Capital Gains Tax never counts for the payments on account
    const small = due < params.selfAssessment.paymentOnAccountFrom.value;
    const mostAtSource = incomeTax > 0 && paid / incomeTax > params.selfAssessment.taxedAtSourceShare.value;
    const rates = { basic: basicRate, higher: params.incomeTax.higherRate.value, additional: params.incomeTax.additionalRate.value };
    const total = round2(incomeTax + gains);
    return {
        income,
        lines,
        total,
        balance: round2(total - paid),
        marginalRate: income.taxableIncome > 0 ? rates[income.band] : 0,
        paymentsOnAccount: small || mostAtSource ? 0 : round2(due / 2),
        marriageEligible,
    };
}

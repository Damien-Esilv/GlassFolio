/**
 * Income from trusts and estates (Epic E63 — TGLA-420): it is received after tax, taxed on its amount before tax, and
 * the tax already paid by the trustees counts as paid (ITA 2007, ss. 493–494; ITTOIA 2005, Part 5). Pure.
 */
import type { UkParams } from '../../registry/schema';
import { penceUp } from './taxBands';

/** Amounts received, as the certificate R185 gives them */
export interface TrustIncome {
    /** Paid at the choice of the trustees: taxed beforehand at the additional rate */
    discretionary?: number;
    nonSavings?: number;
    savings?: number;
    dividends?: number;
}

/** An amount received after tax: what it was before, and the tax it bore. */
export function grossUp(net: number, rate: number): { amount: number; tax: number } {
    const before = Math.max(0, net) / (1 - rate);
    return { amount: Math.floor(Math.round(before * 1e4) / 1e4), tax: penceUp(before * rate) };
}

export function grossTrustIncome(net: TrustIncome, params: UkParams): { nonSavings: number; savings: number; dividends: number; taxPaid: number } {
    const { basicRate, additionalRate } = params.incomeTax;
    const discretionary = grossUp(net.discretionary ?? 0, additionalRate.value);
    const nonSavings = grossUp(net.nonSavings ?? 0, basicRate.value);
    const savings = grossUp(net.savings ?? 0, basicRate.value);
    const dividends = grossUp(net.dividends ?? 0, params.dividends.ordinaryRate.value);
    return {
        nonSavings: discretionary.amount + nonSavings.amount,
        savings: savings.amount,
        dividends: dividends.amount,
        taxPaid: discretionary.tax + nonSavings.tax + savings.tax + dividends.tax,
    };
}

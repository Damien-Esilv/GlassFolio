/**
 * Letting property in the United Kingdom (Epic E55 — TGLA-364): actual expenses or the allowance, whichever costs least.
 *
 * - A let property: profit = rents − allowable expenses − replacement of domestic items (like-for-like furniture,
 *   appliances and furnishings; never the first furnishing). Loan interest is not deducted: it gives a tax reduction
 *   at the basic rate (ITTOIA 2005, s 272A), limited to the profit and to the income above the personal allowance.
 *   Or the property allowance instead of every expense, finance costs included.
 * - A furnished room in the home (rent-a-room): receipts up to the limit are tax-free; above it, either the actual
 *   profit or the receipts less the limit.
 * Income tax is the marginal effect on the profile's other income. Rates and limits come from the registry.
 */
import { round2, type CalcStep } from '../../engine/report';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import { computeUkIncomeTax } from './taxBands';

export interface ReplacementItem {
    label: string;
    /** Cost of the like-for-like replacement, less what the old item sold for */
    cost: number;
    hasReceipt: boolean;
}

export interface UkRentalInput {
    kind: 'let' | 'lodger';
    rents: number;
    /** Allowable running costs: agent, insurance, repairs, ground rent, service charges, utilities paid by the landlord */
    expenses: number;
    /** Mortgage interest and other finance costs of a let property */
    financeCosts: number;
    replacements?: readonly ReplacementItem[];
    /** The profile's other taxable income */
    otherIncome: number;
    /** Taxed with the Scottish bands */
    scottish?: boolean;
    /** Property losses of earlier years, set only against this property business */
    lossesBroughtForward?: number;
}

export interface UkRentalOutcome {
    method: 'actual' | 'allowance';
    profit: number;
    financeCostCredit: number;
    /** Finance costs not yet relieved, carried forward */
    financeCostsCarried: number;
    lossCarried: number;
    tax: number;
    steps: CalcStep[];
}

export interface UkRentalComparison {
    taxYear: string;
    actual: UkRentalOutcome;
    allowance: UkRentalOutcome;
    best: 'actual' | 'allowance';
    saving: number;
    itemsWithoutReceipt: number;
}

export function compareUkRental(input: UkRentalInput, taxYear: string): UkRentalComparison {
    const resolved = resolveRegistryEntry('UK', taxYear);
    if (!resolved || resolved.entry.countryCode !== 'UK') throw new Error(`No UK rules for ${taxYear}`);
    const params = resolved.entry.params;
    const basicRate = params.incomeTax.basicRate.value;
    const rents = Math.max(0, input.rents);
    const other = Math.max(0, input.otherIncome);
    const marginal = (profit: number): number => profit > 0
        ? computeUkIncomeTax({ otherIncome: other, miscIncome: profit, savings: 0, dividends: 0, scottish: input.scottish }, params).miscTax
        : 0;

    const replacements = (input.replacements ?? []).filter(item => item.hasReceipt && item.cost > 0);
    const replacementTotal = input.kind === 'let' ? replacements.reduce((sum, item) => sum + item.cost, 0) : 0;
    const finance = input.kind === 'let' ? Math.max(0, input.financeCosts) : 0;
    const before = rents - Math.max(0, input.expenses) - replacementTotal;
    const broughtForward = Math.max(0, input.lossesBroughtForward ?? 0);
    const lossUsed = before > 0 ? Math.min(broughtForward, before) : 0;
    const profit = Math.max(0, before - lossUsed);
    const lossCarried = broughtForward - lossUsed + Math.max(0, -before);
    const personalAllowance = params.incomeTax.personalAllowance.value;
    const relievable = Math.min(finance, profit, Math.max(0, other + profit - personalAllowance));
    const credit = relievable * basicRate;
    const actualTax = Math.max(0, marginal(profit) - credit);
    const actualSteps: CalcStep[] = [
        { key: 'ukRentalActual', params: { rents: round2(rents), expenses: round2(Math.max(0, input.expenses)), replacements: round2(replacementTotal), profit: round2(profit) } },
    ];
    if (lossUsed > 0) actualSteps.push({ key: 'ukRentalLossUsed', params: { used: round2(lossUsed) } });
    if (finance > 0) actualSteps.push({ key: 'ukRentalFinanceCredit', params: { finance: round2(finance), relieved: round2(relievable), rate: basicRate, credit: round2(credit) } });
    const actual: UkRentalOutcome = {
        method: 'actual', profit: round2(profit), financeCostCredit: round2(credit), financeCostsCarried: round2(finance - relievable),
        lossCarried: round2(lossCarried), tax: round2(actualTax), steps: actualSteps,
    };

    const limit = input.kind === 'lodger' ? params.property.rentARoomRelief.value : params.property.propertyAllowance.value;
    const allowanceProfit = Math.max(0, rents - limit);
    const allowanceTax = marginal(allowanceProfit);
    const allowance: UkRentalOutcome = {
        method: 'allowance', profit: round2(allowanceProfit), financeCostCredit: 0, financeCostsCarried: round2(finance), lossCarried: round2(broughtForward),
        tax: round2(allowanceTax),
        steps: [{ key: input.kind === 'lodger' ? 'ukRentARoom' : 'ukPropertyAllowance', params: { rents: round2(rents), limit, profit: round2(allowanceProfit) } }],
    };

    const best = allowance.tax < actual.tax ? 'allowance' : 'actual';
    return {
        taxYear,
        actual,
        allowance,
        best,
        saving: round2(Math.abs(actual.tax - allowance.tax)),
        itemsWithoutReceipt: (input.replacements ?? []).filter(item => !item.hasReceipt).length,
    };
}

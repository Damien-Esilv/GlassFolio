/**
 * Self-employed income of a French household, from the boxes of the 2042-C-PRO (Epic E63 — TGLA-414, TGLA-416):
 * micro-businesses, those taxed on their receipts, businesses and farms with accounts. Checked to the euro against the
 * official simulator. Pure functions; every rate and limit comes from the registry.
 */
import type { FrParams } from '../../registry/schema';

/** Columns of the 2042-C-PRO: the user, their partner, then their dependants together */
export const BUSINESS_PEOPLE = ['', '_spouse', '_dependant_1'] as const;

export type ReceiptNature = 'sales' | 'services' | 'liberal';
export const RECEIPT_NATURES: readonly ReceiptNature[] = ['sales', 'services', 'liberal'];

/** Rounds to the euro, a half going up; the tiny correction removes binary noise. */
const euro = (value: number): number => Math.round(value + 1e-7) + 0;

/** What is left of receipts after a flat allowance, which has a minimum. */
const afterAllowance = (receipts: number, rate: number, minimum: number): number => receipts - Math.min(receipts, Math.max(minimum, euro(receipts * rate)));

export const allowanceOf = (nature: ReceiptNature, { salesAllowance, servicesAllowance, liberalAllowance }: FrParams['microBusiness']): number =>
    ({ sales: salesAllowance, services: servicesAllowance, liberal: liberalAllowance })[nature].value;

export const flatTaxRateOf = (nature: ReceiptNature, { flatTaxSales, flatTaxServices, flatTaxLiberal }: FrParams['microBusiness']): number =>
    ({ sales: flatTaxSales, services: flatTaxServices, liberal: flatTaxLiberal })[nature].value;

/** Profit of a micro-business: each nature of receipts has its own allowance, and its own minimum. */
export const microProfit = (nature: ReceiptNature, receipts: number, rules: FrParams['microBusiness']): number =>
    afterAllowance(receipts, allowanceOf(nature, rules), rules.minimumAllowance.value);

/** Tax paid on receipts through the year instead of the scale (versement libératoire). */
export const flatTaxOn = (nature: ReceiptNature, receipts: number, rules: FrParams['microBusiness']): number => euro(receipts * flatTaxRateOf(nature, rules));

export const microFarmProfit = (receipts: number, params: FrParams): number =>
    afterAllowance(receipts, params.farm.microAllowance.value, params.microBusiness.minimumAllowance.value);

export interface FrBusinessIncome {
    /** Under the scale, losses taken off: negative when the usual business loses more than it earns */
    scaled: number;
    /** Profit of receipts already taxed: only sets the rate of the rest, and the reference income */
    taxedApart: number;
    /** What was paid on those receipts during the year */
    paidOnReceipts: number;
    /** Flat allowances taken off receipts */
    allowances: number;
}

export function businessIncome(amounts: Readonly<Record<string, number>>, params: FrParams): FrBusinessIncome {
    const of = (concept: string): number => Math.max(0, amounts[concept] ?? 0);
    const rules = params.microBusiness;
    let usual = 0;
    let taxedApart = 0;
    let paidOnReceipts = 0;
    let allowances = 0;
    // A loss outside the usual job only comes off profits of the same kind, whoever of the household they are from
    const occasional = { trade: -of('earlier_occasional_trade_losses'), liberal: -of('earlier_occasional_liberal_losses') };
    for (const who of BUSINESS_PEOPLE) {
        for (const nature of RECEIPT_NATURES) {
            const aside = of(`occasional_${nature}_receipts${who}`);
            const receipts = of(`micro_${nature}_receipts${who}`) + aside;
            const apart = of(`flat_tax_${nature}_receipts${who}`);
            // One allowance for the nature: the receipts taxed apart only add what they bring above the others
            const profit = microProfit(nature, receipts, rules);
            const together = microProfit(nature, receipts + apart, rules);
            const fromAside = receipts > 0 ? profit * aside / receipts : 0;
            usual += profit - fromAside;
            occasional[nature === 'liberal' ? 'liberal' : 'trade'] += fromAside;
            taxedApart += together - profit;
            paidOnReceipts += flatTaxOn(nature, apart, rules);
            allowances += receipts - profit;
        }
        usual += of(`trade_profit${who}`) - of(`trade_loss${who}`) + of(`liberal_profit${who}`) - of(`liberal_loss${who}`);
        occasional.trade += of(`occasional_trade_profit${who}`) - of(`occasional_trade_loss${who}`);
        occasional.liberal += of(`occasional_liberal_profit${who}`) - of(`occasional_liberal_loss${who}`);
    }
    return { scaled: usual + Math.max(0, occasional.trade) + Math.max(0, occasional.liberal), taxedApart, paidOnReceipts, allowances };
}

/**
 * Farm income of the household. A loss comes off other income only up to a limit of it (CGI, art. 156, I-1°): `other`
 * is the net income of every other kind, investments at the flat rate included.
 */
export function farmIncome(amounts: Readonly<Record<string, number>>, other: number, params: FrParams): number {
    const of = (concept: string): number => Math.max(0, amounts[concept] ?? 0);
    // The box takes the receipts of the year, the tax is on the average of three
    const result = BUSINESS_PEOPLE.reduce((sum, who) => sum + microFarmProfit(amounts[`farm_micro_average${who}`] ?? of(`farm_micro_receipts${who}`), params)
        + of(`farm_timber${who}`) + of(`farm_profit${who}`) - of(`farm_loss${who}`), 0);
    if (result >= 0) return Math.max(0, result - of('earlier_farm_losses'));
    return other <= params.farm.lossIncomeLimit.value ? result : 0;
}

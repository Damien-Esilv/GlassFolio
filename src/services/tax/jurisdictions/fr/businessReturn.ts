/**
 * Businesses of the year in the boxes of the 2042-C-PRO (Epic E63 — TGLA-414, TGLA-416): the receipts of a
 * micro-business, the result of one with accounts, a farm. Says too when the micro regime ends, and what a business with
 * accounts would declare under it. Pure; limits from the registry.
 */
import { jointPartnerOf, SELF_ID } from '../../household/household';
import { hasFlag, type BusinessYear } from '../../business/businessYear';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams } from '../../registry/schema';
import { sumOf } from '../../yearAmounts';
import { ACCOUNT_COSTS } from './businessCosts';
import { businessIncome, farmIncome, microProfit, RECEIPT_NATURES } from './businessIncome';

const DAY_MS = 24 * 3600 * 1000;
const cents = (value: number): number => Math.round(value * 100) / 100;

/** Boxes of a result, by kind of accounts, and where the losses of earlier years go */
const RESULTS = {
    commercial: { usual: 'trade', aside: 'occasional_trade', earlier: 'earlier_occasional_trade_losses' },
    liberal: { usual: 'liberal', aside: 'occasional_liberal', earlier: 'earlier_occasional_liberal_losses' },
} as const;

export const holderOf = ({ holderId }: BusinessYear): string => holderId ?? SELF_ID;
export const hasAccounts = ({ kind }: BusinessYear): boolean => kind === 'commercial' || kind === 'liberal' || kind === 'farm';

const accountResult = ({ amounts }: BusinessYear): number => sumOf(amounts, ['sales', 'services', 'turnover', 'otherIncome']) - sumOf(amounts, ACCOUNT_COSTS);

/** Receipts of the year averaged with the two before; a farm that has just begun only has this one. */
function averageReceipts({ amounts, startDate }: BusinessYear): number {
    const years = [amounts.receipts ?? 0, ...(startDate ? [] : [amounts.receiptsLastYear, amounts.receiptsTwoYearsAgo])].filter(amount => amount !== undefined);
    return years.reduce((sum, amount) => sum + amount, 0) / years.length;
}

/** `columnOf`: the suffix of the column a person's income goes in. */
export function frBusinessAmounts(businesses: readonly BusinessYear[], params: FrParams, columnOf: (memberId: string) => string): Record<string, number> {
    const amounts: Record<string, number> = {};
    /** Results of a person, signed: several of one kind make a single profit or loss */
    const results = new Map<string, { concept: string; column: string; amount: number }>();
    for (const business of businesses) {
        const partner = jointPartnerOf(business.holderId);
        const holders = partner === null ? [holderOf(business)] : [SELF_ID, partner];
        for (const column of holders.map(columnOf)) {
            const add = (concept: string, amount: number): void => {
                if (amount > 0) amounts[concept] = cents((amounts[concept] ?? 0) + amount / holders.length);
            };
            const own = business.amounts;
            const aside = hasFlag(business, 'occasional');
            const social = (profit: number): void => { if (hasFlag(business, 'noContributions')) add(`self_employed_social_base${column}`, profit); };
            if (business.kind === 'micro') {
                const box = hasFlag(business, 'flatTax') ? 'flat_tax' : aside ? 'occasional' : 'micro';
                for (const nature of RECEIPT_NATURES) add(`${box}_${nature}_receipts${column}`, own[nature] ?? 0);
                social(RECEIPT_NATURES.reduce((sum, nature) => sum + microProfit(nature, own[nature] ?? 0, params.microBusiness), 0));
            } else if (business.kind === 'microFarm') {
                add(`farm_micro_receipts${column}`, own.receipts ?? 0);
                add(`farm_micro_average${column}`, averageReceipts(business));
                add(`farm_timber${column}`, own.timber ?? 0);
            } else {
                const boxes = business.kind === 'farm' ? { concept: 'farm', earlier: 'earlier_farm_losses' }
                    : { concept: RESULTS[business.kind as keyof typeof RESULTS][aside ? 'aside' : 'usual'], earlier: aside ? RESULTS[business.kind as keyof typeof RESULTS].earlier : 'earlier_global_deficits' };
                const key = `${boxes.concept}${column}`;
                const result = accountResult(business);
                const before = results.get(key)?.amount ?? 0;
                results.set(key, { concept: boxes.concept, column, amount: before + result / holders.length });
                add(boxes.earlier, own.earlierLosses ?? 0);
                social(result);
            }
        }
    }
    for (const { concept, column, amount } of results.values()) {
        if (cents(amount) !== 0) amounts[`${concept}_${amount > 0 ? 'profit' : 'loss'}${column}`] = cents(Math.abs(amount));
    }
    return amounts;
}

/** What the businesses add to the taxable income, receipts taxed apart included: they set the rate of the rest. */
export function frBusinessProfit(businesses: readonly BusinessYear[], taxYear: string): number {
    const entry = resolveRegistryEntry('FR', taxYear)?.entry;
    if (!entry || entry.countryCode !== 'FR') return 0;
    const amounts = frBusinessAmounts(businesses, entry.params, () => '');
    const { scaled, taxedApart } = businessIncome(amounts, entry.params);
    return cents(scaled + taxedApart + farmIncome(amounts, scaled, entry.params));
}

export interface MicroLimitIssue {
    /** `tax:prepare.checks.<key>` */
    key: 'microOver' | 'microOverTwice' | 'microLost' | 'microFarmOver';
    memberId: string;
    params: Record<string, number | string>;
}

/** Receipts of a year above a limit of the micro regime (CGI, art. 50-0 and 102 ter), a first year counted in proportion to its days. */
function overLimit(businesses: readonly BusinessYear[], taxYear: string): { amount: number; limit: number } | null {
    const entry = resolveRegistryEntry('FR', taxYear)?.entry;
    if (!entry || entry.countryCode !== 'FR') return null;
    const { salesThreshold: { value: salesLimit }, servicesThreshold: { value: servicesLimit } } = entry.params.microBusiness;
    const total = { sales: 0, services: 0, liberal: 0 };
    for (const { amounts, startDate, endDate } of businesses) {
        const start = Date.parse(startDate ?? `${taxYear}-01-01`);
        const end = Date.parse(endDate ?? `${taxYear}-12-31`);
        const days = (Date.parse(`${taxYear}-12-31`) - Date.parse(`${taxYear}-01-01`)) / DAY_MS + 1;
        for (const nature of RECEIPT_NATURES) total[nature] += (amounts[nature] ?? 0) * days / ((end - start) / DAY_MS + 1);
    }
    const over = ([[total.services, servicesLimit], [total.liberal, servicesLimit], [total.sales + total.services, salesLimit]] as const).find(([receipts, limit]) => receipts > limit);
    return over ? { amount: Math.round(over[0]), limit: over[1] } : null;
}

/** Micro-businesses of the year whose receipts say the regime is ending, or has ended. `earlier`: the two years before. */
export function frMicroLimits(businesses: readonly BusinessYear[], earlier: readonly BusinessYear[]): MicroLimitIssue[] {
    const micro = businesses.filter(({ kind }) => kind === 'micro');
    const limits = [...new Set(micro.map(holderOf))].flatMap((memberId): MicroLimitIssue[] => {
        const year = Number(micro[0].taxYear);
        const overIn = (records: readonly BusinessYear[], when: number): ReturnType<typeof overLimit> =>
            overLimit(records.filter(record => record.kind === 'micro' && holderOf(record) === memberId && record.taxYear === String(when)), String(when));
        const now = overIn(micro, year);
        const [last, before] = [overIn(earlier, year - 1), overIn(earlier, year - 2)];
        if (last && before) return [{ key: 'microLost', memberId, params: { year: String(year) } }];
        return now ? [{ key: last ? 'microOverTwice' : 'microOver', memberId, params: { ...now, year: String(year + 1) } }] : [];
    });
    const farms = businesses.filter(({ kind }) => kind === 'microFarm').flatMap((farm): MicroLimitIssue[] => {
        const entry = resolveRegistryEntry('FR', farm.taxYear)?.entry;
        const receipts = Math.round(averageReceipts(farm));
        if (!entry || entry.countryCode !== 'FR' || receipts <= entry.params.farm.microThreshold.value) return [];
        return [{ key: 'microFarmOver', memberId: holderOf(farm), params: { amount: receipts, limit: entry.params.farm.microThreshold.value } }];
    });
    return [...limits, ...farms];
}

/** Businesses with accounts as they would be under the micro regime; null when none could be. */
export function asMicro(businesses: readonly BusinessYear[], params: FrParams): BusinessYear[] | null {
    let changed = false;
    const list = businesses.flatMap((business): BusinessYear[] => {
        if (!hasAccounts(business)) return [business];
        // Losses of earlier years stay deductible
        const { earlierLosses } = business.amounts;
        const losses = earlierLosses ? [{ ...business, amounts: { earlierLosses } }] : [];
        const { sales = 0, services = 0, turnover = 0, otherIncome = 0 } = business.amounts;
        if (business.kind === 'farm') {
            const receipts = turnover + otherIncome;
            if (receipts > params.farm.microThreshold.value) return [business];
            changed = true;
            return [{ ...business, kind: 'microFarm', amounts: { receipts } }, ...losses];
        }
        const amounts: BusinessYear['amounts'] = business.kind === 'liberal' ? { liberal: turnover + otherIncome } : { sales, services: services + otherIncome };
        const micro: BusinessYear = { ...business, kind: 'micro', amounts };
        if (overLimit([micro], business.taxYear)) return [business];
        changed = true;
        return [micro, ...losses];
    });
    return changed ? list : null;
}

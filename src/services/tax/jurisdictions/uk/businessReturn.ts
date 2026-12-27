/**
 * Businesses of the year in the boxes of their pages (Epic E63 — TGLA-413, TGLA-419): the short or the full
 * self-employment pages for each trade (SA103S, SA103F), the partnership pages for a partner (SA104S). A trade deducts
 * its real costs, or the trading allowance instead of all of them (ITTOIA 2005, ss. 783A–783AR). Pure; limits and rates
 * from the registry, steps from HMRC's working sheets.
 */
import { hasFlag, type BusinessField, type BusinessYear } from '../../business/businessYear';
import { taxYearWindow, type TaxYearWindow } from '../../core/taxYear';
import { daysOf } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkParams } from '../../registry/schema';
import { weeksIn } from './nationalInsurance';
import { poundsDown, poundsUp } from './taxBands';

export type UkTradeMethod = 'actual' | 'allowance';

export interface UkBusinessOptions {
    params: UkParams;
    window: Pick<TaxYearWindow, 'start' | 'end'>;
    method: UkTradeMethod;
    /** Miscellaneous income, which shares the trading allowance */
    misc?: number;
    /** Loss of the year set against the other income: the rest is carried forward */
    lossUsed?: number;
}

/** One page of the return: an amount, a day or a box to tick, by registry concept. Nothing is said of a zero. */
export interface UkBusinessPage {
    formId: 'SA103S' | 'SA103F' | 'SA104S';
    key: string;
    title: string;
    values: Record<string, number | string | true>;
}

export interface UkBusinessReturn {
    /** Taxable profits, after the losses of earlier years */
    profits: number;
    /** Losses of the year */
    losses: number;
    /** What is left to tax of the miscellaneous income */
    miscTaxable: number;
    /** Untaxed interest of the partnerships */
    savings: number;
    /** Taken by contractors and customers */
    taxPaid: number;
    class2Weeks: number;
    class4Exempt: boolean;
    pages: UkBusinessPage[];
}

type Values = Array<readonly [concept: string, value: number | string | true | undefined | false]>;
const written = (values: Values): UkBusinessPage['values'] =>
    Object.fromEntries(values.filter((entry): entry is readonly [string, number | string | true] => Boolean(entry[1])));

const down = ({ amounts }: BusinessYear, field: BusinessField): number => poundsDown(amounts[field] ?? 0);
const up = ({ amounts }: BusinessYear, field: BusinessField): number => poundsUp(amounts[field] ?? 0);
const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

/** The part of the tax year a business ran */
const periodOf = ({ startDate, endDate }: BusinessYear, { start, end }: UkBusinessOptions['window']): { start: string; end: string } => ({ start: startDate ?? start, end: endDate ?? end });

interface Sale { balance: { main: number; special: number }; excess: number }

/** Takes what was sold off the pools; the excess is taxed */
function sell(trade: BusinessYear, added: number): Sale {
    const price = down(trade, 'equipmentSold');
    const pools = { main: up(trade, 'mainPool') + added, special: up(trade, 'specialPool') };
    const main = Math.max(0, pools.main - price);
    const left = Math.max(0, price - pools.main);
    return { balance: { main, special: Math.max(0, pools.special - left) }, excess: Math.max(0, left - pools.special) };
}

/** Capital allowances: equipment only with traditional accounting, cars always (CAA 2001, ss. 38A, 45D, 55, 56A) */
function capitalAllowances(trade: BusinessYear, { params: { selfEmployment: rules }, window }: UkBusinessOptions): Sale & { aia: number; cars: number; main: number; special: number; small: number; leaving: number } {
    const equipment = hasFlag(trade, 'accruals') ? up(trade, 'equipment') : 0;
    const cars = up(trade, 'zeroEmissionCars');
    const nothing = { aia: 0, cars: 0, main: 0, special: 0, small: 0, leaving: 0 };
    if (trade.endDate) {
        // The last year gives no yearly allowance: all that is left is deducted
        const sale = sell(trade, equipment + cars);
        return { ...nothing, ...sale, leaving: sale.balance.main + sale.balance.special };
    }
    const partOfYear = daysOf(periodOf(trade, window)) / daysOf(window);
    const aia = Math.min(equipment, poundsUp(rules.annualInvestmentAllowance.value * partOfYear));
    const sale = sell(trade, equipment - aia);
    const smallPool = rules.smallPool.value * partOfYear;
    const yearly = (balance: number, rate: number): number => (balance <= smallPool ? balance : poundsUp(balance * rate * partOfYear));
    const main = yearly(sale.balance.main, rules.mainPoolRate.value);
    const special = yearly(sale.balance.special, rules.specialPoolRate.value);
    const small = total([sale.balance.main, sale.balance.special].filter(balance => balance <= smallPool));
    return { ...nothing, ...sale, aia, cars, main, special, small };
}

/** A trade before the allowance and the losses: what its page shows, and its result */
function tradeAccounts(trade: BusinessYear, options: UkBusinessOptions) {
    const accruals = hasFlag(trade, 'accruals');
    const capital = capitalAllowances(trade, options);
    const turnover = down(trade, 'turnover');
    // Equipment is an expense in cash basis, so its sale is an income
    const otherIncome = down(trade, 'otherIncome') + (accruals ? 0 : capital.excess);
    const balancingCharge = accruals ? capital.excess : 0;
    const ownUse = down(trade, 'ownUse');
    const costs = {
        goods: up(trade, 'goods'), subcontractors: up(trade, 'subcontractors'), staff: up(trade, 'staff'), vehicle: up(trade, 'vehicle'), premises: up(trade, 'premises'),
        repairs: up(trade, 'repairs'), office: up(trade, 'office'), advertising: up(trade, 'advertising'), interest: up(trade, 'interest'), bankCharges: up(trade, 'bankCharges'),
        badDebts: up(trade, 'badDebts'), fees: up(trade, 'fees'), other: up(trade, 'otherCosts') + (accruals ? 0 : up(trade, 'equipment')),
    };
    return { accruals, capital, turnover, otherIncome, balancingCharge, ownUse, costs, receipts: turnover + otherIncome + balancingCharge + ownUse };
}

type TradeAccounts = ReturnType<typeof tradeAccounts>;

/** Costs and capital allowances, box by box, on the short or the full pages */
function costBoxes({ costs, capital }: TradeAccounts, full: boolean): Values {
    const spent = total(Object.values(costs));
    if (!full) {
        return [
            ['trade_goods', costs.goods + costs.subcontractors], ['trade_vehicle', costs.vehicle], ['trade_staff', costs.staff], ['trade_premises', costs.premises], ['trade_repairs', costs.repairs],
            ['trade_fees', costs.fees], ['trade_finance', costs.interest + costs.bankCharges], ['trade_office', costs.office], ['trade_other_costs', costs.other + costs.advertising + costs.badDebts],
            ['trade_total_costs', spent], ['trade_aia', capital.aia], ['trade_small_pool', capital.small], ['trade_zero_emission_cars', capital.cars],
            ['trade_other_capital_allowances', capital.main + capital.special - capital.small + capital.leaving],
        ];
    }
    return [
        ['trade_goods', costs.goods], ['trade_subcontractors', costs.subcontractors], ['trade_staff', costs.staff], ['trade_vehicle', costs.vehicle], ['trade_premises', costs.premises],
        ['trade_repairs', costs.repairs], ['trade_office', costs.office], ['trade_advertising', costs.advertising], ['trade_interest', costs.interest], ['trade_bank_charges', costs.bankCharges],
        ['trade_bad_debts', costs.badDebts], ['trade_fees', costs.fees], ['trade_other_costs', costs.other], ['trade_total_costs', spent], ['trade_aia', capital.aia], ['trade_main_pool', capital.main],
        ['trade_special_pool', capital.special], ['trade_zero_emission_cars', capital.cars], ['trade_cessation_allowance', capital.leaving], ['trade_total_capital_allowances', claimed(capital)],
    ];
}

const claimed = ({ aia, cars, main, special, leaving }: TradeAccounts['capital']): number => total([aia, cars, main, special, leaving]);

export function ukBusinessReturn(businesses: readonly BusinessYear[], options: UkBusinessOptions): UkBusinessReturn {
    const { params, window, misc = 0 } = options;
    const trades = businesses.filter(({ kind }) => kind === 'trade').map(trade => ({ trade, accounts: tradeAccounts(trade, options) }));
    const partners = businesses.filter(({ kind }) => kind === 'partnership');
    const byAllowance = options.method === 'allowance';

    // The allowance goes to the trades first; without a trade that deducts its costs, the small income has it whole
    let allowanceLeft = trades.length === 0 || byAllowance ? params.incomeTax.tradingAllowance.value : 0;
    const receipts = total(trades.map(({ accounts }) => accounts.receipts));
    const exempt = byAllowance && receipts + misc <= allowanceLeft;
    const results = trades.map(({ trade, accounts }) => {
        const allowance = byAllowance ? Math.min(allowanceLeft, accounts.receipts) : 0;
        allowanceLeft -= allowance;
        const spent = total(Object.values(accounts.costs));
        const before = accounts.receipts - (byAllowance ? 0 : spent + claimed(accounts.capital));
        const result = before - allowance;
        const losses = Math.min(Math.max(0, result), up(trade, 'earlierLosses'));
        return { trade, accounts, allowance, before, result, spent, losses, profit: Math.max(0, result) - losses };
    });
    const shares = partners.map(partner => {
        const result = down(partner, 'share') - up(partner, 'shareLoss');
        const losses = Math.min(Math.max(0, result), up(partner, 'earlierLosses'));
        return { partner, result, losses, profit: Math.max(0, result) - losses };
    });
    const profits = total([...results, ...shares].map(({ profit }) => profit));

    const paysClass2 = businesses.filter(business => hasFlag(business, 'voluntaryClass2'));
    const class2 = paysClass2.length > 0 && profits < params.nationalInsurance.smallProfitsThreshold.value;
    const periods = paysClass2.map(business => periodOf(business, window));
    const class2Weeks = class2 ? weeksIn({ start: periods.map(({ start }) => start).sort()[0], end: periods.map(({ end }) => end).sort()[periods.length - 1] }) : 0;

    // A loss set against the other income is taken from each business in turn
    let lossUsed = options.lossUsed ?? 0;
    const lossBoxes = (prefix: string, business: BusinessYear, result: number, losses: number): Values => {
        const used = Math.min(Math.max(0, -result), lossUsed);
        lossUsed -= used;
        return [[`${prefix}_loss_against_income`, used], [`${prefix}_loss_carried_forward`, Math.max(0, -result) - used + up(business, 'earlierLosses') - losses]];
    };
    const insurance = (business: BusinessYear): Values => [['class2_voluntary', class2 && hasFlag(business, 'voluntaryClass2')], ['class4_exempt', hasFlag(business, 'class4Exempt')]];

    const tradePages = results
        // Up to the allowance nothing is declared, except to have tax back or to pay Class 2
        .filter(({ trade }) => !exempt || down(trade, 'taxWithheld') > 0 || (class2 && hasFlag(trade, 'voluntaryClass2')))
        .map(({ trade, accounts, allowance, before, result, spent, losses, profit }): UkBusinessPage => {
            const { start, end } = periodOf(trade, window);
            const wholeYear = accounts.turnover * daysOf(window) / daysOf({ start, end });
            const full = wholeYear >= params.selfEmployment.fullPageFrom.value;
            const net = accounts.turnover + accounts.otherIncome - (byAllowance ? 0 : spent);
            const taxed = full ? before : result;
            return {
                formId: full ? 'SA103F' : 'SA103S', key: trade.id, title: trade.name,
                values: written([
                    ['trade_start', trade.startDate], ['trade_end', trade.endDate], ['trade_accounts_start', full && start], ['trade_accounts_end', end], ['trade_accruals', accounts.accruals],
                    ['trade_turnover', accounts.turnover], ['trade_other_income', accounts.otherIncome], ['trade_allowance_used', allowance],
                    ...(byAllowance ? [] : costBoxes(accounts, full)),
                    ['trade_net_profit', Math.max(0, net)], ['trade_net_loss', Math.max(0, -net)],
                    ['trade_balancing_charge', accounts.balancingCharge], ['trade_own_use', accounts.ownUse],
                    ...(full ? [['trade_total_additions', accounts.balancingCharge + accounts.ownUse], ['trade_total_deductions', byAllowance ? 0 : claimed(accounts.capital)]] as Values : []),
                    ['trade_tax_profit', Math.max(0, taxed)], ['trade_tax_loss', Math.max(0, -taxed)],
                    ...(full ? [['trade_adjusted_profit', Math.max(0, result)], ['trade_adjusted_loss', Math.max(0, -result)]] as Values : []),
                    ['trade_losses_used', losses], ['trade_taxable_profit', profit],
                    ...lossBoxes('trade', trade, result, losses), ...insurance(trade), ['trade_cis', up(trade, 'taxWithheld')],
                ]),
            };
        });
    const partnerPages = shares.map(({ partner, result, losses, profit }): UkBusinessPage => ({
        formId: 'SA104S', key: partner.id, title: partner.name,
        values: written([
            ['partner_start', partner.startDate], ['partner_end', partner.endDate], ['partner_share', result], ['partner_adjusted_profit', Math.max(0, result)], ['partner_losses_used', losses],
            ['partner_profit_after_losses', profit], ['partner_taxable_profit', profit], ['partner_loss', Math.max(0, -result)],
            ...lossBoxes('partner', partner, result, losses), ...insurance(partner),
            ['partner_interest', down(partner, 'partnershipInterest')], ['partner_cis', up(partner, 'taxWithheld')], ['partner_tax', up(partner, 'otherTaxWithheld')],
        ]),
    }));

    return {
        profits,
        losses: total([...results, ...shares].map(({ result }) => Math.max(0, -result))),
        miscTaxable: Math.max(0, misc - allowanceLeft),
        savings: total(partners.map(partner => down(partner, 'partnershipInterest'))),
        taxPaid: total(businesses.map(business => up(business, 'taxWithheld') + up(business, 'otherTaxWithheld'))),
        class2Weeks,
        class4Exempt: businesses.some(business => hasFlag(business, 'class4Exempt')),
        pages: [...tradePages, ...partnerPages],
    };
}

/** What the businesses add to the taxable income, with the cheaper of the real costs and the trading allowance; a loss is negative. */
export function ukBusinessProfit(businesses: readonly BusinessYear[], taxYear: string): number {
    const entry = resolveRegistryEntry('UK', taxYear)?.entry;
    const window = taxYearWindow('UK', taxYear);
    if (!entry || entry.countryCode !== 'UK' || !window) return 0;
    return Math.min(...(['actual', 'allowance'] as const).map(method => {
        const { profits, losses } = ukBusinessReturn(businesses, { params: entry.params, window, method });
        return profits - losses;
    }));
}

/**
 * What the self-employed choose and must watch on the French return (Epic E63 — TGLA-414, TGLA-416): the tax paid on
 * receipts or the scale, the micro regime or real accounts, the limits. The choices are made with Urssaf or the tax
 * office during the year: the app compares them, and never takes one. Pure.
 */
import type { DeclarationCheck, DeclarationChoice, DeclarationContext } from '../../declaration/declaration';
import { hasFlag, type BusinessYear } from '../../business/businessYear';
import type { FrParams } from '../../registry/schema';
import { RECEIPT_NATURES } from './businessIncome';
import { asMicro, frMicroLimits, hasAccounts, holderOf } from './businessReturn';
import type { FrTaxResult } from './incomeTax';

const RECEIPTS = ['micro', 'flat_tax', 'occasional'].flatMap(box => RECEIPT_NATURES.map(nature => `${box}_${nature}_receipts`));
const RESULTS = ['trade', 'occasional_trade', 'liberal', 'occasional_liberal', 'farm'].flatMap(kind => [`${kind}_profit`, `${kind}_loss`]);
/** Boxes of the 2042-C-PRO with a column per person */
export const BUSINESS_BOXES: readonly string[] = [...RECEIPTS, ...RESULTS, 'farm_micro_receipts', 'farm_timber', 'self_employed_social_base'];
/** Losses of earlier years, one box for the household */
export const EARLIER_LOSSES: readonly string[] = ['earlier_occasional_trade_losses', 'earlier_occasional_liberal_losses', 'earlier_farm_losses', 'earlier_global_deficits'];

const FLAT_TAX_URL = 'https://entreprendre.service-public.gouv.fr/vosdroits/F36244';

/** Receipts whose tax may be paid with the contributions: those of a usual micro-business */
const mayPayOnReceipts = (business: BusinessYear): boolean => business.kind === 'micro' && !hasFlag(business, 'occasional') && RECEIPT_NATURES.some(nature => (business.amounts[nature] ?? 0) > 0);

/** The option is open under a reference income two years before, by share (CGI, art. 151-0). */
function flatTaxRight({ noticeTwoYearsBefore, taxYear }: DeclarationContext, shares: number, params: FrParams): { limit: number; year: string; income?: number } {
    const income = noticeTwoYearsBefore?.facts?.referenceIncome;
    return { limit: Math.round(params.microBusiness.flatTaxIncomeLimit.value * shares), year: String(Number(taxYear) - 2), ...(income !== undefined ? { income } : {}) };
}

/** `totalWith`: everything due with other businesses, what was paid on receipts included. */
export function frBusinessChoices(context: DeclarationContext, main: string, shares: number, params: FrParams, totalWith: (businesses: BusinessYear[]) => number): DeclarationChoice[] {
    const { businesses } = context;
    const choices: DeclarationChoice[] = [];
    const add = (id: string, memberId: string, chosen: string, options: DeclarationChoice['options'], rest: Partial<DeclarationChoice>): void => {
        const [first, second] = options.map(({ total }) => total ?? 0);
        choices.push({
            id: memberId === main ? id : `${id}:${memberId}`, ...(memberId === main ? {} : { memberId }), options, best: options[second < first ? 1 : 0].value, chosen,
            saving: Math.abs(first - second), advisory: true, settledIn: 'income', ...rest,
        });
    };
    const right = flatTaxRight(context, shares, params);
    for (const memberId of new Set(businesses.map(holderOf))) {
        const mine = (business: BusinessYear): boolean => holderOf(business) === memberId;
        const micro = businesses.filter(business => mine(business) && mayPayOnReceipts(business));
        const flat = micro.some(business => hasFlag(business, 'flatTax'));
        if (micro.length > 0 && (flat || right.income === undefined || right.income <= right.limit)) {
            const withFlatTax = (on: boolean): number => totalWith(businesses.map(business => (micro.includes(business)
                ? { ...business, flags: [...(business.flags ?? []).filter(flag => flag !== 'flatTax'), ...(on ? ['flatTax' as const] : [])] } : business)));
            add('flatTax', memberId, flat ? 'flat' : 'scale', [{ value: 'scale', total: withFlatTax(false) }, { value: 'flat', total: withFlatTax(true) }],
                { params: { limit: right.limit, year: right.year }, legalRef: 'CGI, art. 151-0', officialUrl: FLAT_TAX_URL });
        }
        const own = businesses.filter(mine);
        const asReceipts = asMicro(own, params);
        if (asReceipts) {
            add('microRegime', memberId, 'real', [{ value: 'real', total: totalWith([...businesses]) }, { value: 'micro', total: totalWith([...businesses.filter(business => !mine(business)), ...asReceipts]) }],
                { legalRef: 'CGI, art. 50-0, 64 bis et 102 ter' });
        }
    }
    return choices;
}

export function frBusinessChecks(context: DeclarationContext, main: string, shares: number, params: FrParams, tax: FrTaxResult): DeclarationCheck[] {
    const { businesses } = context;
    const checks: DeclarationCheck[] = [];
    const add = (key: string, tone: DeclarationCheck['tone'], step?: DeclarationCheck['step'], values?: DeclarationCheck['params'], memberId?: string): void => {
        checks.push({ key, tone, ...(step ? { step } : {}), params: values ?? {}, ...(memberId && memberId !== main ? { memberId } : {}) });
    };
    for (const { key, memberId, params: values } of frMicroLimits(businesses, context.earlierBusinesses ?? [])) add(key, key === 'microOver' ? 'info' : 'warning', 'income', values, memberId);
    if (tax.paidOnReceipts > 0) {
        add('flatTaxPaid', 'info', 'income', { amount: tax.paidOnReceipts });
        const { income, ...right } = flatTaxRight(context, shares, params);
        if (income === undefined) add('flatTaxRight', 'info', 'documents', right);
        else if (income > right.limit) add('flatTaxNotAllowed', 'warning', 'income', { ...right, income });
    }
    if (businesses.some(hasAccounts)) add('realAccounts', 'info');
    if (businesses.some(({ kind }) => kind === 'farm')) add('youngFarmer', 'info');
    if (businesses.some(({ amounts }) => (amounts.earlierLosses ?? 0) > 0)) add('earlierLossYears', 'info', 'income');
    if (tax.deficitCarried > 0) add('globalDeficit', 'info', undefined, { amount: tax.deficitCarried });
    if (tax.overseasCarried > 0) add('overseasCarried', 'info', 'charges', { amount: tax.overseasCarried });
    return checks;
}

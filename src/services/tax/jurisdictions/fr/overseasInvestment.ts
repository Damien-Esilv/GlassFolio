/**
 * Reductions for investments overseas (form 2042-IOM; CGI, art. 199 undecies A to D) — Epic E63, TGLA-417. The user
 * copies the amounts of their certificates; this applies the limits of the year, uses the reductions in the order of the
 * official calculation, and says what is left for the next years. Checked against the official simulator.
 */
import type { FrParams } from '../../registry/schema';

type Rules = FrParams['overseasInvestment'];
interface Investment {
    concept: string;
    /** Part handed over to who runs the investment: it counts in no limit */
    passedOn: (rules: Rules) => number;
    socialHousing?: true;
    /** What the tax cannot take is lost, not kept for later */
    lost?: true;
}

const NOTHING = (): number => 0;
const socialHousing = (rules: Rules): number => rules.socialHousingPassedOn.value;
const leased = (rules: Rules): number => rules.leasedPassedOn.value;
const smallLeased = (rules: Rules): number => rules.smallLeasedPassedOn.value;

/** In the order they are used: homes, social housing, then the earlier years before this one. */
const INVESTMENTS: readonly Investment[] = [
    { concept: 'overseas_housing', passedOn: NOTHING, lost: true },
    { concept: 'overseas_works', passedOn: NOTHING, lost: true },
    { concept: 'overseas_social_housing_carried', passedOn: socialHousing, socialHousing: true },
    { concept: 'overseas_social_housing', passedOn: socialHousing, socialHousing: true },
    { concept: 'overseas_leased_66_carried', passedOn: smallLeased },
    { concept: 'overseas_leased_56_carried', passedOn: leased },
    { concept: 'overseas_own_business_carried', passedOn: NOTHING },
    { concept: 'overseas_leased_66', passedOn: smallLeased },
    { concept: 'overseas_leased_56', passedOn: leased },
    { concept: 'overseas_own_business', passedOn: NOTHING },
];
/** Amounts of the form that reduce the tax */
export const OVERSEAS_REDUCTIONS: readonly string[] = INVESTMENTS.map(({ concept }) => concept);

export interface OverseasReduction {
    /** Taken off the tax */
    used: number;
    /** Its part kept by the investor: what counts in the limit on all reductions */
    kept: number;
    /** Left by a tax too low, for the next years */
    carried: number;
}

/** `tax`: what is left of it after the other reductions. `income`: the taxable income the optional limits are a share of. */
export function overseasReduction(amounts: Readonly<Record<string, number>>, tax: number, income: number, params: FrParams): OverseasReduction {
    const rules = params.overseasInvestment;
    const claimed = INVESTMENTS.map(investment => ({ ...investment, share: 1 - investment.passedOn(rules), amount: Math.max(0, amounts[investment.concept] ?? 0) }));
    const sumOf = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

    /** Each limit applies to a part of the amounts; what social housing takes of its own is no longer there for the rest */
    const within = (socialLimit: number, otherLimit: number, counted: (item: typeof claimed[number]) => number): number[] => {
        let social = socialLimit;
        const allowedSocial = claimed.map(item => {
            if (!item.socialHousing) return 0;
            const allowed = Math.min(item.amount, social / counted(item));
            social -= allowed * counted(item);
            return allowed;
        });
        let other = Math.max(0, otherLimit - (socialLimit - social));
        return claimed.map((item, index) => {
            if (item.socialHousing) return allowedSocial[index];
            const allowed = Math.min(item.amount, other / counted(item));
            other -= allowed * counted(item);
            return allowed;
        });
    };
    const fixed = within(rules.socialHousingCap.value, rules.otherCap.value, item => item.share);
    const byIncome = (amounts.overseas_income_share_option ?? 0) > 0 ? within(income * rules.socialHousingIncomeShare.value, income * rules.otherIncomeShare.value, () => 1) : fixed;
    const allowed = sumOf(byIncome) > sumOf(fixed) ? byIncome : fixed;

    let left = tax;
    let kept = 0;
    let carried = 0;
    claimed.forEach((item, index) => {
        const used = Math.min(left, allowed[index]);
        left -= used;
        kept += used * item.share;
        if (!item.lost) carried += allowed[index] - used;
    });
    return { used: Math.round(tax - left), kept, carried: Math.round(carried) };
}

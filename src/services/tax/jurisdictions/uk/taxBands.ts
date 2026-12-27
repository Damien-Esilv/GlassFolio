/**
 * United Kingdom income tax on investment income and Capital Gains Tax (Epic E55 — TGLA-356), Scottish bands included
 * (Epic E63 — TGLA-410). Income stacks in the statutory order: other income first, then savings, then dividends
 * (Income Tax Act 2007, s. 16); allowances at nil rate still use up the bands. Gains are taxed on top of the income
 * (TCGA 1992, s. 1H, 1I). Every rate and threshold comes from the registry entry of the tax year.
 */
import type { RatioParam, ScheduleParam, UkParams } from '../../registry/schema';
import type { CalcStep } from '../../engine/report';
import { round2 } from '../../engine/report';

/** Whether a nation of the profile has the Scottish bands */
export const isScottish = (nation: string | null | undefined): boolean => nation === 'scotland';

export const ratioOf = (param: RatioParam): number => param.numerator / param.denominator;

/** The rate of a schedule on a day (YYYY-MM-DD): the last item that has started. */
export function scheduleRateAt(param: ScheduleParam, day: string): number {
    let rate = param.value[0].rate;
    for (const item of param.value) if (item.from <= day) rate = item.rate;
    return rate;
}

/** HMRC drops what is below a penny on each band of tax, and rounds a reduction up to the next penny */
export const penceDown = (amount: number): number => Math.floor(Math.round(amount * 1e6) / 1e4) / 100;
export const penceUp = (amount: number): number => Math.ceil(Math.round(amount * 1e6) / 1e4) / 100;
const HALF_A_PENNY = 1 / 200;
/** On the return, income goes down to the pound; expenses, reliefs and tax already paid go up */
export const poundsDown = (amount: number): number => Math.floor(Math.round(amount * 100) / 100);
export const poundsUp = (amount: number): number => Math.ceil(Math.round(amount * 100) / 100);

/** Rates by band of taxable income, from the lowest */
type Ladder = ReadonlyArray<{ to: number; rate: number }>;

/** Tax on `amount` of income sitting from `start` upwards. */
function ladderTax(start: number, amount: number, ladder: Ladder): number {
    let low = 0;
    let tax = 0;
    for (const { to, rate } of ladder) {
        tax += penceDown(Math.max(0, Math.min(start + amount, to) - Math.max(start, low)) * rate);
        low = to;
    }
    return tax;
}

export interface UkIncomeInput {
    /** Salary, pension, rents… before the personal allowance (from the profile) */
    otherIncome: number;
    /** Miscellaneous income received in cryptoassets (staking, mining, airdrops for a service) */
    miscIncome: number;
    /** Interest outside an ISA */
    savings: number;
    /** Dividends outside an ISA, UK and foreign */
    dividends: number;
    /** Pension and Gift Aid payments, tax relief included: they widen the bands and lower the adjusted net income */
    bandExtension?: number;
    /** Part of the personal allowance given to the partner (Marriage Allowance) */
    allowanceGiven?: number;
    /** Scottish taxpayer: the Scottish bands for everything but savings and dividends (Scotland Act 1998, s. 80C) */
    scottish?: boolean;
    /** Blind Person's Allowance, the part a partner could not use included */
    blindAllowance?: number;
    /** Losses of the year set against the whole income */
    losses?: number;
    /** No allowance at all: most non-residents, and newcomers who claim the foreign income regime */
    withoutAllowances?: boolean;
}

export interface UkIncomeResult {
    personalAllowance: number;
    /** Personal and Blind Person's Allowances */
    allowances: number;
    adjustedNetIncome: number;
    taxableIncome: number;
    /** Basic rate band left for gains */
    remainingBasicBand: number;
    /** Highest band any income reaches */
    band: 'basic' | 'higher' | 'additional';
    /** Rate of the next pound of pay */
    marginalRate: number;
    /** Nothing is taxed above the basic rate (Scottish starter, basic and intermediate rates included) */
    basicRateOnly: boolean;
    startingRateUsed: number;
    personalSavingsAllowance: number;
    personalSavingsAllowanceUsed: number;
    dividendAllowanceUsed: number;
    miscTax: number;
    /** Tax on all the income that is neither savings nor dividends, `miscTax` included */
    nonSavingsTax: number;
    savingsTax: number;
    dividendTax: number;
    steps: CalcStep[];
}

export function computeUkIncomeTax(input: UkIncomeInput, params: UkParams): UkIncomeResult {
    const tax = params.incomeTax;
    const extension = Math.max(0, input.bandExtension ?? 0);
    const basicBand = tax.basicRateBand.value + extension;
    const additionalThreshold = tax.additionalRateThreshold.value + extension;
    const ladder = (basic: number, higher: number, additional: number): Ladder =>
        [{ to: basicBand, rate: basic }, { to: additionalThreshold, rate: higher }, { to: Number.POSITIVE_INFINITY, rate: additional }];
    const mainLadder = ladder(tax.basicRate.value, tax.higherRate.value, tax.additionalRate.value);
    const dividendLadder = ladder(params.dividends.ordinaryRate.value, params.dividends.upperRate.value, params.dividends.additionalRate.value);
    // Payments widen the Scottish basic rate band, which moves every band above it
    const nonSavingsLadder: Ladder = input.scottish
        ? params.scottishIncomeTax.brackets.value.map(({ to, rate }, index) => ({ to: to === null ? Number.POSITIVE_INFINITY : index === 0 ? to : to + extension, rate }))
        : mainLadder;

    const other = Math.max(0, input.otherIncome);
    const misc = Math.max(0, input.miscIncome);
    const savings = Math.max(0, input.savings);
    const dividends = Math.max(0, input.dividends);
    const nonSavings = other + misc;
    const losses = Math.max(0, input.losses ?? 0);
    const totalIncome = nonSavings + savings + dividends;

    const adjustedNetIncome = Math.max(0, totalIncome - losses - extension);
    const taper = Math.floor(Math.max(0, adjustedNetIncome - tax.allowanceTaperThreshold.value) * ratioOf(tax.allowanceTaperRatio));
    const personalAllowance = input.withoutAllowances ? 0 : Math.max(0, tax.personalAllowance.value - taper - Math.max(0, input.allowanceGiven ?? 0));
    const allowances = personalAllowance + (input.withoutAllowances ? 0 : Math.max(0, input.blindAllowance ?? 0));

    const taxableIncome = Math.max(0, totalIncome - losses - allowances);
    const band: UkIncomeResult['band'] = taxableIncome > additionalThreshold ? 'additional' : taxableIncome > basicBand ? 'higher' : 'basic';
    const personalSavingsAllowance = band === 'basic'
        ? params.savings.personalSavingsAllowanceBasic.value
        : band === 'higher' ? params.savings.personalSavingsAllowanceHigher.value : 0;
    const startingRateBand = params.savings.startingRateBand.value;
    const dividendAllowance = params.dividends.allowance.value;

    /** The tax when this much of each income is left to tax */
    const taxOn = (pay: number, interest: number) => {
        const shares = taxableIncome - pay - interest;
        const starting = Math.min(interest, Math.max(0, startingRateBand - pay));
        const allowance = Math.min(interest - starting, personalSavingsAllowance);
        const nil = Math.min(shares, dividendAllowance);
        const nonSavingsTax = ladderTax(0, pay, nonSavingsLadder);
        const savingsTax = ladderTax(pay + starting + allowance, interest - starting - allowance, mainLadder);
        const dividendTax = ladderTax(pay + interest + nil, shares - nil, dividendLadder);
        return { pay, interest, shares, starting, allowance, nil, nonSavingsTax, savingsTax, dividendTax, total: nonSavingsTax + savingsTax + dividendTax };
    };
    /**
     * Allowances and losses go where they save most (ITA 2007, ss. 25(2)–(3)). The tax is linear between the edges of
     * the bands and of the nil rates, so the best split sits where two of these edges meet, or at an end.
     */
    const reliefs = totalIncome - taxableIncome;
    let best = taxOn(Math.max(0, nonSavings - reliefs), Math.max(0, savings - Math.max(0, reliefs - nonSavings)));
    if (reliefs > 0 && savings + dividends > 0 && taxableIncome > 0) {
        const edges = [...new Set([...nonSavingsLadder, ...mainLadder].map(({ to }) => to).filter(Number.isFinite))];
        const payEdges = [0, nonSavings, startingRateBand, ...edges, ...edges.map(edge => edge - personalSavingsAllowance)];
        const interestEdges = [0, savings, personalSavingsAllowance];
        const shareEdges = [0, dividends, dividendAllowance, ...[startingRateBand, startingRateBand + personalSavingsAllowance, ...edges, ...edges.map(edge => edge - dividendAllowance)].map(edge => taxableIncome - edge)];
        const splits = [
            ...payEdges.flatMap(pay => [...interestEdges.map(interest => [pay, interest]), ...shareEdges.map(shares => [pay, taxableIncome - pay - shares])]),
            ...interestEdges.flatMap(interest => shareEdges.map(shares => [taxableIncome - interest - shares, interest])),
        ];
        for (const [pay, interest] of splits) {
            const shares = taxableIncome - pay - interest;
            if (pay < 0 || pay > nonSavings || interest < 0 || interest > savings || shares < 0 || shares > dividends) continue;
            const split = taxOn(pay, interest);
            if (split.total < best.total - HALF_A_PENNY) best = split;
        }
    }

    const miscTaxable = Math.min(misc, best.pay);
    const miscTax = ladderTax(best.pay - miscTaxable, miscTaxable, nonSavingsLadder);
    const rateAt = (amount: number): number => (nonSavingsLadder.find(({ to }) => amount <= to) ?? nonSavingsLadder[nonSavingsLadder.length - 1]).rate;
    const mainRate = { basic: tax.basicRate.value, higher: tax.higherRate.value, additional: tax.additionalRate.value }[band];

    const steps: CalcStep[] = [
        { key: 'ukPersonalAllowance', params: { allowance: round2(allowances), income: round2(adjustedNetIncome) } },
        { key: 'ukTaxableIncome', params: { taxable: round2(taxableIncome), band } },
    ];
    if (savings > 0) steps.push({ key: 'ukSavings', params: { savings: round2(best.interest), starting: round2(best.starting), psa: round2(best.allowance), tax: round2(best.savingsTax) } });
    if (dividends > 0) steps.push({ key: 'ukDividends', params: { dividends: round2(best.shares), allowance: round2(best.nil), tax: round2(best.dividendTax) } });
    if (misc > 0) steps.push({ key: 'ukMiscIncome', params: { income: round2(misc), tax: round2(miscTax) } });

    return {
        personalAllowance: round2(personalAllowance),
        allowances: round2(allowances),
        adjustedNetIncome: round2(adjustedNetIncome),
        taxableIncome: round2(taxableIncome),
        remainingBasicBand: round2(Math.max(0, basicBand - taxableIncome)),
        band,
        marginalRate: taxableIncome <= 0 ? 0 : input.scottish && best.pay > 0 ? rateAt(best.pay) : mainRate,
        basicRateOnly: band === 'basic' && (!input.scottish || best.pay <= 0 || rateAt(best.pay) < tax.higherRate.value),
        startingRateUsed: round2(best.starting),
        personalSavingsAllowance,
        personalSavingsAllowanceUsed: round2(best.allowance),
        dividendAllowanceUsed: round2(best.nil),
        miscTax: round2(miscTax),
        nonSavingsTax: round2(best.nonSavingsTax),
        savingsTax: round2(best.savingsTax),
        dividendTax: round2(best.dividendTax),
        steps,
    };
}

/** Gains of one kind taxed at the same rates (in 2024–25: before or from 30 October 2024). */
export interface GainSegment {
    key: string;
    gains: number;
    basicRate: number;
    higherRate: number;
}

export interface CgtInput {
    segments: GainSegment[];
    /** Losses of the year, as a positive amount */
    lossesInYear: number;
    broughtForward: number;
    annualExemptAmount: number;
    remainingBasicBand: number;
}

export interface CgtResult {
    gains: number;
    lossesInYear: number;
    netGains: number;
    broughtForwardUsed: number;
    annualExemptUsed: number;
    taxableGains: number;
    carriedForward: number;
    tax: number;
    segments: Array<{ key: string; taxable: number; atBasic: number; atHigher: number; tax: number }>;
    steps: CalcStep[];
}

/**
 * Capital Gains Tax of the year. Losses of the year go first, then losses brought forward (only down to the annual
 * exempt amount, so the allowance is not wasted), then the annual exempt amount. Reliefs are set against the gains
 * taxed at the highest rate first, and the basic rate band against the gains it saves most on, as the taxpayer may
 * choose (TCGA 1992, ss. 2, 2A, 3 and 4B; SA108 Notes, rate change of 30 October 2024).
 */
export function computeCgt(input: CgtInput): CgtResult {
    const gains = input.segments.reduce((sum, segment) => sum + Math.max(0, segment.gains), 0);
    const lossesInYear = Math.max(0, input.lossesInYear);
    const netGains = Math.max(0, gains - lossesInYear);
    const yearLossLeft = Math.max(0, lossesInYear - gains);
    const broughtForwardUsed = Math.min(Math.max(0, input.broughtForward), Math.max(0, netGains - input.annualExemptAmount));
    const annualExemptUsed = Math.min(input.annualExemptAmount, netGains - broughtForwardUsed);
    const taxableGains = Math.max(0, netGains - broughtForwardUsed - annualExemptUsed);

    // Reliefs on the highest rates first
    let relief = gains - taxableGains;
    const byRate = input.segments.map(segment => ({ ...segment, taxable: Math.max(0, segment.gains) }))
        .sort((a, b) => b.higherRate - a.higherRate || b.basicRate - a.basicRate);
    for (const segment of byRate) {
        const used = Math.min(segment.taxable, relief);
        segment.taxable -= used;
        relief -= used;
    }
    // Basic rate band where it saves most
    let band = Math.max(0, input.remainingBasicBand);
    const bySaving = [...byRate].sort((a, b) => (b.higherRate - b.basicRate) - (a.higherRate - a.basicRate));
    const result: CgtResult['segments'] = [];
    for (const segment of bySaving) {
        const atBasic = Math.min(segment.taxable, band);
        band -= atBasic;
        const atHigher = segment.taxable - atBasic;
        result.push({ key: segment.key, taxable: round2(segment.taxable), atBasic: round2(atBasic), atHigher: round2(atHigher), tax: round2(atBasic * segment.basicRate + atHigher * segment.higherRate) });
    }
    const tax = round2(result.reduce((sum, segment) => sum + segment.tax, 0));
    const carriedForward = round2(Math.max(0, input.broughtForward) - broughtForwardUsed + yearLossLeft);

    const steps: CalcStep[] = [
        { key: 'ukCgtNet', params: { gains: round2(gains), losses: round2(lossesInYear), net: round2(netGains) } },
    ];
    if (broughtForwardUsed > 0) steps.push({ key: 'ukCgtBroughtForward', params: { used: round2(broughtForwardUsed) } });
    steps.push({ key: 'ukCgtExempt', params: { used: round2(annualExemptUsed), allowance: input.annualExemptAmount } });
    for (const segment of result) {
        if (segment.taxable > 0) steps.push({ key: 'ukCgtSegment', params: { segment: segment.key, basic: segment.atBasic, higher: segment.atHigher, tax: segment.tax } });
    }

    return {
        gains: round2(gains),
        lossesInYear: round2(lossesInYear),
        netGains: round2(netGains),
        broughtForwardUsed: round2(broughtForwardUsed),
        annualExemptUsed: round2(annualExemptUsed),
        taxableGains: round2(taxableGains),
        carriedForward,
        tax,
        segments: result,
        steps,
    };
}

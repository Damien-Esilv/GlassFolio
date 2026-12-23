/**
 * United Kingdom income tax on investment income and Capital Gains Tax (Epic E55 — TGLA-356), for England, Wales
 * and Northern Ireland. Income stacks in the statutory order: other income first, then savings, then dividends
 * (Income Tax Act 2007, s. 16); allowances at nil rate still use up the bands. Gains are taxed on top of the income
 * (TCGA 1992, s. 1H, 1I). Every rate and threshold comes from the registry entry of the tax year.
 */
import type { RatioParam, ScheduleParam, UkParams } from '../../registry/schema';
import type { CalcStep } from '../../engine/report';
import { round2 } from '../../engine/report';

export const ratioOf = (param: RatioParam): number => param.numerator / param.denominator;

/** The rate of a schedule on a day (YYYY-MM-DD): the last item that has started. */
export function scheduleRateAt(param: ScheduleParam, day: string): number {
    let rate = param.value[0].rate;
    for (const item of param.value) if (item.from <= day) rate = item.rate;
    return rate;
}

interface Bands {
    basicBand: number;
    additionalThreshold: number;
}

/** Tax on `amount` of income sitting from `start` upwards, at a rate per band. */
function slice(start: number, amount: number, bands: Bands, rates: readonly [number, number, number]): number {
    if (amount <= 0) return 0;
    const end = start + amount;
    const overlap = (low: number, high: number): number => Math.max(0, Math.min(end, high) - Math.max(start, low));
    return overlap(0, bands.basicBand) * rates[0]
        + overlap(bands.basicBand, bands.additionalThreshold) * rates[1]
        + overlap(bands.additionalThreshold, Number.POSITIVE_INFINITY) * rates[2];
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
}

export interface UkIncomeResult {
    personalAllowance: number;
    adjustedNetIncome: number;
    taxableIncome: number;
    /** Basic rate band left for gains */
    remainingBasicBand: number;
    /** Highest band any income reaches */
    band: 'basic' | 'higher' | 'additional';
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
    const bands: Bands = { basicBand: tax.basicRateBand.value + extension, additionalThreshold: tax.additionalRateThreshold.value + extension };
    const nonSavingsRates = [tax.basicRate.value, tax.higherRate.value, tax.additionalRate.value] as const;
    const dividendRates = [params.dividends.ordinaryRate.value, params.dividends.upperRate.value, params.dividends.additionalRate.value] as const;

    const other = Math.max(0, input.otherIncome);
    const misc = Math.max(0, input.miscIncome);
    const savings = Math.max(0, input.savings);
    const dividends = Math.max(0, input.dividends);

    const adjustedNetIncome = Math.max(0, other + misc + savings + dividends - extension);
    const taper = Math.max(0, adjustedNetIncome - tax.allowanceTaperThreshold.value) * ratioOf(tax.allowanceTaperRatio);
    const personalAllowance = Math.max(0, tax.personalAllowance.value - taper - Math.max(0, input.allowanceGiven ?? 0));

    // The allowance goes to other income first, then savings, then dividends
    const nonSavings = other + misc;
    const nonSavingsTaxable = Math.max(0, nonSavings - personalAllowance);
    const otherTaxable = Math.max(0, other - personalAllowance);
    let allowanceLeft = Math.max(0, personalAllowance - nonSavings);
    const savingsTaxable = Math.max(0, savings - allowanceLeft);
    allowanceLeft = Math.max(0, allowanceLeft - savings);
    const dividendsTaxable = Math.max(0, dividends - allowanceLeft);
    const taxableIncome = nonSavingsTaxable + savingsTaxable + dividendsTaxable;

    const nonSavingsTax = slice(0, nonSavingsTaxable, bands, nonSavingsRates);
    const miscTax = slice(otherTaxable, nonSavingsTaxable - otherTaxable, bands, nonSavingsRates);

    const startingRateUsed = Math.min(savingsTaxable, Math.max(0, params.savings.startingRateBand.value - nonSavingsTaxable));
    const band: UkIncomeResult['band'] = taxableIncome > bands.additionalThreshold ? 'additional' : taxableIncome > bands.basicBand ? 'higher' : 'basic';
    const personalSavingsAllowance = band === 'basic'
        ? params.savings.personalSavingsAllowanceBasic.value
        : band === 'higher' ? params.savings.personalSavingsAllowanceHigher.value : 0;
    const personalSavingsAllowanceUsed = Math.min(savingsTaxable - startingRateUsed, personalSavingsAllowance);
    const savingsAtRate = savingsTaxable - startingRateUsed - personalSavingsAllowanceUsed;
    const savingsTax = slice(nonSavingsTaxable + startingRateUsed + personalSavingsAllowanceUsed, savingsAtRate, bands, nonSavingsRates);

    const dividendAllowanceUsed = Math.min(dividendsTaxable, params.dividends.allowance.value);
    const dividendTax = slice(nonSavingsTaxable + savingsTaxable + dividendAllowanceUsed, dividendsTaxable - dividendAllowanceUsed, bands, dividendRates);

    const steps: CalcStep[] = [
        { key: 'ukPersonalAllowance', params: { allowance: round2(personalAllowance), income: round2(adjustedNetIncome) } },
        { key: 'ukTaxableIncome', params: { taxable: round2(taxableIncome), band } },
    ];
    if (savings > 0) steps.push({ key: 'ukSavings', params: { savings: round2(savingsTaxable), starting: round2(startingRateUsed), psa: round2(personalSavingsAllowanceUsed), tax: round2(savingsTax) } });
    if (dividends > 0) steps.push({ key: 'ukDividends', params: { dividends: round2(dividendsTaxable), allowance: round2(dividendAllowanceUsed), tax: round2(dividendTax) } });
    if (misc > 0) steps.push({ key: 'ukMiscIncome', params: { income: round2(misc), tax: round2(miscTax) } });

    return {
        personalAllowance: round2(personalAllowance),
        adjustedNetIncome: round2(adjustedNetIncome),
        taxableIncome: round2(taxableIncome),
        remainingBasicBand: round2(Math.max(0, bands.basicBand - taxableIncome)),
        band,
        startingRateUsed: round2(startingRateUsed),
        personalSavingsAllowance,
        personalSavingsAllowanceUsed: round2(personalSavingsAllowanceUsed),
        dividendAllowanceUsed: round2(dividendAllowanceUsed),
        miscTax: round2(miscTax),
        nonSavingsTax: round2(nonSavingsTax),
        savingsTax: round2(savingsTax),
        dividendTax: round2(dividendTax),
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

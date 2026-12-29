/**
 * Capital Gains Tax of a year from its disposals (Epic E55 — TGLA-356, TGLA-366): the gains are taxed at the rate of
 * their day, which matters in 2024–25, when the rates changed on 30 October.
 */
import type { UkTaxProfile } from '../../../../types/types.backend';
import type { GainSimulation, GainSimulationRequest } from '../../engine/gainSimulation';
import { reportFigure } from '../../engine/levers';
import { round2, type TaxReport } from '../../engine/report';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { UkParams } from '../../registry/schema';
import { computeCgt, scheduleRateAt, type CgtResult, type GainSegment } from './taxBands';

export interface DatedResult {
    /** YYYY-MM-DD */
    date: string;
    /** Gain, or loss when negative */
    result: number;
}

export interface CgtYear {
    params: UkParams;
    /** First day of the tax year */
    start: string;
    broughtForward: number;
    remainingBasicBand: number;
    /** The exempt amount is lost: the regime of new residents is claimed */
    withoutExemptAmount?: boolean;
}

/** Day the rates changed during the year, if they did */
export const cgtRateChange = (params: UkParams): string | null => params.capitalGains.basicRate.value[1]?.from ?? null;

/** The tax of the year, and what the change of rates adds to it (SA108, box 51 in 2024–25). */
export function capitalGainsTax(disposals: readonly DatedResult[], { params, start, broughtForward, remainingBasicBand, withoutExemptAmount }: CgtYear): { cgt: CgtResult; rateChangeAdjustment: number } {
    const rateChange = cgtRateChange(params);
    const segmentsOf = (atOldRates: boolean): GainSegment[] => {
        const segments = new Map<string, GainSegment>();
        for (const { date, result } of disposals) {
            if (result <= 0) continue;
            const day = atOldRates ? start : date;
            const key = rateChange ? (date < rateChange ? 'beforeRateChange' : 'afterRateChange') : 'all';
            const current = segments.get(key) ?? { key, gains: 0, basicRate: scheduleRateAt(params.capitalGains.basicRate, day), higherRate: scheduleRateAt(params.capitalGains.higherRate, day) };
            current.gains += result;
            segments.set(key, current);
        }
        return [...segments.values()];
    };
    const year = {
        lossesInYear: disposals.reduce((sum, { result }) => sum + (result < 0 ? -result : 0), 0),
        broughtForward,
        annualExemptAmount: withoutExemptAmount ? 0 : params.capitalGains.annualExemptAmount.value,
        remainingBasicBand,
    };
    const cgt = computeCgt({ ...year, segments: segmentsOf(false) });
    return { cgt, rateChangeAdjustment: rateChange ? round2(cgt.tax - computeCgt({ ...year, segments: segmentsOf(true) }).tax) : 0 };
}

/** One more gain on top of the disposals of the report. */
export function simulateUkGain(report: TaxReport, profile: UkTaxProfile, request: GainSimulationRequest): GainSimulation {
    const entry = resolveRegistryEntry('UK', report.taxYear)?.entry;
    if (!entry) throw new Error(`No UK tax rules for ${report.taxYear}`);
    const { params } = entry;
    const disposals: DatedResult[] = report.sections
        .filter(section => section.id === 'securities' || section.id === 'crypto' || section.id === 'chattels')
        .flatMap(section => section.lines.filter(line => line.kind === 'disposal'));
    const year: CgtYear = {
        params,
        start: report.period.start,
        broughtForward: profile.capitalLossesBroughtForward,
        remainingBasicBand: Math.max(0, params.incomeTax.basicRateBand.value - reportFigure(report, 'ukTaxableIncome')),
    };
    const before = capitalGainsTax(disposals, year).cgt;
    const after = capitalGainsTax([...disposals, { date: request.date ?? report.period.end, result: Math.max(0, request.gain) }], year).cgt;
    const atRate = (result: CgtResult, rate: 'atBasic' | 'atHigher'): number => result.segments.reduce((sum, segment) => sum + segment[rate], 0);
    return {
        tax: round2(after.tax - before.tax),
        taxableGain: round2(after.taxableGains - before.taxableGains),
        detail: {
            annualExemptUsed: round2(after.annualExemptUsed - before.annualExemptUsed),
            lossesUsed: round2(before.carriedForward - after.carriedForward),
            atBasicRate: round2(atRate(after, 'atBasic') - atRate(before, 'atBasic')),
            atHigherRate: round2(atRate(after, 'atHigher') - atRate(before, 'atHigher')),
        },
    };
}

/**
 * One more gain in France (Epic E55 — TGLA-366). Securities: the losses of the year and of earlier years go first
 * (art. 150-0 D, 11), then the flat tax or the progressive scale, as the household chose. Digital assets: nothing is
 * due while the sales of the year stay under the threshold, and the whole year is taxed once they pass it (art. 150 VH
 * bis).
 */
import type { FrTaxProfile, TaxableEvent } from '../../../../types/types.backend';
import { comparePFUvsBareme } from '../../../fiscal/taxEngine';
import { getFiscalRulesOrThrow } from '../../../fiscal/taxRules';
import type { GainSimulation, GainSimulationRequest } from '../../engine/gainSimulation';
import { reportFigure } from '../../engine/levers';
import { round2, type TaxReport } from '../../engine/report';

export function simulateFrGain(report: TaxReport, profile: FrTaxProfile, request: GainSimulationRequest): GainSimulation {
    const rules = getFiscalRulesOrThrow(report.taxYear, 'FR');
    const gain = Math.max(0, request.gain);
    const socialRate = rules.socialContributions.totalRate;

    if (request.asset === 'crypto') {
        const net = reportFigure(report, 'net', 'crypto');
        const sold = reportFigure(report, 'cessionsTotal', 'crypto');
        const threshold = rules.crypto.exemptionThreshold;
        const taxedNet = (sales: number, result: number): number => (sales > threshold ? Math.max(0, result) : 0);
        const salesAfter = sold + Math.max(gain, request.proceeds ?? gain);
        const taxable = taxedNet(salesAfter, net + gain) - taxedNet(sold, net);
        return {
            tax: round2(taxable * (rules.pfu.irRate + socialRate)),
            taxableGain: round2(taxable),
            detail: {
                option: 'PFU', incomeTax: round2(taxable * rules.pfu.irRate), socialContributions: round2(taxable * socialRate),
                belowYearThreshold: salesAfter <= threshold, yearThreshold: threshold,
            },
        };
    }

    const net = reportFigure(report, 'net', 'securities');
    const carried = reportFigure(report, 'lossesBroughtForward', 'securities');
    const earned = report.summary.figures.find(figure => figure.key === 'earnedTaxable')?.amount;
    const totals = (result: number): ReturnType<typeof comparePFUvsBareme> => {
        const events: Array<Pick<TaxableEvent, 'eventType' | 'taxableAmount'>> = [
            { eventType: 'capital_gain', taxableAmount: result },
            { eventType: 'dividend', taxableAmount: reportFigure(report, 'dividends', 'income') },
            { eventType: 'interest', taxableAmount: reportFigure(report, 'interest', 'income') + reportFigure(report, 'coupons', 'income') },
        ];
        return comparePFUvsBareme(events, { fiscalShares: profile.fiscalShares, otherTaxableIncome: earned ?? 0 }, rules, carried);
    };
    const [before, after] = [totals(net), totals(net + gain)];
    const taxable = Math.max(0, net + gain - carried) - Math.max(0, net - carried);
    const flat = round2(after.pfuTotal - before.pfuTotal);
    const scale = round2(after.baremeTotal - before.baremeTotal);
    const tax = profile.hasOpted2OP ? scale : flat;
    const social = round2(taxable * socialRate);
    return {
        tax,
        taxableGain: round2(taxable),
        detail: {
            option: profile.hasOpted2OP ? 'BAREME' : 'PFU',
            incomeTax: round2(tax - social),
            socialContributions: social,
            // Without the income of the year the tax band is unknown: the scale cannot be compared
            ...(earned !== undefined ? { taxWithOtherOption: profile.hasOpted2OP ? flat : scale } : {}),
        },
    };
}

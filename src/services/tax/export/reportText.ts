/**
 * The words of a tax report (Epic E55 — TGLA-362, TGLA-366): the engine writes keys and parameters, this turns them into
 * the sentences of a language. The pages and the AI tools use the same one, so they say the same thing.
 */
import { formatCurrency } from '../../../utils/currency';
import { formatLocalizedDay } from '../../../utils/date';
import { boxText, type CalcStep, type FormBox, type TaxAnomaly } from '../engine/report';

export type ReportTranslate = (key: string, params?: Record<string, unknown>) => string;

/** Step parameters that are shares (0.3 = 30 %) and those that are plain counts; every other number is money. */
const PERCENT_PARAMS = new Set(['rate', 'allowanceRate', 'socialRate', 'abatement', 'landShare', 'basicRate', 'higherRate', 'deductible', 'flatRate', 'bonus']);
const COUNT_PARAMS = new Set(['years', 'shares', 'count', 'receipts', 'quantity', 'disposals', 'factor', 'accounts', 'days', 'months', 'furnitureYears', 'buildingYears', 'after', 'exemptAfter', 'age', 'sharesBefore', 'sharesAfter']);
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Step parameters that are themselves keys: translated before they go in the sentence. */
const KEY_PARAMS: Record<string, string> = { segment: 'tax:report.segments.', band: 'tax:report.bands.', recommendation: 'tax:report.regimes.', option: 'tax:report.regimes.' };

export interface ReportText {
    money(value: number): string;
    /** Parameters made readable: rates as percentages, dates, amounts */
    params(raw: Record<string, number | string> | undefined): Record<string, string>;
    step(step: CalcStep): string;
    anomaly(anomaly: TaxAnomaly): { title: string; text: string };
    /** What a box that holds a text says; a date in the user's format */
    box(box: Pick<FormBox, 'text' | 'textKey' | 'textParams'>): string;
}

/** `wholeAmounts`: thresholds and caps read better without cents, 20 000 £ rather than 20 000,00 £. `rounded`: an estimate, never to the cent. */
export interface ReportTextOptions {
    wholeAmounts?: boolean;
    rounded?: boolean;
}

export function reportText(t: ReportTranslate, language: string, currency: string, options: ReportTextOptions = {}): ReportText {
    const money = (value: number): string => {
        const digits = options.rounded || (options.wholeAmounts && Number.isInteger(value)) ? 0 : 2;
        return formatCurrency(value, currency, language, { minimumFractionDigits: digits, maximumFractionDigits: digits, currencyDisplay: 'narrowSymbol' });
    };
    const params: ReportText['params'] = raw => Object.fromEntries(
        Object.entries(raw ?? {}).map(([key, value]) => {
            if (typeof value !== 'number') {
                if (KEY_PARAMS[key]) return [key, t(`${KEY_PARAMS[key]}${value}`)];
                return [key, ISO_DAY.test(value) ? formatLocalizedDay(value, language, 'long') : value];
            }
            // Names ending in Rate are rates, in Years, Days or Age are counts (the guide's pfuRate, holdYears…)
            if (PERCENT_PARAMS.has(key) || key.endsWith('Rate')) return [key, new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 2 }).format(value)];
            if (COUNT_PARAMS.has(key) || /(Years|Months|Days|Age)$/.test(key)) return [key, new Intl.NumberFormat(language, { maximumFractionDigits: 8 }).format(value)];
            return [key, money(value)];
        }),
    );
    return {
        money,
        params,
        // The French engine's explanations keep their own number formats (`fr.<key>`)
        step: step => (step.key.startsWith('fr.') ? t(`tax:declaration.explanations.${step.key.slice(3)}`, step.params ?? {}) : t(`tax:report.steps.${step.key}`, params(step.params))),
        anomaly: ({ key, params: raw, transactionIds }) => ({
            title: t(`tax:report.anomalies.${key}.title`),
            text: t(`tax:report.anomalies.${key}.text`, { ...params(raw), count: typeof raw?.count === 'number' ? raw.count : transactionIds.length }),
        }),
        box: box => boxText(box, t, day => formatLocalizedDay(day, language)),
    };
}

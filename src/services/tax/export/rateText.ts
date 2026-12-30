/** A value of the registry in words, one line for each row of a scale (Epic E59 — TGLA-393). Read by the page and the AI tools. */
import { formatShortCurrency } from '../../../utils/currency';
import { formatLocalizedDay } from '../../../utils/date';
import type { RateValue } from '../registry/rateCorrections';
import type { RegistryParam } from '../registry/schema';
import type { ReportTranslate } from './reportText';

type Bracket = Extract<RegistryParam, { kind: 'brackets' }>['value'][number];

export function rateText(t: ReportTranslate, language: string, currency: string, param: RegistryParam, value?: RateValue): string[] {
    const percent = (rate: number): string => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 3 }).format(rate);
    const money = (amount: number): string => formatShortCurrency(amount, currency, language);
    const dated = <T extends { from: string }>(items: readonly T[], show: (item: T) => string): string[] =>
        items.map((item, index) => (index === 0 && items.length === 1 ? show(item) : t('tax:rates.value.dated', { date: formatLocalizedDay(item.from, language), value: show(item) })));
    if (param.kind === 'ratio') return [`${param.numerator}/${param.denominator}`];
    if (param.kind === 'period') {
        const from = formatLocalizedDay(param.start, language);
        return [
            param.end ? t('tax:rates.value.during', { from, to: formatLocalizedDay(param.end, language) }) : t('tax:rates.value.since', { from }),
            ...(param.pending ? [t('tax:rates.value.pending')] : []),
        ];
    }
    const shown = value ?? param.value;
    switch (param.kind) {
        case 'rate': return [percent(shown as number)];
        case 'amount': return [money(shown as number)];
        case 'count': return [t(`tax:rates.value.${param.unit}`, { count: shown as number })];
        case 'schedule': return dated(shown as Array<{ from: string; rate: number }>, ({ rate }) => percent(rate));
        case 'amountSchedule': return dated(shown as Array<{ from: string; amount: number }>, ({ amount }) => money(amount));
        case 'brackets': {
            const { unit } = param;
            const bound = (from: number): string => (unit ? t(`tax:rates.value.${unit}`, { count: from }) : money(from));
            return (shown as Bracket[]).map(({ from, to, rate }) => (to === null
                ? t('tax:rates.value.above', { from: bound(from), rate: percent(rate) })
                : t('tax:rates.value.between', { from: bound(from), to: bound(to), rate: percent(rate) })));
        }
    }
}

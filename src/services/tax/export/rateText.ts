/** A value of the registry in words, one line for each row of a scale (Epic E59 — TGLA-393). Read by the page and the AI tools. */
import { formatCurrency } from '../../../utils/currency';
import { formatLocalizedDay } from '../../../utils/date';
import type { RateValue } from '../registry/rateCorrections';
import type { RegistryParam } from '../registry/schema';
import type { ReportTranslate } from './reportText';

type Bracket = Extract<RegistryParam, { kind: 'brackets' }>['value'][number];

export function rateText(t: ReportTranslate, language: string, currency: string, param: RegistryParam, value?: RateValue): string[] {
    const percent = (rate: number): string => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 3 }).format(rate);
    const money = (amount: number): string => formatCurrency(amount, currency, language, { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 });
    const dated = <T extends { from: string }>(items: readonly T[], show: (item: T) => string): string[] =>
        items.map((item, index) => (index === 0 && items.length === 1 ? show(item) : t('tax:rates.value.dated', { date: formatLocalizedDay(item.from, language), value: show(item) })));
    if (param.kind === 'ratio') return [`${param.numerator}/${param.denominator}`];
    const shown = value ?? param.value;
    switch (param.kind) {
        case 'rate': return [percent(shown as number)];
        case 'amount': return [money(shown as number)];
        case 'count': return [t(`tax:rates.value.${param.unit}`, { count: shown as number })];
        case 'schedule': return dated(shown as Array<{ from: string; rate: number }>, ({ rate }) => percent(rate));
        case 'amountSchedule': return dated(shown as Array<{ from: string; amount: number }>, ({ amount }) => money(amount));
        case 'brackets': return (shown as Bracket[]).map(({ from, to, rate }) => (to === null
            ? t('tax:rates.value.above', { from: money(from), rate: percent(rate) })
            : t('tax:rates.value.between', { from: money(from), to: money(to), rate: percent(rate) })));
    }
}

/**
 * What each monthly payment is made of, year by year (TGLA-332): capital repaid, interest and borrower insurance
 * stacked in one bar per year, in the comparison palette (none of them is a gain or a loss). The top of each bar
 * is rounded, like the other bar charts of the app.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ANIMATION_DURATION_MS, ANIMATION_EASING } from '../../constants/animations';
import { getComparisonSeriesTokens } from '../../constants/themeTokens';
import { formatCurrency } from '../../utils/currency';
import type { PaymentBreakdownPoint } from '../../services/liabilities/liabilityService';
import { CHART_AXIS_TICK, CHART_GRID } from '../../constants/charts';
import { chartAnimationActive } from '../../services/preferences/motionPreferences';

const PARTS = ['principal', 'interest', 'insurance'] as const;
type Part = typeof PARTS[number];
// Rounded top, slightly rounded base: the same look as the dashboard's cash flow bars
const TOP_RADIUS: [number, number, number, number] = [5, 5, 0, 0];
const BASE_RADIUS: [number, number, number, number] = [0, 0, 2, 2];

export const PAYMENT_PART_COLORS: Record<Part, string> = {
    principal: getComparisonSeriesTokens(0).cssVar,
    interest: getComparisonSeriesTokens(1).cssVar,
    insurance: getComparisonSeriesTokens(2).cssVar,
};

export interface PaymentBreakdownChartProps {
    data: PaymentBreakdownPoint[];
    currency: string;
    locale: string;
}

const BreakdownTooltip: React.FC<{
    active?: boolean;
    payload?: ReadonlyArray<{ payload?: PaymentBreakdownPoint }>;
    currency: string;
    locale: string;
}> = ({ active, payload, currency, locale }) => {
    const { t } = useTranslation();
    const point = payload?.[0]?.payload;
    if (!active || !point) return null;
    const money = (value: number): string => formatCurrency(value, currency, locale, { maximumFractionDigits: 0 });
    return (
        <div className="rounded-xl border border-subtle bg-card p-3 text-xs space-y-1.5 min-w-48">
            <p className="font-semibold text-primary">{point.year}</p>
            {PARTS.map(part => (
                <p key={part} className="flex items-center justify-between gap-4">
                    <span className="flex items-center gap-2 text-secondary">
                        <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: PAYMENT_PART_COLORS[part] }} />
                        {t(`liabilities:breakdown.${part}`)}
                    </span>
                    <span className="font-semibold tabular-nums text-primary">{money(point[part])}</span>
                </p>
            ))}
            <p className="flex items-center justify-between gap-4 pt-1.5 border-t border-subtle">
                <span className="text-secondary">{t('liabilities:breakdown.total')}</span>
                <span className="font-bold tabular-nums text-primary">{money(point.principal + point.interest + point.insurance)}</span>
            </p>
        </div>
    );
};

export const PaymentBreakdownChart: React.FC<PaymentBreakdownChartProps> = ({ data, currency, locale }) => {
    const hasInsurance = data.some(point => point.insurance > 0);
    const top: Part = hasInsurance ? 'insurance' : 'interest';
    const shown = PARTS.filter(part => part !== 'insurance' || hasInsurance);
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <CartesianGrid {...CHART_GRID} />
                <XAxis dataKey="year" tick={CHART_AXIS_TICK} axisLine={false} tickLine={false} minTickGap={16} />
                <YAxis tick={CHART_AXIS_TICK} axisLine={false} tickLine={false} width={64}
                    tickFormatter={(value: number) => formatCurrency(value, currency, locale, { notation: 'compact', maximumFractionDigits: 1 })} />
                <Tooltip cursor={{ fill: 'var(--bg-subtle)', radius: 4 }} content={<BreakdownTooltip currency={currency} locale={locale} />} />
                {shown.map(part => (
                    <Bar
                        key={part}
                        dataKey={part}
                        stackId="payment"
                        fill={PAYMENT_PART_COLORS[part]}
                        radius={part === top ? TOP_RADIUS : part === 'principal' ? BASE_RADIUS : 0}
                        isAnimationActive={chartAnimationActive()} animationDuration={ANIMATION_DURATION_MS}
                        animationEasing={ANIMATION_EASING}
                    />
                ))}
            </BarChart>
        </ResponsiveContainer>
    );
};

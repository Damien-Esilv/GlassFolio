/**
 * Capital due over time (TGLA-300): the months already behind drawn in the brand colour, the months to
 * come dashed, a "today" marker, and a tooltip in the user's language. Debt going down is progress, so
 * the curve uses the brand colour, not the loss red.
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ANIMATION_DURATION_MS, ANIMATION_EASING } from '../../constants/animations';
import { formatCurrency } from '../../utils/currency';
import { CHART_AXIS_TICK, CHART_GRID } from '../../constants/charts';
import { chartAnimationActive } from '../../services/preferences/motionPreferences';

const BRAND = 'var(--color-primary)';

interface CurvePoint { date: string; debt: number }
interface ChartPoint { date: string; debt: number; paid: number | null; projected: number | null }

export interface DebtCurveChartProps {
    data: CurvePoint[];
    /** Today, YYYY-MM-DD: the line between what is behind and what is to come */
    today: string;
    currency: string;
    locale: string;
}

/** Splits the curve at today; the point just before today starts the dashed part, so the two lines meet. */
export function splitAtToday(data: CurvePoint[], today: string): ChartPoint[] {
    const lastPast = data.reduce((found, point, index) => (point.date <= today ? index : found), -1);
    return data.map((point, index) => ({
        ...point,
        paid: index <= lastPast ? point.debt : null,
        projected: index >= Math.max(lastPast, 0) ? point.debt : null,
    }));
}

const DebtTooltip: React.FC<{
    active?: boolean;
    payload?: ReadonlyArray<{ payload?: ChartPoint }>;
    currency: string;
    locale: string;
    today: string;
}> = ({ active, payload, currency, locale, today }) => {
    const { t } = useTranslation();
    const point = payload?.[0]?.payload;
    if (!active || !point) return null;
    const when = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(`${point.date.slice(0, 10)}T00:00:00Z`));
    return (
        <div className="bg-card border border-border px-3 py-2 rounded-xl text-xs">
            <p className="text-xs text-tertiary first-letter:uppercase">{when}{point.date > today ? ` · ${t('liabilities:chart.projected')}` : ''}</p>
            <p className="text-tertiary">{t('liabilities:chart.remaining')}</p>
            <p className="text-sm font-bold text-primary tabular-nums">
                {formatCurrency(point.debt, currency, locale, { maximumFractionDigits: 0 })}
            </p>
        </div>
    );
};

export const DebtCurveChart: React.FC<DebtCurveChartProps> = ({ data, today, currency, locale }) => {
    const { t } = useTranslation();
    const points = useMemo(() => splitAtToday(data, today), [data, today]);
    const todayPoint = useMemo(() => [...points].reverse().find(point => point.date <= today)?.date, [points, today]);
    const compact = useMemo(
        () => new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 0 }),
        [locale, currency],
    );
    const year = (value: string): string => value.slice(0, 4);

    return (
        <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 24, right: 12, left: 0, bottom: 0 }}>
                <defs>
                    <linearGradient id="debtPaidFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={BRAND} stopOpacity={0.3} />
                        <stop offset="95%" stopColor={BRAND} stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="debtProjectedFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={BRAND} stopOpacity={0.1} />
                        <stop offset="95%" stopColor={BRAND} stopOpacity={0} />
                    </linearGradient>
                </defs>
                <CartesianGrid {...CHART_GRID} />
                <XAxis
                    dataKey="date"
                    tickFormatter={year}
                    axisLine={false}
                    tickLine={false}
                    tick={CHART_AXIS_TICK}
                    interval="preserveStartEnd"
                    minTickGap={48}
                    dy={8}
                />
                <YAxis
                    tickFormatter={(value: number) => compact.format(value)}
                    axisLine={false}
                    tickLine={false}
                    tick={CHART_AXIS_TICK}
                    width={64}
                />
                <Tooltip
                    content={({ active, payload }) => (
                        <DebtTooltip active={active} payload={payload as ReadonlyArray<{ payload?: ChartPoint }>} currency={currency} locale={locale} today={today} />
                    )}
                    cursor={{ stroke: BRAND, strokeWidth: 1, strokeDasharray: '5 5' }}
                />
                {todayPoint && (
                    <ReferenceLine
                        x={todayPoint}
                        stroke="var(--text-tertiary)"
                        strokeDasharray="2 4"
                        label={{ value: t('liabilities:chart.today'), position: 'top', fill: 'var(--text-tertiary)', fontSize: 12 }}
                    />
                )}
                <Area
                    type="monotone"
                    dataKey="projected"
                    stroke={BRAND}
                    strokeOpacity={0.55}
                    strokeWidth={2}
                    strokeDasharray="6 5"
                    fill="url(#debtProjectedFill)"
                    connectNulls={false}
                    dot={false}
                    activeDot={{ r: 4, fill: BRAND, strokeWidth: 0 }}
                    isAnimationActive={chartAnimationActive()}
                    animationDuration={ANIMATION_DURATION_MS}
                    animationEasing={ANIMATION_EASING}
                />
                <Area
                    type="monotone"
                    dataKey="paid"
                    stroke={BRAND}
                    strokeWidth={3}
                    fill="url(#debtPaidFill)"
                    connectNulls={false}
                    dot={false}
                    activeDot={{ r: 5, fill: BRAND, strokeWidth: 0 }}
                    isAnimationActive={chartAnimationActive()}
                    animationDuration={ANIMATION_DURATION_MS}
                    animationEasing={ANIMATION_EASING}
                />
            </AreaChart>
        </ResponsiveContainer>
    );
};

export default DebtCurveChart;

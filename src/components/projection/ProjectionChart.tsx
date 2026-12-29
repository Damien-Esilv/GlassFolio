/**
 * Net value of each chosen scenario year by year (Epic E43 — TGLA-320): one plain line per scenario, in the
 * comparison palette (no gain/loss colours, no gradient), drawn with the app's animation timing.
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ANIMATION_DURATION_MS, ANIMATION_EASING } from '../../constants/animations';
import { formatCurrency } from '../../utils/currency';
import { CHART_AXIS_TICK, CHART_GRID } from '../../constants/charts';
import { chartAnimationActive } from '../../services/preferences/motionPreferences';


export interface ProjectionSeries {
    id: string;
    label: string;
    color: string;
    /** Value to draw for each year, index = year */
    values: number[];
}

export interface ProjectionChartProps {
    series: ProjectionSeries[];
    /** Paid in for each year, drawn dashed as the reference */
    contributed: number[];
    currency: string;
    locale: string;
}

type Row = Record<string, number>;

const ProjectionTooltip: React.FC<{
    active?: boolean;
    payload?: ReadonlyArray<{ dataKey?: string | number; value?: number; color?: string; name?: string }>;
    label?: number;
    currency: string;
    locale: string;
}> = ({ active, payload, label, currency, locale }) => {
    const { t } = useTranslation();
    if (!active || !payload?.length) return null;
    const sorted = [...payload].sort((a, b) => Number(b.value ?? 0) - Number(a.value ?? 0));
    return (
        <div className="bg-card border border-border px-3 py-2 rounded-xl text-xs space-y-1">
            <p className="text-xs text-tertiary">{t('projection:chart.year', { count: Number(label ?? 0) })}</p>
            {sorted.map(entry => (
                <p key={String(entry.dataKey)} className="flex items-center justify-between gap-4">
                    <span className="flex items-center gap-1.5 text-secondary">
                        <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} />
                        {entry.name}
                    </span>
                    <span className="font-bold text-primary tabular-nums">
                        {formatCurrency(Number(entry.value ?? 0), currency, locale, { maximumFractionDigits: 0 })}
                    </span>
                </p>
            ))}
        </div>
    );
};

export const ProjectionChart: React.FC<ProjectionChartProps> = ({ series, contributed, currency, locale }) => {
    const { t } = useTranslation();
    const rows = useMemo<Row[]>(() => contributed.map((paid, year) => {
        const row: Row = { year, contributed: paid };
        for (const line of series) row[line.id] = line.values[year] ?? 0;
        return row;
    }), [series, contributed]);
    const compact = useMemo(
        () => new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 0 }),
        [locale, currency],
    );

    return (
        <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid {...CHART_GRID} />
                <XAxis dataKey="year" axisLine={false} tickLine={false} tick={CHART_AXIS_TICK} tickFormatter={(year: number) => t('projection:chart.yearShort', { count: year })} interval="preserveStartEnd" minTickGap={32} />
                <YAxis axisLine={false} tickLine={false} tick={CHART_AXIS_TICK} width={64} tickFormatter={(value: number) => compact.format(value)} />
                <Tooltip content={<ProjectionTooltip currency={currency} locale={locale} />} cursor={{ stroke: 'var(--border-subtle)' }} />
                <Line
                    type="monotone"
                    dataKey="contributed"
                    name={t('projection:chart.contributed')}
                    stroke="var(--text-tertiary)"
                    strokeWidth={1.5}
                    strokeDasharray="6 5"
                    dot={false}
                    isAnimationActive={chartAnimationActive()}
                    animationDuration={ANIMATION_DURATION_MS}
                    animationEasing={ANIMATION_EASING}
                />
                {series.map(line => (
                    <Line
                        key={line.id}
                        type="monotone"
                        dataKey={line.id}
                        name={line.label}
                        stroke={line.color}
                        strokeWidth={2.5}
                        dot={false}
                        isAnimationActive={chartAnimationActive()}
                        animationDuration={ANIMATION_DURATION_MS}
                        animationEasing={ANIMATION_EASING}
                    />
                ))}
            </LineChart>
        </ResponsiveContainer>
    );
};

export default ProjectionChart;

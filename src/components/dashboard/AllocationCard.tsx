/**
 * Wealth allocation card of the dashboard (TGLA-283, reworked in TGLA-301): a donut with every class held,
 * and a short list (the largest classes, the rest folded into one line whose detail shows on hover). A
 * switch picks all assets, quoted assets only, or the assets valued by hand or estimated only.
 */
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import type { Position } from '../../types';
import AnimatedCounter from '../AnimatedCounter';
import { currencyService } from '../../services/currencyService';
import { getAssetClassConfig, getCanonicalAssetClass } from '../../constants/assetClasses';
import { AssetClassLabel } from '../icons/assets/AssetClassLabel';
import { ANIMATION_DURATION_MS, ANIMATION_EASING } from '../../constants/animations';
import { isFinancial } from '../../services/portfolio/wealthBreakdown';
import { chartAnimationActive } from '../../services/preferences/motionPreferences';

/** Classes listed one by one; with more than one class beyond this, the rest share one line. */
export const ALLOCATION_LISTED_CLASSES = 4;

export type AllocationView = 'all' | 'quoted' | 'unquoted';
const VIEWS: readonly AllocationView[] = ['all', 'quoted', 'unquoted'];

export interface AllocationItem {
    type: string;
    name: string;
    value: number;
    percentage: number;
    color: string;
}

/** Keeps the largest classes and folds the others into one group (never a group of a single class). */
export function groupAllocation(items: readonly AllocationItem[], listed: number = ALLOCATION_LISTED_CLASSES): { shown: AllocationItem[]; others: AllocationItem[] } {
    if (items.length <= listed + 1) return { shown: [...items], others: [] };
    return { shown: items.slice(0, listed), others: items.slice(listed) };
}

const pickPositions = (positions: readonly Position[], view: AllocationView): Position[] => {
    if (view === 'quoted') return positions.filter(isFinancial);
    if (view === 'unquoted') return positions.filter(position => !isFinancial(position));
    return [...positions];
};

const Bar: React.FC<{ percentage: number; color: string; active: boolean }> = ({ percentage, color, active }) => (
    <div className="w-full bg-subtle rounded-full h-1.5 overflow-hidden">
        <div
            className="h-full rounded-full transition-[width,height]"
            style={{
                width: active ? `${percentage}%` : '0%',
                backgroundColor: color,
                transitionDuration: `${ANIMATION_DURATION_MS}ms`,
                transitionTimingFunction: ANIMATION_EASING,
            }}
        />
    </div>
);

export interface AllocationCardProps {
    positions: readonly Position[];
    currency: string;
    locale: string;
    /** True once the dashboard has loaded: bars grow in then */
    animate: boolean;
    className?: string;
}

export const AllocationCard: React.FC<AllocationCardProps> = ({ positions, currency, locale, animate, className = '' }) => {
    const { t } = useTranslation(['dashboard', 'portfolio']);
    const [view, setView] = useState<AllocationView>('all');
    const hasUnquoted = useMemo(() => positions.some(position => !isFinancial(position)), [positions]);
    const effectiveView: AllocationView = hasUnquoted ? view : 'all';

    const { items, total } = useMemo(() => {
        const totals = new Map<string, number>();
        for (const position of pickPositions(positions, effectiveView)) {
            const value = currencyService.convertAmount(position.marketValue, position.currency || 'EUR', currency);
            if (!(value > 0)) continue;
            const id = getCanonicalAssetClass(position.type);
            totals.set(id, (totals.get(id) ?? 0) + value);
        }
        const sum = [...totals.values()].reduce((acc, value) => acc + value, 0);
        const list: AllocationItem[] = sum > 0
            ? [...totals.entries()].map(([type, value]) => {
                const config = getAssetClassConfig(type);
                return {
                    type,
                    name: t(`portfolio:categories.${config.i18nKey}`, { defaultValue: type }),
                    value,
                    percentage: (value / sum) * 100,
                    color: config.hex,
                };
            }).sort((a, b) => b.value - a.value)
            : [];
        return { items: list, total: sum };
    }, [positions, effectiveView, currency, t]);

    const { shown, others } = groupAllocation(items);
    const othersShare = others.reduce((sum, item) => sum + item.percentage, 0);
    const percent = (value: number): string => `${value.toLocaleString(locale, { maximumFractionDigits: 1 })} %`;

    return (
        <div className={`@container rounded-2xl bg-card p-6 border border-border flex flex-col ${className}`}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-2">
                <h3 className="text-secondary text-sm font-medium">{t('dashboard:assetAllocation')}</h3>
                {hasUnquoted && (
                    <div role="radiogroup" aria-label={t('dashboard:wealth.viewLabel')} className="flex gap-0.5 p-0.5 bg-subtle rounded-lg">
                        {VIEWS.map(option => (
                            <button
                                key={option}
                                type="button"
                                role="radio"
                                aria-checked={effectiveView === option}
                                onClick={() => setView(option)}
                                title={t(`dashboard:wealth.views.${option}Hint`)}
                                className={`px-2 py-0.5 text-xs rounded-md font-bold transition-colors duration-150 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${effectiveView === option ? 'bg-card text-primary' : 'text-tertiary hover:text-secondary'}`}
                            >
                                {t(`dashboard:wealth.views.${option}`)}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {items.length === 0 ? (
                <p className="text-tertiary text-xs my-auto text-center min-h-[10.5rem] flex items-center justify-center">{t('dashboard:noAssetsAllocation')}</p>
            ) : (
                // Side by side only when the card has room for both
                <div className="flex flex-col @[18rem]:flex-row items-center gap-4 my-auto">
                    <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                        <ResponsiveContainer width="100%" height="100%">
                            <PieChart>
                                {/* Slices are parted by a stroke in the card colour: a gap of even width from the inner to
                                    the outer edge (an angular padding makes it narrower inside than outside). */}
                                <Pie
                                    data={items}
                                    innerRadius={44}
                                    outerRadius={64}
                                    paddingAngle={0}
                                    dataKey="value"
                                    nameKey="name"
                                    stroke="var(--bg-card)"
                                    strokeWidth={items.length > 1 ? 3 : 0}
                                    isAnimationActive={chartAnimationActive()}
                                    animationDuration={ANIMATION_DURATION_MS}
                                    animationEasing={ANIMATION_EASING}
                                    animationBegin={0}
                                >
                                    {items.map(entry => (
                                        <Cell key={entry.type} fill={entry.color} />
                                    ))}
                                </Pie>
                                <Tooltip
                                    wrapperStyle={{ zIndex: 20 }}
                                    content={({ active, payload }) => {
                                        const item = payload?.[0]?.payload as AllocationItem | undefined;
                                        if (!active || !item) return null;
                                        return (
                                            <div className="bg-card border border-border px-3 py-2 rounded-xl text-xs whitespace-nowrap">
                                                <p className="flex items-center gap-1.5 text-secondary">
                                                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
                                                    {item.name}
                                                </p>
                                                <p className="text-sm font-bold text-primary tabular-nums">{percent(item.percentage)}</p>
                                            </div>
                                        );
                                    }}
                                />
                            </PieChart>
                        </ResponsiveContainer>
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                            <span className="text-xs font-bold text-primary truncate max-w-full">
                                <AnimatedCounter value={total} currency={currency} locale={locale} options={{ maximumFractionDigits: 0 }} />
                            </span>
                            <span className="text-xs text-tertiary font-bold">{t('dashboard:total')}</span>
                        </div>
                    </div>

                    {/* Room for five lines whatever the view: switching All / Quoted / Unquoted never changes the card height */}
                    <div className="flex-1 w-full min-w-0 space-y-2 min-h-[10.5rem] flex flex-col justify-center" data-testid="allocation-list">
                        {shown.map(item => (
                            <div key={item.type} className="space-y-1">
                                <div className="flex justify-between gap-2 text-xs font-bold">
                                    <AssetClassLabel type={item.type} label={item.name} className="text-secondary" />
                                    <span className="text-primary tabular-nums">{percent(item.percentage)}</span>
                                </div>
                                <Bar percentage={item.percentage} color={item.color} active={animate} />
                            </div>
                        ))}
                        {others.length > 0 && (
                            <div className="group relative space-y-1 rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary" tabIndex={0} aria-describedby="allocation-others-detail" data-testid="allocation-others">
                                <div className="flex justify-between gap-2 text-xs font-bold">
                                    <span className="text-secondary truncate">
                                        {t('dashboard:wealth.otherClasses', { count: others.length })}
                                    </span>
                                    <span className="text-primary tabular-nums">{percent(othersShare)}</span>
                                </div>
                                <div className="flex w-full h-1.5 rounded-full overflow-hidden bg-subtle">
                                    {others.map(item => (
                                        <div
                                            key={item.type}
                                            className="h-full transition-[width,height]"
                                            style={{
                                                width: animate ? `${item.percentage}%` : '0%',
                                                backgroundColor: item.color,
                                                transitionDuration: `${ANIMATION_DURATION_MS}ms`,
                                                transitionTimingFunction: ANIMATION_EASING,
                                            }}
                                        />
                                    ))}
                                </div>
                                <div
                                    id="allocation-others-detail"
                                    role="tooltip"
                                    className="invisible group-hover:visible group-focus:visible absolute right-0 bottom-full mb-2 z-20 min-w-52 bg-card border border-border px-3 py-2 rounded-xl shadow-float space-y-1"
                                >
                                    {others.map(item => (
                                        <p key={item.type} className="flex items-center justify-between gap-3 text-xs">
                                            <span className="flex items-center gap-1.5 text-secondary whitespace-nowrap">
                                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} aria-hidden="true" />
                                                {item.name}
                                            </span>
                                            <span className="font-bold text-primary tabular-nums">{percent(item.percentage)}</span>
                                        </p>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default AllocationCard;

/**
 * "When could I retire?" (Epic E43 — TGLA-320): for each chosen scenario, the first age at which the projected
 * savings, after the exit tax and in today's money, pay the wanted income with the chosen withdrawal rate.
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Hourglass } from 'lucide-react';
import { staggerDelayMs } from '../../constants/animations';
import { getComparisonSeriesTokens } from '../../constants/themeTokens';
import { TrendValue } from '../ui/TrendValue';
import { RETIREMENT_AGE_RANGE, RETIREMENT_MAX_AGE, WITHDRAWAL_RATE_RANGE, type ProjectionScenario } from '../../config/projectionScenarios';
import type { ProjectionSettings } from '../../services/projection/projectionEngine';
import { estimateRetirement, type RetirementEstimate, type RetirementSettings } from '../../services/projection/retirementEngine';

const card = 'rounded-2xl bg-card p-6 shadow-lg border border-border';
const field = 'w-full rounded-lg px-3 py-2 text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const label = 'block text-xs font-semibold text-secondary mb-1';

const toNumber = (value: string): number => {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
};
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export interface RetirementRun { scenario: ProjectionScenario; colorIndex: number }

interface Props {
    runs: RetirementRun[];
    settings: ProjectionSettings;
    retirement: RetirementSettings;
    onChange: (retirement: RetirementSettings) => void;
    money: (value: number) => string;
}

export const RetirementCard: React.FC<Props> = ({ runs, settings, retirement, onChange, money }) => {
    const { t } = useTranslation();
    const estimates = useMemo<Array<RetirementRun & { estimate: RetirementEstimate }>>(
        () => runs.map(run => ({ ...run, estimate: estimateRetirement(run.scenario, settings, retirement) })),
        [runs, settings, retirement],
    );
    const reference = estimates.find(entry => entry.scenario.group === 'bank' && entry.estimate.age !== null);
    const set = (patch: Partial<RetirementSettings>): void => onChange({ ...retirement, ...patch });

    return (
        <section className={`${card} @container space-y-4`} aria-labelledby="projection-retirement" data-testid="projection-retirement">
            <div className="space-y-1">
                <h2 id="projection-retirement" className="flex items-center gap-2 text-sm font-bold text-primary">
                    <Hourglass size={16} className="text-primary" /> {t('projection:retirement.title')}
                </h2>
                <p className="text-xs text-secondary">{t('projection:retirement.hint')}</p>
            </div>
            <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-5 gap-4">
                <label>
                    <span className={label}>{t('projection:retirement.currentAge')}</span>
                    <input className={field} inputMode="numeric" value={String(retirement.currentAge)}
                        onChange={event => set({ currentAge: clamp(Math.round(toNumber(event.target.value)), RETIREMENT_AGE_RANGE.min, RETIREMENT_AGE_RANGE.max) })} />
                </label>
                <label>
                    <span className={label}>{t('projection:retirement.income')}</span>
                    <input className={field} inputMode="decimal" value={String(retirement.monthlyIncome)}
                        onChange={event => set({ monthlyIncome: Math.max(0, toNumber(event.target.value)) })} />
                </label>
                <label>
                    <span className={label}>{t('projection:retirement.pension')}</span>
                    <input className={field} inputMode="decimal" value={String(retirement.monthlyPension)}
                        onChange={event => set({ monthlyPension: Math.max(0, toNumber(event.target.value)) })} />
                </label>
                <label>
                    <span className={label}>{t('projection:retirement.pensionAge')}</span>
                    <input className={field} inputMode="numeric" value={String(retirement.pensionAge)}
                        onChange={event => set({ pensionAge: clamp(Math.round(toNumber(event.target.value)), 50, RETIREMENT_MAX_AGE) })} />
                </label>
                <label>
                    <span className={label}>{t('projection:retirement.withdrawalRate')}</span>
                    <input className={field} inputMode="decimal" value={String(retirement.withdrawalRatePct)}
                        onChange={event => set({ withdrawalRatePct: clamp(toNumber(event.target.value), WITHDRAWAL_RATE_RANGE.min, WITHDRAWAL_RATE_RANGE.max) })} />
                </label>
            </div>
            <ul className="divide-y divide-subtle">
                {estimates.map(({ scenario, colorIndex, estimate }, index) => (
                    <li key={scenario.id} className="flex flex-wrap items-center justify-between gap-3 py-3 animate-row-in" style={{ animationDelay: `${staggerDelayMs(index)}ms` }}>
                        <span className="flex items-center gap-2 text-sm font-semibold text-primary">
                            <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: getComparisonSeriesTokens(colorIndex).cssVar }} />
                            {t(`projection:scenarios.${scenario.id}.name`)}
                        </span>
                        <span className="text-right">
                            <span className="block text-sm font-bold text-primary" data-testid={`retirement-age-${scenario.id}`}>
                                {estimate.age === null
                                    ? t('projection:retirement.notBefore', { age: RETIREMENT_MAX_AGE })
                                    : estimate.age <= retirement.currentAge
                                        ? t('projection:retirement.already')
                                        : t('projection:retirement.age', { age: estimate.age, count: estimate.age - retirement.currentAge })}
                            </span>
                            <span className="block text-xs text-tertiary">
                                {t('projection:retirement.capital', { needed: money(estimate.capitalNeeded), reached: money(estimate.capitalReached) })}
                            </span>
                            {reference && reference !== estimates[index] && estimate.age !== null && reference.estimate.age !== null && estimate.age !== reference.estimate.age && (
                                <span className="flex items-center justify-end gap-1 text-xs text-tertiary">
                                    <TrendValue value={estimate.age - reference.estimate.age} format="number" decimals={0} goodDirection="down" showIcon={false} className="text-xs" />
                                    {t('projection:retirement.versus', { name: t(`projection:scenarios.${reference.scenario.id}.name`) })}
                                </span>
                            )}
                        </span>
                    </li>
                ))}
            </ul>
            <p className="text-xs text-tertiary">{t('projection:retirement.note')}</p>
        </section>
    );
};

/**
 * "When could I retire?" (Epic E43 — TGLA-320, reworked in TGLA-333): for each chosen scenario, the first age at
 * which the projected savings, after the exit tax and in today's money, pay the wanted income with the chosen
 * withdrawal rate. Settings on the left, the result of each scenario on the right; nothing fades in.
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Hourglass } from 'lucide-react';
import { getComparisonSeriesTokens } from '../../constants/themeTokens';
import { TrendValue } from '../ui/TrendValue';
import { NumberStepper } from '../ui/NumberStepper';
import { RETIREMENT_AGE_RANGE, RETIREMENT_MAX_AGE, WITHDRAWAL_RATE_RANGE, type ProjectionScenario } from '../../config/projectionScenarios';
import type { ProjectionSettings } from '../../services/projection/projectionEngine';
import { estimateRetirement, type RetirementEstimate, type RetirementSettings } from '../../services/projection/retirementEngine';

const card = 'rounded-2xl bg-card p-6 shadow-lg border border-border';

export interface RetirementRun { scenario: ProjectionScenario; colorIndex: number }

interface Props {
    runs: RetirementRun[];
    /** Scenario the other ages are compared with ("My portfolio", else the first one) */
    referenceId?: string;
    settings: ProjectionSettings;
    retirement: RetirementSettings;
    onChange: (retirement: RetirementSettings) => void;
    money: (value: number) => string;
    currencySymbol: string;
}

export const RetirementCard: React.FC<Props> = ({ runs, referenceId, settings, retirement, onChange, money, currencySymbol }) => {
    const { t } = useTranslation();
    const estimates = useMemo<Array<RetirementRun & { estimate: RetirementEstimate }>>(
        () => runs.map(run => ({ ...run, estimate: estimateRetirement(run.scenario, settings, retirement) })),
        [runs, settings, retirement],
    );
    const reference = estimates.find(entry => entry.scenario.id === referenceId) ?? estimates[0];
    const set = (patch: Partial<RetirementSettings>): void => onChange({ ...retirement, ...patch });
    const years = t('projection:retirement.unitAge');

    return (
        <section className={`${card} @container space-y-4`} aria-labelledby="projection-retirement" data-testid="projection-retirement">
            <div className="space-y-1">
                <h2 id="projection-retirement" className="flex items-center gap-2 text-sm font-bold text-primary">
                    <Hourglass size={16} className="text-primary" /> {t('projection:retirement.title')}
                </h2>
                <p className="text-xs text-secondary">{t('projection:retirement.hint')}</p>
            </div>
            <div className="grid grid-cols-1 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-8">
                <div className="space-y-4 @4xl:pr-8 @4xl:border-r @4xl:border-subtle">
                    <h3 className="text-xs font-semibold text-tertiary uppercase tracking-wide">{t('projection:retirement.paramsTitle')}</h3>
                    <div className="grid grid-cols-1 @md:grid-cols-2 gap-4 items-end">
                        <NumberStepper label={t('projection:retirement.currentAge')} value={retirement.currentAge} onChange={currentAge => set({ currentAge })} min={RETIREMENT_AGE_RANGE.min} max={RETIREMENT_AGE_RANGE.max} decimals={0} suffix={years} />
                        <NumberStepper label={t('projection:retirement.pensionAge')} value={retirement.pensionAge} onChange={pensionAge => set({ pensionAge })} min={50} max={RETIREMENT_MAX_AGE} decimals={0} suffix={years} />
                    </div>
                    <NumberStepper label={t('projection:retirement.income')} value={retirement.monthlyIncome} onChange={monthlyIncome => set({ monthlyIncome })} min={0} step={100} decimals={0} suffix={currencySymbol} />
                    <NumberStepper label={t('projection:retirement.pension')} value={retirement.monthlyPension} onChange={monthlyPension => set({ monthlyPension })} min={0} step={100} decimals={0} suffix={currencySymbol} />
                    <NumberStepper label={t('projection:retirement.withdrawalRate')} info={t('projection:retirement.withdrawalInfo')} value={retirement.withdrawalRatePct} onChange={withdrawalRatePct => set({ withdrawalRatePct })} min={WITHDRAWAL_RATE_RANGE.min} max={WITHDRAWAL_RATE_RANGE.max} step={0.25} decimals={2} suffix="%" />
                </div>
                <div className="space-y-2 min-w-0">
                    <h3 className="text-xs font-semibold text-tertiary uppercase tracking-wide">{t('projection:retirement.resultsTitle')}</h3>
                    <ul className="divide-y divide-subtle">
                        {estimates.map(entry => {
                            const { scenario, colorIndex, estimate } = entry;
                            return (
                                <li key={scenario.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                                    <span className="flex items-center gap-2 text-sm font-semibold text-primary">
                                        <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: getComparisonSeriesTokens(colorIndex).cssVar }} />
                                        {t(`projection:scenarios.${scenario.id}.name`)}
                                    </span>
                                    <span className="text-right">
                                        <span className="block text-base font-bold text-primary" data-testid={`retirement-age-${scenario.id}`}>
                                            {estimate.age === null
                                                ? t('projection:retirement.notBefore', { age: RETIREMENT_MAX_AGE })
                                                : estimate.age <= retirement.currentAge
                                                    ? t('projection:retirement.already')
                                                    : t('projection:retirement.age', { age: estimate.age, count: estimate.age - retirement.currentAge })}
                                        </span>
                                        <span className="block text-xs text-tertiary">
                                            {t('projection:retirement.capital', { needed: money(estimate.capitalNeeded), reached: money(estimate.capitalReached) })}
                                        </span>
                                        {reference && reference !== entry && estimate.age !== null && reference.estimate.age !== null && estimate.age !== reference.estimate.age && (
                                            <span className="flex items-center justify-end gap-1 text-xs text-tertiary">
                                                <TrendValue value={estimate.age - reference.estimate.age} format="number" decimals={0} goodDirection="down" showIcon={false} className="text-xs" />
                                                {t('projection:retirement.versus', { name: t(`projection:scenarios.${reference.scenario.id}.name`) })}
                                            </span>
                                        )}
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            </div>
            <p className="text-xs text-tertiary">{t('projection:retirement.note')}</p>
        </section>
    );
};

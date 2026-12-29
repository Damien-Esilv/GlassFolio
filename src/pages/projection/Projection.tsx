/**
 * Wealth projection page (Epic E43 — TGLA-320, reworked in TGLA-333): grows today's portfolio and a monthly
 * contribution over 5 to 30 years, after fees and after the tax due at withdrawal. The user's own allocation
 * ("My portfolio": each asset class held with a long-run return) is the reference; savings accounts, bank offers
 * and low-cost ETFs can be added to compare. Every assumption can be changed; nothing here is advice.
 *
 * Layout: settings on the left, the headline result and the chart on the right, then the allocation, the
 * scenarios, the table by horizon and the retirement estimate. Cards appear at once, without any fade.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { AlertTriangle, Landmark, RotateCcw } from 'lucide-react';
import './projectionI18n';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { getComparisonSeriesTokens } from '../../constants/themeTokens';
import { ASSET_CLASSES_CONFIG, getCanonicalAssetClass } from '../../constants/assetClasses';
import { TrendValue } from '../../components/ui/TrendValue';
import { InfoTip } from '../../components/ui/InfoTip';
import { NumberStepper } from '../../components/ui/NumberStepper';
import { SkeletonBlock, SkeletonChart, SkeletonFigure, SkeletonRegion } from '../../components/ui/skeleton/Skeleton';
import { ProjectionChart, type ProjectionSeries } from '../../components/projection/ProjectionChart';
import { RetirementCard } from '../../components/projection/RetirementCard';
import { currencyService } from '../../services/currencyService';
import { formatCurrency } from '../../utils/currency';
import {
    MY_ALLOCATION_ID,
    PROJECTION_HORIZONS,
    PROJECTION_MAX_YEARS,
    PROJECTION_MIN_YEARS,
    PROJECTION_SCENARIOS,
    type ProjectionScenario,
    type ProjectionWrapper,
} from '../../config/projectionScenarios';
import {
    projectScenario,
    resolveScenario,
    type ProjectionResult,
    type ProjectionSettings,
} from '../../services/projection/projectionEngine';
import { allocationSlices, blendedReturn, type AllocationSettings } from '../../services/projection/allocationScenario';
import { defaultProjectionSettings, parseAllocationSettings, parseRetirementSettings, projectionService } from '../../services/projection/projectionService';

const card = 'rounded-2xl bg-card p-6 border border-border';
const field = 'w-full rounded-lg px-3 py-2.5 text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const smallField = 'w-20 rounded-lg px-2 py-1 text-xs text-right bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const ghostButton = 'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs border border-subtle text-secondary hover:text-primary hover:bg-subtle';
const SAVE_DEBOUNCE_MS = 400;
const ALLOCATION_WRAPPERS: readonly ProjectionWrapper[] = ['cto', 'pea', 'life_insurance'];
const GROUPS = ['mine', 'bank', 'profiles'] as const;

const toNumber = (value: string): number => {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
};

interface ScenarioRun { scenario: ProjectionScenario; colorIndex: number; result: ProjectionResult }

const Projection: React.FC = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const { positions, isLoading: dataLoading } = useData();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const currency = user?.preferences?.currency || 'EUR';
    const [valueByClass, setValueByClass] = useState<Record<string, number> | null>(null);
    const [settings, setSettings] = useState<ProjectionSettings | null>(null);
    const [realTerms, setRealTerms] = useState(false);
    const loaded = useRef(false);

    // Wait for the positions: starting from an empty list would save a starting amount of 0
    useEffect(() => {
        if (dataLoading) return;
        let alive = true;
        (async () => {
            const rates = await currencyService.getExchangeRates([...new Set(positions.map(p => p.currency || 'EUR'))], currency);
            const byClass: Record<string, number> = {};
            for (const p of positions) {
                const value = currencyService.convertAmount(p.marketValue || 0, p.currency || 'EUR', currency, rates);
                const classId = getCanonicalAssetClass(p.type);
                byClass[classId] = (byClass[classId] ?? 0) + value;
            }
            if (alive) setValueByClass(byClass);
        })().catch(() => { if (alive) setValueByClass({}); });
        return () => { alive = false; };
    }, [positions, currency, dataLoading]);

    const portfolioValue = useMemo(
        () => (valueByClass ? Math.max(0, Math.round(Object.values(valueByClass).reduce((sum, value) => sum + value, 0))) : null),
        [valueByClass],
    );

    useEffect(() => {
        if (portfolioValue === null || loaded.current) return;
        loaded.current = true;
        let alive = true;
        projectionService.getSettings()
            .then(saved => { if (alive) setSettings(saved ?? defaultProjectionSettings(portfolioValue)); })
            .catch(() => { if (alive) setSettings(defaultProjectionSettings(portfolioValue)); });
        return () => { alive = false; };
    }, [portfolioValue]);

    const allocation = useMemo<AllocationSettings>(() => settings?.allocation ?? parseAllocationSettings(undefined), [settings?.allocation]);
    const slices = useMemo(() => allocationSlices(valueByClass ?? {}, allocation.returns), [valueByClass, allocation.returns]);
    const blended = useMemo(() => blendedReturn(slices), [slices]);

    // The weighted return is saved with the settings, so the AI tools project the same "My portfolio"
    useEffect(() => {
        if (!settings || slices.length === 0 || settings.allocation?.blendedReturnPct === blended) return;
        setSettings(current => (current ? { ...current, allocation: { ...allocation, blendedReturnPct: blended } } : current));
    }, [settings, slices.length, blended, allocation]);

    useEffect(() => {
        if (!settings) return;
        const timer = window.setTimeout(() => { void projectionService.saveSettings(settings); }, SAVE_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [settings]);

    const runs = useMemo<ScenarioRun[]>(() => {
        if (!settings) return [];
        return PROJECTION_SCENARIOS
            .map((base, colorIndex) => ({ scenario: resolveScenario(base, settings), colorIndex }))
            .filter(({ scenario }) => settings.scenarioIds.includes(scenario.id))
            .map(({ scenario, colorIndex }) => ({ scenario, colorIndex, result: projectScenario(scenario, settings) }));
    }, [settings]);

    if (!settings || portfolioValue === null) {
        return (
            <div className="space-y-6" data-testid="projection-page">
                <Header />
                <SkeletonRegion label={t('projection:loading')} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="rounded-2xl bg-card p-6 border border-border space-y-4">
                        {Array.from({ length: 4 }, (_, index) => <SkeletonBlock key={index} className="h-10 w-full" />)}
                    </div>
                    <div className="lg:col-span-2 rounded-2xl bg-card p-6 border border-border">
                        <SkeletonFigure className="mb-6" />
                        <SkeletonChart />
                    </div>
                </SkeletonRegion>
            </div>
        );
    }

    const update = (patch: Partial<ProjectionSettings>): void => setSettings(current => (current ? { ...current, ...patch } : current));
    const updateAllocation = (patch: Partial<AllocationSettings>): void => update({ allocation: { ...allocation, ...patch } });
    const toggleScenario = (id: string): void => {
        const chosen = settings.scenarioIds.includes(id)
            ? settings.scenarioIds.filter(entry => entry !== id)
            : [...settings.scenarioIds, id];
        if (chosen.length > 0) update({ scenarioIds: chosen });
    };
    const setOverride = (id: string, key: 'grossReturnPct' | 'annualFeesPct', value: string): void =>
        update({ overrides: { ...settings.overrides, [id]: { ...settings.overrides[id], [key]: toNumber(value) } } });
    const money = (value: number): string => formatCurrency(value, currency, locale, { maximumFractionDigits: 0 });
    const currencySymbol = new Intl.NumberFormat(locale, { style: 'currency', currency }).formatToParts(0).find(part => part.type === 'currency')?.value ?? currency;
    const valueOf = (run: ScenarioRun, year: number): number => {
        const point = run.result.points[Math.min(year, run.result.points.length - 1)];
        return realTerms ? point.netReal : point.net;
    };
    const scenarioName = (id: string): string => t(`projection:scenarios.${id}.name`);
    const classLabel = (classId: string): string => {
        const config = ASSET_CLASSES_CONFIG.find(entry => entry.id === classId);
        return config ? t(`portfolio:categories.${config.i18nKey}`, { defaultValue: classId }) : classId;
    };

    const contributed = runs[0]?.result.points.map(point => point.contributed) ?? [];
    const series: ProjectionSeries[] = runs.map(run => ({
        id: run.scenario.id,
        label: scenarioName(run.scenario.id),
        color: getComparisonSeriesTokens(run.colorIndex).cssVar,
        values: run.result.points.map(point => (realTerms ? point.netReal : point.net)),
    }));
    const horizons = [...new Set([...PROJECTION_HORIZONS.filter(year => year < settings.years), settings.years])];
    // The reference of every gap: "My portfolio" when it is chosen, else the first scenario of the table
    const reference = runs.find(run => run.scenario.id === MY_ALLOCATION_ID) ?? runs[0];
    const capRun = runs.find(run => run.result.depositCapYear !== null);
    const retirement = settings.retirement ?? parseRetirementSettings(undefined);

    // Headline: the reference scenario at the end of the projection
    const last = reference?.result.points[reference.result.points.length - 1];
    const deflator = last && last.net > 0 ? last.netReal / last.net : 1;
    const show = (value: number): number => (realTerms ? value * deflator : value);
    const headlineNet = last ? show(last.net) : 0;
    const monthlyIncome = (headlineNet * retirement.withdrawalRatePct) / 100 / 12;
    const legend = [
        { key: 'initial', value: show(settings.initial), color: 'var(--text-tertiary)' },
        { key: 'contributions', value: show(settings.monthlyContribution * 12 * settings.years), color: 'var(--text-secondary)' },
        { key: 'gains', value: last ? show(last.net - last.contributed) : 0, color: reference ? getComparisonSeriesTokens(reference.colorIndex).cssVar : 'var(--text-tertiary)' },
    ];

    return (
        <div className="space-y-6" data-testid="projection-page">
            <Header />

            <section className={`${card} @container`} aria-labelledby="projection-assumptions">
                <div className="grid grid-cols-1 @4xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-8">
                    <div className="space-y-4 @4xl:pr-8 @4xl:border-r @4xl:border-subtle">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <h2 id="projection-assumptions" className="text-sm font-bold text-primary">{t('projection:assumptions.title')}</h2>
                            <button type="button" className={ghostButton} onClick={() => update({ initial: portfolioValue })}>
                                <RotateCcw size={14} /> {t('projection:assumptions.usePortfolio', { value: money(portfolioValue) })}
                            </button>
                        </div>
                        <NumberStepper label={t('projection:assumptions.initial')} info={t('projection:assumptions.initialInfo')} value={settings.initial} onChange={initial => update({ initial })} min={0} step={1000} decimals={0} suffix={currencySymbol} />
                        <NumberStepper label={t('projection:assumptions.monthly')} value={settings.monthlyContribution} onChange={monthlyContribution => update({ monthlyContribution })} min={0} step={50} decimals={0} suffix={currencySymbol} />
                        <NumberStepper label={t('projection:assumptions.years')} value={settings.years} onChange={years => update({ years })} min={PROJECTION_MIN_YEARS} max={PROJECTION_MAX_YEARS} step={1} decimals={0} suffix={t('projection:assumptions.unitYears')} />
                        <div className="grid grid-cols-1 @md:grid-cols-2 gap-4 items-end">
                            <NumberStepper label={t('projection:assumptions.inflation')} info={t('projection:assumptions.inflationInfo')} value={settings.inflationPct} onChange={inflationPct => update({ inflationPct })} min={-5} max={20} step={0.1} decimals={1} suffix="%" />
                            <NumberStepper label={t('projection:assumptions.wrapperAge')} info={t('projection:assumptions.wrapperAgeInfo')} value={settings.wrapperAgeYears} onChange={wrapperAgeYears => update({ wrapperAgeYears })} min={0} max={100} step={1} decimals={0} suffix={t('projection:assumptions.unitYears')} />
                        </div>
                        <label className="flex items-center gap-2 text-sm text-secondary">
                            <input type="checkbox" checked={realTerms} onChange={event => setRealTerms(event.target.checked)} className="accent-primary" />
                            {t('projection:assumptions.realTerms')}
                        </label>
                    </div>

                    <div className="space-y-5 min-w-0" data-testid="projection-summary">
                        <div className="text-center space-y-2">
                            <p className="text-sm text-secondary">{t('projection:summary.title', { count: settings.years })}</p>
                            <p className="text-4xl font-bold tabular-nums text-primary">{money(headlineNet)}</p>
                            <p className="text-sm text-secondary">
                                <Trans i18nKey="projection:summary.passiveIncome" values={{ amount: money(monthlyIncome) }} components={{ strong: <strong className="text-primary" /> }} />
                            </p>
                            {reference && <p className="text-xs text-tertiary">{t('projection:summary.scenario', { name: scenarioName(reference.scenario.id) })}</p>}
                        </div>
                        <ul className="flex flex-wrap justify-center gap-2">
                            {legend.map(entry => (
                                <li key={entry.key} className="inline-flex items-center gap-2 rounded-full bg-subtle px-3 py-1.5 text-xs">
                                    <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} />
                                    <span className="text-secondary">{t(`projection:summary.${entry.key}`)}</span>
                                    <span className="font-semibold tabular-nums text-primary">{money(entry.value)}</span>
                                </li>
                            ))}
                        </ul>
                        <div className="space-y-1">
                            <h3 className="text-sm font-bold text-primary">{t('projection:chart.title')}</h3>
                            <p className="text-xs text-secondary">{t(realTerms ? 'projection:chart.hintReal' : 'projection:chart.hint')}</p>
                        </div>
                        <div className="h-72">
                            <ProjectionChart series={series} contributed={contributed} currency={currency} locale={locale} />
                        </div>
                        {last && (
                            <dl className="grid grid-cols-2 @2xl:grid-cols-4 gap-4 pt-4 border-t border-subtle text-center">
                                <Stat label={t('projection:summary.futureValue')} value={money(show(last.value))} />
                                <Stat label={t('projection:summary.gainPart')} value={money(show(last.value - last.contributed))} />
                                <Stat label={t('projection:summary.netValue')} value={money(headlineNet)} />
                                <Stat label={t('projection:summary.monthlyIncome')} value={money(monthlyIncome)} info={t('projection:summary.incomeInfo')} />
                            </dl>
                        )}
                    </div>
                </div>
            </section>

            <section className={`${card} @container space-y-4`} aria-labelledby="projection-allocation" data-testid="projection-allocation">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-3xl">
                        <h2 id="projection-allocation" className="text-sm font-bold text-primary">{t('projection:allocation.title')}</h2>
                        <p className="text-xs text-secondary">{t('projection:allocation.hint')}</p>
                    </div>
                    {slices.length > 0 && (
                        <button type="button" className={ghostButton} onClick={() => updateAllocation({ returns: {} })}>
                            <RotateCcw size={14} /> {t('projection:allocation.reset')}
                        </button>
                    )}
                </div>
                {slices.length === 0 ? (
                    <p className="text-sm text-secondary">{t('projection:allocation.empty')}</p>
                ) : (
                    <>
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                            {slices.map(slice => (
                                <span key={slice.classId} style={{ width: `${slice.weightPct}%`, backgroundColor: ASSET_CLASSES_CONFIG.find(entry => entry.id === slice.classId)?.hex ?? 'var(--text-tertiary)' }} />
                            ))}
                        </div>
                        <div className="grid grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-4 gap-4">
                            {slices.map(slice => (
                                <div key={slice.classId} className="space-y-1">
                                    <NumberStepper
                                        label={t('projection:allocation.returnOf', { name: classLabel(slice.classId) })}
                                        value={slice.returnPct}
                                        onChange={value => updateAllocation({ returns: { ...allocation.returns, [slice.classId]: value } })}
                                        min={-50}
                                        max={50}
                                        step={0.5}
                                        decimals={1}
                                        suffix="%"
                                    />
                                    <p className="text-xs text-tertiary tabular-nums">{t('projection:allocation.weight', { weight: slice.weightPct.toLocaleString(locale, { maximumFractionDigits: 1 }), value: money(slice.value) })}</p>
                                </div>
                            ))}
                        </div>
                        <div className="flex flex-wrap items-end justify-between gap-4 pt-4 border-t border-subtle">
                            <p className="text-sm font-semibold text-primary">{t('projection:allocation.blended', { value: blended.toLocaleString(locale, { maximumFractionDigits: 2 }) })}</p>
                            <label className="w-full @md:w-72 space-y-1.5">
                                <span className="block text-xs font-semibold text-secondary">{t('projection:allocation.wrapper')}</span>
                                <select className={field} value={allocation.wrapper} onChange={event => updateAllocation({ wrapper: event.target.value as ProjectionWrapper })}>
                                    {ALLOCATION_WRAPPERS.map(wrapper => <option key={wrapper} value={wrapper}>{t(`projection:wrappers.${wrapper}`)}</option>)}
                                </select>
                            </label>
                        </div>
                    </>
                )}
            </section>

            <section className={`${card} space-y-4`} aria-labelledby="projection-scenarios">
                <h2 id="projection-scenarios" className="text-sm font-bold text-primary">{t('projection:scenarios.title')}</h2>
                <div className="grid grid-cols-1 md:grid-cols-[auto_1fr_1fr] gap-6">
                    {GROUPS.map(group => (
                        <div key={group} className="space-y-2">
                            <p className="text-xs font-semibold text-tertiary">{t(`projection:scenarios.groups.${group}`)}</p>
                            <div className="flex flex-wrap gap-2">
                                {PROJECTION_SCENARIOS.map((scenario, index) => ({ scenario, index })).filter(({ scenario }) => scenario.group === group).map(({ scenario, index }) => {
                                    const chosen = settings.scenarioIds.includes(scenario.id);
                                    const tokens = getComparisonSeriesTokens(index);
                                    return (
                                        <button
                                            key={scenario.id}
                                            type="button"
                                            aria-pressed={chosen}
                                            onClick={() => toggleScenario(scenario.id)}
                                            className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${chosen ? `${tokens.bgSubtle} ${tokens.border} text-primary` : 'border-subtle text-secondary hover:bg-subtle'}`}
                                        >
                                            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: tokens.cssVar }} />
                                            {scenarioName(scenario.id)}
                                        </button>
                                    );
                                })}
                            </div>
                            {group === 'profiles' && (
                                <ul className="space-y-1 text-xs text-tertiary" data-testid="projection-profile-mixes">
                                    {PROJECTION_SCENARIOS.filter(scenario => scenario.group === 'profiles').map(scenario => (
                                        <li key={scenario.id}><span className="font-semibold text-secondary">{scenarioName(scenario.id)}</span> : {t(`projection:scenarios.${scenario.id}.mix`)}</li>
                                    ))}
                                    <li className="pt-1">{t('projection:scenarios.profilesHint')}</li>
                                </ul>
                            )}
                        </div>
                    ))}
                </div>
            </section>

            <section className={`${card} space-y-3`} aria-labelledby="projection-table">
                <h2 id="projection-table" className="text-sm font-bold text-primary">{t('projection:table.title')}</h2>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-xs text-tertiary border-b border-subtle">
                                <th className="text-left font-semibold py-2 pr-3">{t('projection:table.scenario')}</th>
                                <th className="text-right font-semibold py-2 px-2">{t('projection:table.return')}</th>
                                <th className="text-right font-semibold py-2 px-2">{t('projection:table.fees')}</th>
                                {horizons.map(year => <th key={year} className="text-right font-semibold py-2 pl-3">{t('projection:table.horizon', { count: year })}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            <tr className="border-b border-subtle text-secondary">
                                <td className="py-2 pr-3" colSpan={3}>{t('projection:table.contributed')}</td>
                                {horizons.map(year => <td key={year} className="py-2 pl-3 text-right tabular-nums">{money(contributed[year] ?? 0)}</td>)}
                            </tr>
                            {runs.map(run => {
                                const isReference = run === reference;
                                const isMine = run.scenario.id === MY_ALLOCATION_ID;
                                return (
                                    <tr key={run.scenario.id} className="border-b border-subtle last:border-0">
                                        <td className="py-2 pr-3">
                                            <span className="flex items-center gap-2 font-semibold text-primary">
                                                <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: getComparisonSeriesTokens(run.colorIndex).cssVar }} />
                                                {scenarioName(run.scenario.id)}
                                            </span>
                                            <span className="block text-xs text-tertiary">
                                                {t(`projection:wrappers.${run.scenario.wrapper}`)}{isReference ? ` · ${t('projection:table.reference')}` : ''}
                                            </span>
                                        </td>
                                        <td className="py-2 px-2 text-right">
                                            {isMine
                                                ? <span className="text-xs tabular-nums text-secondary">{run.scenario.grossReturnPct.toLocaleString(locale, { maximumFractionDigits: 2 })}</span>
                                                : <input aria-label={t('projection:table.return')} className={smallField} inputMode="decimal" value={String(run.scenario.grossReturnPct)} onChange={event => setOverride(run.scenario.id, 'grossReturnPct', event.target.value)} />}
                                        </td>
                                        <td className="py-2 px-2 text-right">
                                            <input aria-label={t('projection:table.fees')} className={smallField} inputMode="decimal" value={String(run.scenario.annualFeesPct)} onChange={event => setOverride(run.scenario.id, 'annualFeesPct', event.target.value)} />
                                        </td>
                                        {horizons.map(year => (
                                            <td key={year} className="py-2 pl-3 text-right tabular-nums">
                                                <span className="block font-semibold text-primary">{money(valueOf(run, year))}</span>
                                                {reference && !isReference && (
                                                    <TrendValue value={valueOf(run, year) - valueOf(reference, year)} currency={currency} locale={locale} decimals={0} className="text-xs" />
                                                )}
                                            </td>
                                        ))}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <p className="text-xs text-tertiary">{t('projection:table.note', { name: reference ? scenarioName(reference.scenario.id) : '' })}</p>
            </section>

            <RetirementCard
                runs={runs}
                referenceId={reference?.scenario.id}
                settings={settings}
                retirement={retirement}
                onChange={next => update({ retirement: next })}
                money={money}
                currencySymbol={currencySymbol}
            />

            {capRun && capRun.result.depositCapYear !== null && (
                <p role="note" className="flex items-start gap-2 text-xs text-warning">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    {t('projection:peaCap', { count: capRun.result.depositCapYear, cap: money(capRun.result.depositCap) })}
                </p>
            )}
            <p className="flex items-start gap-2 text-xs text-tertiary">
                <Landmark size={14} className="shrink-0 mt-0.5" /> {t('projection:disclaimer')}
            </p>
        </div>
    );
};

const Header: React.FC = () => {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-subtle">
            <div className="min-w-0 space-y-1">
                <h1 className="text-3xl font-bold text-primary">{t('projection:title')}</h1>
                <p className="text-sm text-secondary">{t('projection:subtitle')}</p>
            </div>
        </div>
    );
};

const Stat: React.FC<{ label: string; value: string; info?: string }> = ({ label, value, info }) => (
    <div className="space-y-1">
        <dt className="flex flex-wrap items-center justify-center gap-1 text-xs text-secondary">
            {label}
            {info && <InfoTip label={label}>{info}</InfoTip>}
        </dt>
        <dd className="text-lg font-bold tabular-nums text-primary">{value}</dd>
    </div>
);

export default Projection;

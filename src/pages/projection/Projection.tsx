/**
 * Wealth projection page (Epic E43 — TGLA-320): grows today's portfolio and a monthly contribution over 5 to 30
 * years under typical bank offers and cheaper alternatives (low-cost ETF, PEA or CTO, online life insurance),
 * after fees and after the tax due at withdrawal. Every assumption can be changed; nothing here is advice.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowRight, Coins, Landmark, RotateCcw, Scale, Target } from 'lucide-react';
import './projectionI18n';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { staggerDelayMs } from '../../constants/animations';
import { getComparisonSeriesTokens } from '../../constants/themeTokens';
import { useEntranceAnimation } from '../../hooks/useEntranceAnimation';
import { Reveal } from '../../components/ui/Reveal';
import { TrendValue } from '../../components/ui/TrendValue';
import { AppThinkingOrb } from '../../components/ui/AppThinkingOrb';
import { ProjectionChart, type ProjectionSeries } from '../../components/projection/ProjectionChart';
import { RetirementCard } from '../../components/projection/RetirementCard';
import { currencyService } from '../../services/currencyService';
import { formatCurrency } from '../../utils/currency';
import {
    PROJECTION_HORIZONS,
    PROJECTION_MAX_YEARS,
    PROJECTION_MIN_YEARS,
    PROJECTION_SCENARIOS,
    type ProjectionScenario,
} from '../../config/projectionScenarios';
import {
    applyOverrides,
    projectScenario,
    type ProjectionResult,
    type ProjectionSettings,
} from '../../services/projection/projectionEngine';
import { defaultProjectionSettings, parseRetirementSettings, projectionService } from '../../services/projection/projectionService';

const card = 'rounded-2xl bg-card p-6 shadow-lg border border-border';
const field = 'w-full rounded-lg px-3 py-2 text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const smallField = 'w-20 rounded-lg px-2 py-1 text-xs text-right bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';
const label = 'block text-xs font-semibold text-secondary mb-1';
const ghostButton = 'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs border border-subtle text-secondary hover:text-primary hover:bg-subtle';
const SAVE_DEBOUNCE_MS = 400;

const toNumber = (value: string): number => {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : 0;
};

interface ScenarioRun { scenario: ProjectionScenario; colorIndex: number; result: ProjectionResult }

const Projection: React.FC = () => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const { positions } = useData();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const currency = user?.preferences?.currency || 'EUR';
    const [portfolioValue, setPortfolioValue] = useState<number | null>(null);
    const [settings, setSettings] = useState<ProjectionSettings | null>(null);
    const [realTerms, setRealTerms] = useState(false);
    const entered = useEntranceAnimation(settings === null ? 'loading' : 'ready');
    const loaded = useRef(false);

    useEffect(() => {
        let alive = true;
        (async () => {
            const rates = await currencyService.getExchangeRates([...new Set(positions.map(p => p.currency || 'EUR'))], currency);
            const total = positions.reduce((sum, p) => sum + currencyService.convertAmount(p.marketValue || 0, p.currency || 'EUR', currency, rates), 0);
            if (!alive) return;
            setPortfolioValue(Math.max(0, Math.round(total)));
        })().catch(() => { if (alive) setPortfolioValue(0); });
        return () => { alive = false; };
    }, [positions, currency]);

    useEffect(() => {
        if (portfolioValue === null || loaded.current) return;
        loaded.current = true;
        let alive = true;
        projectionService.getSettings()
            .then(saved => { if (alive) setSettings(saved ?? defaultProjectionSettings(portfolioValue)); })
            .catch(() => { if (alive) setSettings(defaultProjectionSettings(portfolioValue)); });
        return () => { alive = false; };
    }, [portfolioValue]);

    useEffect(() => {
        if (!settings) return;
        const timer = window.setTimeout(() => { void projectionService.saveSettings(settings); }, SAVE_DEBOUNCE_MS);
        return () => window.clearTimeout(timer);
    }, [settings]);

    const runs = useMemo<ScenarioRun[]>(() => {
        if (!settings) return [];
        return PROJECTION_SCENARIOS
            .map((base, colorIndex) => ({ scenario: applyOverrides(base, settings.overrides), colorIndex }))
            .filter(({ scenario }) => settings.scenarioIds.includes(scenario.id))
            .map(({ scenario, colorIndex }) => ({ scenario, colorIndex, result: projectScenario(scenario, settings) }));
    }, [settings]);

    /** Every scenario at the final horizon, chosen or not, for the "optimise" cards */
    const finalNet = useMemo<Record<string, number>>(() => {
        if (!settings) return {};
        return Object.fromEntries(PROJECTION_SCENARIOS.map(base => {
            const points = projectScenario(applyOverrides(base, settings.overrides), settings).points;
            return [base.id, points[points.length - 1]?.net ?? 0];
        }));
    }, [settings]);

    if (!settings || portfolioValue === null) {
        return (
            <div className="space-y-6" data-testid="projection-page">
                <Header />
                <div className="min-h-[40vh] flex items-center justify-center" role="status">
                    <AppThinkingOrb state="searching" size={64} label={t('projection:loading')} />
                </div>
            </div>
        );
    }

    const update = (patch: Partial<ProjectionSettings>): void => setSettings(current => (current ? { ...current, ...patch } : current));
    const toggleScenario = (id: string): void => {
        const chosen = settings.scenarioIds.includes(id)
            ? settings.scenarioIds.filter(entry => entry !== id)
            : [...settings.scenarioIds, id];
        if (chosen.length > 0) update({ scenarioIds: chosen });
    };
    const setOverride = (id: string, key: 'grossReturnPct' | 'annualFeesPct', value: string): void =>
        update({ overrides: { ...settings.overrides, [id]: { ...settings.overrides[id], [key]: toNumber(value) } } });
    const money = (value: number): string => formatCurrency(value, currency, locale, { maximumFractionDigits: 0 });
    const valueOf = (run: ScenarioRun, year: number): number => {
        const point = run.result.points[Math.min(year, run.result.points.length - 1)];
        return realTerms ? point.netReal : point.net;
    };

    const contributed = runs[0]?.result.points.map(point => point.contributed) ?? [];
    const series: ProjectionSeries[] = runs.map(run => ({
        id: run.scenario.id,
        label: t(`projection:scenarios.${run.scenario.id}.name`),
        color: getComparisonSeriesTokens(run.colorIndex).cssVar,
        values: run.result.points.map(point => (realTerms ? point.netReal : point.net)),
    }));
    const horizons = [...new Set([...PROJECTION_HORIZONS.filter(year => year < settings.years), settings.years])];
    const reference = runs.find(run => run.scenario.group === 'bank');
    const feesSaved = (finalNet.etf_pea ?? 0) - (finalNet.bank_dynamic ?? 0);
    const peaOverCto = (finalNet.etf_pea ?? 0) - (finalNet.etf_cto ?? 0);
    const peaCapExceeded = runs.some(run => run.result.exceedsDepositCap);

    return (
        <div className="space-y-6" data-testid="projection-page">
            <Header />

            <Reveal active={entered} index={0}>
                <section className={`${card} @container space-y-4`} aria-labelledby="projection-assumptions">
                    <div className="flex items-center justify-between gap-3">
                        <h2 id="projection-assumptions" className="text-sm font-bold text-primary">{t('projection:assumptions.title')}</h2>
                        <button type="button" className={ghostButton} onClick={() => update({ initial: portfolioValue })}>
                            <RotateCcw size={14} /> {t('projection:assumptions.usePortfolio', { value: money(portfolioValue) })}
                        </button>
                    </div>
                    <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-4 gap-4">
                        <label>
                            <span className={label}>{t('projection:assumptions.initial')}</span>
                            <input className={field} inputMode="decimal" value={String(settings.initial)} onChange={event => update({ initial: Math.max(0, toNumber(event.target.value)) })} />
                        </label>
                        <label>
                            <span className={label}>{t('projection:assumptions.monthly')}</span>
                            <input className={field} inputMode="decimal" value={String(settings.monthlyContribution)} onChange={event => update({ monthlyContribution: Math.max(0, toNumber(event.target.value)) })} />
                        </label>
                        <label>
                            <span className={label}>{t('projection:assumptions.years', { count: settings.years })}</span>
                            <input
                                type="range"
                                className="w-full accent-primary"
                                min={PROJECTION_MIN_YEARS}
                                max={PROJECTION_MAX_YEARS}
                                value={settings.years}
                                onChange={event => update({ years: Number(event.target.value) })}
                            />
                        </label>
                        <label>
                            <span className={label}>{t('projection:assumptions.inflation')}</span>
                            <input className={field} inputMode="decimal" value={String(settings.inflationPct)} onChange={event => update({ inflationPct: toNumber(event.target.value) })} />
                        </label>
                        <label>
                            <span className={label}>{t('projection:assumptions.wrapperAge')}</span>
                            <input className={field} inputMode="numeric" value={String(settings.wrapperAgeYears)} onChange={event => update({ wrapperAgeYears: Math.max(0, Math.round(toNumber(event.target.value))) })} />
                        </label>
                        <div className="flex items-end">
                            <label className="flex items-center gap-2 text-sm text-secondary">
                                <input type="checkbox" checked={realTerms} onChange={event => setRealTerms(event.target.checked)} className="accent-primary" />
                                {t('projection:assumptions.realTerms')}
                            </label>
                        </div>
                    </div>
                </section>
            </Reveal>

            <Reveal active={entered} index={1}>
                <section className={`${card} space-y-4`} aria-labelledby="projection-scenarios">
                    <h2 id="projection-scenarios" className="text-sm font-bold text-primary">{t('projection:scenarios.title')}</h2>
                    {(['bank', 'optimized'] as const).map(group => (
                        <div key={group} className="space-y-2">
                            <p className="text-xs font-semibold text-tertiary uppercase tracking-wide">{t(`projection:scenarios.groups.${group}`)}</p>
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
                                            {t(`projection:scenarios.${scenario.id}.name`)}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </section>
            </Reveal>

            <Reveal active={entered} index={2}>
                <section className={`${card} space-y-3`} aria-labelledby="projection-chart">
                    <div className="space-y-1">
                        <h2 id="projection-chart" className="text-sm font-bold text-primary">{t('projection:chart.title')}</h2>
                        <p className="text-xs text-secondary">{t(realTerms ? 'projection:chart.hintReal' : 'projection:chart.hint')}</p>
                    </div>
                    <div className="h-80">
                        <ProjectionChart series={series} contributed={contributed} currency={currency} locale={locale} />
                    </div>
                </section>
            </Reveal>

            <Reveal active={entered} index={3}>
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
                                {runs.map((run, rowIndex) => {
                                    const comparedTo = runs.find(other => other.scenario.id === (run.scenario.comparesTo ?? ''))
                                        ?? (run.scenario.group === 'optimized' ? reference : undefined);
                                    return (
                                        <tr key={run.scenario.id} className="border-b border-subtle last:border-0 animate-row-in" style={{ animationDelay: `${staggerDelayMs(rowIndex)}ms` }}>
                                            <td className="py-2 pr-3">
                                                <span className="flex items-center gap-2 font-semibold text-primary">
                                                    <span className="inline-block h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: getComparisonSeriesTokens(run.colorIndex).cssVar }} />
                                                    {t(`projection:scenarios.${run.scenario.id}.name`)}
                                                </span>
                                                <span className="block text-xs text-tertiary">{t(`projection:wrappers.${run.scenario.wrapper}`)}</span>
                                            </td>
                                            <td className="py-2 px-2 text-right">
                                                <input aria-label={t('projection:table.return')} className={smallField} inputMode="decimal" value={String(run.scenario.grossReturnPct)} onChange={event => setOverride(run.scenario.id, 'grossReturnPct', event.target.value)} />
                                            </td>
                                            <td className="py-2 px-2 text-right">
                                                <input aria-label={t('projection:table.fees')} className={smallField} inputMode="decimal" value={String(run.scenario.annualFeesPct)} onChange={event => setOverride(run.scenario.id, 'annualFeesPct', event.target.value)} />
                                            </td>
                                            {horizons.map(year => (
                                                <td key={year} className="py-2 pl-3 text-right tabular-nums">
                                                    <span className="block font-semibold text-primary">{money(valueOf(run, year))}</span>
                                                    {comparedTo && comparedTo !== run && (
                                                        <TrendValue value={valueOf(run, year) - valueOf(comparedTo, year)} currency={currency} locale={locale} decimals={0} className="text-xs" />
                                                    )}
                                                </td>
                                            ))}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    <p className="text-xs text-tertiary">{t('projection:table.note')}</p>
                </section>
            </Reveal>

            <Reveal active={entered} index={4}>
                <RetirementCard
                    runs={runs}
                    settings={settings}
                    retirement={settings.retirement ?? parseRetirementSettings(undefined)}
                    onChange={retirement => update({ retirement })}
                    money={money}
                />
            </Reveal>

            <Reveal active={entered} index={5}>
                <section className="grid grid-cols-1 md:grid-cols-3 gap-4" aria-label={t('projection:optimize.title')}>
                    <OptimizeCard icon={Coins} title={t('projection:optimize.fees.title')} to="/analytics/fees" linkLabel={t('projection:optimize.fees.link')}>
                        {feesSaved > 0
                            ? t('projection:optimize.fees.body', { amount: money(feesSaved), years: settings.years })
                            : t('projection:optimize.fees.none')}
                    </OptimizeCard>
                    <OptimizeCard icon={Scale} title={t('projection:optimize.wrapper.title')} to="/tax" linkLabel={t('projection:optimize.wrapper.link')}>
                        {peaOverCto > 0
                            ? t('projection:optimize.wrapper.body', { amount: money(peaOverCto), years: settings.years })
                            : t('projection:optimize.wrapper.none')}
                    </OptimizeCard>
                    <OptimizeCard icon={Target} title={t('projection:optimize.goal.title')} to="/progress" linkLabel={t('projection:optimize.goal.link')}>
                        {t('projection:optimize.goal.body')}
                    </OptimizeCard>
                </section>
            </Reveal>

            {peaCapExceeded && (
                <p role="note" className="flex items-start gap-2 text-xs text-warning">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" /> {t('projection:peaCap')}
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

const OptimizeCard: React.FC<{ icon: React.ElementType; title: string; to: string; linkLabel: string; children: React.ReactNode }> = ({ icon: Icon, title, to, linkLabel, children }) => (
    <div className={`${card} flex flex-col gap-3`}>
        <h3 className="flex items-center gap-2 text-sm font-bold text-primary"><Icon size={16} className="text-primary" /> {title}</h3>
        <p className="text-sm text-secondary flex-1">{children}</p>
        <Link to={to} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">{linkLabel} <ArrowRight size={12} /></Link>
    </div>
);

export default Projection;

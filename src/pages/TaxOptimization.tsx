import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Briefcase, CheckCircle, ChevronDown, Scale } from 'lucide-react';
import Button from '../components/Button';
import { useAuth } from '../context/AuthContext';
import { useTaxReport } from '../hooks/useTaxReport';
import { STAGGER_DELAY_MS } from '../constants/animations';
import { TaxRegistryBadge } from '../components/tax/TaxRegistryBadge';
import { TaxYearPicker } from '../components/tax/TaxYearPicker';
import { LeverCard } from '../components/tax/LeverCard';
import { WhatIfPanel } from '../components/tax/WhatIfPanel';
import { HOUSEHOLD_PANELS, RENTAL_SIMULATORS } from '../components/tax/jurisdictionPanels';
import { datedLevers, groupLevers, LEVER_CATEGORIES, type LeverCategory, type TaxLever } from '../services/tax/engine/levers';

/** Levers under their category headings, in the catalogue's order of categories */
const byCategory = (levers: readonly TaxLever[]): Array<{ category: LeverCategory; levers: TaxLever[] }> => LEVER_CATEGORIES
    .map(category => ({ category, levers: levers.filter(lever => lever.category === category) }))
    .filter(group => group.levers.length > 0);
import { taxOptimizationService, type TaxLeversResult } from '../services/tax/taxOptimizationService';
import { taxReportService } from '../services/tax/taxReportService';

/**
 * Tax optimisation (Epic E55 — TGLA-364): every legal lever of the profile's jurisdiction, the ones that fit the
 * user's figures first, a letting simulator, and the reliefs found in the cash flow. Optimisation only: the page says
 * where the law draws the line with abuse.
 */
const TaxOptimization: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { user } = useAuth();
    const { profile, jurisdiction, years, taxYear, setTaxYear, report, isLoading, failed } = useTaxReport({ defaultYear: 'current' });
    const [result, setResult] = useState<TaxLeversResult | null>(null);
    const [discoverOpen, setDiscoverOpen] = useState(false);
    const simulatorRef = useRef<HTMLElement>(null);

    useEffect(() => {
        if (!report || !taxYear) {
            setResult(null);
            return;
        }
        let cancelled = false;
        taxOptimizationService.getLevers(taxYear, profile)
            .then(value => { if (!cancelled) setResult(value); })
            .catch(() => { if (!cancelled) setResult(null); });
        return () => {
            cancelled = true;
        };
    }, [report]); // eslint-disable-line react-hooks/exhaustive-deps -- the report already follows the year and the profile

    const jurisdictionProfile = useMemo(() => (taxYear ? taxReportService.profileOf(profile, taxYear) : null) ?? {}, [profile, taxYear, report]); // eslint-disable-line react-hooks/exhaustive-deps -- the report changes with the household
    // For you this year, for what you hold, already in place, to discover (folded)
    const groups = useMemo(() => (result ? groupLevers(result.levers, result.holdings) : null), [result]);
    // What hangs on a date comes first, and is not repeated below
    const dated = useMemo(() => datedLevers(result?.levers ?? []), [result]);
    const personal = (groups?.personal ?? []).filter(lever => !dated.includes(lever));
    const currency = report?.currency ?? 'EUR';
    const earnedTaxable = result?.report.summary.figures.find(figure => figure.key === 'earnedTaxable')?.amount ?? 0;
    // Without the year's earned income the tax band is unknown: the levers that depend on it say nothing
    const incomeMissing = result?.report.anomalies.some(anomaly => anomaly.key === 'earnedIncomeMissing') ?? false;
    const RentalSimulator = jurisdiction ? RENTAL_SIMULATORS[jurisdiction] : undefined;
    const HouseholdPanel = jurisdiction ? HOUSEHOLD_PANELS[jurisdiction] : undefined;
    const scrollToSimulator = (): void => simulatorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const card = (lever: TaxLever): React.ReactNode => (
        <LeverCard key={lever.id} lever={lever} currency={currency} onSimulate={lever.simulator === 'rental' ? scrollToSimulator : undefined} />
    );

    return (
        <div className="space-y-6 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <h1 className="text-3xl font-bold text-primary">{t('tax:optimization.title')}</h1>
                {jurisdiction && taxYear && <TaxYearPicker jurisdiction={jurisdiction} years={years} value={taxYear} onChange={setTaxYear} />}
            </div>

            {jurisdiction && taxYear && <TaxRegistryBadge jurisdiction={jurisdiction} taxYear={taxYear} />}

            <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-secondary leading-relaxed">{t(`tax:report.disclaimer.${jurisdiction ?? 'FR'}`)}</p>
            </div>

            <div className="animate-slide-in-left rounded-xl bg-brand/5 border border-brand/20 p-4 flex gap-3" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
                <Scale size={18} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-primary">{t('tax:optimization.boundary.title')}</h2>
                    <p className="text-xs text-secondary leading-relaxed">{t(`tax:optimization.boundary.${jurisdiction ?? 'FR'}`)}</p>
                </div>
            </div>

            {!jurisdiction && (
                <div className="animate-slide-in-left rounded-xl bg-brand/10 border border-brand/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
                    <div className="flex-1">
                        <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.profileRequired')}</h2>
                        <p className="text-xs text-secondary">{t('tax:hub.profileRequiredDesc')}</p>
                    </div>
                    <Button size="sm" onClick={() => navigate('/settings?tab=fiscal')}>{t('tax:hub.goToSettings')}</Button>
                </div>
            )}

            {(isLoading || (report && !result)) && !failed && jurisdiction && (
                <div className="space-y-3" aria-busy="true" aria-live="polite">
                    <p className="text-sm text-secondary">{t('tax:report.computing')}</p>
                    {[0, 1, 2].map(index => <div key={index} className="h-24 rounded-2xl bg-card border border-subtle animate-skeleton motion-reduce:animate-none" />)}
                </div>
            )}

            {failed && !isLoading && <p className="rounded-xl border border-negative/30 bg-negative/5 p-4 text-sm text-negative">{t('tax:report.failed')}</p>}

            {result && taxYear && (
                <>
                    {incomeMissing && (
                        <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex gap-3">
                                <Briefcase size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                                <div>
                                    <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:earnedIncome.missingTitle', { year: taxYear })}</h2>
                                    <p className="text-xs text-secondary">{t('tax:earnedIncome.missingLevers')}</p>
                                </div>
                            </div>
                            <Button size="sm" variant="secondary" onClick={() => navigate(`/tax/declaration?year=${encodeURIComponent(taxYear)}`)}>{t('tax:earnedIncome.missingAction')}</Button>
                        </div>
                    )}

                    {dated.length > 0 && (
                        <section className="space-y-3 animate-slide-in-left" style={{ animationDelay: `${STAGGER_DELAY_MS * 2}ms` }} aria-labelledby="levers-dated">
                            <div>
                                <h2 id="levers-dated" className="text-lg font-bold text-primary">{t('tax:optimization.datedTitle')}</h2>
                                <p className="text-xs text-secondary">{t('tax:optimization.datedSubtitle')}</p>
                            </div>
                            <div className="space-y-3">{dated.map(card)}</div>
                        </section>
                    )}

                    <section className="space-y-3 animate-slide-in-left" style={{ animationDelay: `${STAGGER_DELAY_MS * 2}ms` }} aria-labelledby="levers-personal">
                        <div>
                            <h2 id="levers-personal" className="text-lg font-bold text-primary">{t('tax:optimization.personalTitle')}</h2>
                            <p className="text-xs text-secondary">{t(result.yearOpen ? 'tax:optimization.personalOpen' : 'tax:optimization.personalClosed')}</p>
                        </div>
                        {personal.length === 0 ? (
                            <div className="rounded-xl bg-subtle p-6 flex items-center gap-3">
                                <CheckCircle size={18} className="text-positive shrink-0" aria-hidden="true" />
                                <p className="text-sm text-secondary">{t('tax:optimization.personalEmpty')}</p>
                            </div>
                        ) : (
                            <div className="space-y-3">{personal.map(card)}</div>
                        )}
                    </section>

                    {RentalSimulator && (
                        <section ref={simulatorRef} className="rounded-2xl bg-card border border-subtle p-6 space-y-4 scroll-mt-6" aria-labelledby="rental-simulator">
                            <div>
                                <h2 id="rental-simulator" className="text-lg font-bold text-primary">{t('tax:optimization.rental.title')}</h2>
                                <p className="text-xs text-secondary">{t(`tax:optimization.rental.subtitle.${jurisdiction}`)}</p>
                            </div>
                            <RentalSimulator taxYear={taxYear} profile={jurisdictionProfile} storedProfile={profile} currency={currency} earnedTaxable={earnedTaxable} />
                        </section>
                    )}

                    {profile && <WhatIfPanel key={taxYear} taxYear={taxYear} profile={profile} />}

                    {HouseholdPanel && <HouseholdPanel taxYear={taxYear} profile={jurisdictionProfile} storedProfile={profile} currency={user?.preferences?.currency || currency} earnedTaxable={earnedTaxable} />}

                    {(['holdings', 'inPlace'] as const).map(group => groups && groups[group].length > 0 && (
                        <section key={group} className="space-y-4" aria-labelledby={`levers-${group}`}>
                            <div>
                                <h2 id={`levers-${group}`} className="text-lg font-bold text-primary">{t(`tax:optimization.groups.${group}.title`)}</h2>
                                <p className="text-xs text-secondary">{t(`tax:optimization.groups.${group}.subtitle`)}</p>
                            </div>
                            {byCategory(groups[group]).map(item => (
                                <div key={item.category} className="space-y-3">
                                    <h3 className="text-sm font-semibold text-secondary">{t(`tax:optimization.categories.${item.category}`)}</h3>
                                    {item.levers.map(card)}
                                </div>
                            ))}
                        </section>
                    ))}

                    {groups && groups.discover.length > 0 && (
                        <section className="space-y-4" aria-labelledby="levers-discover">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                                <div>
                                    <h2 id="levers-discover" className="text-lg font-bold text-primary">{t('tax:optimization.groups.discover.title')}</h2>
                                    <p className="text-xs text-secondary">{t('tax:optimization.groups.discover.subtitle')}</p>
                                </div>
                                <Button size="sm" variant="ghost" aria-expanded={discoverOpen} aria-controls="levers-discover-list" onClick={() => setDiscoverOpen(value => !value)}>
                                    {t(discoverOpen ? 'tax:optimization.groups.discover.hide' : 'tax:optimization.groups.discover.show', { count: groups.discover.length })}
                                    <ChevronDown size={16} className={`ml-1 transition-transform motion-reduce:transition-none ${discoverOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                                </Button>
                            </div>
                            {discoverOpen && (
                                <div id="levers-discover-list" className="space-y-4">
                                    {byCategory(groups.discover).map(item => (
                                        <div key={item.category} className="space-y-3">
                                            <h3 className="text-sm font-semibold text-secondary">{t(`tax:optimization.categories.${item.category}`)}</h3>
                                            {item.levers.map(card)}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    )}
                </>
            )}
        </div>
    );
};

export default TaxOptimization;

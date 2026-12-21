import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { AlertTriangle, TrendingUp, TrendingDown, Lightbulb, Globe, CheckCircle, Info } from 'lucide-react';
import Button from '../components/Button';
import { taxService, OptimizationSuggestion } from '../services/fiscal';
import { getFiscalRules } from '../services/fiscal/taxRules';
import { DEFAULT_FISCAL_YEAR } from '../constants/fiscalConstants';
import { FiscalProfile, FiscalConfidence } from '../types/types.backend';
import { ANIMATION_DURATION_MS, STAGGER_DELAY_MS, ANIMATION_EASING } from '../constants/animations';
import { CashflowTaxCard } from '../components/tax/CashflowTaxCard';

// ── Helpers ─────────────────────────────────────────────────────────────────
const formatEur = (v: number) =>
    v.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + ' €';

// ── PFU vs Barème comparison card ───────────────────────────────────────────
interface PFUComparisonResult {
    pfuTotal: number;
    baremeTotal: number;
    recommendation: 'PFU' | 'BAREME' | 'NEUTRAL';
    confidence: FiscalConfidence;
}

const formatRate = (rate: number | undefined, language: string): string =>
    rate === undefined ? '' : (rate * 100).toLocaleString(language, { maximumFractionDigits: 1 });

const PFUCard: React.FC<{ data: PFUComparisonResult | null; isLoading: boolean; fiscalYear: string }> = ({ data, isLoading, fiscalYear }) => {
    const { t, i18n } = useTranslation();
    // The flat tax rate depends on the year (31.4 % from income 2025, LFSS 2026)
    const rules = getFiscalRules(fiscalYear);
    const pct = (rate: number | undefined) => formatRate(rate, i18n.language);
    const rates = { total: pct(rules?.pfu.totalRate), ir: pct(rules?.pfu.irRate), social: pct(rules?.pfu.socialRate) };

    if (isLoading) return <div className="h-48 bg-card border border-subtle rounded-2xl animate-skeleton motion-reduce:animate-none" />;
    if (!data) return null;

    const savings = Math.abs(data.pfuTotal - data.baremeTotal);
    const isPFUBetter = data.recommendation === 'PFU';
    const isBaremeBetter = data.recommendation === 'BAREME';

    return (
        <div className="rounded-2xl bg-card border border-subtle p-6 space-y-5">
            <div>
                <h3 className="text-lg font-bold text-primary mb-1">{t('tax:optimization.pfuVsBareme.title')}</h3>
                <p className="text-xs text-secondary">{t('tax:optimization.pfuVsBareme.subtitle', rates)}</p>
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div className={`rounded-xl p-4 border transition-colors ${isPFUBetter ? 'border-success/40 bg-success/5' : 'border-subtle bg-subtle/40'}`}>
                    <p className="text-xs text-secondary mb-1">{t('tax:optimization.pfuVsBareme.pfuAmount')}</p>
                    <p className="text-2xl font-bold text-primary">{formatEur(data.pfuTotal)}</p>
                    <p className="text-xs text-secondary mt-2 leading-relaxed">{t('tax:optimization.pfuVsBareme.pfuDescription', rates)}</p>
                </div>
                <div className={`rounded-xl p-4 border transition-colors ${isBaremeBetter ? 'border-success/40 bg-success/5' : 'border-subtle bg-subtle/40'}`}>
                    <p className="text-xs text-secondary mb-1">{t('tax:optimization.pfuVsBareme.baremeAmount')}</p>
                    <p className="text-2xl font-bold text-primary">{formatEur(data.baremeTotal)}</p>
                    <p className="text-xs text-secondary mt-2 leading-relaxed">{t('tax:optimization.pfuVsBareme.baremeDescription')}</p>
                </div>
            </div>

            {data.recommendation !== 'NEUTRAL' && savings > 10 && (
                <div className="flex items-center gap-3 rounded-xl bg-success/10 border border-success/30 p-4">
                    <CheckCircle size={18} className="text-success shrink-0" />
                    <div>
                        <p className="text-sm font-semibold text-primary">
                            {isBaremeBetter ? t('tax:optimization.pfuVsBareme.recommendBareme') : t('tax:optimization.pfuVsBareme.recommendPFU')}
                        </p>
                        <p className="text-xs text-secondary">{t('tax:optimization.suggestions.impact')}: ~{formatEur(savings)}</p>
                    </div>
                </div>
            )}

            {data.recommendation === 'NEUTRAL' && (
                <div className="flex items-center gap-3 rounded-xl bg-subtle p-4">
                    <Info size={18} className="text-secondary shrink-0" />
                    <p className="text-sm text-secondary">{t('tax:optimization.pfuVsBareme.recommendNeutral')}</p>
                </div>
            )}

            {data.confidence === 'insufficient_data' && (
                <div className="flex items-center gap-2 rounded-xl bg-warning/10 border border-warning/20 p-3">
                    <AlertTriangle size={14} className="text-warning shrink-0" />
                    <p className="text-xs text-secondary">{t('tax:optimization.pfuVsBareme.needsProfile')}</p>
                </div>
            )}
        </div>
    );
};

// ── Suggestion card ──────────────────────────────────────────────────────────
const SuggestionCard: React.FC<{ suggestion: OptimizationSuggestion; index?: number }> = ({ suggestion, index = 0 }) => {
    const { t } = useTranslation();
    const categoryColors: Record<OptimizationSuggestion['category'], string> = {
        regime: 'text-brand bg-brand/10',
        harvesting: 'text-success bg-success/10',
        compliance: 'text-error bg-error/10',
        crypto: 'text-warning bg-warning/10',
        envelope: 'text-accent-purple bg-accent-purple/10',
    };
    const impactClasses: Record<OptimizationSuggestion['impactKind'], string> = {
        savings: 'text-success bg-success/10',
        risk: 'text-error bg-error/10',
        cost: 'text-warning bg-warning/10',
    };
    const categoryIcons: Record<OptimizationSuggestion['category'], React.ReactNode> = {
        regime: <TrendingUp size={16} />,
        harvesting: <TrendingDown size={16} />,
        compliance: <Globe size={16} />,
        crypto: <AlertTriangle size={16} />,
        envelope: <Lightbulb size={16} />,
    };

    return (
        <div className="group rounded-2xl bg-card border border-subtle p-5 flex gap-4 hover:border-strong transition-colors">
            <div className={`p-2 rounded-lg shrink-0 h-fit ${categoryColors[suggestion.category]}`}>
                {categoryIcons[suggestion.category]}
            </div>
            <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2 mb-1">
                    <h4 className="font-semibold text-primary text-sm">{t(`tax:optimization.suggestions.items.${suggestion.titleKey}.title`)}</h4>
                    {suggestion.impact > 0 && (
                        <span
                            className={`shrink-0 text-xs font-bold px-2 py-0.5 rounded-full ${impactClasses[suggestion.impactKind]}`}
                            title={t(`tax:optimization.suggestions.impactKinds.${suggestion.impactKind}`)}
                        >
                            {t(`tax:optimization.suggestions.impactKinds.${suggestion.impactKind}`)} ~{formatEur(suggestion.impact)}
                        </span>
                    )}
                </div>
                <p className="text-xs text-secondary leading-relaxed">{t(`tax:optimization.suggestions.items.${suggestion.titleKey}.text`, suggestion.params)}</p>
                <p className="text-xs text-tertiary mt-1">{t(`tax:optimization.suggestions.categories.${suggestion.category}`)}</p>
            </div>
        </div>
    );
};

// ── Envelope comparison table ────────────────────────────────────────────────
const EnvelopeTable: React.FC<{ fiscalYear: string }> = ({ fiscalYear }) => {
    const { t, i18n } = useTranslation();
    const rules = getFiscalRules(fiscalYear);
    // Dividends and interest paid in 2025 keep 17.2 % social contributions (placementIncomeRate)
    const dividendSocialRate = rules?.socialContributions.placementIncomeRate ?? rules?.pfu.socialRate;
    const rates = {
        pfu: formatRate(rules?.pfu.totalRate, i18n.language),
        dividendPfu: formatRate(rules && dividendSocialRate !== undefined ? rules.pfu.irRate + dividendSocialRate : undefined, i18n.language),
        peaSocial: formatRate(rules?.pea.taxByAge[0]?.socialRate, i18n.language),
    };
    const rows = ['cto', 'pea', 'av'] as const;
    const cols = ['gains', 'dividends', 'flexibility', 'ceiling'] as const;

    return (
        <div className="rounded-2xl bg-card border border-subtle p-6">
            <h3 className="text-lg font-bold text-primary mb-1">{t('tax:optimization.envelope.title')}</h3>
            <p className="text-xs text-secondary mb-5">{t('tax:optimization.envelope.subtitle')}</p>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b border-subtle text-xs text-secondary">
                            <th className="text-left pb-3 pr-4">{t('tax:optimization.envelope.wrapper')}</th>
                            <th className="text-left pb-3 pr-4">{t('tax:optimization.envelope.taxOnGains')}</th>
                            <th className="text-left pb-3 pr-4">{t('tax:optimization.envelope.taxOnDividends')}</th>
                            <th className="text-left pb-3 pr-4">{t('tax:optimization.envelope.flexibility')}</th>
                            <th className="text-left pb-3">{t('tax:optimization.envelope.ceiling')}</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle">
                        {rows.map(row => (
                            <tr key={row} className="hover:bg-subtle/40 transition-colors">
                                <td className="py-3 pr-4 font-semibold text-primary">{t(`tax:optimization.envelope.${row}.name`)}</td>
                                {cols.map(col => (
                                    <td key={col} className="py-3 pr-4 text-xs text-secondary">{t(`tax:optimization.envelope.${row}.${col}`, rates)}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

const EMPTY_FISCAL_PROFILE: FiscalProfile = Object.freeze({});

// ── Main component ──────────────────────────────────────────────────────────
const TaxOptimization: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { user } = useAuth();

    const fiscalYear = searchParams.get('year') || DEFAULT_FISCAL_YEAR;
    const profile: FiscalProfile = user?.preferences?.fiscalProfile || EMPTY_FISCAL_PROFILE;
    const profileKey = JSON.stringify(profile);
    const hasFiscalProfile = !!(profile.taxResidenceCountries?.length && profile.familyStatus && profile.fiscalShares);

    const cachedOpt = taxService.getCachedTaxOptimization(fiscalYear, profile);
    const [pfuComparison, setPFUComparison] = useState<PFUComparisonResult | null>(cachedOpt?.pfuComparison ?? null);
    const [suggestions, setSuggestions] = useState<OptimizationSuggestion[]>(cachedOpt?.suggestions ?? []);
    const [isLoading, setIsLoading] = useState<boolean>(!cachedOpt);

    useEffect(() => {
        let isMounted = true;
        const cached = taxService.getCachedTaxOptimization(fiscalYear, profile);
        if (cached) {
            setPFUComparison(cached.pfuComparison);
            setSuggestions(cached.suggestions);
            setIsLoading(false);
            return;
        }

        setIsLoading(true);

        (async () => {
            try {
                const summary = await taxService.getTaxSummary(fiscalYear, profile);
                const [pfuResult, sugResult] = await Promise.all([
                    taxService.comparePFUvsBareme(fiscalYear, profile, undefined, summary),
                    taxService.getOptimizationSuggestions(fiscalYear, profile, undefined, summary),
                ]);
                taxService.setCachedTaxOptimization(fiscalYear, profile, undefined, pfuResult, sugResult);
                if (isMounted) {
                    setPFUComparison(pfuResult);
                    setSuggestions(sugResult);
                }
            } catch (err) {
                console.error('Failed to load optimization data:', err);
            } finally {
                if (isMounted) {
                    setIsLoading(false);
                }
            }
        })();

        return () => {
            isMounted = false;
        };
    }, [fiscalYear, profileKey]);

    return (
        <div className="space-y-6 w-full">
            {/* Header */}
            <div className="pb-4 border-b border-subtle">
                <h1 className="text-3xl font-bold text-primary">{t('tax:optimization.title')}</h1>
            </div>

            {/* Disclaimer */}
            <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" />
                <p className="text-xs text-secondary leading-relaxed">{t('tax:hub.disclaimer')}</p>
            </div>

            {/* Incomplete Fiscal Profile Warning Banner */}
            {!hasFiscalProfile && (
                <div
                    className="animate-slide-in-left rounded-xl bg-brand/10 border border-brand/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}
                >
                    <div className="flex-1">
                        <h3 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.profileRequired')}</h3>
                        <p className="text-xs text-secondary">{t('tax:hub.profileRequiredDesc')}</p>
                    </div>
                    <Button
                        size="sm"
                        onClick={() => navigate('/settings?tab=fiscal')}
                    >
                        {t('tax:hub.goToSettings')}
                    </Button>
                </div>
            )}

            {/* PFU vs Barème */}
            <div
                className="animate-slide-in-left"
                style={{ animationDelay: `${(hasFiscalProfile ? 1 : 2) * STAGGER_DELAY_MS}ms` }}
            >
                <PFUCard data={pfuComparison} isLoading={isLoading} fiscalYear={fiscalYear} />
            </div>

            {/* Personalized suggestions */}
            <div
                className="space-y-4 animate-slide-in-left"
                style={{ animationDelay: `${(hasFiscalProfile ? 2 : 3) * STAGGER_DELAY_MS}ms` }}
            >
                <h2 className="text-lg font-bold text-primary">{t('tax:optimization.suggestions.title')}</h2>
                {isLoading ? (
                    <div className="space-y-3 animate-skeleton motion-reduce:animate-none">
                        {[...Array(3)].map((_, i) => <div key={i} className="h-20 bg-card border border-subtle rounded-xl" />)}
                    </div>
                ) : suggestions.length === 0 ? (
                    <div className="rounded-xl bg-subtle p-8 text-center">
                        <CheckCircle size={32} className="text-success mx-auto mb-2" />
                        <p className="text-sm text-secondary">{t('tax:optimization.suggestions.noSuggestions')}</p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {suggestions.map((s, idx) => (
                            <div
                                key={s.id}
                                className="animate-slide-in-left"
                                style={{ animationDelay: `${((hasFiscalProfile ? 2 : 3) + idx + 1) * STAGGER_DELAY_MS}ms` }}
                            >
                                <SuggestionCard suggestion={s} index={idx} />
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Reductions and credits spotted in the cash flow (Epic E52) */}
            <div className="animate-slide-in-left" style={{ animationDelay: `${(hasFiscalProfile ? 3 : 4) * STAGGER_DELAY_MS}ms` }}>
                <CashflowTaxCard year={fiscalYear} profile={profile} currency={user?.preferences?.currency || 'EUR'} />
            </div>

            {/* Tax-Loss Harvesting info */}
            <div
                className="animate-slide-in-left bg-card border border-subtle rounded-2xl p-6 space-y-3"
                style={{ animationDelay: `${(hasFiscalProfile ? 3 : 4) * STAGGER_DELAY_MS}ms` }}
            >
                <h3 className="text-lg font-bold text-primary">{t('tax:optimization.harvesting.title')}</h3>
                <p className="text-xs text-secondary">{t('tax:optimization.harvesting.subtitle')}</p>
                <div className="rounded-xl bg-brand/5 border border-brand/20 p-3 flex gap-2">
                    <Info size={14} className="text-brand shrink-0 mt-0.5" />
                    <p className="text-xs text-secondary">{t('tax:optimization.harvesting.note')}</p>
                </div>
            </div>

            {/* Envelope comparison */}
            <div
                className="animate-slide-in-left"
                style={{ animationDelay: `${(hasFiscalProfile ? 4 : 5) * STAGGER_DELAY_MS}ms` }}
            >
                <EnvelopeTable fiscalYear={fiscalYear} />
            </div>
        </div>
    );
};

export default TaxOptimization;

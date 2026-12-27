import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Button from '../components/Button';
import { ArrowRight, ClipboardCheck, FileText, Lightbulb, BookOpen, AlertTriangle, TrendingUp, TrendingDown, Receipt, ShieldCheck, MapPin } from 'lucide-react';
import { STAGGER_DELAY_MS } from '../constants/animations';
import { getJurisdiction } from '../services/tax/jurisdictions';
import { TaxRegistryBadge } from '../components/tax/TaxRegistryBadge';
import { TaxYearPicker } from '../components/tax/TaxYearPicker';
import { RemindersCard } from '../components/tax/RemindersCard';
import { useAuth } from '../context/AuthContext';
import { useTaxReport } from '../hooks/useTaxReport';
import { useReportFormat } from '../components/tax/TaxReportView';

interface TaxHubCardItem {
    id: string;
    icon: React.FC<{ size?: number; className?: string }>;
    titleKey: string;
    descKey: string;
    route: string;
}

const TaxHub: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { user } = useAuth();
    const profile = user?.preferences?.fiscalProfile;
    const { jurisdiction, years, taxYear, setTaxYear, report, isLoading } = useTaxReport();
    const { money } = useReportFormat(report?.currency ?? (jurisdiction ? getJurisdiction(jurisdiction).currency : 'EUR'));
    const yearQuery = taxYear ? `?year=${taxYear}` : '';

    const cards: TaxHubCardItem[] = [
        { id: 'prepare', icon: ClipboardCheck, titleKey: 'tax:hub.cards.prepare.title', descKey: `tax:hub.cards.prepare.desc.${jurisdiction ?? 'FR'}`, route: `/tax/prepare${yearQuery}` },
        { id: 'declaration', icon: FileText, titleKey: 'tax:hub.cards.declaration.title', descKey: `tax:hub.cards.declaration.desc.${jurisdiction ?? 'FR'}`, route: `/tax/declaration${yearQuery}` },
        { id: 'optimization', icon: Lightbulb, titleKey: 'tax:hub.cards.optimization.title', descKey: `tax:hub.cards.optimization.desc.${jurisdiction ?? 'FR'}`, route: `/tax/optimization${yearQuery}` },
        { id: 'guide', icon: BookOpen, titleKey: 'tax:hub.cards.guide.title', descKey: `tax:hub.cards.guide.desc.${jurisdiction ?? 'FR'}`, route: '/tax/guide' },
    ];

    const quality = report?.dataQuality;
    const stats = report ? [
        { id: 'gains', icon: <TrendingUp size={16} className="text-positive" aria-hidden="true" />, label: t('tax:report.headline.gains'), value: money(report.headline.gains) },
        { id: 'losses', icon: <TrendingDown size={16} className="text-negative" aria-hidden="true" />, label: t('tax:report.headline.losses'), value: money(report.headline.losses) },
        { id: 'tax', icon: <Receipt size={16} className="text-brand" aria-hidden="true" />, label: t('tax:report.headline.estimatedTax'), value: money(report.headline.estimatedTax) },
        {
            id: 'quality', icon: <ShieldCheck size={16} className="text-positive" aria-hidden="true" />, label: t('tax:hub.quickStats.dataQuality'),
            value: quality && quality.totalLines > 0 ? `${Math.round((quality.determined / quality.totalLines) * 100)}%` : '—',
        },
    ] : [];

    return (
        <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-3xl font-bold text-primary">{t('tax:hub.title')}</h1>
                    <Link
                        to="/settings?tab=fiscal"
                        title={t('tax:jurisdictions.chipAria')}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-subtle px-3 py-1 text-xs font-medium text-secondary hover:text-primary focus:outline-hidden focus:ring-2 focus:ring-primary transition-colors"
                    >
                        <MapPin size={14} aria-hidden="true" />
                        {jurisdiction ? t('tax:jurisdictions.chip', { name: t(getJurisdiction(jurisdiction).labelKey) }) : t('tax:jurisdictions.chipUnset')}
                    </Link>
                </div>
                {jurisdiction && taxYear && <TaxYearPicker jurisdiction={jurisdiction} years={years} value={taxYear} onChange={setTaxYear} />}
            </div>

            {jurisdiction && taxYear && <TaxRegistryBadge jurisdiction={jurisdiction} taxYear={taxYear} />}

            <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={20} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                    <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.disclaimerTitle')}</h2>
                    <p className="text-xs text-secondary leading-relaxed">{t(`tax:report.disclaimer.${jurisdiction ?? 'FR'}`)}</p>
                </div>
            </div>

            {!jurisdiction && (
                <div className="animate-slide-in-left rounded-xl bg-brand/10 border border-brand/30 p-4 flex flex-col sm:flex-row sm:items-center gap-3" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
                    <div className="flex-1">
                        <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.profileRequired')}</h2>
                        <p className="text-xs text-secondary">{t('tax:hub.profileRequiredDesc')}</p>
                    </div>
                    <Button size="sm" onClick={() => navigate('/settings?tab=fiscal')}>{t('tax:hub.goToSettings')}</Button>
                </div>
            )}

            {jurisdiction && profile && <RemindersCard profile={profile} currency={getJurisdiction(jurisdiction).currency} />}

            {!isLoading && report && (
                <dl className="grid grid-cols-2 md:grid-cols-4 gap-4 animate-slide-in-left" style={{ animationDelay: `${STAGGER_DELAY_MS * 2}ms` }}>
                    {stats.map(stat => (
                        <div key={stat.id} className="rounded-2xl bg-card border border-subtle p-4">
                            <dt className="flex items-center gap-2 mb-2">{stat.icon}<span className="text-xs text-secondary">{stat.label}</span></dt>
                            <dd className="text-lg font-bold tabular-nums text-primary">{stat.value}</dd>
                        </div>
                    ))}
                </dl>
            )}

            {!isLoading && report && report.anomalies.some(anomaly => anomaly.severity === 'blocking') && (
                <Link to={`/tax/declaration${yearQuery}`} className="flex items-center gap-2 rounded-xl border border-negative/30 bg-negative/5 p-3 text-xs text-negative hover:underline">
                    <AlertTriangle size={14} aria-hidden="true" />
                    {t('tax:report.blockingInHub', { count: report.anomalies.filter(anomaly => anomaly.severity === 'blocking').length })}
                </Link>
            )}

            {isLoading && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4" aria-busy="true">
                    {[0, 1, 2, 3].map(index => (
                        <div key={index} className="rounded-2xl bg-card border border-subtle p-4 animate-skeleton motion-reduce:animate-none">
                            <div className="h-4 bg-subtle rounded-sm w-2/3 mb-3" />
                            <div className="h-6 bg-subtle rounded-sm w-1/2" />
                        </div>
                    ))}
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                {cards.map((card, idx) => {
                    const IconComponent = card.icon;
                    return (
                        <div
                            key={card.id}
                            onClick={() => navigate(card.route)}
                            className="animate-slide-in-left group relative rounded-2xl bg-card border border-subtle hover:border-strong hover:bg-card-hover p-6 transition-colors duration-150 flex flex-col justify-between overflow-hidden cursor-pointer"
                            style={{ animationDelay: `${(idx + 3) * STAGGER_DELAY_MS}ms` }}
                        >
                            <div>
                                <div className="flex items-center justify-between mb-4">
                                    <div className="w-10 h-10 rounded-lg bg-subtle border border-subtle text-secondary group-hover:text-primary flex items-center justify-center transition-colors">
                                        <IconComponent size={20} />
                                    </div>
                                </div>
                                <h2 className="text-xl font-bold text-primary mb-2">{t(card.titleKey)}</h2>
                                <p className="text-secondary text-sm leading-relaxed mb-6">{t(card.descKey)}</p>
                            </div>
                            <div className="pt-4 border-t border-subtle flex items-center justify-end">
                                <Button
                                    size="sm"
                                    className="flex items-center gap-2"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        navigate(card.route);
                                    }}
                                >
                                    <span>{t('tax:hub.explore')}</span>
                                    <ArrowRight size={14} className="transition-transform duration-150 group-hover:translate-x-0.5" />
                                </Button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default TaxHub;

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import Button from '../components/Button';
import { useTaxReport } from '../hooks/useTaxReport';
import { STAGGER_DELAY_MS } from '../constants/animations';
import { DeclarationStatus } from '../components/tax/prepare/DeclarationStatus';
import { TaxRegistryBadge } from '../components/tax/TaxRegistryBadge';
import { TaxYearPicker } from '../components/tax/TaxYearPicker';
import { AnomalyPanel, FormSheetsView, ReportExport, ReportHeadline, SectionView, SummaryView } from '../components/tax/TaxReportView';
import { EarnedIncomePanel } from '../components/tax/EarnedIncomePanel';

/**
 * Declaration assistant (Epic E55 — TGLA-362): the year's report of the profile's jurisdiction, one tab per kind of
 * income, the forms to copy box by box, the summary of the tax. The same page serves France and the United Kingdom.
 */
const DeclarationAssistant: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { profile, jurisdiction, years, taxYear, setTaxYear, refresh, report: latest, isLoading, failed } = useTaxReport();
    // While the report of the same year is computed again (earned income changed), the current one stays shown
    const report = latest && latest.taxYear === taxYear ? latest : null;
    const [activeTab, setActiveTab] = useState<string>('summary');

    const tabs = report ? ['summary', ...report.sections.map(section => section.id), 'forms'] : [];
    const current = tabs.includes(activeTab) ? activeTab : 'summary';
    const section = report?.sections.find(item => item.id === current);

    return (
        <div className="space-y-6 w-full">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <h1 className="text-3xl font-bold text-primary">{t('tax:declaration.title')}</h1>
                {jurisdiction && taxYear && <TaxYearPicker jurisdiction={jurisdiction} years={years} value={taxYear} onChange={setTaxYear} />}
            </div>

            {jurisdiction && taxYear && <TaxRegistryBadge jurisdiction={jurisdiction} taxYear={taxYear} />}

            <div className="animate-slide-in-left rounded-xl bg-warning/10 border border-warning/30 p-4 flex gap-3">
                <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-xs text-secondary leading-relaxed">{t(`tax:report.disclaimer.${jurisdiction ?? 'FR'}`)}</p>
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

            {jurisdiction && taxYear && (
                <div className="animate-slide-in-left space-y-6" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
                    {report && <DeclarationStatus key={taxYear} taxYear={taxYear} profile={profile} />}
                    <EarnedIncomePanel jurisdiction={jurisdiction} taxYear={taxYear} years={years} onChange={refresh} />
                </div>
            )}

            {isLoading && !report && (
                <div className="space-y-3" aria-busy="true" aria-live="polite">
                    <p className="text-sm text-secondary">{t('tax:report.computing')}</p>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {[0, 1, 2, 3].map(index => <div key={index} className="h-20 rounded-2xl bg-card border border-subtle animate-skeleton motion-reduce:animate-none" />)}
                    </div>
                </div>
            )}

            {failed && !isLoading && <p className="rounded-xl border border-negative/30 bg-negative/5 p-4 text-sm text-negative">{t('tax:report.failed')}</p>}

            {report && (
                <div className="space-y-6 animate-slide-in-left" aria-busy={isLoading} style={{ animationDelay: `${STAGGER_DELAY_MS * 2}ms` }}>
                    <ReportHeadline report={report} />
                    <AnomalyPanel report={report} onDataChanged={refresh} />

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div role="tablist" aria-label={t('tax:report.tabsLabel')} className="flex gap-1 bg-subtle rounded-xl p-1 overflow-x-auto">
                            {tabs.map(tab => (
                                <button
                                    key={tab}
                                    type="button"
                                    role="tab"
                                    aria-selected={current === tab}
                                    onClick={() => setActiveTab(tab)}
                                    className={`min-w-fit px-3 py-2 rounded-lg text-xs font-medium transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${current === tab ? 'bg-card text-primary' : 'text-secondary hover:text-primary'}`}
                                >
                                    {t(`tax:report.tabs.${tab}`)}
                                </button>
                            ))}
                        </div>
                        <ReportExport report={report} />
                    </div>

                    <div role="tabpanel">
                        {current === 'summary' && <SummaryView report={report} />}
                        {current === 'forms' && <FormSheetsView report={report} />}
                        {section && <SectionView section={section} currency={report.currency} />}
                    </div>
                </div>
            )}
        </div>
    );
};

export default DeclarationAssistant;

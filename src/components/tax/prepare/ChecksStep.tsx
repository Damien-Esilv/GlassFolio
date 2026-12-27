/** Points to settle before filing (Epic E58 — TGLA-384), then the anomalies of the year's report. */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle, Info } from 'lucide-react';
import { usePersonName } from '../../../hooks/usePersonName';
import { AnomalyPanel, useReportFormat } from '../TaxReportView';
import { Card, type StepProps } from './shared';

export const ChecksStep: React.FC<StepProps> = ({ prepared, onChange, goTo }) => {
    const { t } = useTranslation();
    const { declaration, report } = prepared;
    const { params } = useReportFormat(declaration.currency, { wholeAmounts: true });
    const personName = usePersonName();
    // Counted here, listed one by one just below
    const checks = declaration.checks.filter(({ key }) => key !== 'reportAnomalies');
    return (
        <div className="space-y-6">
            <Card id="prepare-checks" title={t('tax:prepare.checks.title')} intro={t('tax:prepare.checks.intro')}>
                {checks.length === 0 ? (
                    <p className="flex items-center gap-2 text-sm text-secondary"><CheckCircle size={16} className="shrink-0 text-positive" aria-hidden="true" />{t('tax:prepare.checks.none')}</p>
                ) : (
                    <ul className="space-y-2">
                        {checks.map(({ key, tone, params: raw, memberId, step }, index) => (
                            <li key={`${key}-${memberId ?? ''}-${index}`} className={`flex flex-wrap items-start gap-x-3 gap-y-1 rounded-xl border p-3 text-xs leading-relaxed ${tone === 'warning' ? 'border-warning/30 bg-warning/5' : 'border-subtle bg-subtle/40'}`}>
                                {tone === 'warning' ? <AlertTriangle size={16} className="shrink-0 text-warning" aria-hidden="true" /> : <Info size={16} className="shrink-0 text-secondary" aria-hidden="true" />}
                                <p className="min-w-0 flex-1 basis-56 text-secondary">
                                    {t(`tax:prepare.checks.${key}`, { ...params(raw), ...(typeof raw?.count === 'number' ? { count: raw.count } : {}), ...(memberId ? { name: personName(memberId) } : {}) })}
                                </p>
                                {step && <button type="button" onClick={() => goTo(step)} className="font-medium text-brand hover:underline">{t('tax:prepare.checks.settle')}</button>}
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
            <AnomalyPanel report={report} onDataChanged={onChange} />
        </div>
    );
};

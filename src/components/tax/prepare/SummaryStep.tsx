/** What is due, what is already paid, what is left, and every box to copy (Epic E58 — TGLA-384). */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle, Download } from 'lucide-react';
import Button from '../../Button';
import { FormSheetsView, useReportFormat } from '../TaxReportView';
import { usePersonName } from '../../../hooks/usePersonName';
import type { FiscalProfile } from '../../../types/types.backend';
import type { CalcStep } from '../../../services/tax/engine/report';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import { saveBlob } from '../../../services/files/saveBlob';
import { formatLocalizedDay } from '../../../utils/date';
import { NoticePanel } from './NoticePanel';
import { RecordsPanel } from './RecordsPanel';
import { Card, LineList, OfficialLink, type StepProps } from './shared';

/** « Less €0 of charges and €0 of allowances » helps nobody. */
const saysSomething = ({ params = {} }: CalcStep): boolean => {
    const values = Object.values(params);
    return values.length === 0 || values.some(value => value !== 0);
};

export const SummaryStep: React.FC<StepProps & { profile: FiscalProfile }> = ({ prepared, onChange, profile }) => {
    const { t, i18n } = useTranslation();
    const { declaration, progress, report, returnId, returns } = prepared;
    const { jurisdiction, taxYear, tax, currency } = declaration;
    const { money, params, step } = useReportFormat(currency, { wholeAmounts: true });
    const personName = usePersonName();
    const [pdf, setPdf] = useState<'idle' | 'building' | 'failed'>('idle');
    const attached = declaration.duty.status === 'attached';
    const outcome = tax.balance > 0 ? 'toPay' : tax.balance < 0 ? 'toReceive' : 'nothingLeft';

    // Built on the device; the generator and its library load only on this click
    const download = async (): Promise<void> => {
        setPdf('building');
        try {
            const { buildTaxReportPdf } = await import('../../../services/tax/export/pdf');
            const bytes = await buildTaxReportPdf(report, {
                t: (key, options) => t(key, options ?? {}), money, params,
                date: iso => formatLocalizedDay(iso, i18n.language), language: i18n.language, today: formatLocalizedDay(new Date().toISOString(), i18n.language), person: personName,
                ...(returns.length > 1 ? { returnName: t(`tax:prepare.returns.${returnId}`, { name: returns.find(({ id }) => id === returnId)?.name || t('tax:earnedIncome.partner') }) } : {}),
            }, declaration);
            saveBlob(new Blob([bytes.slice().buffer], { type: 'application/pdf' }), `glassfolio-tax-return-${jurisdiction.toLowerCase()}-${taxYear}${returns.length > 1 ? `-${returnId}` : ''}.pdf`);
            setPdf('idle');
        } catch {
            setPdf('failed');
        }
    };

    return (
        <div className="space-y-6">
            {progress.state === 'ready' && progress.completedAt && (
                <p className="flex items-center gap-2 rounded-xl border border-positive/30 bg-positive/5 p-4 text-sm text-primary"><CheckCircle size={16} className="shrink-0 text-positive" aria-hidden="true" />{t('tax:prepare.summary.ready', { date: formatLocalizedDay(progress.completedAt, i18n.language) })}</p>
            )}
            {!declaration.complete ? (
                <p className="rounded-xl border border-warning/30 bg-warning/5 p-4 text-sm text-secondary">{t(attached ? 'tax:prepare.summary.attached' : 'tax:prepare.summary.incomplete')}</p>
            ) : (
                <Card id="prepare-tax" title={t('tax:prepare.summary.taxTitle')} intro={t('tax:prepare.summary.taxIntro')}>
                    <dl className="divide-y divide-subtle text-sm">
                        {tax.lines.map(line => (
                            <div key={line.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-2">
                                <dt className="text-secondary">{t(`tax:prepare.tax.${line.key}`)}</dt>
                                <dd className="tabular-nums text-primary">{money(line.amount)}</dd>
                                {line.steps.filter(saysSomething).map(item => <dd key={item.key} className="col-span-2 mt-1 text-xs text-secondary">{step(item)}</dd>)}
                            </div>
                        ))}
                        <div className="flex items-baseline justify-between gap-3 py-2 font-semibold text-primary"><dt>{t('tax:prepare.summary.total')}</dt><dd className="tabular-nums">{money(tax.total)}</dd></div>
                        {tax.alreadyPaid.map(({ key, amount }) => <div key={key} className="flex items-baseline justify-between gap-3 py-2"><dt className="text-secondary">{t(`tax:prepare.tax.${key}`)}</dt><dd className="tabular-nums text-primary">{money(-amount)}</dd></div>)}
                        <div className="flex items-baseline justify-between gap-3 py-3 text-lg font-bold text-primary"><dt>{t(`tax:prepare.summary.${outcome}`)}</dt><dd className="tabular-nums">{money(Math.abs(tax.balance))}</dd></div>
                    </dl>
                    <ul className="space-y-1 text-xs text-secondary">
                        {tax.referenceIncome !== undefined && <li>{t('tax:prepare.summary.referenceIncome', { amount: money(tax.referenceIncome) })}</li>}
                        {tax.paymentsOnAccount !== undefined && tax.paymentsOnAccount > 0 && <li>{t('tax:prepare.summary.paymentsOnAccount', { amount: money(tax.paymentsOnAccount) })}</li>}
                    </ul>
                </Card>
            )}
            <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" isLoading={pdf === 'building'} disabled={pdf === 'building'} onClick={() => { void download(); }}><Download size={14} aria-hidden="true" />{t('tax:prepare.summary.downloadPdf')}</Button>
                {pdf === 'failed' && <p role="alert" className="text-xs text-negative">{t('tax:report.pdfFailed')}</p>}
            </div>
            <FormSheetsView report={declaration} />
            <Card id="prepare-file" title={t('tax:prepare.summary.fileTitle')} intro={t('tax:prepare.summary.fileIntro')}>
                <LineList ordered text={t(`tax:prepare.summary.file.${jurisdiction}`)} />
                <OfficialLink href={getJurisdiction(jurisdiction).declaration.officialUrls.file}>{t('tax:prepare.summary.openOfficial')}</OfficialLink>
            </Card>
            <NoticePanel prepared={prepared} profile={profile} onChange={onChange} />
            <RecordsPanel prepared={prepared} onChange={onChange} />
        </div>
    );
};

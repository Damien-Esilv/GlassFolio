/**
 * Pieces that show a tax report of any jurisdiction (Epic E55 — TGLA-362): headline figures, anomalies, sections with
 * every line and its calculation, the forms to copy box by box, the year's summary and the exports. Nothing here
 * knows which country computed the report: every label is a key the engine wrote.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle, ChevronDown, Download, ExternalLink, HelpCircle, Info, XCircle } from 'lucide-react';
import type { FiscalConfidence } from '../../types/types.backend';
import { TO_COMPLETE_KEY, type CalcStep, type FormSheet, type TaxAnomaly, type TaxFigure, type TaxLine, type TaxReport, type TaxSection } from '../../services/tax/engine/report';
import { formatCurrency } from '../../utils/currency';
import { TrendValue } from '../ui/TrendValue';
import Button from '../Button';
import { CSV_BOM } from '../../services/files/csv';
import { saveBlob, saveText } from '../../services/files/saveBlob';
import { taxReportCsv } from '../../services/tax/export/csv';
import { reportText, type ReportText } from '../../services/tax/export/reportText';
import { formatLocalizedDay } from '../../utils/date';
import { MissingPricesForm } from './MissingPricesForm';

export function useReportFormat(currency: string, options: { wholeAmounts?: boolean } = {}): ReportText {
    const { t, i18n } = useTranslation();
    return reportText((key, params) => t(key, params ?? {}), i18n.language, currency, options);
}

export const ConfidenceBadge: React.FC<{ confidence: FiscalConfidence }> = ({ confidence }) => {
    const { t } = useTranslation();
    const config: Record<FiscalConfidence, { icon: React.ReactNode; classes: string }> = {
        determined: { icon: <CheckCircle size={14} aria-hidden="true" />, classes: 'bg-positive/10 text-positive' },
        estimated: { icon: <HelpCircle size={14} aria-hidden="true" />, classes: 'bg-warning/10 text-warning' },
        insufficient_data: { icon: <XCircle size={14} aria-hidden="true" />, classes: 'bg-negative/10 text-negative' },
        complex: { icon: <Info size={14} aria-hidden="true" />, classes: 'bg-brand/10 text-brand' },
    };
    const { icon, classes } = config[confidence] ?? config.estimated;
    return (
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${classes}`}>
            {icon}
            {t(`tax:declaration.confidence.${confidence}`)}
        </span>
    );
};

export const StepList: React.FC<{ steps: readonly CalcStep[]; currency: string }> = ({ steps, currency }) => {
    const { step: textOf } = useReportFormat(currency);
    if (steps.length === 0) return null;
    return (
        <ol className="space-y-1 list-decimal list-inside text-secondary leading-relaxed">
            {steps.map((step, index) => <li key={`${step.key}-${index}`}>{textOf(step)}</li>)}
        </ol>
    );
};

const FigureGrid: React.FC<{ figures: readonly TaxFigure[]; currency: string }> = ({ figures, currency }) => {
    const { t, i18n } = useTranslation();
    const { money, params } = useReportFormat(currency);
    if (figures.length === 0) return null;
    return (
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {figures.map(figure => (
                <div key={figure.key} className={`rounded-xl p-4 border ${figure.tone === 'highlight' ? 'bg-brand/5 border-brand/20' : 'bg-card border-subtle'}`}>
                    <dt className="text-xs text-secondary mb-1">{t(`tax:report.figures.${figure.key}`, params(figure.params))}</dt>
                    <dd className="text-lg font-bold tabular-nums text-primary">
                        {figure.key === 'disposals' || figure.key === 'exemptDisposals'
                            ? new Intl.NumberFormat(i18n.language).format(figure.amount)
                            : figure.tone === 'positive' || figure.tone === 'negative'
                                ? <TrendValue className="font-bold" currencyDisplay="narrowSymbol" value={figure.tone === 'negative' ? -Math.abs(figure.amount) : figure.amount} currency={currency} locale={i18n.language} showPlusSign={false} />
                                : money(figure.amount)}
                    </dd>
                </div>
            ))}
        </dl>
    );
};

export const ReportHeadline: React.FC<{ report: TaxReport }> = ({ report }) => {
    const { t, i18n } = useTranslation();
    const { money } = useReportFormat(report.currency);
    const items: Array<{ key: string; value: React.ReactNode }> = [
        { key: 'gains', value: <TrendValue className="font-bold" currencyDisplay="narrowSymbol" value={report.headline.gains} currency={report.currency} locale={i18n.language} showPlusSign={false} /> },
        { key: 'losses', value: <TrendValue className="font-bold" currencyDisplay="narrowSymbol" value={-report.headline.losses} currency={report.currency} locale={i18n.language} showPlusSign={false} /> },
        { key: 'taxableIncome', value: money(report.headline.taxableIncome) },
        { key: 'estimatedTax', value: money(report.headline.estimatedTax) },
    ];
    return (
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {items.map(item => (
                <div key={item.key} className="rounded-2xl bg-card border border-subtle p-4">
                    <dt className="text-xs text-secondary mb-2">{t(`tax:report.headline.${item.key}`)}</dt>
                    <dd className="text-lg font-bold tabular-nums text-primary">{item.value}</dd>
                    {item.key === 'estimatedTax' && <dd className="text-xs text-secondary mt-1">{t('tax:report.headline.estimatedTaxHint')}</dd>}
                </div>
            ))}
        </dl>
    );
};

const SEVERITY_STYLE: Record<TaxAnomaly['severity'], { icon: React.ReactNode; classes: string }> = {
    blocking: { icon: <XCircle size={16} aria-hidden="true" />, classes: 'border-negative/30 bg-negative/5 text-negative' },
    warning: { icon: <AlertTriangle size={16} aria-hidden="true" />, classes: 'border-warning/30 bg-warning/5 text-warning' },
    info: { icon: <Info size={16} aria-hidden="true" />, classes: 'border-subtle bg-subtle/40 text-secondary' },
};

/** Settled in Settings → Institutions & accounts */
const ACCOUNT_ANOMALIES = new Set(['institutionCountryMissing', 'foreignAccountIncomplete']);
/** Anomalies that a price typed by hand can fix */
const PRICE_ANOMALIES = new Set(['cryptoPortfolioIncomplete', 'cryptoPriceMissing', 'cryptoCostUnknown', 'cryptoPortfolioApproximated']);

export const AnomalyPanel: React.FC<{ report: TaxReport; onDataChanged?: () => void }> = ({ report, onDataChanged }) => {
    const { t } = useTranslation();
    const { anomaly: textOf } = useReportFormat(report.currency);
    if (report.anomalies.length === 0) {
        return (
            <p className="flex items-center gap-2 rounded-xl border border-subtle bg-card p-4 text-sm text-secondary">
                <CheckCircle size={16} className="text-positive shrink-0" aria-hidden="true" />
                {t('tax:report.noAnomalies')}
            </p>
        );
    }
    const order: TaxAnomaly['severity'][] = ['blocking', 'warning', 'info'];
    const sorted = [...report.anomalies].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
    // The form shows once, under the most serious price anomaly
    const priceAnomaly = sorted.find(anomaly => PRICE_ANOMALIES.has(anomaly.key))?.key;
    return (
        <section aria-labelledby="tax-anomalies" className="space-y-2">
            <h2 id="tax-anomalies" className="text-lg font-semibold text-primary">{t('tax:report.anomaliesTitle')}</h2>
            <ul className="space-y-2">
                {sorted.map(anomaly => (
                    <li key={anomaly.key} className={`flex gap-3 rounded-xl border p-3 ${SEVERITY_STYLE[anomaly.severity].classes}`}>
                        <span className="shrink-0 mt-0.5">{SEVERITY_STYLE[anomaly.severity].icon}</span>
                        <div className="text-xs leading-relaxed">
                            <p className="font-semibold text-primary">{textOf(anomaly).title}</p>
                            <p className="text-secondary">{textOf(anomaly).text}</p>
                            {ACCOUNT_ANOMALIES.has(anomaly.key) && <Link to="/settings?tab=accounts" className="inline-block mt-1 text-brand hover:underline">{t('settings:accounts.title')}</Link>}
                            {onDataChanged && anomaly.key === priceAnomaly && report.missingPrices && report.missingPrices.length > 0 && (
                                <MissingPricesForm prices={report.missingPrices} currency={report.currency} onSaved={onDataChanged} />
                            )}
                        </div>
                    </li>
                ))}
            </ul>
        </section>
    );
};

const LineRow: React.FC<{ line: TaxLine; currency: string }> = ({ line, currency }) => {
    const { t, i18n } = useTranslation();
    const [open, setOpen] = useState(false);
    const { money } = useReportFormat(currency);
    const detailId = `tax-line-${line.id}`;
    return (
        <li className="border border-subtle rounded-lg overflow-hidden">
            <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen(value => !value)}
                className="w-full flex items-center gap-3 p-3 hover:bg-subtle/50 transition-colors text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-primary">{line.symbol || line.name}</span>
                        <ConfidenceBadge confidence={line.confidence} />
                        {line.kind === 'exempt' && <span className="text-xs text-secondary">{t('tax:report.exempt')}</span>}
                    </div>
                    <div className="text-xs text-secondary mt-0.5">{formatLocalizedDay(line.date, i18n.language)}</div>
                </div>
                <div className="text-right shrink-0">
                    <TrendValue currencyDisplay="narrowSymbol" value={line.result} currency={currency} locale={i18n.language} className="font-bold text-sm" />
                    <div className="text-xs text-secondary tabular-nums">{money(line.proceeds)}</div>
                </div>
                <ChevronDown size={14} aria-hidden="true" className={`text-secondary shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
                <div id={detailId} className="px-3 pb-3 pt-2 border-t border-subtle bg-subtle/30 text-xs space-y-2">
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                        <div><dt className="text-secondary">{t(`tax:report.columns.${line.kind === 'income' ? 'amount' : 'proceeds'}`)}</dt><dd className="font-medium text-primary">{money(line.proceeds)}</dd></div>
                        {line.kind !== 'income' && <div><dt className="text-secondary">{t('tax:report.columns.cost')}</dt><dd className="font-medium text-primary">{money(line.cost)}</dd></div>}
                        {line.fees > 0 && <div><dt className="text-secondary">{t('tax:report.columns.fees')}</dt><dd className="font-medium text-primary">{money(line.fees)}</dd></div>}
                        {line.tax !== undefined && <div><dt className="text-secondary">{t('tax:report.columns.tax')}</dt><dd className="font-medium text-primary">{money(line.tax)}</dd></div>}
                    </dl>
                    <StepList steps={line.steps} currency={currency} />
                    {line.noteKey && <p className="text-secondary leading-relaxed">{t(`tax:report.lineNotes.${line.noteKey}`)}</p>}
                    {line.missing.length > 0 && (
                        <p className="flex items-start gap-1 text-warning">
                            <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{line.missing.map(key => t(`tax:report.missing.${key}`)).join(' · ')}</span>
                        </p>
                    )}
                    {line.legalRef && <p className="text-tertiary italic">{line.legalRef}</p>}
                </div>
            )}
        </li>
    );
};

/** What to know about a part of the report or a form, with its legal reference. */
const NoteList: React.FC<{ notes: TaxSection['notes']; legalRef?: string; currency: string }> = ({ notes, legalRef, currency }) => {
    const { t } = useTranslation();
    const { params } = useReportFormat(currency);
    if (notes.length === 0) return null;
    return (
        <ul className="space-y-1.5 rounded-xl border border-subtle bg-subtle/30 p-4 text-xs text-secondary leading-relaxed">
            {notes.map(note => <li key={note.key} className="flex gap-2"><Info size={14} className="shrink-0 mt-0.5 text-tertiary" aria-hidden="true" />{t(`tax:report.notes.${note.key}`, params(note.params))}</li>)}
            {legalRef && <li className="text-tertiary italic pl-6">{legalRef}</li>}
        </ul>
    );
};

export const SectionView: React.FC<{ section: TaxSection; currency: string }> = ({ section, currency }) => {
    const { t } = useTranslation();
    return (
        <section aria-labelledby={`tax-section-${section.id}`} className="space-y-4">
            <div>
                <h2 id={`tax-section-${section.id}`} className="text-lg font-semibold text-primary">{t(`tax:report.sections.${section.id}.title`)}</h2>
                <p className="text-xs text-secondary">{t(`tax:report.sections.${section.id}.subtitle`)}</p>
            </div>
            <FigureGrid figures={section.figures} currency={currency} />
            <NoteList notes={section.notes} legalRef={section.legalRef} currency={currency} />
            {section.lines.length === 0
                ? <p className="text-secondary text-sm text-center py-8">{t('tax:report.noLines')}</p>
                : <ul className="space-y-2">{section.lines.map(line => <LineRow key={line.id} line={line} currency={currency} />)}</ul>}
        </section>
    );
};

const BoxValue: React.FC<{ box: FormSheet['boxes'][number]; currency: string }> = ({ box, currency }) => {
    const { t, i18n } = useTranslation();
    const { money, box: textOf } = useReportFormat(currency);
    if (box.kind === 'text') {
        if (box.textKey === TO_COMPLETE_KEY) return <span className="font-normal text-warning">{t(TO_COMPLETE_KEY)}</span>;
        return <>{textOf(box)}</>;
    }
    if (box.kind === 'count') return <>{new Intl.NumberFormat(i18n.language).format(box.amount)}</>;
    return <>{money(box.amount)}</>;
};

const BoxTable: React.FC<{ boxes: FormSheet['boxes']; currency: string }> = ({ boxes, currency }) => {
    const { t } = useTranslation();
    return (
        <table className="w-full text-sm">
            <thead>
                <tr className="border-b border-subtle text-xs text-secondary">
                    <th scope="col" className="text-left pb-2 pr-3 w-20">{t('tax:report.columns.box')}</th>
                    <th scope="col" className="text-left pb-2 pr-3">{t('tax:report.columns.label')}</th>
                    <th scope="col" className="text-right pb-2">{t('tax:report.columns.value')}</th>
                </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
                {boxes.map((box, index) => (
                    <tr key={`${box.boxId}-${box.labelKey}-${index}`}>
                        <td className="py-2 pr-3 font-mono text-xs text-primary">{box.boxId || '—'}</td>
                        <td className="py-2 pr-3 text-xs text-secondary">
                            {t(box.labelKey)}
                            {box.confidence !== 'determined' && <span className="ml-2"><ConfidenceBadge confidence={box.confidence} /></span>}
                        </td>
                        <td className="py-2 text-right font-semibold tabular-nums text-primary"><BoxValue box={box} currency={currency} /></td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
};

export const FormSheetsView: React.FC<{ report: Pick<TaxReport, 'forms' | 'currency'> }> = ({ report }) => {
    const { t } = useTranslation();
    if (report.forms.length === 0) return <p className="text-secondary text-sm text-center py-8">{t('tax:report.noForms')}</p>;
    return (
        <div className="space-y-4">
            <p className="text-xs text-secondary">{t('tax:report.formsIntro')}</p>
            {report.forms.map(form => (
                <section key={form.formId} aria-labelledby={`tax-form-${form.formId}`} className="rounded-2xl bg-card border border-subtle p-5 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 id={`tax-form-${form.formId}`} className="text-base font-semibold text-primary">{t(`tax:report.forms.${form.formId}`)}</h3>
                        {form.officialUrl && (
                            <a href={form.officialUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
                                {t('tax:report.officialForm')}<ExternalLink size={14} aria-hidden="true" />
                            </a>
                        )}
                    </div>
                    {form.notes && <NoteList notes={form.notes} currency={report.currency} />}
                    {form.boxes.length > 0 && <BoxTable boxes={form.boxes} currency={report.currency} />}
                    {(form.rows ?? []).map((row, index) => (
                        <div key={row.key} className="rounded-xl border border-subtle p-3">
                            <p className="text-xs font-semibold text-secondary mb-2">{row.title ?? t('tax:report.formRow', { index: index + 1 })}</p>
                            <BoxTable boxes={row.boxes} currency={report.currency} />
                        </div>
                    ))}
                </section>
            ))}
        </div>
    );
};

export const SummaryView: React.FC<{ report: TaxReport }> = ({ report }) => {
    const { t, i18n } = useTranslation();
    const { money } = useReportFormat(report.currency);
    return (
        <div className="space-y-4">
            <FigureGrid figures={report.summary.figures} currency={report.currency} />
            {report.summary.steps.length > 0 && (
                <div className="rounded-xl border border-subtle bg-subtle/30 p-4 text-xs"><StepList steps={report.summary.steps} currency={report.currency} /></div>
            )}
            {report.carryforwards.length > 0 && (
                <section aria-labelledby="tax-carryforwards" className="rounded-2xl bg-card border border-subtle p-5">
                    <h3 id="tax-carryforwards" className="text-base font-semibold text-primary mb-3">{t('tax:report.carryforwardsTitle')}</h3>
                    <ul className="space-y-1 text-sm">
                        {report.carryforwards.map(item => (
                            <li key={item.fromYear} className="flex justify-between gap-3">
                                <span className="text-secondary">{item.expiresAfter
                                    ? t('tax:report.carryforwardUntil', { year: item.fromYear, until: item.expiresAfter })
                                    : t('tax:report.carryforwardOpen', { year: item.fromYear })}</span>
                                <span className="font-semibold tabular-nums text-primary">{money(item.amount)}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            <p className="text-xs text-tertiary">{t('tax:report.engineInfo', { engine: report.engineVersion, revision: report.registry.revision, date: formatLocalizedDay(report.registry.lastVerifiedAt, i18n.language) })}{report.registry.corrections ? ` ${t('tax:rates.check.applied', { count: report.registry.corrections })}` : ''}</p>
        </div>
    );
};

export const ReportExport: React.FC<{ report: TaxReport }> = ({ report }) => {
    const { t, i18n } = useTranslation();
    const { money, params } = useReportFormat(report.currency);
    const [pdf, setPdf] = useState<'idle' | 'building' | 'failed'>('idle');
    const base = `glassfolio-tax-${report.jurisdiction.toLowerCase()}-${report.taxYear}`;

    // A real document built on the device; the generator and its library load only on this click
    const downloadPdf = async (): Promise<void> => {
        setPdf('building');
        try {
            const { buildTaxReportPdf } = await import('../../services/tax/export/pdf');
            const bytes = await buildTaxReportPdf(report, {
                t: (key, options) => t(key, options ?? {}),
                money,
                params,
                date: iso => formatLocalizedDay(iso, i18n.language),
                language: i18n.language,
                today: new Date().toLocaleDateString(i18n.language, { day: 'numeric', month: 'long', year: 'numeric' }),
            });
            saveBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), `${base}.pdf`);
            setPdf('idle');
        } catch {
            setPdf('failed');
        }
    };

    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" className="inline-flex items-center gap-1.5" onClick={() => saveText(CSV_BOM + taxReportCsv(report, (key, options) => t(key, options ?? {})), 'text/csv;charset=utf-8', `${base}.csv`)}>
                <Download size={14} aria-hidden="true" />{t('tax:report.exportCsv')}
            </Button>
            <Button size="sm" variant="secondary" className="inline-flex items-center gap-1.5" onClick={() => saveText(JSON.stringify(report, null, 2), 'application/json', `${base}.json`)}>
                <Download size={14} aria-hidden="true" />{t('tax:report.exportJson')}
            </Button>
            <Button size="sm" variant="secondary" className="inline-flex items-center gap-1.5" disabled={pdf === 'building'} aria-busy={pdf === 'building'} onClick={() => { void downloadPdf(); }}>
                <Download size={14} aria-hidden="true" />{t(pdf === 'building' ? 'tax:report.pdfPreparing' : 'tax:report.downloadPdf')}
            </Button>
            {pdf === 'failed' && <p role="alert" className="w-full text-xs text-negative">{t('tax:report.pdfFailed')}</p>}
        </div>
    );
};

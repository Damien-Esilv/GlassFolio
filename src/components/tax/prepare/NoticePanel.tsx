/**
 * The administration's own calculation beside the app's (TGLA-401): read from its PDF or copied, compared line by line,
 * with what explains a gap and what can still be done. Nothing is sent: the user corrects on the official site.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle, FileText, Info } from 'lucide-react';
import type { FiscalProfile } from '../../../types/types.backend';
import type { PreparedDeclaration } from '../../../services/tax/declaration/declarationService';
import { readTaxDocumentFile, type TaxDocumentKind, type TaxDocumentReading } from '../../../services/tax/documents/taxDocument';
import { taxDocumentService } from '../../../services/tax/documents/taxDocumentService';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import type { ReportTranslate } from '../../../services/tax/export/reportText';
import { noticeService, type NoticeCheck } from '../../../services/tax/notice/noticeService';
import { noticeReasonText, noticeRemedyText } from '../../../services/tax/notice/noticeText';
import { usePersonName } from '../../../hooks/usePersonName';
import Button from '../../Button';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { useReportFormat } from '../TaxReportView';
import { DocumentForm } from './DocumentForm';
import { Card, OfficialLink } from './shared';

type Mode =
    | { step: 'idle'; message?: string }
    | { step: 'reading' }
    | { step: 'form'; key: string; kind: TaxDocumentKind; reading?: TaxDocumentReading; fileName?: string };

export const NoticePanel: React.FC<{ prepared: PreparedDeclaration; profile: FiscalProfile; onChange: () => void }> = ({ prepared, profile, onChange }) => {
    const { t, i18n } = useTranslation();
    const { declaration, returnId, institutions } = prepared;
    const { jurisdiction, taxYear, currency, complete, duty } = declaration;
    const { kinds } = getJurisdiction(jurisdiction).declaration.notice;
    const text = useReportFormat(currency, { wholeAmounts: true });
    const { money } = text;
    const say: ReportTranslate = (key, values) => t(key, values ?? {});
    const personName = usePersonName();
    const input = useRef<HTMLInputElement>(null);
    const [check, setCheck] = useState<NoticeCheck | null>(null);
    const [mode, setMode] = useState<Mode>({ step: 'idle' });
    const useful = complete && duty.status !== 'attached';

    const compare = useCallback(async (): Promise<NoticeCheck | null> => (useful ? noticeService.check(taxYear, profile, { returnId }).catch(() => null) : null), [useful, taxYear, profile, returnId]);
    useEffect(() => {
        let cancelled = false;
        void compare().then(result => { if (!cancelled) setCheck(result); });
        return () => { cancelled = true; };
    }, [compare, prepared]);

    if (!useful) return null;

    const pick = async (file: File): Promise<void> => {
        setMode({ step: 'reading' });
        const result = await readTaxDocumentFile(new Uint8Array(await file.arrayBuffer()), jurisdiction);
        const reading = result.status === 'read' ? result.reading : undefined;
        const known = kinds.find(({ kind }) => kind === reading?.kind);
        if (!reading || !known) setMode({ step: 'idle', message: t(result.status === 'read' ? 'tax:notice.notOne' : 'tax:notice.unreadable') });
        // Figures of another year would only show a false gap
        else if (reading.taxYear && reading.taxYear !== taxYear) setMode({ step: 'idle', message: t('tax:notice.otherYear', { year: reading.taxYear }) });
        else setMode({ step: 'form', key: crypto.randomUUID(), kind: known.kind, reading, fileName: file.name });
    };
    const refresh = async (): Promise<void> => {
        setMode({ step: 'idle' });
        setCheck(await compare());
        onChange();
    };

    const done = check?.status === 'done' ? check : null;
    return (
        <Card id="prepare-notice" title={t(`tax:notice.title.${jurisdiction}`)} intro={t(`tax:notice.intro.${jurisdiction}`)}>
            {mode.step !== 'form' && (
                <div className="flex flex-wrap items-center gap-3">
                    <input ref={input} type="file" accept="application/pdf" className="hidden" aria-label={t('tax:notice.import')} data-testid="tax-notice-file"
                        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void pick(file); }} />
                    <Button size="sm" variant={done ? 'secondary' : 'primary'} isLoading={mode.step === 'reading'} disabled={mode.step === 'reading'} onClick={() => input.current?.click()}>
                        <FileText size={14} aria-hidden="true" />{t('tax:notice.import')}
                    </Button>
                    {kinds.map(({ kind }) => (
                        <Button key={kind} size="sm" variant="secondary" onClick={() => setMode({ step: 'form', key: crypto.randomUUID(), kind, ...(done?.document?.kind === kind ? { reading: { kind, issuer: '', amounts: done.document.amounts, facts: done.document.facts } } : {}) })}>
                            {kinds.length > 1 ? t('tax:notice.copyKind', { name: t(`tax:documents.kinds.${kind}`) }) : t('tax:documents.copy')}
                        </Button>
                    ))}
                    {done?.document && (
                        <DeleteInPlace label={t('tax:notice.delete')} warning={t('tax:notice.deleteWarning')} confirmLabel={t('common:buttons.delete')}
                            onDelete={async () => { await taxDocumentService.remove(done.document?.id ?? ''); await refresh(); }} />
                    )}
                    <p role="status" className="text-xs text-secondary">{mode.step === 'reading' ? t('tax:documents.reading') : mode.message}</p>
                </div>
            )}
            {mode.step === 'form' && (
                <DocumentForm key={mode.key} jurisdiction={jurisdiction} kind={mode.kind} taxYear={taxYear} reading={mode.reading} fileName={mode.fileName} institutions={institutions}
                    onSaved={refresh} onCancel={() => setMode({ step: 'idle' })} />
            )}

            {done && mode.step !== 'form' && (
                <div className="space-y-4">
                    <p className={`flex items-start gap-2 rounded-xl border p-4 text-sm text-primary ${done.verdict === 'same' ? 'border-positive/30 bg-positive/5' : 'border-warning/30 bg-warning/5'}`}>
                        {done.verdict === 'same'
                            ? <CheckCircle size={16} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />
                            : <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />}
                        {t(`tax:notice.verdicts.${done.verdict}`, { amount: money(Math.abs(done.gap)) })}
                    </p>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-xs text-tertiary">
                                    <th scope="col" className="py-2 pr-3 font-medium">{t('tax:notice.columns.figure')}</th>
                                    <th scope="col" className="py-2 px-3 text-right font-medium">{t('tax:notice.columns.app')}</th>
                                    <th scope="col" className="py-2 pl-3 text-right font-medium">{t('tax:notice.columns.notice')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-subtle">
                                {done.lines.map(({ figure, app, notice, same }) => {
                                    const shown = (value: number): string => (figure === 'shares' ? new Intl.NumberFormat(i18n.language).format(value) : money(value));
                                    return (
                                        <tr key={figure}>
                                            <th scope="row" className="py-2 pr-3 text-left font-normal text-secondary">{t(`tax:notice.figures.${figure}`)}</th>
                                            <td className="py-2 px-3 text-right tabular-nums text-primary">{shown(app)}</td>
                                            <td className={`py-2 pl-3 text-right tabular-nums ${same ? 'text-primary' : 'font-semibold text-warning'}`}>{shown(notice)}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    {done.reasons.length > 0 && (
                        <div className="space-y-2">
                            <h4 className="text-sm font-semibold text-primary">{t('tax:notice.why')}</h4>
                            <ul className="space-y-2">
                                {done.reasons.map(reason => (
                                    <li key={reason.key} className="flex gap-2 text-sm text-secondary leading-relaxed">
                                        <Info size={14} className={`mt-1 shrink-0 ${reason.tone === 'warning' ? 'text-warning' : 'text-tertiary'}`} aria-hidden="true" />
                                        <span>{noticeReasonText(reason, say, text, personName)}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {done.remedies.length > 0 && (
                        <div className="space-y-2">
                            <h4 className="text-sm font-semibold text-primary">{t('tax:notice.whatToDo')}</h4>
                            <p className="text-sm text-secondary leading-relaxed">{t('tax:notice.checkFirst')}</p>
                            {done.remedies.map(remedy => (
                                <div key={remedy.key} className="space-y-1">
                                    <p className="text-sm text-secondary leading-relaxed">{noticeRemedyText(remedy, say, i18n.language)}</p>
                                    <OfficialLink href={remedy.url}>{t('tax:optimization.officialSource')}</OfficialLink>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </Card>
    );
};

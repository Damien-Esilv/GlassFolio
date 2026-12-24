/**
 * Money received once: gifts, estates, winnings (Epic E59 — TGLA-390). For each, whether it is taxed, what to declare and
 * by when. A large transfer nothing explains is asked about; the answer is always the user's.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle, HelpCircle, Info, Pencil, Plus } from 'lucide-react';
import Button from '../../Button';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { usePersonName } from '../../../hooks/usePersonName';
import { useReportFormat } from '../TaxReportView';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import { mainPersonOf, type ReturnPeriod } from '../../../services/tax/household/household';
import { isOnReturn, type Inflow, type ReceivedWindfall, type WindfallAdvice, type WindfallView } from '../../../services/tax/windfall/windfall';
import { windfallService } from '../../../services/tax/windfall/windfallService';
import { formatLocalizedDay } from '../../../utils/date';
import { Card, CheckField, LineList, OfficialLink } from './shared';
import { WindfallForm } from './WindfallForm';

const TONES: Record<WindfallAdvice['verdict']['tone'], React.ReactNode> = {
    positive: <CheckCircle size={16} className="mt-0.5 shrink-0 text-positive" aria-hidden="true" />,
    neutral: <Info size={16} className="mt-0.5 shrink-0 text-secondary" aria-hidden="true" />,
    warning: <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />,
};

const Advice: React.FC<{ view: WindfallView; currency: string; onDeclared: (declared: boolean) => void }> = ({ view: { windfall, advice }, currency, onDeclared }) => {
    const { t } = useTranslation();
    const { money, params } = useReportFormat(currency, { wholeAmounts: true });
    const { verdict, duty, figures, declare, notes, officialUrl, legalRef } = advice;
    return (
        <div className="space-y-2 rounded-xl border border-subtle bg-subtle/30 p-3 text-xs text-secondary leading-relaxed">
            <p className="flex items-start gap-2 text-sm text-primary">{TONES[verdict.tone]}<span>{t(`tax:windfall.verdicts.${verdict.key}`, params(verdict.params))}</span></p>
            {(figures.length > 0 || Boolean(duty)) && (
                <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                    {figures.map(({ key, amount }) => (
                        <div key={key} className="flex justify-between gap-3"><dt>{t(`tax:windfall.figures.${key}`)}</dt><dd className="tabular-nums text-primary">{money(amount)}</dd></div>
                    ))}
                    {Boolean(duty) && <div className="flex justify-between gap-3 font-semibold text-primary"><dt>{t('tax:windfall.figures.duty')}</dt><dd className="tabular-nums">{money(duty ?? 0)}</dd></div>}
                </dl>
            )}
            {declare && (
                <>
                    <p>{t(`tax:windfall.declare.${declare.key}`, params({ ...declare.params, ...(declare.by ? { by: declare.by } : {}) }))}{declare.by && !windfall.declared && <strong className="font-semibold text-primary"> {t('tax:windfall.by', params({ date: declare.by }))}</strong>}</p>
                    <CheckField label={t('tax:windfall.questions.declared')} checked={windfall.declared ?? false} onChange={onDeclared} />
                </>
            )}
            {notes.length > 0 && <LineList small text={notes.map(({ key, params: raw }) => t(`tax:windfall.notes.${key}`, { ...params(raw), ...(typeof raw?.count === 'number' ? { count: raw.count } : {}) })).join('\n')} />}
            <p className="flex flex-wrap items-center gap-x-3"><OfficialLink href={officialUrl}>{t('tax:windfall.official')}</OfficialLink><span className="text-tertiary">{legalRef}</span></p>
        </div>
    );
};

export const WindfallPanel: React.FC<{
    jurisdiction: JurisdictionId;
    taxYear: string;
    onChange: () => void;
    /** Whose money the return shown covers, and which part of the year; everyone's, the whole year, when absent */
    covers?: readonly string[] | null;
    period?: ReturnPeriod;
}> = ({ jurisdiction, taxYear, onChange, covers = null, period }) => {
    const { t, i18n } = useTranslation();
    const { currency } = getJurisdiction(jurisdiction);
    const { money } = useReportFormat(currency, { wholeAmounts: true });
    const personName = usePersonName();
    const [views, setViews] = useState<WindfallView[] | null>(null);
    const [asked, setAsked] = useState<Inflow[]>([]);
    const [editing, setEditing] = useState<Partial<ReceivedWindfall> | null>(null);

    useEffect(() => {
        let cancelled = false;
        setEditing(null);
        void windfallService.list(jurisdiction, taxYear).then(list => { if (!cancelled) setViews(list); });
        void windfallService.unexplained(jurisdiction, taxYear).then(list => { if (!cancelled) setAsked(list); });
        return () => { cancelled = true; };
    }, [jurisdiction, taxYear]);

    const reload = async (): Promise<void> => {
        const [list, questions] = await Promise.all([windfallService.list(jurisdiction, taxYear), windfallService.unexplained(jurisdiction, taxYear)]);
        setViews(list);
        setAsked(questions);
        setEditing(null);
        onChange();
    };
    const earlier = windfallService.earlier(jurisdiction, taxYear);
    const receiver = { memberId: mainPersonOf(covers) };

    const row = (windfall: ReceivedWindfall): React.ReactNode => {
        const name = t(`tax:windfall.kinds.${windfall.kind}`);
        return (
            <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-primary">{name}</p>
                    <p className="text-xs text-secondary">
                        {[formatLocalizedDay(windfall.date, i18n.language), windfall.from ?? (windfall.tie ? t(`tax:windfall.ties.${windfall.tie}`) : null), windfall.memberId ? t('tax:windfall.receivedBy', { name: personName(windfall.memberId) }) : null, isOnReturn(windfall, covers, period) ? null : t('tax:windfall.notOnReturn')].filter(Boolean).join(' · ')}
                    </p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-primary">{money(windfall.amount)}</span>
                <Button size="sm" variant="ghost" aria-label={t('tax:windfall.edit', { name })} onClick={() => setEditing(windfall)}><Pencil size={14} aria-hidden="true" /></Button>
                <DeleteInPlace label={t('tax:windfall.delete', { name })} warning={t('tax:windfall.deleteWarning')} confirmLabel={t('common:buttons.delete')}
                    onDelete={async () => { await windfallService.remove(windfall.id); await reload(); }} />
            </div>
        );
    };

    return (
        <Card id="prepare-windfalls" title={t('tax:windfall.title')} intro={t('tax:windfall.intro')}>
            {asked.length > 0 && (
                <div className="space-y-2 rounded-xl border border-brand/20 bg-brand/5 p-3">
                    <p className="flex items-center gap-2 text-sm font-medium text-primary"><HelpCircle size={16} className="shrink-0 text-brand" aria-hidden="true" />{t('tax:windfall.whereFrom')}</p>
                    <ul className="space-y-2">
                        {asked.map(inflow => (
                            <li key={inflow.id} className="flex flex-wrap items-center gap-2 text-xs text-secondary">
                                <span className="min-w-0 flex-1 basis-48 break-words">{formatLocalizedDay(inflow.date, i18n.language)} · {inflow.label}</span>
                                <span className="font-semibold tabular-nums text-primary">{money(inflow.amount)}</span>
                                <Button size="sm" variant="secondary" onClick={() => setEditing({ ...receiver, date: inflow.date, amount: inflow.amount, operationId: inflow.id })}>{t('tax:windfall.answer')}</Button>
                                <Button size="sm" variant="ghost" onClick={() => { void windfallService.ignore(jurisdiction, inflow).then(() => setAsked(current => current.filter(({ id }) => id !== inflow.id))); }}>{t('tax:windfall.nothing')}</Button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {(views ?? []).length > 0 && (
                <ul className="space-y-4">
                    {(views ?? []).map(view => (
                        <li key={view.windfall.id} className="space-y-2">
                            {row(view.windfall)}
                            {isOnReturn(view.windfall, covers, period) && <Advice view={view} currency={currency} onDeclared={declared => { void windfallService.save({ ...view.windfall, declared }).then(reload); }} />}
                        </li>
                    ))}
                </ul>
            )}
            {earlier.length > 0 && (
                <div className="space-y-2">
                    <h4 className="text-xs font-medium text-secondary">{t('tax:windfall.earlier')}</h4>
                    <ul className="divide-y divide-subtle">{earlier.map(windfall => <li key={windfall.id} className="py-2">{row(windfall)}</li>)}</ul>
                </div>
            )}
            {editing
                ? <WindfallForm key={editing.id ?? editing.operationId ?? 'new'} jurisdiction={jurisdiction} taxYear={taxYear} initial={editing} onSaved={reload} onCancel={() => setEditing(null)} />
                : views && <Button size="sm" variant="secondary" onClick={() => setEditing(receiver)}><Plus size={14} aria-hidden="true" />{t('tax:windfall.add')}</Button>}
        </Card>
    );
};

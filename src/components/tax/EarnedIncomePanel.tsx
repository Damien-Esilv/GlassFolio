/**
 * Earned income of the tax year (Epic E55 — TGLA-374): salaries, benefits and pensions, one line per payer, read from
 * a payslip on the device, entered by hand, or estimated from the cash flow. The report uses them for the tax band and
 * the boxes to fill; without any line the year is unknown, never zero. What the page offers (kinds, actual costs,
 * documents) comes from the jurisdiction: the page never tests the country.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Briefcase, ChevronDown, FileText, Pencil, Plus, Wallet } from 'lucide-react';
import Button from '../Button';
import { DeleteInPlace } from '../ui/DeleteInPlace';
import { FIELD_CLASS } from './rental/fields';
import { useReportFormat } from './TaxReportView';
import { usePersonName } from '../../hooks/usePersonName';
import { getJurisdiction, type JurisdictionId } from '../../services/tax/jurisdictions';
import type { EarnedIncomeKind, EarnedIncomeNature, EarnedIncomeSource } from '../../services/tax/engine/earnedIncome';
import { earnedIncomeService, type CashflowIncomeEstimate, type EarnedIncomeLine } from '../../services/tax/income/earnedIncomeService';
import { hasPartner, holderShare, jointPartnerOf, mainPersonOf, partnerIdOf, SELF_ID } from '../../services/tax/household/household';
import { householdService } from '../../services/tax/household/householdService';
import { readPayslipFile, type PayslipReading } from '../../services/tax/documents/payslip';
import { formatLocalizedDay } from '../../utils/date';

interface Draft {
    editingId?: string;
    taxYear: string;
    kind: EarnedIncomeKind;
    nature: EarnedIncomeNature;
    memberId: string;
    label: string;
    amount: string;
    taxWithheld: string;
    periodStart?: string;
    periodEnd?: string;
    fileName?: string;
}

type Mode =
    | { kind: 'idle' }
    | { kind: 'manual'; draft: Draft }
    | { kind: 'payslip'; draft: Draft; reading: PayslipReading; cumulative: boolean }
    | { kind: 'reading' }
    | { kind: 'cashflow'; estimates: CashflowIncomeEstimate[] | null };

const SOURCE_TONE: Record<EarnedIncomeSource, string> = {
    payslip: 'bg-positive/10 text-positive',
    manual: 'bg-brand/10 text-brand',
    cashflow: 'bg-warning/10 text-warning',
};

const toNumber = (value: string): number => Number(value.replace(/\s/g, '').replace(',', '.'));

export const EarnedIncomePanel: React.FC<{
    jurisdiction: JurisdictionId;
    taxYear: string;
    /** Tax years the user can pick, for a payslip of another year */
    years: readonly string[];
    /** Called after every change, so the report is computed again */
    onChange: () => void;
    /** A payslip already picked elsewhere on the page: read as soon as the panel opens */
    file?: File;
    /** Whose income the return shown covers, when the year has several; the user's return otherwise */
    covers?: readonly string[] | null;
}> = ({ jurisdiction, taxYear, years, onChange, file: picked, covers }) => {
    const { t, i18n } = useTranslation();
    const module = getJurisdiction(jurisdiction);
    const spec = module.earnedIncome;
    const { money } = useReportFormat(module.currency);
    const fileInput = useRef<HTMLInputElement>(null);
    const baseId = useId();
    const [lines, setLines] = useState<EarnedIncomeLine[] | null>(null);
    /** Actual costs as typed, by person */
    const [actual, setActual] = useState<Record<string, string>>({});
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<Mode>({ kind: 'idle' });
    const [notice, setNotice] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    // Whose income goes on the return: everyone's while the household is unknown
    const year = householdService.yearOf(jurisdiction, taxYear);
    const members = covers ?? (year ? module.household.returnMembers(year) : null);
    const isOnReturn = (line: EarnedIncomeLine): boolean => !members || holderShare(line.memberId, members) > 0;

    const showLines = (next: EarnedIncomeLine[]): void => {
        setLines(next);
        setActual(Object.fromEntries(next.map(({ memberId = SELF_ID }) => [memberId, String(earnedIncomeService.actualExpenses(jurisdiction, taxYear, memberId) ?? '')])));
    };
    const load = async (): Promise<void> => showLines(await earnedIncomeService.list(jurisdiction, taxYear));

    useEffect(() => {
        let cancelled = false;
        setMode({ kind: 'idle' });
        setNotice(null);
        setError(null);
        void earnedIncomeService.list(jurisdiction, taxYear).then(next => {
            if (cancelled) return;
            showLines(next);
            // An unknown year opens the panel: the report needs these figures
            setOpen(!next.some(isOnReturn));
        });
        return () => { cancelled = true; };
    }, [jurisdiction, taxYear]); // eslint-disable-line react-hooks/exhaustive-deps -- the household is read again with the lines

    useEffect(() => {
        if (!picked) return;
        setOpen(true);
        void pickFile(picked);
    }, [picked]); // eslint-disable-line react-hooks/exhaustive-deps -- read once, when the file is given

    const changed = async (): Promise<void> => {
        await load();
        onChange();
    };

    const onReturn = (lines ?? []).filter(isOnReturn);
    const offReturn = (lines ?? []).filter(line => !isOnReturn(line));
    // Whose costs can be claimed instead of the flat deduction
    const employed = [...new Set(onReturn.filter(({ kind }) => kind === 'salary' || kind === 'unemployment').map(({ memberId = SELF_ID }) => memberId))];
    const total = onReturn.reduce((sum, line) => sum + line.amount, 0);
    const kindLabel = (kind: EarnedIncomeKind): string => t(`tax:earnedIncome.kinds.${kind}`);
    const natureLabel = (kind: EarnedIncomeKind, nature: EarnedIncomeNature): string => t(`tax:earnedIncome.${kind === 'pension' ? 'pensionNatures' : 'natures'}.${nature}`);
    // Who a line can belong to: the user, the people on the return, a partner who files apart, and the owner of the line being edited.
    // The question appears once there is more than the user
    const owner = mode.kind === 'manual' || mode.kind === 'payslip' ? mode.draft.memberId : SELF_ID;
    const people = [...new Set([SELF_ID, ...(members ?? []), ...(year && hasPartner(year) ? [partnerIdOf(year)] : []), owner])].filter(id => jointPartnerOf(id) === null);
    const personName = usePersonName();
    const lineTitle = (line: EarnedIncomeLine): string => line.label || (line.kind === 'other' && line.source === 'manual' ? t('tax:earnedIncome.formerFigure') : kindLabel(line.kind));
    const day = (iso: string): string => formatLocalizedDay(iso, i18n.language);
    const yearOf = (iso: string | undefined): string => {
        if (!iso) return taxYear;
        const year = module.taxYear.containing(iso);
        return years.includes(year) ? year : taxYear;
    };

    const emptyDraft = (): Draft => ({ taxYear, kind: spec.kinds[0] ?? 'salary', nature: 'ordinary', memberId: mainPersonOf(members), label: '', amount: '', taxWithheld: '' });

    const startEdit = (line: EarnedIncomeLine): void => {
        setNotice(null);
        setError(null);
        setMode({
            kind: 'manual',
            draft: { editingId: line.id, taxYear: line.taxYear, kind: line.kind, nature: line.nature ?? 'ordinary', memberId: line.memberId ?? SELF_ID, label: line.label, amount: String(line.amount), taxWithheld: line.taxWithheld !== undefined ? String(line.taxWithheld) : '' },
        });
    };

    const pickFile = async (file: File): Promise<void> => {
        setNotice(null);
        setError(null);
        setMode({ kind: 'reading' });
        const result = await readPayslipFile(new Uint8Array(await file.arrayBuffer()));
        if (result.status !== 'read' || result.reading.kind === 'unknown' || !(spec.documents as readonly string[]).includes(result.reading.kind)) {
            const reason = result.status === 'scanned' ? 'scanned' : result.status === 'unreadable' ? 'unreadable' : 'notPayslip';
            setNotice(t(`tax:earnedIncome.payslip.${reason}`));
            setMode({ kind: 'manual', draft: emptyDraft() });
            return;
        }
        const reading = result.reading;
        const cumulative = reading.yearToDateAmount !== undefined;
        const amount = reading.yearToDateAmount ?? reading.periodAmount;
        const withheld = cumulative ? reading.yearToDateTaxWithheld : reading.periodTaxWithheld ?? reading.yearToDateTaxWithheld;
        setMode({
            kind: 'payslip',
            reading,
            cumulative,
            draft: {
                taxYear: reading.taxYear && years.includes(reading.taxYear) ? reading.taxYear : yearOf(reading.periodEnd),
                kind: 'salary',
                nature: 'ordinary',
                memberId: mainPersonOf(members),
                label: reading.employer,
                amount: amount !== undefined ? String(amount) : '',
                taxWithheld: withheld !== undefined ? String(withheld) : '',
                periodStart: reading.periodStart,
                periodEnd: reading.periodEnd,
                fileName: file.name,
            },
        });
    };

    const saveDraft = async (): Promise<void> => {
        if (mode.kind !== 'manual' && mode.kind !== 'payslip') return;
        const draft = mode.draft;
        const amount = toNumber(draft.amount);
        const withheld = draft.taxWithheld.trim() ? toNumber(draft.taxWithheld) : undefined;
        if (!draft.amount.trim() || !Number.isFinite(amount) || amount < 0 || (withheld !== undefined && (!Number.isFinite(withheld) || withheld < 0))) {
            setError(t('tax:earnedIncome.errors.invalid_amount'));
            return;
        }
        setSaving(true);
        setError(null);
        const nature = (spec.natures[draft.kind] ?? []).includes(draft.nature) && draft.nature !== 'ordinary' ? draft.nature : undefined;
        const memberId = draft.memberId === SELF_ID ? undefined : draft.memberId;
        const fields = { jurisdiction, taxYear: draft.taxYear, kind: draft.kind, nature, memberId, label: draft.label, amount, taxWithheld: withheld, periodStart: draft.periodStart, periodEnd: draft.periodEnd };
        const result = mode.kind === 'payslip'
            ? await earnedIncomeService.savePayslip({ ...fields, fileName: draft.fileName }, mode.cumulative)
            : draft.editingId
                ? await earnedIncomeService.updateLine(draft.editingId, { taxYear: draft.taxYear, kind: draft.kind, nature, memberId, label: draft.label, amount, taxWithheld: withheld })
                : await earnedIncomeService.addLine({ ...fields, source: 'manual' });
        setSaving(false);
        if (!result.success) {
            setError(t(`tax:earnedIncome.errors.${result.error}`));
            return;
        }
        setMode({ kind: 'idle' });
        setNotice(draft.taxYear !== taxYear ? t('tax:earnedIncome.savedOtherYear', { year: draft.taxYear }) : null);
        await changed();
    };

    const estimate = async (): Promise<void> => {
        setNotice(null);
        setError(null);
        setMode({ kind: 'cashflow', estimates: null });
        setMode({ kind: 'cashflow', estimates: await earnedIncomeService.estimateFromCashflow(jurisdiction, taxYear) });
    };

    const applyEstimate = async (estimates: CashflowIncomeEstimate[]): Promise<void> => {
        setSaving(true);
        const result = await earnedIncomeService.useCashflowEstimate(jurisdiction, taxYear, estimates);
        setSaving(false);
        if (!result.success) {
            setError(t(`tax:earnedIncome.errors.${result.error}`));
            return;
        }
        setMode({ kind: 'idle' });
        await changed();
    };

    const saveActual = async (memberId: string): Promise<void> => {
        const text = (actual[memberId] ?? '').trim();
        const value = text ? toNumber(text) : null;
        if (value !== null && (!Number.isFinite(value) || value < 0)) {
            setError(t('tax:earnedIncome.errors.invalid_amount'));
            return;
        }
        if ((value ?? undefined) === earnedIncomeService.actualExpenses(jurisdiction, taxYear, memberId)) return;
        const result = await earnedIncomeService.setActualExpenses(jurisdiction, taxYear, value, memberId);
        if (!result.success) {
            setError(t(`tax:earnedIncome.errors.${result.error}`));
            return;
        }
        await changed();
    };

    const updateDraft = (patch: Partial<Draft>): void => {
        if (mode.kind === 'manual' || mode.kind === 'payslip') setMode({ ...mode, draft: { ...mode.draft, ...patch } });
    };

    const replacedLines = mode.kind === 'payslip' && mode.cumulative
        ? earnedIncomeService.payslipLinesReplaced(jurisdiction, mode.draft.taxYear, mode.draft.kind, mode.draft.label)
        : [];
    const panelId = `${baseId}-panel`;

    const renderLine = (line: EarnedIncomeLine): React.ReactElement => (
        <li key={line.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
            <div className="flex-1 min-w-48">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-primary">{lineTitle(line)}</span>
                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${SOURCE_TONE[line.source]}`}>{t(`tax:earnedIncome.sources.${line.source}`)}</span>
                </div>
                <p className="text-xs text-secondary mt-0.5">
                    {[
                        people.length > 1 || line.memberId ? personName(line.memberId ?? SELF_ID) : null,
                        line.nature ? natureLabel(line.kind, line.nature) : kindLabel(line.kind),
                        line.periodStart && line.periodEnd ? t('tax:earnedIncome.period', { start: day(line.periodStart), end: day(line.periodEnd) }) : null,
                        line.fileName ?? null,
                    ].filter(Boolean).join(' · ')}
                </p>
            </div>
            <div className="text-right">
                <div className="text-sm font-semibold text-primary tabular-nums">{money(line.amount)}</div>
                {line.taxWithheld !== undefined && line.taxWithheld > 0 && (
                    <div className="text-xs text-secondary tabular-nums">{t('tax:earnedIncome.withheld', { amount: money(line.taxWithheld) })}</div>
                )}
            </div>
            <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" aria-label={t('tax:earnedIncome.edit', { name: lineTitle(line) })} title={t('tax:earnedIncome.edit', { name: lineTitle(line) })} onClick={() => startEdit(line)}>
                    <Pencil size={14} aria-hidden="true" />
                </Button>
                <DeleteInPlace
                    label={t('tax:earnedIncome.delete', { name: lineTitle(line) })}
                    warning={t('tax:earnedIncome.deleteWarning')}
                    confirmLabel={t('tax:earnedIncome.deleteConfirm')}
                    onDelete={async () => { await earnedIncomeService.removeLine(line.id); await changed(); }}
                />
            </div>
        </li>
    );

    return (
        <section aria-labelledby={`${baseId}-title`} className="rounded-2xl bg-card border border-subtle p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                    <Briefcase size={18} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0">
                        <h2 id={`${baseId}-title`} className="text-sm font-semibold text-primary">{t('tax:earnedIncome.title', { year: taxYear })}</h2>
                        {lines && (
                            <p className={`text-xs mt-0.5 ${onReturn.length === 0 ? 'text-warning' : 'text-secondary'}`}>
                                {onReturn.length === 0
                                    ? t('tax:earnedIncome.unknown')
                                    : t('tax:earnedIncome.summary', { count: onReturn.length, total: money(total) })}
                            </p>
                        )}
                    </div>
                </div>
                <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
                    {t(open ? 'tax:earnedIncome.hide' : 'tax:earnedIncome.show')}
                    <ChevronDown size={16} className={`ml-1 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                </Button>
            </div>

            {open && (
                <div id={panelId} className="space-y-4">
                    <p className="text-xs text-secondary leading-relaxed">{t(spec.amountHintKey)} {t('tax:earnedIncome.oneLinePerPayer')}</p>

                    {onReturn.length > 0 && (
                        <ul aria-label={t('tax:earnedIncome.onReturn')} className="divide-y divide-subtle rounded-xl border border-subtle">
                            {onReturn.map(renderLine)}
                            <li className="flex items-center justify-between gap-3 p-3 bg-subtle/40">
                                <span className="text-xs font-semibold text-secondary">{t('tax:earnedIncome.total')}</span>
                                <span data-testid="earned-income-total" className="text-sm font-bold text-primary tabular-nums">{money(total)}</span>
                            </li>
                        </ul>
                    )}

                    {offReturn.length > 0 && (
                        <div className="space-y-2">
                            <div>
                                <h3 id={`${baseId}-off`} className="text-xs font-semibold text-primary">{t('tax:earnedIncome.offReturn')}</h3>
                                <p className="text-xs text-secondary">{t('tax:earnedIncome.offReturnHint')}</p>
                            </div>
                            <ul aria-labelledby={`${baseId}-off`} className="divide-y divide-subtle rounded-xl border border-subtle">
                                {offReturn.map(renderLine)}
                            </ul>
                        </div>
                    )}

                    {spec.actualExpenses && employed.map(memberId => (
                        <label key={memberId} className="flex flex-col gap-1 text-xs text-secondary max-w-sm">
                            {employed.length > 1 ? t('tax:earnedIncome.actualExpensesOf', { name: personName(memberId) }) : t('tax:earnedIncome.actualExpenses')}
                            <input
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step={100}
                                value={actual[memberId] ?? ''}
                                placeholder={t('tax:earnedIncome.actualExpensesPlaceholder')}
                                onChange={event => setActual({ ...actual, [memberId]: event.target.value })}
                                onBlur={() => { void saveActual(memberId); }}
                                className={`${FIELD_CLASS} tabular-nums`}
                            />
                            <span className="text-tertiary">{t('tax:earnedIncome.actualExpensesHint')}</span>
                        </label>
                    ))}

                    {notice && <p className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs text-secondary" role="status">{notice}</p>}

                    {mode.kind === 'idle' && (
                        <div className="flex flex-wrap gap-2">
                            {spec.documents.length > 0 && (
                                <Button size="sm" variant="secondary" onClick={() => fileInput.current?.click()}>
                                    <FileText size={14} className="mr-1.5" aria-hidden="true" />
                                    {t(`tax:earnedIncome.import.${spec.documents[0]}`)}
                                </Button>
                            )}
                            <Button size="sm" variant="secondary" onClick={() => { setNotice(null); setError(null); setMode({ kind: 'manual', draft: emptyDraft() }); }}>
                                <Plus size={14} className="mr-1.5" aria-hidden="true" />
                                {t('tax:earnedIncome.addManual')}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => { void estimate(); }}>
                                <Wallet size={14} className="mr-1.5" aria-hidden="true" />
                                {t('tax:earnedIncome.estimateFromCashflow')}
                            </Button>
                        </div>
                    )}
                    <input
                        ref={fileInput}
                        type="file"
                        accept="application/pdf,.pdf"
                        className="hidden"
                        aria-hidden="true"
                        tabIndex={-1}
                        data-testid="payslip-file"
                        onChange={event => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) void pickFile(file);
                        }}
                    />

                    {mode.kind === 'reading' && <p className="text-xs text-secondary" role="status" aria-live="polite">{t('tax:earnedIncome.payslip.reading')}</p>}

                    {(mode.kind === 'manual' || mode.kind === 'payslip') && (
                        <form
                            className="rounded-xl border border-subtle bg-subtle/40 p-4 space-y-3"
                            onSubmit={event => { event.preventDefault(); void saveDraft(); }}
                        >
                            {mode.kind === 'payslip' && (
                                <div className="space-y-1">
                                    <p className="text-xs font-medium text-primary">{t('tax:earnedIncome.payslip.check', { file: mode.draft.fileName ?? '' })}</p>
                                    <p className="text-xs text-secondary">
                                        {mode.cumulative
                                            ? t(`tax:earnedIncome.payslip.cumulative.${mode.reading.kind}`, { end: mode.reading.periodEnd ? day(mode.reading.periodEnd) : '' })
                                            : t('tax:earnedIncome.payslip.monthOnly')}
                                    </p>
                                    {replacedLines.length > 0 && (
                                        <p className="text-xs text-warning">{t('tax:earnedIncome.payslip.replaces', { count: replacedLines.length, name: mode.draft.label })}</p>
                                    )}
                                </div>
                            )}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="flex flex-col gap-1 text-xs text-secondary">
                                    {t('tax:earnedIncome.fields.kind')}
                                    <select value={mode.draft.kind} onChange={event => updateDraft({ kind: event.target.value as EarnedIncomeKind, nature: 'ordinary' })} className={FIELD_CLASS}>
                                        {spec.kinds.map(kind => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
                                    </select>
                                </label>
                                {(spec.natures[mode.draft.kind] ?? []).length > 1 && (
                                    <label className="flex flex-col gap-1 text-xs text-secondary">
                                        {t('tax:earnedIncome.fields.nature')}
                                        <select value={mode.draft.nature} onChange={event => updateDraft({ nature: event.target.value as EarnedIncomeNature })} className={FIELD_CLASS}>
                                            {(spec.natures[mode.draft.kind] ?? []).map(nature => <option key={nature} value={nature}>{natureLabel(mode.draft.kind, nature)}</option>)}
                                        </select>
                                        {mode.draft.kind === 'salary' && mode.draft.nature !== 'ordinary' && <span className="text-tertiary">{t(`tax:earnedIncome.natureHint.${mode.draft.nature}`)}</span>}
                                    </label>
                                )}
                                {people.length > 1 && (
                                    <label className="flex flex-col gap-1 text-xs text-secondary">
                                        {t('tax:earnedIncome.fields.member')}
                                        <select value={mode.draft.memberId} onChange={event => updateDraft({ memberId: event.target.value })} className={FIELD_CLASS}>
                                            {people.map(id => <option key={id} value={id}>{personName(id)}</option>)}
                                        </select>
                                    </label>
                                )}
                                <label className="flex flex-col gap-1 text-xs text-secondary">
                                    {t('tax:earnedIncome.fields.label')}
                                    <input type="text" maxLength={80} value={mode.draft.label} placeholder={t('tax:earnedIncome.fields.labelPlaceholder')} onChange={event => updateDraft({ label: event.target.value })} className={FIELD_CLASS} />
                                </label>
                                <label className="flex flex-col gap-1 text-xs text-secondary">
                                    {t('tax:earnedIncome.fields.amount')}
                                    <input type="number" inputMode="decimal" min={0} step={1} required value={mode.draft.amount} onChange={event => updateDraft({ amount: event.target.value })} className={`${FIELD_CLASS} tabular-nums`} />
                                </label>
                                <label className="flex flex-col gap-1 text-xs text-secondary">
                                    {t('tax:earnedIncome.fields.taxWithheld')}
                                    <input type="number" inputMode="decimal" min={0} step={1} value={mode.draft.taxWithheld} onChange={event => updateDraft({ taxWithheld: event.target.value })} className={`${FIELD_CLASS} tabular-nums`} />
                                </label>
                                {(mode.kind === 'payslip' || mode.draft.editingId) && years.length > 1 && (
                                    <label className="flex flex-col gap-1 text-xs text-secondary">
                                        {t('tax:earnedIncome.fields.taxYear')}
                                        <select value={mode.draft.taxYear} onChange={event => updateDraft({ taxYear: event.target.value })} className={FIELD_CLASS}>
                                            {years.map(year => <option key={year} value={year}>{year}</option>)}
                                        </select>
                                    </label>
                                )}
                            </div>
                            {error && <p className="text-xs text-negative" role="alert">{error}</p>}
                            <div className="flex flex-wrap justify-end gap-2">
                                <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => { setMode({ kind: 'idle' }); setError(null); }}>{t('common:buttons.cancel')}</Button>
                                <Button type="submit" size="sm" isLoading={saving} disabled={saving}>{t(mode.kind === 'payslip' ? 'tax:earnedIncome.payslip.save' : 'tax:earnedIncome.save')}</Button>
                            </div>
                        </form>
                    )}

                    {mode.kind === 'cashflow' && (
                        <div className="rounded-xl border border-subtle bg-subtle/40 p-4 space-y-3">
                            {mode.estimates === null && <p className="text-xs text-secondary" role="status" aria-live="polite">{t('tax:earnedIncome.cashflow.loading')}</p>}
                            {mode.estimates !== null && mode.estimates.length === 0 && <p className="text-xs text-secondary">{t('tax:earnedIncome.cashflow.none', { year: taxYear })}</p>}
                            {mode.estimates !== null && mode.estimates.length > 0 && (
                                <>
                                    <p className="text-xs text-secondary">{t('tax:earnedIncome.cashflow.intro', { year: taxYear })}</p>
                                    <ul className="space-y-1">
                                        {mode.estimates.map(item => (
                                            <li key={item.label} className="flex items-center justify-between gap-3 text-sm">
                                                <span className="text-primary">{item.label} <span className="text-xs text-secondary">{t('tax:earnedIncome.cashflow.operations', { count: item.operations })}</span></span>
                                                <span className="font-semibold text-primary tabular-nums">{money(item.amount)}</span>
                                            </li>
                                        ))}
                                    </ul>
                                    <p className="text-xs text-warning">{t('tax:earnedIncome.cashflow.netWarning')}</p>
                                </>
                            )}
                            {error && <p className="text-xs text-negative" role="alert">{error}</p>}
                            <div className="flex flex-wrap justify-end gap-2">
                                <Button size="sm" variant="ghost" disabled={saving} onClick={() => setMode({ kind: 'idle' })}>{t('common:buttons.cancel')}</Button>
                                {mode.estimates && mode.estimates.length > 0 && (
                                    <Button size="sm" isLoading={saving} disabled={saving} onClick={() => { if (mode.estimates) void applyEstimate(mode.estimates); }}>{t('tax:earnedIncome.cashflow.use')}</Button>
                                )}
                            </div>
                        </div>
                    )}

                    {mode.kind === 'idle' && error && <p className="text-xs text-negative" role="alert">{error}</p>}
                </div>
            )}
        </section>
    );
};

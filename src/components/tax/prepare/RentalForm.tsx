/**
 * One let property over the year (Epic E58 — TGLA-384): typed by hand, taken from the bank operations the user ticks,
 * from the schedule of its loan, or from a document that was just read. The country says which figures it needs.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Landmark, Wallet } from 'lucide-react';
import { usePersonName } from '../../../hooks/usePersonName';
import Button from '../../Button';
import { useReportFormat } from '../TaxReportView';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import { cashflowService } from '../../../services/cashflow/cashflowService';
import { liabilityService } from '../../../services/liabilities/liabilityService';
import type { Liability } from '../../../types/liabilities';
import { householdService } from '../../../services/tax/household/householdService';
import { SELF_ID } from '../../../services/tax/household/household';
import {
    loanCostsOf, suggestOperations, sumSuggestions,
    type RentalAmounts, type RentalField, type RentalKind, type RentalOrigin, type RentalSuggestion, type RentalYear,
} from '../../../services/tax/rental/rentalYear';
import { prefillRental } from '../../../services/tax/rental/rentalPrefill';
import { rentalYearService } from '../../../services/tax/rental/rentalYearService';
import { formatLocalizedDay } from '../../../utils/date';
import { CHECKBOX_CLASS, readAmount, SelectField, TextField } from './shared';

export interface RentalReading {
    amounts: RentalAmounts;
    fileName?: string;
}

interface Draft {
    id?: string;
    instrumentId?: string;
    name: string;
    kind: RentalKind;
    holderId: string;
    texts: Partial<Record<RentalField, string>>;
    origins: Partial<Record<RentalField, RentalOrigin>>;
    operationIds: string[];
    documentName?: string;
}

const NEW = 'new';
const PROPERTY = 'property:';
const DAY_MS = 24 * 3600 * 1000;
const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

export const RentalForm: React.FC<{
    jurisdiction: JurisdictionId;
    taxYear: string;
    /** Let properties of the portfolio */
    properties: ReadonlyArray<{ id: string; name: string; kind?: RentalKind }>;
    /** Those already entered for the year */
    rentals: readonly RentalYear[];
    initial?: Partial<RentalYear>;
    /** Whose home a new one is, unless the user says otherwise */
    owner?: string;
    /** Figures of a document: the user says which property it is about */
    read?: RentalReading;
    onSaved: () => void | Promise<void>;
    onCancel: () => void;
}> = ({ jurisdiction, taxYear, properties, rentals, initial, owner = SELF_ID, read, onSaved, onCancel }) => {
    const { t, i18n } = useTranslation();
    const module = getJurisdiction(jurisdiction);
    const { money } = useReportFormat(module.currency);
    const personName = usePersonName();

    const withFigures = (draft: Draft, amounts: RentalAmounts, origin: RentalOrigin): Draft => {
        const entries = Object.entries(amounts) as Array<[RentalField, number]>;
        return {
            ...draft,
            texts: { ...draft.texts, ...Object.fromEntries(entries.map(([field, amount]) => [field, String(amount)])) },
            origins: { ...draft.origins, ...Object.fromEntries(entries.map(([field]) => [field, origin])) },
        };
    };
    const draftOf = (source: Partial<RentalYear>): Draft => {
        const draft: Draft = {
            ...(source.id ? { id: source.id } : {}),
            ...(source.instrumentId ? { instrumentId: source.instrumentId } : {}),
            name: source.name ?? '',
            kind: source.kind ?? module.rentalKinds[0],
            // One already recorded without a name is the user's
            holderId: source.holderId ?? (source.id ? SELF_ID : owner),
            texts: Object.fromEntries(Object.entries(source.amounts ?? {}).map(([field, amount]) => [field, String(amount)])),
            origins: source.origins ?? {},
            operationIds: source.operationIds ?? [],
            ...(source.documentName ? { documentName: source.documentName } : {}),
        };
        return read ? { ...withFigures(draft, read.amounts, 'document'), ...(read.fileName ? { documentName: read.fileName } : {}) } : draft;
    };

    const entered = new Set(rentals.map(({ instrumentId }) => instrumentId));
    const targets = [
        ...rentals.map(({ id, name }) => ({ value: id, label: name })),
        ...properties.filter(({ id }) => !entered.has(id)).map(({ id, name }) => ({ value: `${PROPERTY}${id}`, label: name })),
        { value: NEW, label: t('tax:rental.newProperty') },
    ];
    const sourceOf = (target: string): Partial<RentalYear> => {
        const known = rentals.find(({ id }) => id === target);
        if (known) return known;
        const property = properties.find(({ id }) => `${PROPERTY}${id}` === target);
        return property ? { instrumentId: property.id, name: property.name, ...(property.kind ? { kind: property.kind } : {}) } : {};
    };
    const [target, setTarget] = useState(read ? targets[0].value : NEW);
    const [draft, setDraft] = useState<Draft>(() => draftOf(initial ?? (read ? sourceOf(targets[0].value) : {})));
    const [suggestions, setSuggestions] = useState<RentalSuggestion[] | 'loading' | null>(null);
    const [ticked, setTicked] = useState<Set<string>>(new Set());
    const [loans, setLoans] = useState<Liability[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [prefilled, setPrefilled] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void liabilityService.list().then(list => { if (!cancelled) setLoans(list.map(({ liability }) => liability)); });
        return () => { cancelled = true; };
    }, []);

    // A new sheet for a property of the portfolio opens with what the app knows; what is already there stays
    const toPrefill = draft.id ? undefined : draft.instrumentId;
    useEffect(() => {
        if (!toPrefill) return undefined;
        let cancelled = false;
        void prefillRental(jurisdiction, taxYear, toPrefill).then(start => {
            if (cancelled || !start || Object.keys(start.amounts).length === 0) return;
            setPrefilled(true);
            setDraft(current => ({
                ...current,
                texts: { ...Object.fromEntries(Object.entries(start.amounts).map(([field, amount]) => [field, String(amount)])), ...current.texts },
                origins: { ...start.origins, ...current.origins },
                operationIds: current.texts.rents === undefined ? start.operationIds : current.operationIds,
            }));
        });
        return () => { cancelled = true; };
    }, [jurisdiction, taxYear, toPrefill]);

    const fields = module.rentalFields(draft.kind);
    const holders = householdService.holders();
    const window = module.taxYear.window(taxYear);
    const linked = loans.filter(({ linkedInstrumentId }) => linkedInstrumentId !== undefined && linkedInstrumentId === draft.instrumentId);
    const offered = fields.includes('loanInterest') ? (linked.length > 0 ? linked : loans.filter(({ linkedInstrumentId }) => !linkedInstrumentId)) : [];

    const searchOperations = async (): Promise<void> => {
        if (!window) return;
        setSuggestions('loading');
        const operations = await cashflowService.listOperations({ start: window.start, end: dayAfter(window.end), currency: module.currency });
        const used = new Set(rentals.filter(({ id }) => id !== draft.id).flatMap(({ operationIds }) => operationIds ?? []));
        const found = suggestOperations(operations).filter(({ operationId, field }) => !used.has(operationId) && fields.includes(field));
        setSuggestions(found);
        setTicked(new Set(found.map(({ operationId }) => operationId)));
    };
    const applyOperations = (found: readonly RentalSuggestion[]): void => {
        const kept = found.filter(({ operationId }) => ticked.has(operationId));
        setDraft({ ...withFigures(draft, sumSuggestions(kept), 'cashflow'), operationIds: kept.map(({ operationId }) => operationId) });
        setSuggestions(null);
    };
    const applyLoan = (loan: Liability): void => {
        if (!window) return;
        const { interest, insurance } = loanCostsOf(loan, window);
        setDraft(withFigures(draft, { loanInterest: interest, ...(fields.includes('loanInsurance') ? { loanInsurance: insurance } : {}) }, 'loan'));
    };

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const values = fields.map(field => [field, readAmount(draft.texts[field] ?? '')] as const);
        if (values.some(([, value]) => value === null)) {
            setError('invalid_amount');
            return;
        }
        const amounts = Object.fromEntries(values.filter(([, value]) => value !== undefined)) as RentalAmounts;
        setSaving(true);
        setError(null);
        const result = await rentalYearService.save({
            ...(draft.id ? { id: draft.id } : {}),
            jurisdiction, taxYear, name: draft.name, kind: draft.kind, amounts,
            origins: Object.fromEntries(Object.keys(amounts).map(field => [field, draft.origins[field as RentalField] ?? 'manual'])),
            ...(draft.instrumentId ? { instrumentId: draft.instrumentId } : {}),
            ...(draft.holderId !== SELF_ID ? { holderId: draft.holderId } : {}),
            ...(draft.operationIds.length > 0 ? { operationIds: draft.operationIds } : {}),
            ...(draft.documentName ? { documentName: draft.documentName } : {}),
        });
        if (!result.success) {
            setSaving(false);
            setError(result.error);
            return;
        }
        await onSaved();
        setSaving(false);
    };

    return (
        <form onSubmit={event => { void submit(event); }} noValidate className="space-y-4 rounded-xl border border-subtle p-4">
            {read && <p className="text-xs text-secondary">{t('tax:documents.check', { file: read.fileName ?? '' })}</p>}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {read && targets.length > 1 && (
                    <SelectField label={t('tax:rental.property')} value={target} options={targets} onChange={value => { setTarget(value); setDraft(draftOf(sourceOf(value))); }} />
                )}
                <TextField label={t('tax:rental.name')} value={draft.name} onChange={name => setDraft({ ...draft, name })} />
                <SelectField label={t('tax:rental.kind')} value={draft.kind} onChange={kind => setDraft({ ...draft, kind: kind as RentalKind })} options={module.rentalKinds.map(value => ({ value, label: t(`tax:rental.kinds.${value}`) }))} />
                {holders.length > 0 && <SelectField label={t('tax:rental.holder')} value={draft.holderId} onChange={holderId => setDraft({ ...draft, holderId })} options={holders.map(({ id }) => ({ value: id, label: personName(id) }))} />}
            </div>

            {prefilled && <p role="status" className="text-xs text-secondary">{t('tax:rental.prefilled')}</p>}
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" disabled={suggestions === 'loading'} onClick={() => { void searchOperations(); }}><Wallet size={14} aria-hidden="true" />{t('tax:rental.fromBank')}</Button>
                {offered.map(loan => <Button key={loan.id} type="button" size="sm" variant="secondary" onClick={() => applyLoan(loan)}><Landmark size={14} aria-hidden="true" />{t('tax:rental.fromLoan', { name: loan.name })}</Button>)}
            </div>

            {suggestions === 'loading' && <p role="status" className="text-xs text-secondary">{t('tax:rental.searching')}</p>}
            {Array.isArray(suggestions) && suggestions.length === 0 && <p role="status" className="text-xs text-secondary">{t('tax:rental.noOperations')}</p>}
            {Array.isArray(suggestions) && suggestions.length > 0 && (
                <div className="space-y-3 rounded-lg border border-subtle bg-subtle/30 p-3">
                    <p className="text-xs text-secondary">{t('tax:rental.operationsIntro')}</p>
                    <ul className="max-h-72 space-y-1 overflow-y-auto">
                        {suggestions.map(({ operationId, date, label, amount, field }) => (
                            <li key={operationId}>
                                <label className="flex items-start gap-2 text-xs text-primary">
                                    <input type="checkbox" className={CHECKBOX_CLASS} checked={ticked.has(operationId)}
                                        onChange={event => setTicked(current => { const next = new Set(current); if (event.target.checked) next.add(operationId); else next.delete(operationId); return next; })} />
                                    <span className="min-w-0 flex-1 break-words">{formatLocalizedDay(date, i18n.language)} · {label}<span className="block text-secondary">{t(`tax:rental.fields.${field}`)}</span></span>
                                    <span className="tabular-nums">{money(amount)}</span>
                                </label>
                            </li>
                        ))}
                    </ul>
                    <Button type="button" size="sm" onClick={() => applyOperations(suggestions)}>{t('tax:rental.useOperations')}</Button>
                </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {fields.map(field => (
                    <TextField key={field} label={t(`tax:rental.fields.${field}`)} type="amount" value={draft.texts[field] ?? ''}
                        onChange={value => setDraft({ ...draft, texts: { ...draft.texts, [field]: value }, origins: { ...draft.origins, [field]: 'manual' } })} />
                ))}
            </div>
            <p className="text-xs text-tertiary">{t('tax:rental.shareHint')}</p>
            {error && <p role="alert" className="text-xs text-negative">{t(`tax:rental.errors.${error}`)}</p>}
            <div className="flex gap-2">
                <Button type="submit" size="sm" isLoading={saving} disabled={saving}>{t('tax:rental.save')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
};

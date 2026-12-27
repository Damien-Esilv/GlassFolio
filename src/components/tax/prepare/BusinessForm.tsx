/**
 * One business over the year (Epic E63 — TGLA-413): the country says which figures and which answers each kind needs.
 * What was typed for another kind stays on screen until saving, and only what the kind asks for is saved.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '../../Button';
import { usePersonName } from '../../../hooks/usePersonName';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import { householdService } from '../../../services/tax/household/householdService';
import { SELF_ID } from '../../../services/tax/household/household';
import {
    BUSINESS_FIELD_GROUPS, type BusinessAmounts, type BusinessField, type BusinessFieldGroup, type BusinessFlag, type BusinessKind, type BusinessYear,
} from '../../../services/tax/business/businessYear';
import { businessYearService } from '../../../services/tax/business/businessYearService';
import { CheckField, readAmount, SelectField, TextField } from './shared';
import type { RecordFormProps } from './YearRecordsPanel';

const GROUPS = Object.keys(BUSINESS_FIELD_GROUPS) as BusinessFieldGroup[];

export const BusinessForm: React.FC<RecordFormProps<BusinessYear>> = ({ jurisdiction, taxYear, initial, owner, onSaved, onCancel }) => {
    const { t } = useTranslation();
    const spec = getJurisdiction(jurisdiction).business;
    const personName = usePersonName();
    const [draft, setDraft] = useState({
        name: initial.name ?? '',
        kind: initial.kind ?? spec.kinds[0],
        // One already recorded without a name is the user's
        holderId: initial.holderId ?? (initial.id ? SELF_ID : owner),
        startDate: initial.startDate ?? '',
        endDate: initial.endDate ?? '',
    });
    const [texts, setTexts] = useState<Partial<Record<BusinessField, string>>>(() => Object.fromEntries(Object.entries(initial.amounts ?? {}).map(([field, amount]) => [field, String(amount)])));
    const [flags, setFlags] = useState<readonly BusinessFlag[]>(initial.flags ?? []);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const fields = spec.fields(draft.kind);
    const holders = householdService.holders();

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const values = fields.map(field => [field, readAmount(texts[field] ?? '')] as const);
        if (values.some(([, value]) => value === null)) {
            setError('invalid_amount');
            return;
        }
        const kept = spec.flags(draft.kind).filter(flag => flags.includes(flag));
        setSaving(true);
        setError(null);
        const result = await businessYearService.save({
            ...(initial.id ? { id: initial.id } : {}),
            jurisdiction, taxYear, name: draft.name, kind: draft.kind,
            amounts: Object.fromEntries(values.filter(([, value]) => value !== undefined)) as BusinessAmounts,
            ...(draft.holderId !== SELF_ID ? { holderId: draft.holderId } : {}),
            ...(kept.length > 0 ? { flags: kept } : {}),
            ...(draft.startDate ? { startDate: draft.startDate } : {}),
            ...(draft.endDate ? { endDate: draft.endDate } : {}),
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
            <div className="grid gap-3 sm:grid-cols-2">
                <TextField label={t('tax:business.name')} value={draft.name} onChange={name => setDraft({ ...draft, name })} />
                <SelectField label={t('tax:business.kind')} value={draft.kind} onChange={kind => setDraft({ ...draft, kind: kind as BusinessKind })} options={spec.kinds.map(value => ({ value, label: t(`tax:business.kinds.${value}`) }))} />
                {holders.length > 0 && <SelectField label={t('tax:business.holder')} value={draft.holderId} onChange={holderId => setDraft({ ...draft, holderId })} options={holders.map(({ id }) => ({ value: id, label: personName(id) }))} />}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
                <TextField label={t('tax:business.startDate')} type="date" value={draft.startDate} hint={t('tax:business.dateHint')} onChange={startDate => setDraft({ ...draft, startDate })} />
                <TextField label={t('tax:business.endDate')} type="date" value={draft.endDate} hint={t('tax:business.dateHint')} onChange={endDate => setDraft({ ...draft, endDate })} />
            </div>
            {GROUPS.map(group => {
                const asked = BUSINESS_FIELD_GROUPS[group].filter(field => fields.includes(field));
                return asked.length > 0 && (
                    <fieldset key={group} className="space-y-3">
                        <legend className="text-xs font-semibold text-primary">{t(`tax:business.groups.${group}`)}</legend>
                        {group === 'costs' && <p className="text-xs text-secondary">{t('tax:business.costsHint')}</p>}
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {asked.map(field => <TextField key={field} label={t(`tax:business.fields.${field}`)} type="amount" value={texts[field] ?? ''} onChange={value => setTexts({ ...texts, [field]: value })} />)}
                        </div>
                    </fieldset>
                );
            })}
            {spec.flags(draft.kind).length > 0 && (
                <div className="space-y-2">
                    {spec.flags(draft.kind).map(flag => (
                        <CheckField key={flag} label={t(`tax:business.flags.${flag}`)} hint={t(`tax:business.flagHints.${flag}`)} checked={flags.includes(flag)}
                            onChange={checked => setFlags(checked ? [...flags, flag] : flags.filter(item => item !== flag))} />
                    ))}
                </div>
            )}
            {error && <p role="alert" className="text-xs text-negative">{t(`tax:business.errors.${error}`)}</p>}
            <div className="flex gap-2">
                <Button type="submit" size="sm" isLoading={saving} disabled={saving}>{t('tax:business.save')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
};

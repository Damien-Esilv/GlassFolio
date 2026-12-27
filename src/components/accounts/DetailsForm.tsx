/** What a declaration asks about an institution or an account: opened in place, saved together (Epic E55 — TGLA-360). */
import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import Button from '../Button';
import { DIRECTORY_VERIFIED_AT } from '../../config/institutionDirectory';
import type { ManagementResult } from '../../services/accountManagementService';
import { formatLocalizedDay } from '../../utils/date';

export interface DetailField<K extends string> {
    key: K;
    value: string;
    type?: 'text' | 'date';
    /** Last day accepted by a date */
    max?: string;
    hasHelp?: boolean;
    /** Choices of a list; a text or a date without them */
    options?: ReadonlyArray<{ value: string; label: string }>;
}

const inputClass = 'w-full px-3 py-1.5 rounded-lg text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';

/** "Details", which opens the form under the institution or the account it is about. */
export const DetailsToggle: React.FC<{ name: string; open: boolean; onToggle: () => void }> = ({ name, open, onToggle }) => {
    const { t } = useTranslation();
    return (
        <button type="button" aria-expanded={open} aria-label={t('settings:accounts.detailsLabel', { name })} onClick={onToggle}
            className="inline-flex items-center gap-0.5 rounded-sm text-brand hover:underline focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary">
            {t('settings:accounts.details')}
            <ChevronDown size={14} aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
    );
};

export function DetailsForm<K extends string>({ name, fields, sourceUrl, onSave, onClose }: {
    name: string;
    /** Where the values the app filled in come from, when it filled some (TGLA-392) */
    sourceUrl?: string;
    fields: Array<DetailField<K>>;
    onSave: (values: Record<K, string>) => Promise<ManagementResult>;
    onClose: () => void;
}): React.ReactElement {
    const { t, i18n } = useTranslation();
    const id = useId();
    const [values, setValues] = useState(() => Object.fromEntries(fields.map(field => [field.key, field.value])) as Record<K, string>);
    const [error, setError] = useState<ManagementResult['error']>();
    const [saving, setSaving] = useState(false);
    const save = async (): Promise<void> => {
        setSaving(true);
        setError(undefined);
        try {
            const result = await onSave(values);
            if (result.success) onClose();
            else setError(result.error ?? 'not_found');
        } finally {
            setSaving(false);
        }
    };
    return (
        <form aria-label={t('settings:accounts.detailsLabel', { name })} className="@container basis-full space-y-3 rounded-lg border border-subtle bg-subtle/30 p-3" onSubmit={event => { event.preventDefault(); void save(); }}>
            <p className="text-xs text-secondary">
                {t('settings:accounts.detailsHelp')}
                {sourceUrl && (
                    <> {t('settings:accounts.detailsProposed', { date: formatLocalizedDay(DIRECTORY_VERIFIED_AT, i18n.language) })}{' '}
                        <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{t('settings:accounts.detailsSource')}</a>
                    </>
                )}
            </p>
            <div className="grid grid-cols-1 @lg:grid-cols-3 gap-3">
                {fields.map(field => (
                    <div key={field.key}>
                        <label htmlFor={`${id}-${field.key}`} className="block text-xs font-medium text-secondary mb-1">{t(`settings:accounts.fields.${field.key as string}`)}</label>
                        {field.options ? (
                            <select id={`${id}-${field.key}`} value={values[field.key]} className={inputClass} aria-describedby={field.hasHelp ? `${id}-${field.key}-help` : undefined}
                                onChange={event => setValues(current => ({ ...current, [field.key]: event.target.value }))}>
                                {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                        ) : (
                            <input id={`${id}-${field.key}`} type={field.type ?? 'text'} max={field.max} value={values[field.key]} autoComplete="off" className={inputClass}
                                aria-describedby={field.hasHelp ? `${id}-${field.key}-help` : undefined} onChange={event => setValues(current => ({ ...current, [field.key]: event.target.value }))} />
                        )}
                        {field.hasHelp && <p id={`${id}-${field.key}-help`} className="text-xs text-tertiary mt-1">{t(`settings:accounts.fieldHelp.${field.key as string}`)}</p>}
                    </div>
                ))}
            </div>
            {error && <p role="alert" className="text-xs text-negative">{t(`settings:accounts.errors.${error}`)}</p>}
            <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" disabled={saving} onClick={onClose}>{t('common:buttons.cancel')}</Button>
                <Button type="submit" size="sm" isLoading={saving} disabled={saving}>{t('common:buttons.save')}</Button>
            </div>
        </form>
    );
}

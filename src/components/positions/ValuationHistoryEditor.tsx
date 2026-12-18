import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import Button from '../Button';
import type { Instrument, ValuationPoint } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency } from '../../utils/currency';
import { formatDate } from '../../utils/date';
import { ValuationError, localDay, valuationService } from '../../services/portfolio/valuationHistory';

interface ValuationHistoryEditorProps {
    instrument: Instrument;
    /** Called after each change, so the positions can be valued again */
    onChanged: () => void;
}

const fieldClass =
    'w-full bg-subtle text-primary border border-subtle text-sm rounded-lg p-2 focus:ring-primary focus:border-primary';
const iconButton = 'p-1.5 rounded-lg text-secondary hover:bg-subtle hover:text-primary disabled:opacity-50';

/**
 * The dated values of an asset not priced by the market (TGLA-276): add a value at a date, change it or
 * delete it. Every change is saved at once; the latest value is the asset's current value.
 */
export const ValuationHistoryEditor: React.FC<ValuationHistoryEditorProps> = ({ instrument, onChanged }) => {
    const { t } = useTranslation('portfolio');
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const dateFormat = user?.preferences?.dateFormat || 'DD/MM/YYYY';
    const currency = (instrument.denominationCurrency || 'EUR').toUpperCase();
    const today = localDay();

    const [points, setPoints] = useState<ValuationPoint[] | null>(null);
    const [date, setDate] = useState(today);
    const [value, setValue] = useState('');
    const [editing, setEditing] = useState<{ id: string; date: string; value: string } | null>(null);
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async (): Promise<void> => {
        setPoints(await valuationService.list(instrument.id));
    }, [instrument.id]);

    useEffect(() => {
        void load();
    }, [load]);

    const run = async (action: () => Promise<unknown>): Promise<boolean> => {
        setBusy(true);
        setError(null);
        try {
            await action();
            await load();
            onChanged();
            return true;
        } catch (err: unknown) {
            setError(err instanceof ValuationError ? err.code : 'failed');
            return false;
        } finally {
            setBusy(false);
        }
    };

    const add = async (): Promise<void> => {
        const amount = parseFloat(value);
        const done = await run(() => valuationService.record({ instrumentId: instrument.id, date, value: amount, currency }));
        if (done) {
            setValue('');
            setDate(today);
        }
    };

    const saveEdit = async (): Promise<void> => {
        if (!editing) return;
        const done = await run(() => valuationService.update(editing.id, { date: editing.date, value: parseFloat(editing.value) }));
        if (done) setEditing(null);
    };

    const remove = async (id: string): Promise<void> => {
        const done = await run(() => valuationService.remove(id));
        if (done) setConfirmDelete(null);
    };

    const newestFirst = points ? [...points].reverse() : [];

    return (
        <section className="space-y-2" aria-labelledby="valuation-history-title">
            <div>
                <h4 id="valuation-history-title" className="text-xs font-semibold text-secondary">{t('positions.valuationHistory.title')}</h4>
                <p className="text-[11px] text-tertiary">{t('positions.valuationHistory.hint')}</p>
            </div>

            <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
                <div>
                    <label htmlFor="valuation-date" className="block text-[11px] text-tertiary mb-1">{t('positions.valuationHistory.date')}</label>
                    <input id="valuation-date" type="date" max={today} value={date} onChange={e => setDate(e.target.value)} className={fieldClass} />
                </div>
                <div>
                    <label htmlFor="valuation-value" className="block text-[11px] text-tertiary mb-1">{t('positions.valuationHistory.value', { currency })}</label>
                    <input
                        id="valuation-value"
                        type="number"
                        step="any"
                        min="0"
                        value={value}
                        onChange={e => setValue(e.target.value)}
                        className={`${fieldClass} font-mono`}
                    />
                </div>
                <Button type="button" size="sm" className="gap-1 py-2" onClick={() => void add()} disabled={busy || value.trim() === ''}>
                    <Plus size={14} aria-hidden="true" />
                    {t('positions.valuationHistory.add')}
                </Button>
            </div>

            {error && <p className="text-xs text-error" role="alert">{t(`positions.valuationHistory.errors.${error}`)}</p>}

            {points && points.length === 0 && <p className="text-xs text-tertiary">{t('positions.valuationHistory.empty')}</p>}
            {newestFirst.length > 0 && (
                <ul className="divide-y divide-subtle border border-subtle rounded-lg max-h-48 overflow-y-auto">
                    {newestFirst.map(point => (
                        <li key={point.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                            {editing?.id === point.id ? (
                                <>
                                    <input
                                        type="date"
                                        max={today}
                                        value={editing.date}
                                        aria-label={t('positions.valuationHistory.date')}
                                        onChange={e => setEditing({ ...editing, date: e.target.value })}
                                        className={`${fieldClass} p-1.5`}
                                    />
                                    <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        value={editing.value}
                                        aria-label={t('positions.valuationHistory.value', { currency: point.currency })}
                                        onChange={e => setEditing({ ...editing, value: e.target.value })}
                                        className={`${fieldClass} p-1.5 font-mono`}
                                    />
                                    <button type="button" className={iconButton} disabled={busy} onClick={() => void saveEdit()} aria-label={t('positions.valuationHistory.save')}>
                                        <Check size={14} />
                                    </button>
                                    <button type="button" className={iconButton} disabled={busy} onClick={() => setEditing(null)} aria-label={t('positions.manualModal.cancel')}>
                                        <X size={14} />
                                    </button>
                                </>
                            ) : confirmDelete === point.id ? (
                                <>
                                    <span className="flex-1 text-negative">{t('positions.valuationHistory.deleteConfirm', { date: formatDate(`${point.date}T00:00:00`, dateFormat) })}</span>
                                    <Button type="button" variant="danger" size="sm" disabled={busy} onClick={() => void remove(point.id)}>
                                        {t('positions.valuationHistory.deleteYes')}
                                    </Button>
                                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmDelete(null)}>
                                        {t('positions.manualModal.cancel')}
                                    </Button>
                                </>
                            ) : (
                                <>
                                    <span className="w-24 shrink-0 text-secondary tabular-nums">{formatDate(`${point.date}T00:00:00`, dateFormat)}</span>
                                    <span className="flex-1 font-mono text-primary">{formatCurrency(point.value, point.currency, locale)}</span>
                                    <span className="text-[10px] uppercase tracking-wide text-tertiary">{t(`positions.valuationHistory.origins.${point.origin}`)}</span>
                                    <button
                                        type="button"
                                        className={iconButton}
                                        disabled={busy}
                                        onClick={() => { setConfirmDelete(null); setEditing({ id: point.id, date: point.date, value: String(point.value) }); }}
                                        aria-label={t('positions.valuationHistory.edit')}
                                    >
                                        <Pencil size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        className={`${iconButton} hover:text-negative`}
                                        disabled={busy}
                                        onClick={() => { setEditing(null); setConfirmDelete(point.id); }}
                                        aria-label={t('positions.valuationHistory.delete')}
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default ValuationHistoryEditor;

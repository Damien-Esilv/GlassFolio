/**
 * Every entry of a group of manual entries from the import history (TGLA-268): what each one recorded,
 * and undo, one by one or all at once.
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { PenLine, Undo2, X } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { formatCurrency } from '../../utils/currency';
import { formatLocalizedDay } from '../../utils/date';
import { getManualEntrySummaries, type ManualEntryGroup, type ManualEntrySummary } from '../../services/import/importHistoryGroups';

interface ManualEntryGroupDialogProps {
    group: ManualEntryGroup;
    accountName: (accountId: string) => string;
    formatDate: (iso: string) => string;
    /** Undoes these entries; resolves once the history is reloaded. */
    onUndo: (batchIds: string[]) => Promise<void>;
    busy: boolean;
    onClose: () => void;
}

const BACKDROP = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs';

export const ManualEntryGroupDialog: React.FC<ManualEntryGroupDialogProps> = ({ group, accountName, formatDate, onUndo, busy, onClose }) => {
    const { t, i18n } = useTranslation('transactions');
    useEscapeKey(onClose);
    const [summaries, setSummaries] = useState<Record<string, ManualEntrySummary>>({});
    const [confirming, setConfirming] = useState<string | null>(null);

    const batchKey = group.batches.map(batch => `${batch.id}:${batch.status}`).join(',');
    useEffect(() => {
        let cancelled = false;
        getManualEntrySummaries(group.batches.map(batch => batch.id)).then(result => {
            if (!cancelled) setSummaries(result);
        });
        return () => { cancelled = true; };
        // The batches (and their status) are what the summaries depend on
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [batchKey]);

    const money = (value: number, currency: string): string => formatCurrency(value, currency, i18n.language);
    const number = (value: number): string => value.toLocaleString(i18n.language, { maximumFractionDigits: 8 });

    const describe = (summary: ManualEntrySummary): string => {
        if (summary.quantity !== undefined && summary.price !== undefined) {
            return t('importHistory.group.trade', { quantity: number(summary.quantity), symbol: summary.symbol, price: money(summary.price, summary.currency) });
        }
        if (summary.quantity !== undefined) return `${number(summary.quantity)} ${summary.symbol}`;
        return t('importHistory.group.amountOn', { amount: money(summary.amount, summary.currency), symbol: summary.symbol });
    };

    const active = group.batches.filter(batch => batch.status === 'completed');
    const undo = async (ids: string[]): Promise<void> => {
        await onUndo(ids);
        setConfirming(null);
    };

    if (typeof document === 'undefined') return null;
    return createPortal(
        <div className={BACKDROP} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div role="dialog" aria-modal="true" aria-label={t('importHistory.group.title')} className="bg-card border border-subtle rounded-[20px] max-w-3xl w-full max-h-[90vh] flex flex-col shadow-float">
                <div className="flex items-start justify-between gap-3 border-b border-subtle p-5">
                    <div className="min-w-0">
                        <h3 className="text-lg font-bold text-primary flex items-center gap-2">
                            <PenLine size={18} className="text-brand" />
                            {t('importHistory.group.title')}
                        </h3>
                        <p className="text-sm text-secondary">
                            {t('importHistory.group.span', { from: formatDate(group.firstAt), to: formatDate(group.lastAt) })}
                            {' · '}
                            {t('importHistory.group.entries', { count: group.batches.length })}
                        </p>
                    </div>
                    <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-subtle text-secondary" aria-label={t('common:buttons.close')}>
                        <X size={18} />
                    </button>
                </div>

                <ul className="divide-y divide-subtle overflow-y-auto flex-1">
                    {group.batches.map(batch => {
                        const summary = summaries[batch.id];
                        const undone = batch.status === 'rolled_back';
                        return (
                            <li key={batch.id} className={`px-5 py-3 flex items-center gap-4 text-sm ${undone ? 'opacity-60' : ''}`}>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        {summary && summary.kind !== 'other' && (
                                            <span className="text-xs font-medium px-2 py-0.5 rounded-sm bg-brand/20 text-brand">
                                                {t(`importWizard.manualEntry.kinds.${summary.kind}`)}
                                            </span>
                                        )}
                                        <span className={`text-primary font-medium tabular-nums ${undone ? 'line-through' : ''}`}>
                                            {summary ? describe(summary) : t('importHistory.group.undoneEntry')}
                                        </span>
                                    </div>
                                    <p className="text-xs text-secondary mt-0.5">
                                        {summary && <>{t('importHistory.group.operationDate', { date: formatLocalizedDay(summary.date, i18n.language) })} · </>}
                                        {accountName(batch.accountId)}
                                        {' · '}
                                        {t('importHistory.group.recordedAt', { date: formatDate(batch.importedAt) })}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    {summary && (summary.quantity === undefined || summary.price !== undefined) && (
                                        <span className="text-primary font-bold tabular-nums">
                                            {money(summary.amount + (summary.kind === 'buy' ? summary.fees ?? 0 : 0), summary.currency)}
                                        </span>
                                    )}
                                    {undone && <span className="text-secondary text-xs">{t('importHistory.rolledBack')}</span>}
                                    {!undone && confirming !== batch.id && (
                                        <button type="button" onClick={() => setConfirming(batch.id)} disabled={busy} className="inline-flex items-center gap-1.5 text-secondary hover:text-error text-xs font-medium transition-colors disabled:opacity-50">
                                            <Undo2 size={14} />
                                            {t('importHistory.undo')}
                                        </button>
                                    )}
                                    {confirming === batch.id && (
                                        <>
                                            <button type="button" onClick={() => undo([batch.id])} disabled={busy} className="px-2 py-1 bg-error text-on-negative text-xs rounded-sm hover:bg-error/80 disabled:opacity-50">
                                                {busy ? t('importHistory.rollingBack') : t('importHistory.confirm')}
                                            </button>
                                            <button type="button" onClick={() => setConfirming(null)} className="px-2 py-1 bg-subtle text-secondary text-xs rounded-sm hover:bg-card-hover">
                                                {t('common:buttons.cancel')}
                                            </button>
                                        </>
                                    )}
                                </div>
                            </li>
                        );
                    })}
                </ul>

                {active.length > 1 && (
                    <div className="border-t border-subtle p-4 flex items-center justify-end gap-2">
                        {confirming === 'all' ? (
                            <>
                                <span className="text-error text-xs">{t('importHistory.group.undoAllConfirm', { count: active.length })}</span>
                                <button type="button" onClick={() => undo(active.map(batch => batch.id))} disabled={busy} className="px-3 py-1.5 bg-error text-on-negative text-xs rounded-sm hover:bg-error/80 disabled:opacity-50">
                                    {busy ? t('importHistory.rollingBack') : t('importHistory.confirm')}
                                </button>
                                <button type="button" onClick={() => setConfirming(null)} className="px-3 py-1.5 bg-subtle text-secondary text-xs rounded-sm hover:bg-card-hover">
                                    {t('common:buttons.cancel')}
                                </button>
                            </>
                        ) : (
                            <button type="button" onClick={() => setConfirming('all')} disabled={busy} className="inline-flex items-center gap-1.5 text-secondary hover:text-error text-xs font-medium transition-colors disabled:opacity-50">
                                <Undo2 size={14} />
                                {t('importHistory.group.undoAll', { count: active.length })}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>,
        document.body
    );
};

export default ManualEntryGroupDialog;

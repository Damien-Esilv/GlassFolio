/**
 * The manual entry form in a dialog (Epic E35): edit a stored operation and delete it (TGLA-270,
 * TGLA-271), duplicate one, or buy and sell from a position (TGLA-273). Every save goes through the
 * same path as an entry typed on the Import page.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useData } from '../../context/DataContext';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { accountService } from '../../services/instituteService';
import type { ManualEntryInput } from '../../services/import/manualEntryService';
import { deleteOperation, getEditableOperation } from '../../services/import/operationEditService';
import ManualEntryForm, { ManualEntryAccount } from './ManualEntryForm';

export type ManualEntryDialogMode = 'edit' | 'duplicate' | 'buy' | 'sell' | 'distribution';

interface ManualEntryDialogProps {
    mode: ManualEntryDialogMode;
    /** The stored operation to edit (mode "edit") */
    operationId?: string;
    /** Values to start from (duplicate, buy, sell) */
    initial?: ManualEntryInput;
    onClose: () => void;
    /** Called once the journal changed (saved or deleted) */
    onChanged?: () => void;
}

const BACKDROP = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs';

export const ManualEntryDialog: React.FC<ManualEntryDialogProps> = ({ mode, operationId, initial, onClose, onChanged }) => {
    const { t } = useTranslation('transactions');
    const { refreshData } = useData();
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef, true);
    useEscapeKey(onClose);

    const operation = useMemo(() => (mode === 'edit' && operationId ? getEditableOperation(operationId) : null), [mode, operationId]);
    const start = operation?.input ?? initial;
    const [accounts, setAccounts] = useState<ManualEntryAccount[] | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [deleteFailed, setDeleteFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void accountService.getAccounts().then(list => {
            if (cancelled) return;
            const current = start?.accountId ?? operation?.accountId;
            // Investment accounts take entries; the operation's own account stays listed whatever its type
            setAccounts(list
                .filter(item => (item.type !== 'checking' && item.type !== 'savings' && item.isActive !== false) || item.id === current)
                .map(item => ({ id: item.id, name: item.name, currency: (item.defaultCurrency || 'EUR').toUpperCase() })));
        });
        return () => { cancelled = true; };
    }, [start?.accountId, operation?.accountId]);

    const done = (): void => {
        onChanged?.();
        onClose();
    };

    const remove = async (): Promise<void> => {
        if (!operationId) return;
        setDeleting(true);
        setDeleteFailed(false);
        const result = await deleteOperation(operationId);
        setDeleting(false);
        if (result.success === false) {
            setDeleteFailed(true);
            return;
        }
        await refreshData();
        done();
    };

    const deleteControls = mode === 'edit' && operation ? (
        confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
                <span className="text-negative">
                    {t('operationDialog.deleteConfirm')}
                    {operation.synced && <> {t('operationDialog.deleteSynced')}</>}
                </span>
                <button type="button" onClick={() => void remove()} disabled={deleting} className="px-3 py-1.5 rounded-lg bg-error text-on-negative text-xs font-semibold hover:bg-error/80 disabled:opacity-50">
                    {deleting ? t('operationDialog.deleting') : t('operationDialog.deleteYes')}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} disabled={deleting} className="px-3 py-1.5 rounded-lg bg-subtle text-secondary text-xs font-semibold hover:bg-card-hover">
                    {t('common:buttons.cancel')}
                </button>
            </div>
        ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary hover:text-negative transition-colors">
                <Trash2 size={16} aria-hidden="true" />
                {t('operationDialog.delete')}
            </button>
        )
    ) : undefined;

    const account = accounts?.find(item => item.id === start?.accountId) ?? accounts?.[0];
    // A position without a known account starts on the first investment account
    const startInput = start && account ? { ...start, accountId: account.id } : start;

    if (typeof document === 'undefined') return null;
    return createPortal(
        <div className={BACKDROP} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="manual-entry-dialog-title" className="bg-card border border-subtle rounded-[20px] max-w-2xl w-full max-h-[92vh] flex flex-col shadow-float">
                <div className="flex items-start justify-between gap-3 border-b border-subtle p-5">
                    <div className="min-w-0">
                        <h3 id="manual-entry-dialog-title" className="text-lg font-bold text-primary">{t(`operationDialog.titles.${mode}`)}</h3>
                        <p className="text-sm text-secondary">{t(`operationDialog.intros.${mode}`)}</p>
                    </div>
                    <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-subtle text-secondary" aria-label={t('common:buttons.close')}>
                        <X size={18} />
                    </button>
                </div>

                <div className="overflow-y-auto p-5 space-y-4">
                    {mode === 'edit' && !operation && (
                        <p className="text-sm text-negative" role="alert">{t('importWizard.manualEntry.errors.not_found')}</p>
                    )}
                    {mode === 'edit' && operation && !operation.input && (
                        <>
                            <p className="flex items-start gap-2 text-sm text-warning">
                                <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                                {t('importWizard.manualEntry.errors.not_editable')}
                            </p>
                            <div className="flex justify-start">{deleteControls}</div>
                        </>
                    )}
                    {deleteFailed && <p className="text-sm text-negative" role="alert">{t('operationDialog.deleteFailed')}</p>}
                    {accounts && account && (mode !== 'edit' || operation?.input) && (
                        <ManualEntryForm
                            accountId={account.id}
                            accountName={account.name}
                            accountCurrency={account.currency}
                            initial={startInput ?? undefined}
                            editingId={mode === 'edit' ? operationId : undefined}
                            accounts={accounts}
                            onSaved={done}
                            footerStart={deleteControls}
                        />
                    )}
                    {accounts && accounts.length === 0 && (
                        <p className="text-sm text-secondary">{t('operationDialog.noAccount')}</p>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
};

export default ManualEntryDialog;

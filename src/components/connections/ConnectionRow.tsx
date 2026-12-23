import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CornerDownRight, History, RefreshCw, Trash2, Wallet } from 'lucide-react';
import Button from '../Button';
import { accountCoverage, isStillReading, journalChanges } from '../../services/connectors';
import type { ConnectionStatus, SafeConnection, SyncReport } from '../../types/connections';
import { formatLocalizedDay } from '../../utils/date';

export const STATUS_STYLE: Record<ConnectionStatus, string> = {
    ok: 'bg-positive-subtle text-positive',
    never_synced: 'bg-subtle text-secondary',
    error: 'bg-negative-subtle text-negative',
    auth_failed: 'bg-negative-subtle text-negative',
    rate_limited: 'bg-warning-subtle text-warning',
    needs_mapping: 'bg-warning-subtle text-warning',
    reauth_required: 'bg-warning-subtle text-warning',
};

export const useSyncDate = (): ((iso?: string) => string) => {
    const { i18n } = useTranslation();
    return (iso?: string): string =>
        iso ? new Date(iso).toLocaleString(i18n.language === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
};

export const StatusBadge: React.FC<{ status: ConnectionStatus }> = ({ status }) => {
    const { t } = useTranslation();
    return (
        <span className={`text-xs font-medium px-2 py-0.5 rounded-sm shrink-0 ${STATUS_STYLE[status]}`}>
            {t(`settings:connections.status.${status}`)}
        </span>
    );
};

/** How a connection is removed: keeping its history (as if imported), or with everything it recorded (TGLA-254, TGLA-368). */
export interface RemoveOptions {
    keepHistory?: boolean;
}

/**
 * Last sync, error, "Sync now" and remove of one connection. Removing asks once more in place, for every source: keep
 * what it recorded first, or remove everything where the bin stood; the other actions give way meanwhile.
 */
export const SyncControls: React.FC<{
    connection: SafeConnection;
    syncing: boolean;
    disabled: boolean;
    onSync: () => void;
    onDelete: (options: RemoveOptions) => void | Promise<void>;
    children?: React.ReactNode;
}> = ({ connection, syncing, disabled, onSync, onDelete, children }) => {
    const { t } = useTranslation();
    const formatDate = useSyncDate();
    const [confirming, setConfirming] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const remove = async (options: RemoveOptions): Promise<void> => {
        setDeleting(true);
        try {
            await onDelete(options);
        } finally {
            setDeleting(false);
            setConfirming(false);
        }
    };
    return (
        <div className="flex flex-wrap items-center justify-between gap-3">
            {confirming ? (
                <p className="flex items-start gap-1.5 text-xs text-negative min-w-0 flex-1" role="alert">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                    {t('settings:connections.removeChoice')}
                </p>
            ) : (
                <p className="text-xs text-secondary">
                    {t('settings:connections.lastSync', { date: formatDate(connection.lastSyncAt) })}
                    {connection.lastErrorCode && ` · ${t(`settings:connections.errors.${connection.lastErrorCode}`)}`}
                </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
                {confirming ? (
                    <>
                        <Button size="sm" variant="ghost" disabled={deleting} onClick={() => setConfirming(false)}>{t('common:buttons.cancel')}</Button>
                        <Button size="sm" variant="secondary" isLoading={deleting} disabled={deleting} onClick={() => void remove({ keepHistory: true })}>
                            {t('settings:connections.keepHistory')}
                        </Button>
                        <Button size="sm" variant="danger" disabled={deleting} onClick={() => void remove({ keepHistory: false })}>
                            <Trash2 size={14} className="mr-1.5" aria-hidden="true" />
                            {t('settings:connections.deleteAll')}
                        </Button>
                    </>
                ) : (
                    <>
                        {children}
                        <Button size="sm" variant="secondary" isLoading={syncing} disabled={disabled} onClick={onSync}>
                            <RefreshCw size={14} className="mr-1.5" aria-hidden="true" />
                            {t('settings:connections.syncNow')}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={disabled} aria-label={t('settings:connections.delete')} title={t('settings:connections.delete')}
                            onClick={() => setConfirming(true)}>
                            <Trash2 size={14} aria-hidden="true" />
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
};

const GAPS_NAMED = 3;

/**
 * How far back the history of an account goes, or that of a wallet recorded in it, and the assets its operations do not
 * explain (TGLA-368): a gap makes a cost price, so a taxable gain, unreliable.
 */
export const HistoryCoverage: React.FC<{ accountId: string; syncedAt?: string; wallet?: SafeConnection }> = ({ accountId, syncedAt, wallet }) => {
    const { t, i18n } = useTranslation();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again after each sync
    const coverage = useMemo(() => accountCoverage(accountId, wallet), [accountId, wallet, syncedAt]);
    // The operations still to come may well explain them
    const gaps = wallet && isStillReading(wallet.cursor) ? [] : coverage.gaps;
    const day = (value: string): string => formatLocalizedDay(value, i18n.language);
    const parts = [
        coverage.firstDay && coverage.lastDay
            ? t('settings:connections.coverage.operations', { count: coverage.operations, from: day(coverage.firstDay), to: day(coverage.lastDay) })
            : t(coverage.statementsFrom ? 'settings:connections.coverage.noOperations' : 'settings:connections.coverage.none'),
        ...(coverage.statementsFrom ? [t('settings:connections.coverage.statements', { from: day(coverage.statementsFrom) })] : []),
    ];
    return (
        <>
            <p className="flex items-start gap-1 text-xs text-tertiary min-w-0">
                <History size={14} className="shrink-0 mt-px" aria-hidden="true" />
                <span>{parts.join(' · ')}</span>
            </p>
            {gaps.length > 0 && (
                <p className="flex items-start gap-1 text-xs text-warning min-w-0" title={gaps.join(', ')}>
                    <AlertTriangle size={14} className="shrink-0 mt-px" aria-hidden="true" />
                    <span>{t('settings:connections.coverage.gaps', {
                        count: gaps.length,
                        assets: `${gaps.slice(0, GAPS_NAMED).join(', ')}${gaps.length > GAPS_NAMED ? '…' : ''}`,
                    })}</span>
                </p>
            )}
        </>
    );
};

/** The provider's accounts of a connection, each with the GlassFolio account it is recorded in and how far its history goes. */
export const LinkedAccounts: React.FC<{
    accountMap: Record<string, string>;
    names: Record<string, string>;
    describeAccount: (accountId: string) => string;
    syncedAt?: string;
}> = ({ accountMap, names, describeAccount, syncedAt }) => {
    const { t } = useTranslation();
    return (
        <ul className="divide-y divide-border border border-border rounded-lg" aria-label={t('settings:connections.syncedAccounts')}>
            {Object.entries(accountMap).map(([externalId, accountId]) => (
                <li key={externalId} className="flex items-center gap-3 px-3 py-2.5">
                    <Wallet size={16} className="text-tertiary shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                        <p className="text-sm font-medium text-primary truncate">{names[externalId] ?? externalId}</p>
                        <p className="flex items-center gap-1 text-xs text-secondary min-w-0">
                            <CornerDownRight size={14} className="text-tertiary shrink-0" aria-hidden="true" />
                            <span className="truncate">{t('settings:connections.recordedInAccount', { account: describeAccount(accountId) })}</span>
                        </p>
                        <HistoryCoverage accountId={accountId} syncedAt={syncedAt} />
                    </div>
                </li>
            ))}
        </ul>
    );
};

/**
 * What the last manual sync did: changes recorded, quantities that differ from the journal and, for bank operations,
 * what the bank changed, cancelled and announced, and why some could not be read. A wallet already says elsewhere what
 * its operations do not explain (HistoryCoverage) and that the rest of its history is to come.
 */
export const SyncResult: React.FC<{ report?: SyncReport; wallet?: SafeConnection }> = ({ report, wallet }) => {
    const { t } = useTranslation();
    if (!report) return null;
    const drift = wallet ? [] : report.accounts.flatMap(account => account.drift);
    // A bank's corrections and cancellations have their own line below
    const recorded = wallet ? journalChanges(report) : report.accounts.reduce((total, account) => total + account.imported, 0);
    const banking = report.accounts.filter(account => account.upcoming !== undefined || account.updated || account.removed);
    const sum = (key: 'updated' | 'removed' | 'upcoming'): number => banking.reduce((total, account) => total + (account[key] ?? 0), 0);
    const warnings = [...new Set(report.accounts.flatMap(account => account.historyWarnings ?? []))]
        .filter(code => !(wallet && code === 'history_truncated' && isStillReading(wallet.cursor)));
    const warningTexts = wallet ? 'settings:connections.wallets.warnings' : 'settings:connections.historyWarnings';
    return (
        <>
            <p className="text-xs text-secondary mt-2" role="status">{t('settings:connections.result', { count: recorded })}</p>
            {banking.length > 0 && (
                <p className="text-xs text-secondary mt-1">
                    {t('settings:connections.operationsResult', { updated: sum('updated'), removed: sum('removed'), upcoming: sum('upcoming') })}
                </p>
            )}
            {warnings.map(code => (
                <p key={code} className="flex items-start gap-1.5 text-xs text-warning mt-1">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                    {t([`${warningTexts}.${code}`, `${warningTexts}.history_failed`])}
                </p>
            ))}
            {drift.length > 0 && (
                <div className="flex items-start gap-2 text-xs text-primary bg-warning-subtle rounded-lg p-2 mt-2">
                    <AlertTriangle size={14} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{t('settings:connections.drift', { assets: drift.map(item => item.asset).join(', ') })}</span>
                </div>
            )}
        </>
    );
};

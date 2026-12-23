import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Bitcoin, History, Hourglass, Wallet } from 'lucide-react';
import Button from '../Button';
import { useAuth } from '../../context/AuthContext';
import {
    addWallet,
    connectionService,
    isPastDay,
    isStillReading,
    proposedWalletStart,
    suggestWalletStart,
    WALLET_CHAINS,
    WALLET_KINDS,
    type SyncOptions,
    type WalletChain,
} from '../../services/connectors';
import { HistoryCoverage, StatusBadge, SyncControls, SyncResult, type RemoveOptions } from './ConnectionRow';
import { NEW_ACCOUNT } from './AccountMappingEditor';
import type { AccountChoice } from './accountChoices';
import type { SafeConnection, SyncReport } from '../../types/connections';

const inputClass = 'w-full bg-subtle border border-subtle text-primary text-sm rounded-lg focus:ring-primary focus:border-primary p-2.5';
const labelClass = 'block text-xs font-medium text-secondary mb-1.5';

/** One line high, growing with what is pasted (a long xpub or several addresses). */
const AutoGrowTextarea: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = props => {
    const ref = useRef<HTMLTextAreaElement>(null);
    const fit = useCallback((): void => {
        const element = ref.current;
        if (!element) return;
        element.style.height = 'auto';
        element.style.height = `${element.scrollHeight}px`;
    }, []);
    useLayoutEffect(fit, [props.value, fit]);
    // A narrower field wraps the same text on more lines (window resized, phone turned)
    useEffect(() => {
        const element = ref.current;
        if (!element || typeof ResizeObserver === 'undefined') return undefined;
        let width = element.clientWidth;
        const observer = new ResizeObserver(() => {
            if (element.clientWidth === width) return;
            width = element.clientWidth;
            fit();
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [fit]);
    return <textarea ref={ref} rows={1} {...props} />;
};

/** First day to read a wallet from; empty for its first operation. */
const StartDateField: React.FC<{ id: string; value: string; onChange: (day: string) => void }> = ({ id, value, onChange }) => {
    const { t } = useTranslation();
    return (
        <div>
            <label htmlFor={id} className={labelClass}>{t('settings:connections.form.startDate')}</label>
            <input id={id} type="date" value={value} max={new Date().toISOString().slice(0, 10)} onChange={event => onChange(event.target.value)} className={inputClass} />
            <p className="text-xs text-tertiary mt-1">{t('settings:connections.form.startHelp')}</p>
        </div>
    );
};

const WalletForm: React.FC<{ accountChoices: AccountChoice[]; onAdded: (connectionId: string) => Promise<void> }> = ({ accountChoices, onAdded }) => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [chain, setChain] = useState<WalletChain>('bitcoin');
    const [label, setLabel] = useState('');
    const [addresses, setAddresses] = useState('');
    const [target, setTarget] = useState(NEW_ACCOUNT);
    const [history, setHistory] = useState(true);
    const [startDate, setStartDate] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    /** Recorded with operations a file already gave: start after them, so nothing counts twice. */
    const choose = (nextChain: WalletChain, nextTarget: string): void => {
        setChain(nextChain);
        setTarget(nextTarget);
        setStartDate(nextTarget === NEW_ACCOUNT ? '' : suggestWalletStart(nextChain, nextTarget));
    };

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        setError('');
        setSaving(true);
        try {
            const added = await addWallet({
                chain, label, addresses, history, startDate,
                accountId: target === NEW_ACCOUNT ? undefined : target,
                currency: user?.preferences?.currency || 'EUR',
            });
            if (added.success === false) {
                setError(added.error === 'addresses'
                    ? t(`settings:connections.form.errors.addresses.${chain}`)
                    : t([`settings:connections.form.errors.${added.error}`, 'settings:connections.form.errors.generic'], { wallet: added.wallet, max: WALLET_KINDS[chain].maxEntries }));
                return;
            }
            setLabel('');
            setAddresses('');
            choose(chain, NEW_ACCOUNT);
            await onAdded(added.connection.id);
        } catch {
            setError(t('settings:connections.form.errors.generic'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={event => void submit(event)} noValidate className="space-y-4 mt-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                    <label htmlFor="connection-chain" className={labelClass}>{t('settings:connections.form.chain')}</label>
                    <select id="connection-chain" value={chain} onChange={event => choose(event.target.value as WalletChain, target)} className={inputClass}>
                        {WALLET_CHAINS.map(key => <option key={key} value={key}>{t(`settings:connections.form.chains.${key}`)}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor="connection-label" className={labelClass}>{t('settings:connections.form.label')}</label>
                    <input id="connection-label" type="text" value={label} onChange={event => setLabel(event.target.value)}
                        placeholder={t('settings:connections.form.labelPlaceholder')} className={inputClass} />
                </div>
            </div>
            <div>
                <label htmlFor="connection-addresses" className={labelClass}>{t('settings:connections.form.addresses')}</label>
                <AutoGrowTextarea id="connection-addresses" value={addresses} onChange={event => setAddresses(event.target.value)}
                    placeholder={t(`settings:connections.form.addressesPlaceholder.${chain}`)} spellCheck={false}
                    className={`${inputClass} font-mono text-xs resize-none overflow-hidden break-all`} />
                <p className="text-xs text-tertiary mt-1">{t(`settings:connections.form.addressesHelp.${chain}`)}</p>
                {chain === 'evm' && (
                    <p className="text-xs text-tertiary mt-1">
                        {t('settings:connections.form.indexers')}{' '}
                        <Link to="/settings?tab=security" className="font-medium text-brand hover:underline">{t('settings:connections.form.openVault')}</Link>
                    </p>
                )}
            </div>
            <div>
                <label htmlFor="connection-account" className={labelClass}>{t('settings:connections.form.account')}</label>
                <select id="connection-account" value={target} onChange={event => choose(chain, event.target.value)} className={inputClass}>
                    <option value={NEW_ACCOUNT}>
                        {label.trim()
                            ? t('settings:connections.form.newAccountNamed', { name: label.trim() })
                            : t('settings:connections.form.newAccount')}
                    </option>
                    {accountChoices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
                </select>
                <p className="text-xs text-tertiary mt-1">{t('settings:connections.form.accountHelp')}</p>
            </div>
            <label className="flex items-start gap-2 text-xs text-secondary">
                <input type="checkbox" checked={history} onChange={event => setHistory(event.target.checked)}
                    className="mt-0.5 rounded-sm border-subtle text-primary focus:ring-primary" />
                <span>
                    <span className="block text-primary font-medium">{t('settings:connections.form.history.label')}</span>
                    <span className="block text-tertiary">{t('settings:connections.form.history.help')}</span>
                </span>
            </label>
            {history && <StartDateField id="connection-start" value={startDate} onChange={setStartDate} />}
            {error && <p role="alert" className="text-xs text-negative">{error}</p>}
            <Button type="submit" isLoading={saving} disabled={saving}>{t('settings:connections.form.submit')}</Button>
        </form>
    );
};

/** Asks from which day to read the operations of a wallet, again or for the first time. */
const HistoryForm: React.FC<{ connection: SafeConnection; onRead: (day: string) => void; onCancel: () => void }> = ({ connection, onRead, onCancel }) => {
    const { t } = useTranslation();
    const [day, setDay] = useState(() => proposedWalletStart(connection));
    const [refused, setRefused] = useState(false);
    const submit = (event: React.FormEvent): void => {
        event.preventDefault();
        if (day && !isPastDay(day)) setRefused(true);
        else onRead(day);
    };
    return (
        <form onSubmit={submit} noValidate className="space-y-3 mt-3 pt-3 border-t border-border">
            <StartDateField id={`wallet-start-${connection.id}`} value={day} onChange={setDay} />
            {refused && <p role="alert" className="text-xs text-negative">{t('settings:connections.form.errors.start_date')}</p>}
            <div className="flex flex-wrap gap-2">
                <Button size="sm" type="submit">{t('settings:connections.wallets.read')}</Button>
                <Button size="sm" variant="ghost" onClick={onCancel}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
};

interface Props {
    /** Watch-only wallets, whatever their blockchain. */
    connections: SafeConnection[];
    /** The crypto accounts a wallet can be recorded in. */
    accountChoices: AccountChoice[];
    describeAccount: (accountId: string) => string;
    reports: Record<string, SyncReport>;
    syncing: string | null;
    onSync: (connection: SafeConnection, options?: SyncOptions) => Promise<void>;
    onDelete: (connectionId: string, options: RemoveOptions) => Promise<void>;
    /** A wallet was added: reload, then sync it. */
    onChanged: (connectionId: string) => Promise<void>;
}

/** Watch-only wallets (TGLA-221, TGLA-359): added from their public addresses, with their operations or their balance only. */
export const WalletConnectCard: React.FC<Props> = ({ connections, accountChoices, describeAccount, reports, syncing, onSync, onDelete, onChanged }) => {
    const { t } = useTranslation();
    const [asking, setAsking] = useState<string | null>(null);

    const readFrom = async (connection: SafeConnection, day: string): Promise<void> => {
        setAsking(null);
        await connectionService.updateConnection(connection.id, { mode: 'history', historyStartDate: day });
        await onSync(connection, { deepHistory: true });
    };

    return (
        <div className="bg-card rounded-2xl p-6 border border-border">
            <div className="flex items-start gap-3">
                <Wallet size={20} className="text-brand shrink-0 mt-1" aria-hidden="true" />
                <div className="min-w-0">
                    <h3 className="text-lg font-semibold text-primary">{t('settings:connections.form.title')}</h3>
                    <p className="text-sm text-secondary mt-1">{t('settings:connections.form.description')}</p>
                </div>
            </div>
            <WalletForm accountChoices={accountChoices} onAdded={onChanged} />

            <h4 className="text-sm font-semibold text-primary mt-6 mb-2">{t('settings:connections.wallets.title')}</h4>
            {connections.length === 0 ? (
                <p className="text-sm text-tertiary">{t('settings:connections.wallets.empty')}</p>
            ) : (
                <ul className="space-y-3">
                    {connections.map(connection => {
                        const addresses = connection.publicParams.addresses ?? [];
                        const accountIds = [...new Set(Object.values(connection.accountMap))];
                        return (
                            <li key={connection.id} className="border border-border rounded-lg p-4">
                                <div className="flex items-center gap-3">
                                    {connection.sourceId === 'wallet_btc'
                                        ? <Bitcoin size={20} className="text-brand shrink-0" aria-hidden="true" />
                                        : <Wallet size={20} className="text-brand shrink-0" aria-hidden="true" />}
                                    <div className="min-w-0 flex-1">
                                        <p className="font-medium text-primary truncate">{connection.label}</p>
                                        <p className="text-xs text-tertiary">
                                            {t(`settings:connections.sources.${connection.sourceId}`)}
                                            {' · '}
                                            {t('settings:connections.recordedIn', {
                                                account: accountIds.map(describeAccount).join(', ') || t('settings:connections.accountMissing'),
                                            })}
                                        </p>
                                        {addresses.length > 0 && (
                                            <p className="text-xs text-tertiary font-mono truncate mt-0.5" title={addresses.join('\n')}>{addresses.join(', ')}</p>
                                        )}
                                        {accountIds.map(accountId => <HistoryCoverage key={accountId} accountId={accountId} syncedAt={connection.lastSyncAt} wallet={connection} />)}
                                        {isStillReading(connection.cursor) && (
                                            <p className="flex items-start gap-1 text-xs text-secondary">
                                                <Hourglass size={14} className="shrink-0 mt-px" aria-hidden="true" />
                                                <span>{t('settings:connections.wallets.stillReading')}</span>
                                            </p>
                                        )}
                                    </div>
                                    <StatusBadge status={connection.lastStatus} />
                                </div>
                                <div className="mt-3">
                                    <SyncControls connection={connection} syncing={syncing === connection.id} disabled={syncing !== null}
                                        onSync={() => void onSync(connection)} onDelete={options => onDelete(connection.id, options)}>
                                        {asking !== connection.id && (
                                            <Button size="sm" variant={connection.mode === 'history' ? 'ghost' : 'secondary'} disabled={syncing !== null} onClick={() => setAsking(connection.id)}>
                                                <History size={14} className="mr-1.5" aria-hidden="true" />
                                                {t(`settings:connections.wallets.${connection.mode === 'history' ? 'readAgain' : 'readOperations'}`)}
                                            </Button>
                                        )}
                                    </SyncControls>
                                </div>
                                {asking === connection.id && (
                                    <HistoryForm connection={connection} onRead={day => void readFrom(connection, day)} onCancel={() => setAsking(null)} />
                                )}
                                <SyncResult report={reports[connection.id]} wallet={connection} />
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

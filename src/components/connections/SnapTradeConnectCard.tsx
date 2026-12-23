import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Briefcase, CheckCircle2, ExternalLink, Settings2 } from 'lucide-react';
import Button from '../Button';
import { useAuth } from '../../context/AuthContext';
import { accountService, instituteService } from '../../services/instituteService';
import { connectionService, ConnectorError, sourceRegistry, syncEngine } from '../../services/connectors';
import { LinkedAccounts, StatusBadge, SyncControls, SyncResult, type RemoveOptions } from './ConnectionRow';
import { AccountMappingEditor, NEW_ACCOUNT, SKIP, type AccountMapping } from './AccountMappingEditor';
import type { AccountChoice } from './accountChoices';
import { INSTITUTION_COUNTRIES } from '../../constants/institutionCountries';
import type { Institute } from '../../types';
import type { ConnectionCursor, ExternalAccount, SafeConnection, SyncReport } from '../../types/connections';

const SNAPTRADE_PERSONAL_URL = 'https://snaptrade.com/personal-investing';
const inputClass = 'w-full bg-subtle border border-subtle text-primary text-sm rounded-lg focus:ring-primary focus:border-primary p-2.5';

type Mapping = AccountMapping;

interface Props {
    /** The SnapTrade connection, once linked (one SnapTrade account covers every broker). */
    connection: SafeConnection | null;
    accountChoices: AccountChoice[];
    describeAccount: (accountId: string) => string;
    report?: SyncReport;
    syncing: boolean;
    busy: boolean;
    onSync: (connection: SafeConnection) => Promise<void>;
    onDelete: (connectionId: string, options: RemoveOptions) => Promise<void>;
    /** A connection was created or its accounts changed: reload, then sync it. */
    onChanged: (connectionId: string) => Promise<void>;
}

const errorKey = (caught: unknown): string =>
    `settings:connections.errors.${caught instanceof ConnectorError ? caught.code : 'unknown'}`;

/** The institution a new account goes under: its broker, or the account's own name when SnapTrade does not say. */
const institutionNameOf = (account: ExternalAccount): string => account.institutionName?.trim() || account.name;
const nameKey = (name: string): string => name.trim().toLowerCase();
const findInstitution = (institutes: readonly Institute[], name: string): Institute | undefined =>
    institutes.find(institute => institute.type !== 'wallet' && nameKey(institute.name) === nameKey(name));

/** Settings → Connections: link SnapTrade Personal once, then see and manage the synced broker accounts (TGLA-221, TGLA-235). */
export const SnapTradeConnectCard: React.FC<Props> = ({
    connection, accountChoices, describeAccount, report, syncing, busy, onSync, onDelete, onChanged,
}) => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const [clientId, setClientId] = useState('');
    const [consumerKey, setConsumerKey] = useState('');
    const [external, setExternal] = useState<ExternalAccount[] | null>(null);
    const [mappings, setMappings] = useState<Record<string, Mapping>>({});
    const [institutes, setInstitutes] = useState<Institute[]>([]);
    /** Country chosen for each institution that has none, by name */
    const [countries, setCountries] = useState<Record<string, string>>({});
    const [working, setWorking] = useState(false);
    const [error, setError] = useState('');

    const credentials = (): Record<string, string> => ({ clientId: clientId.trim(), consumerKey: consumerKey.trim() });

    /** Shows the mapping step for the accounts the provider lists, keeping the current choices of a linked connection. */
    const openMapping = async (list: ExternalAccount[]): Promise<void> => {
        setInstitutes(await instituteService.getInstitutes());
        setCountries({});
        setExternal(list);
        setMappings(Object.fromEntries(list.map(account => {
            const current = connection?.accountMap[account.externalId];
            return [account.externalId, { target: current ?? (connection ? SKIP : NEW_ACCOUNT), startDate: '' }];
        })));
        if (list.length === 0) setError(t('settings:connections.snaptrade.errors.noAccounts'));
    };

    const testKeys = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        setError('');
        if (!clientId.trim() || !consumerKey.trim()) return setError(t('settings:connections.snaptrade.errors.keys'));
        const adapter = sourceRegistry.get('snaptrade');
        if (!adapter) return setError(t('settings:connections.form.errors.generic'));
        setWorking(true);
        try {
            await openMapping(await adapter.listExternalAccounts({ connectionId: 'test', credentials: credentials(), publicParams: {} }));
        } catch (caught) {
            setError(t(errorKey(caught)));
        } finally {
            setWorking(false);
        }
    };

    const manage = async (): Promise<void> => {
        if (!connection) return;
        setError('');
        setWorking(true);
        try {
            await openMapping(await syncEngine.listExternalAccounts(connection.id));
        } catch (caught) {
            setError(t(errorKey(caught)));
        } finally {
            setWorking(false);
        }
    };

    const setMapping = (externalId: string, patch: Partial<Mapping>): void => {
        setMappings(previous => {
            const next = { ...previous[externalId], ...patch };
            // Mapping onto an account that already has rows: start after them, so nothing is imported twice
            if (patch.target !== undefined) {
                next.startDate = patch.target === NEW_ACCOUNT || patch.target === SKIP ? '' : connectionService.suggestStartDate(patch.target);
            }
            return { ...previous, [externalId]: next };
        });
    };

    const placeUnderInstitution = async (account: ExternalAccount): Promise<string> => {
        const name = institutionNameOf(account);
        const country = countries[nameKey(name)] || undefined;
        const known = findInstitution(await instituteService.getInstitutes(), name);
        if (!known) return (await instituteService.createInstitute({ name, type: account.institutionType ?? 'broker', country })).id;
        if (!known.country && country) await instituteService.updateInstitute(known.id, { country });
        return known.id;
    };

    /** An account that was already there keeps what it says; the broker only fills the blanks. */
    const completeAccount = async (id: string, { openedAt, numberEnding, wrapperType }: ExternalAccount): Promise<void> => {
        const current = await accountService.getAccountById(id);
        const missing = {
            ...(openedAt && !current?.openedAt ? { openedAt } : {}),
            ...(numberEnding && !current?.numberEnding ? { numberEnding } : {}),
            ...(wrapperType && !current?.wrapperType ? { wrapperType } : {}),
        };
        if (current && Object.keys(missing).length > 0) await accountService.updateAccount(id, missing);
    };

    const save = async (): Promise<void> => {
        if (!external) return;
        setError('');
        const chosen = external.filter(account => mappings[account.externalId]?.target !== SKIP);
        if (chosen.length === 0) return setError(t('settings:connections.snaptrade.errors.noneChosen'));
        setWorking(true);
        try {
            const accountMap: Record<string, string> = {};
            const cursor: Record<string, ConnectionCursor> = {};
            for (const account of chosen) {
                const mapping = mappings[account.externalId];
                let target = mapping.target;
                if (target === NEW_ACCOUNT) {
                    target = (await accountService.createAccount({
                        instituteId: await placeUnderInstitution(account),
                        name: account.name,
                        type: account.accountType ?? 'investment',
                        defaultCurrency: account.currency || user?.preferences?.currency || 'EUR',
                        wrapperType: account.wrapperType,
                        openedAt: account.openedAt,
                        numberEnding: account.numberEnding,
                    })).id;
                } else await completeAccount(target, account);
                accountMap[account.externalId] = target;
                // A newly linked account starts at its chosen date; one already synced keeps its own cursor
                const isNew = connection?.accountMap[account.externalId] !== target;
                if (mapping.startDate && isNew) cursor[account.externalId] = { lastActivityDate: `${mapping.startDate}T00:00:00.000Z` };
            }
            const accountNames = Object.fromEntries(chosen.map(account => [account.externalId, account.name]));
            const saved = connection
                ? await connectionService.updateConnection(connection.id, { accountMap, cursor, publicParams: { ...connection.publicParams, accountNames } })
                : await connectionService.createConnection({
                    sourceId: 'snaptrade',
                    label: t('settings:connections.sources.snaptrade'),
                    credentials: credentials(),
                    publicParams: { accountNames },
                    accountMap,
                    mode: 'history',
                    cursor,
                });
            setClientId('');
            setConsumerKey('');
            setExternal(null);
            await onChanged(saved.id);
        } catch {
            setError(t('settings:connections.form.errors.generic'));
        } finally {
            setWorking(false);
        }
    };

    const withoutCountry = [...new Map((external ?? [])
        .filter(account => mappings[account.externalId]?.target === NEW_ACCOUNT)
        .map(account => [nameKey(institutionNameOf(account)), institutionNameOf(account)]))]
        .filter(([, name]) => !findInstitution(institutes, name)?.country);

    const mappingStep = external !== null && (
        <div className="space-y-4 mt-4">
            <p className="text-sm text-primary">{t('settings:connections.snaptrade.found', { count: external.length })}</p>
            <AccountMappingEditor idPrefix="snaptrade" accounts={external.map(account => ({
                externalId: account.externalId,
                name: account.name,
                detail: account.wrapperType && t(`settings:connections.banks.wrappers.${account.wrapperType}`),
            }))}
                mappings={mappings} accountChoices={accountChoices} showStartDate onChange={setMapping} />
            <p className="text-xs text-tertiary">{t('settings:connections.snaptrade.startHelp')}</p>
            {withoutCountry.length > 0 && (
                <div className="space-y-2">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {withoutCountry.map(([key, name], index) => (
                            <div key={key}>
                                <label htmlFor={`snaptrade-country-${index}`} className="block text-xs font-medium text-secondary mb-1">
                                    {t('settings:accounts.country', { name })}
                                </label>
                                <select id={`snaptrade-country-${index}`} value={countries[key] ?? ''} className={inputClass}
                                    onChange={event => setCountries(previous => ({ ...previous, [key]: event.target.value }))}>
                                    <option value="">{t('settings:accounts.countryMissing')}</option>
                                    {INSTITUTION_COUNTRIES.map(code => (
                                        <option key={code} value={code}>{t(`transactions:importWizard.context.countries.${code}`)}</option>
                                    ))}
                                </select>
                            </div>
                        ))}
                    </div>
                    <p className="text-xs text-tertiary">{t('settings:connections.snaptrade.countryHelp')}</p>
                </div>
            )}
            {error && <p role="alert" className="text-xs text-negative">{error}</p>}
            <div className="flex flex-wrap gap-2">
                <Button isLoading={working} disabled={working || external.length === 0} onClick={() => void save()}>
                    {t(connection ? 'settings:connections.snaptrade.saveMapping' : 'settings:connections.snaptrade.save')}
                </Button>
                <Button variant="ghost" disabled={working} onClick={() => { setExternal(null); setError(''); }}>
                    {t(connection ? 'common:buttons.cancel' : 'common:buttons.back')}
                </Button>
            </div>
        </div>
    );

    const header = (
        <div className="flex items-start gap-3">
            <Briefcase size={20} className="text-brand shrink-0 mt-1" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <h3 className="text-lg font-semibold text-primary">{t('settings:connections.snaptrade.title')}</h3>
                <p className="text-sm text-secondary mt-1">
                    {t(connection ? 'settings:connections.snaptrade.connectedHint' : 'settings:connections.snaptrade.description')}
                </p>
            </div>
            {connection && <StatusBadge status={connection.lastStatus} />}
        </div>
    );

    if (connection) {
        const names = connection.publicParams.accountNames ?? {};
        const linked = Object.entries(connection.accountMap);
        return (
            <div className="bg-card rounded-2xl p-6 border border-border">
                {header}
                <p className="flex items-center gap-1.5 text-xs text-secondary mt-3">
                    <CheckCircle2 size={14} className="text-positive" aria-hidden="true" />
                    {t('settings:connections.snaptrade.connectedKeys', { clientId: connection.credentialPreviews.clientId ?? '—' })}
                </p>
                {external === null && (
                    <>
                        <h4 className="text-sm font-semibold text-primary mt-5 mb-2">{t('settings:connections.snaptrade.accountsTitle')}</h4>
                        {linked.length === 0 ? (
                            <p className="text-sm text-tertiary">{t('settings:connections.snaptrade.noLinkedAccounts')}</p>
                        ) : (
                            <LinkedAccounts accountMap={connection.accountMap} names={names} describeAccount={describeAccount} syncedAt={connection.lastSyncAt} />
                        )}
                        {error && <p role="alert" className="text-xs text-negative mt-3">{error}</p>}
                        <div className="mt-4">
                            <SyncControls connection={connection} syncing={syncing} disabled={busy || working}
                                onSync={() => void onSync(connection)} onDelete={options => onDelete(connection.id, options)}>
                                {!connection.publicParams.demo && (
                                    <Button size="sm" variant="ghost" isLoading={working} disabled={busy || working} onClick={() => void manage()}>
                                        <Settings2 size={14} className="mr-1.5" aria-hidden="true" />
                                        {t('settings:connections.snaptrade.manage')}
                                    </Button>
                                )}
                            </SyncControls>
                        </div>
                        <SyncResult report={report} />
                    </>
                )}
                {mappingStep}
            </div>
        );
    }

    return (
        <div className="bg-card rounded-2xl p-6 border border-border">
            {header}
            <ol className="list-decimal list-inside text-sm text-secondary space-y-1 mt-4 mb-4">
                <li>
                    {t('settings:connections.snaptrade.steps.account')}{' '}
                    <a href={SNAPTRADE_PERSONAL_URL} target="_blank" rel="noopener noreferrer" className="text-brand inline-flex items-center gap-1">
                        snaptrade.com <ExternalLink size={14} aria-hidden="true" />
                    </a>
                </li>
                <li>{t('settings:connections.snaptrade.steps.link')}</li>
                <li>{t('settings:connections.snaptrade.steps.keys')}</li>
            </ol>

            {external === null ? (
                <form onSubmit={event => void testKeys(event)} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="snaptrade-client-id" className="block text-xs font-medium text-secondary mb-1.5">
                                {t('settings:connections.fields.clientId')}
                            </label>
                            <input id="snaptrade-client-id" type="text" autoComplete="off" spellCheck={false} value={clientId}
                                onChange={event => setClientId(event.target.value)} className={`${inputClass} font-mono`} />
                        </div>
                        <div>
                            <label htmlFor="snaptrade-consumer-key" className="block text-xs font-medium text-secondary mb-1.5">
                                {t('settings:connections.fields.consumerKey')}
                            </label>
                            <input id="snaptrade-consumer-key" type="password" autoComplete="off" spellCheck={false} value={consumerKey}
                                onChange={event => setConsumerKey(event.target.value)} className={`${inputClass} font-mono`} />
                        </div>
                    </div>
                    <p className="text-xs text-tertiary">{t('settings:connections.snaptrade.keyNote')}</p>
                    {error && <p role="alert" className="text-xs text-negative">{error}</p>}
                    <Button type="submit" isLoading={working} disabled={working}>{t('settings:connections.snaptrade.test')}</Button>
                </form>
            ) : mappingStep}
        </div>
    );
};

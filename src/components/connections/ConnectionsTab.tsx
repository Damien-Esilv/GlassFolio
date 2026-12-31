import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, ShieldCheck } from 'lucide-react';
import { useData } from '../../context/DataContext';
import { accountService, instituteService } from '../../services/instituteService';
import { changedJournal, connectionService, syncEngine, walletChainOf, type SyncOptions } from '../../services/connectors';
import { notifySyncOutcome } from '../../services/connectors/syncNotifications';
import { SnapTradeConnectCard } from './SnapTradeConnectCard';
import { BankConnectCard } from './BankConnectCard';
import { WalletConnectCard } from './WalletConnectCard';
import type { RemoveOptions } from './ConnectionRow';
import { accountLabel } from '../../utils/accountLabel';
import { toAccountChoices } from './accountChoices';
import type { Account, Institute } from '../../types';
import type { SafeConnection, SyncReport } from '../../types/connections';

const cardStyle = 'bg-card rounded-2xl p-6 border border-border';

/** Settings → Connections (TGLA-221, TGLA-235, TGLA-237): SnapTrade for brokers, French banks through Woob, watch-only wallets. */
export const ConnectionsTab: React.FC = () => {
    const { t } = useTranslation();
    const { refreshData, revision } = useData();
    const [connections, setConnections] = useState<SafeConnection[]>([]);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [institutes, setInstitutes] = useState<Institute[]>([]);
    const [reports, setReports] = useState<Record<string, SyncReport>>({});
    const [syncing, setSyncing] = useState<string | null>(null);

    const load = useCallback(async () => {
        const [list, allAccounts, allInstitutes] = await Promise.all([
            connectionService.listConnections(), accountService.getAccounts(), instituteService.getInstitutes(),
        ]);
        setConnections(list);
        setAccounts(allAccounts);
        setInstitutes(allInstitutes);
    }, []);

    useEffect(() => {
        void load();
    }, [load, revision]);

    const instituteById = useMemo(() => new Map(institutes.map(institute => [institute.id, institute])), [institutes]);
    const accountById = useMemo(() => new Map(accounts.map(account => [account.id, account])), [accounts]);
    const allChoices = useMemo(() => toAccountChoices(accounts, instituteById), [accounts, instituteById]);
    const cryptoChoices = useMemo(
        () => toAccountChoices(accounts.filter(account => account.type.startsWith('crypto')), instituteById),
        [accounts, instituteById]
    );
    const describeAccount = useCallback((accountId: string): string => {
        const account = accountById.get(accountId);
        return account ? accountLabel(account, instituteById) : t('settings:connections.accountMissing');
    }, [accountById, instituteById, t]);

    const snaptrade = connections.find(connection => connection.sourceId === 'snaptrade') ?? null;
    const banks = connections.filter(connection => connection.sourceId === 'woob');
    const wallets = connections.filter(connection => walletChainOf(connection.sourceId));

    const runSync = async (connection: SafeConnection, options: SyncOptions = {}): Promise<void> => {
        setSyncing(connection.id);
        try {
            const report = await syncEngine.runSync(connection.id, options);
            notifySyncOutcome(connection, report);
            setReports(previous => ({ ...previous, [connection.id]: report }));
            if (changedJournal(report)) await refreshData();
            await load();
        } finally {
            setSyncing(null);
        }
    };

    /**
     * A source just added or changed: show it, then sync it at once. A bank just connected or reconnected also reads
     * the deep history of its checking and savings accounts: its session is fresh (TGLA-254).
     */
    const syncChanged = async (connectionId: string): Promise<void> => {
        await load();
        const changed = await connectionService.getConnection(connectionId);
        if (changed) await runSync(changed, { deepHistory: true });
    };

    /** Removes a source with everything it imported (its operations, and its accounts left empty), or only the source. */
    const remove = async (id: string, options: RemoveOptions = {}): Promise<void> => {
        await syncEngine.removeConnection(id, options);
        await load();
        await refreshData();
    };

    return (
        <div className="space-y-6">
            <div className={cardStyle}>
                <div className="flex items-start gap-3 mb-5">
                    <Link2 size={20} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                        <h2 className="text-xl font-semibold text-primary">{t('settings:connections.title')}</h2>
                        <p className="text-sm text-secondary mt-1">{t('settings:connections.subtitle')}</p>
                    </div>
                </div>
                <div className="flex items-start gap-2 text-xs text-secondary bg-subtle border border-subtle rounded-lg p-3">
                    <ShieldCheck size={16} className="text-positive shrink-0" aria-hidden="true" />
                    <span>{t('settings:connections.privacyNote')}</span>
                </div>
            </div>

            <SnapTradeConnectCard
                connection={snaptrade}
                accountChoices={allChoices}
                describeAccount={describeAccount}
                report={snaptrade ? reports[snaptrade.id] : undefined}
                syncing={snaptrade !== null && syncing === snaptrade.id}
                busy={syncing !== null}
                onSync={runSync}
                onDelete={remove}
                onChanged={syncChanged}
            />

            <BankConnectCard
                connections={banks}
                accountChoices={allChoices}
                describeAccount={describeAccount}
                reports={reports}
                syncing={syncing}
                onSync={runSync}
                onDelete={remove}
                onChanged={syncChanged}
            />

            <WalletConnectCard
                connections={wallets}
                accountChoices={cryptoChoices}
                describeAccount={describeAccount}
                reports={reports}
                syncing={syncing}
                onSync={runSync}
                onDelete={remove}
                onChanged={syncChanged}
            />
        </div>
    );
};

export default ConnectionsTab;

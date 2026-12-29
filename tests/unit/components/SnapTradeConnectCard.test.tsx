/**
 * SnapTrade card (TGLA-235): once linked, the same card shows the connection and its broker accounts,
 * with "Manage accounts" to choose again where each one goes. One SnapTrade account covers every broker.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../../../src/i18n';

vi.mock('../../../src/services/db', async importOriginal => ({ ...await importOriginal<typeof import('../../../src/services/db')>(), delay: () => Promise.resolve() }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

import { SnapTradeConnectCard } from '../../../src/components/connections/SnapTradeConnectCard';
import { connectionService, sourceRegistry, syncEngine } from '../../../src/services/connectors';
import { LocalAuthProvider } from '../../../src/services/security/authService';
import { db } from '../../../src/services/db';
import { vaultService } from '../../../src/services/security/vaultService';
import type { ExternalAccount, SafeConnection } from '../../../src/types/connections';

const connection: SafeConnection = {
    id: 'conn-1', ownerId: 'u', sourceId: 'snaptrade', label: 'SnapTrade Personal',
    accountMap: { 'ibkr-pea': 'acc-pea' },
    credentialPreviews: { clientId: '••••••••1234', consumerKey: '••••••••abcd' },
    publicParams: { accountNames: { 'ibkr-pea': 'IBKR PEA ****1234' } },
    mode: 'history', syncIntervalHours: 24, cursor: {}, lastStatus: 'ok',
    lastSyncAt: '2026-11-23T08:00:00.000Z', createdAt: '2026-11-23T07:00:00.000Z', updatedAt: '2026-11-23T07:00:00.000Z',
};

const props = {
    accountChoices: [{ id: 'acc-pea', label: 'Interactive Brokers · PEA' }, { id: 'acc-crypto', label: 'Bitget · Crypto' }],
    describeAccount: (id: string) => (id === 'acc-pea' ? 'Interactive Brokers · PEA' : id),
    syncing: false,
    busy: false,
    onSync: vi.fn(async () => undefined),
    onDelete: vi.fn(async () => undefined),
    onChanged: vi.fn(async () => undefined),
};

afterEach(() => vi.restoreAllMocks());

describe('<SnapTradeConnectCard />', () => {
    it('asks for the keys while nothing is linked', () => {
        render(<SnapTradeConnectCard {...props} connection={null} />);
        expect(screen.getByLabelText('Client ID')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Test and list my accounts' })).toBeTruthy();
    });

    it('once linked, shows the connection and where each broker account is recorded, never the keys form', () => {
        render(<SnapTradeConnectCard {...props} connection={connection} />);
        expect(screen.queryByLabelText('Client ID')).toBeNull();
        expect(screen.getByText('Keys saved in your vault · Client ID ••••••••1234')).toBeTruthy();
        expect(screen.getByText('IBKR PEA ****1234')).toBeTruthy();
        expect(screen.getByText('Recorded in Interactive Brokers · PEA')).toBeTruthy();
        expect(screen.getByText('Up to date')).toBeTruthy();
    });

    it('"Manage accounts" lists the broker accounts again, keeping the current choices', async () => {
        vi.spyOn(syncEngine, 'listExternalAccounts').mockResolvedValue([
            { externalId: 'ibkr-pea', name: 'IBKR PEA ****1234' },
            { externalId: 'binance-1', name: 'Binance' },
        ]);
        render(<SnapTradeConnectCard {...props} connection={connection} />);
        fireEvent.click(screen.getByRole('button', { name: 'Manage accounts' }));

        const current = await screen.findByLabelText('Record in', { selector: '#snaptrade-target-ibkr-pea' }) as HTMLSelectElement;
        expect(current.value).toBe('acc-pea');
        // A broker account linked later is not synced until it is given an account
        expect((screen.getByLabelText('Record in', { selector: '#snaptrade-target-binance-1' }) as HTMLSelectElement).value).toBe('__skip__');
        expect(syncEngine.listExternalAccounts).toHaveBeenCalledWith('conn-1');
    });

    describe('new accounts', () => {
        beforeEach(async () => {
            localStorage.clear();
            await vaultService.resetVault();
            await new LocalAuthProvider().signUp('snaptrade-card@example.test', 'Snap-Trade-Key-2026!#xx', 'Snap');
        });

        const link = async (institutes: unknown[], accounts: ExternalAccount[]) => {
            db.saveInstitutes(institutes as never);
            db.saveAccounts([]);
            vi.spyOn(sourceRegistry.get('snaptrade')!, 'listExternalAccounts').mockResolvedValue(accounts);
            const created = vi.spyOn(connectionService, 'createConnection').mockResolvedValue(connection);
            render(<SnapTradeConnectCard {...props} connection={null} />);
            fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'ID' } });
            fireEvent.change(screen.getByLabelText('Consumer key'), { target: { value: 'KEY' } });
            fireEvent.click(screen.getByRole('button', { name: 'Test and list my accounts' }));
            await screen.findByRole('button', { name: 'Connect and sync' });
            return created;
        };
        const save = async (created: ReturnType<typeof vi.spyOn>) => {
            fireEvent.click(screen.getByRole('button', { name: 'Connect and sync' }));
            await waitFor(() => expect(created).toHaveBeenCalled(), { timeout: 5000 });
            return db.getInstitutes().map(({ name, type, country }) => ({ name, type, country }));
        };

        it('go under their broker, whose country is asked once', async () => {
            const created = await link([], [
                { externalId: 'pea', name: 'PEA', institutionName: 'Interactive Brokers' },
                { externalId: 'cto', name: 'CTO', institutionName: 'Interactive Brokers' },
            ]);
            fireEvent.change(screen.getByLabelText('Country of Interactive Brokers'), { target: { value: 'IE' } });
            expect(await save(created)).toEqual([{ name: 'Interactive Brokers', type: 'broker', country: 'IE' }]);
            const [broker] = db.getInstitutes();
            expect(db.getAccounts().map(account => [account.name, account.instituteId])).toEqual([['PEA', broker.id], ['CTO', broker.id]]);
        });

        it('use the institution that is already there, without asking for what it says', async () => {
            const created = await link(
                [{ id: 'known', ownerId: 'u', name: 'Interactive Brokers', type: 'broker', country: 'IE' }],
                [{ externalId: 'pea', name: 'PEA', institutionName: 'interactive brokers' }],
            );
            expect(screen.queryByLabelText(/^Country of/)).toBeNull();
            expect(await save(created)).toEqual([{ name: 'Interactive Brokers', type: 'broker', country: 'IE' }]);
            expect(db.getAccounts()[0].instituteId).toBe('known');
        });

        it('of a crypto exchange are crypto accounts, declared apart from bank accounts', async () => {
            const created = await link([], [{ externalId: 'k', name: 'Kraken', institutionName: 'Kraken', institutionType: 'exchange', accountType: 'crypto_spot', openedAt: '2021-03-04' }]);
            expect(await save(created)).toEqual([{ name: 'Kraken', type: 'exchange', country: undefined }]);
            expect(db.getAccounts()[0]).toMatchObject({ type: 'crypto_spot', openedAt: '2021-03-04' });
        });

        it('keep the tax wrapper the broker names, shown before they are created (TGLA-360)', async () => {
            const created = await link([], [
                { externalId: 'isa', name: 'Trading 212 ****9876', institutionName: 'Trading 212', wrapperType: 'ISA' },
                { externalId: 'invest', name: 'Trading 212 ****1111', institutionName: 'Trading 212' },
            ]);
            expect(screen.getByText('Stocks and shares ISA')).toBeTruthy();
            await save(created);
            expect(db.getAccounts().map(account => account.wrapperType)).toEqual(['ISA', undefined]);
        });

        it('recorded in an account that is already there only fill its blanks', async () => {
            const created = await link([], [{ externalId: 'pea', name: 'PEA', openedAt: '2019-05-02', numberEnding: '1234', wrapperType: 'PEA' }]);
            db.saveAccounts([{ id: 'acc-pea', name: 'Mine', openedAt: '2018-01-15' }] as never);
            fireEvent.change(screen.getByLabelText('Record in'), { target: { value: 'acc-pea' } });
            expect(screen.queryByLabelText(/^Country of/)).toBeNull();
            expect(await save(created)).toEqual([]);
            expect(db.getAccounts()).toEqual([expect.objectContaining({ name: 'Mine', openedAt: '2018-01-15', numberEnding: '1234', wrapperType: 'PEA' })]);
        });

        it('leave the country to be set later when nobody says it', async () => {
            const created = await link([], [{ externalId: 'x', name: 'My broker' }]);
            expect((screen.getByLabelText('Country of My broker') as HTMLSelectElement).value).toBe('');
            expect(await save(created)).toEqual([{ name: 'My broker', type: 'broker', country: undefined }]);
        });
    });
});

/**
 * Wallets card of the connections (TGLA-221, TGLA-359): a wallet is added with its operations, from the first one or from a
 * day; one followed so far by its balance reads them later, and a long history says it is still being read.
 */
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../../../src/i18n';

const services = vi.hoisted(() => ({ addWallet: vi.fn(), suggestWalletStart: vi.fn(), proposedWalletStart: vi.fn(), updateConnection: vi.fn() }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { currency: 'GBP' } } }) }));
vi.mock('../../../src/services/connectors', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../src/services/connectors')>();
    const { addWallet, suggestWalletStart, proposedWalletStart, updateConnection } = services;
    return { ...actual, addWallet, suggestWalletStart, proposedWalletStart, connectionService: { ...actual.connectionService, updateConnection } };
});

import { WalletConnectCard } from '../../../src/components/connections/WalletConnectCard';
import { db } from '../../../src/services/db';
import { holdingStatements } from '../../../src/services/connectors/holdingStatements';
import type { SafeConnection, SyncReport } from '../../../src/types/connections';

const ADDRESS = `0x${'1'.repeat(40)}`;
const wallet = (fields: Partial<SafeConnection> = {}): SafeConnection => ({
    id: 'conn-1', ownerId: 'u', sourceId: 'wallet_evm', label: 'MetaMask', accountMap: { wallet: 'acc' }, credentialPreviews: {},
    publicParams: { addresses: [ADDRESS] }, mode: 'history', syncIntervalHours: 24, cursor: {}, lastStatus: 'ok',
    lastSyncAt: '2026-11-23T08:00:00.000Z', createdAt: '2026-11-23T07:00:00.000Z', updatedAt: '2026-11-23T07:00:00.000Z', ...fields,
});
const report = (warnings: string[], drift: SyncReport['accounts'][number]['drift'] = []): SyncReport => ({
    connectionId: 'conn-1', status: 'ok', startedAt: '', finishedAt: '',
    accounts: [{ externalAccountId: 'wallet', accountId: 'acc', imported: 60, skippedDuplicates: 0, drift, historyWarnings: warnings }],
});
const reading = { wallet: { chains: { solana: { signatures: {}, pending: true } } } };

const handlers = { onSync: vi.fn(async () => undefined), onDelete: vi.fn(async () => undefined), onChanged: vi.fn(async () => undefined) };
const show = (connections: SafeConnection[] = [], reports: Record<string, SyncReport> = {}) => render(
    <MemoryRouter>
        <WalletConnectCard connections={connections} accountChoices={[{ id: 'acc', label: 'Bitget · Crypto' }]} describeAccount={() => 'Bitget · Crypto'}
            reports={reports} syncing={null} {...handlers} />
    </MemoryRouter>,
);
const type = (label: string | RegExp, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };

beforeEach(() => {
    vi.clearAllMocks();
    services.addWallet.mockResolvedValue({ success: true, connection: wallet() });
    services.suggestWalletStart.mockImplementation((_chain: string, accountId: string) => (accountId === 'acc' ? '2025-05-01' : ''));
    services.proposedWalletStart.mockReturnValue('2025-05-01');
});

describe('<WalletConnectCard />', () => {
    it('adds a wallet with its operations, from the day after those the account has', async () => {
        show();
        type('Network', 'evm');
        type('Name', 'MetaMask');
        type('Public addresses', ADDRESS);
        expect((screen.getByLabelText('Starting from (optional)') as HTMLInputElement).value).toBe('');
        type('Record in', 'acc');
        expect((screen.getByLabelText('Starting from (optional)') as HTMLInputElement).value).toBe('2025-05-01');
        fireEvent.click(screen.getByRole('button', { name: 'Add and sync' }));
        await waitFor(() => expect(handlers.onChanged).toHaveBeenCalledWith('conn-1'));
        expect(services.addWallet).toHaveBeenCalledWith({
            chain: 'evm', label: 'MetaMask', addresses: ADDRESS, accountId: 'acc', currency: 'GBP', history: true, startDate: '2025-05-01',
        });
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('Starting from (optional)') as HTMLInputElement).value).toBe('');
    });

    it('can follow the balance of a wallet only', async () => {
        show();
        type('Name', 'Ledger');
        type('Public addresses', 'bc1q');
        fireEvent.click(screen.getByRole('checkbox', { name: /Read its operations too/ }));
        expect(screen.queryByLabelText('Starting from (optional)')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Add and sync' }));
        await waitFor(() => expect(services.addWallet).toHaveBeenCalledWith(expect.objectContaining({ chain: 'bitcoin', history: false, accountId: undefined })));
    });

    it('offers THORChain, and says which services read the networks of the Ethereum family', () => {
        show();
        expect(screen.getByRole('option', { name: 'THORChain' })).toBeTruthy();
        expect(screen.queryByRole('link', { name: 'Open the vault' })).toBeNull();
        type('Network', 'evm');
        expect(screen.getByRole('link', { name: 'Open the vault' }).getAttribute('href')).toBe('/settings?tab=security');
    });

    it.each([
        ['addresses', {}, 'Enter at least one valid Bitcoin address or extended public key.'],
        ['already_followed', { wallet: 'Trezor' }, 'Your wallet “Trezor” already follows one of these addresses.'],
        ['too_many', {}, 'One wallet can follow 50 addresses at most: split them between several.'],
        ['start_date', {}, 'Choose a past day.'],
    ])('says why a wallet is refused: %s', async (error, fields, text) => {
        services.addWallet.mockResolvedValue({ success: false, error, ...fields });
        show();
        type('Name', 'Ledger');
        type('Public addresses', 'bc1q');
        fireEvent.click(screen.getByRole('button', { name: 'Add and sync' }));
        expect((await screen.findByRole('alert')).textContent).toBe(text);
        expect(handlers.onChanged).not.toHaveBeenCalled();
        expect((screen.getByLabelText('Public addresses') as HTMLTextAreaElement).value).toBe('bc1q');
    });

    it('reads the operations of a wallet followed so far by its balance, from the day chosen', async () => {
        const connection = wallet({ mode: 'holdings' });
        show([connection]);
        fireEvent.click(screen.getByRole('button', { name: 'Read its operations' }));
        const day = screen.getAllByLabelText('Starting from (optional)').pop() as HTMLInputElement;
        expect(day.value).toBe('2025-05-01');
        fireEvent.change(day, { target: { value: '' } });
        fireEvent.click(screen.getByRole('button', { name: 'Read' }));
        await waitFor(() => expect(handlers.onSync).toHaveBeenCalledWith(connection, { deepHistory: true }));
        expect(services.updateConnection).toHaveBeenCalledWith('conn-1', { mode: 'history', historyStartDate: '' });
        expect(screen.queryByRole('button', { name: 'Read' })).toBeNull();
    });

    it('refuses a day that has not begun', () => {
        show([wallet()]);
        fireEvent.click(screen.getByRole('button', { name: 'Read its operations again' }));
        fireEvent.change(screen.getAllByLabelText('Starting from (optional)').pop() as HTMLInputElement, { target: { value: '2999-01-01' } });
        fireEvent.click(screen.getByRole('button', { name: 'Read' }));
        expect(screen.getByRole('alert').textContent).toBe('Choose a past day.');
        expect(handlers.onSync).not.toHaveBeenCalled();
    });

    it('says once that a long history is read a part at a time', () => {
        show([wallet({ cursor: reading })], { 'conn-1': report(['history_truncated']) });
        expect(screen.getByText(/read a part at a time/)).toBeTruthy();
        expect(screen.queryByText(/too long to be read whole/)).toBeNull();
    });

    it('names the positions the operations do not explain once they are all read, not before', () => {
        holdingStatements.record('acc', {
            connectionId: 'conn-1', day: '2026-11-23', drift: [],
            holdings: [{ externalAccountId: 'wallet', symbol: 'SOL', name: 'Solana', instrumentType: 'CRYPTO', quantity: '2', currency: 'EUR' } as never],
        });
        const { unmount } = show([wallet({ cursor: reading })]);
        expect(screen.queryByText(/its operations do not explain/)).toBeNull();
        unmount();
        show([wallet()]);
        expect(screen.getByText(/1 position its operations do not explain \(SOL\)/)).toBeTruthy();
    });

    it('speaks of the networks of a wallet, not of a bank, and leaves its gaps to the line on its history', () => {
        show([wallet()], { 'conn-1': report(['history_failed', 'history_truncated'], [{ asset: 'ETH', providerQuantity: '2', journalQuantity: '1' }]) });
        expect(screen.getByText(/network did not answer/)).toBeTruthy();
        expect(screen.getByText(/too long to be read whole/)).toBeTruthy();
        expect(screen.queryByText(/bank/)).toBeNull();
        expect(screen.queryByText(/Check your imports/)).toBeNull();
    });

    it('does not lend a wallet the operations another one of the same account read', () => {
        db.saveImportBatches([{ id: 'batch-1', accountId: 'acc', status: 'completed', metadata: { connectionId: 'conn-1' } } as never]);
        db.saveUnifiedTransactions([{
            id: 'utx-1', batchId: 'batch-1', accountId: 'acc', type: 'DEPOSIT', assetSymbol: 'ETH', quantity: '2',
            transactionDate: '2025-01-10T08:00:00.000Z', metadata: { chain: 'ethereum', txHash: '0x01' },
        } as never]);
        show([wallet(), wallet({ id: 'conn-2', label: 'Rabby', lastSyncAt: undefined, lastStatus: 'never_synced' })]);

        expect(screen.getAllByText(/^1 operation, Jan 10, 2025/)).toHaveLength(1);
        expect(screen.getAllByText('No history recorded yet')).toHaveLength(1);
    });

    it('counts the operations written again or given a price as changes, not only the new ones', () => {
        const again = report([]);
        again.accounts[0] = { ...again.accounts[0], imported: 0, updated: 202, removed: 1 };
        show([wallet()], { 'conn-1': again });
        expect(screen.getByRole('status').textContent).toBe('203 changes recorded.');
    });
});

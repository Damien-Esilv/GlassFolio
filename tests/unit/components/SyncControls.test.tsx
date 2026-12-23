/**
 * Removing a source asks once more in place: keep what it recorded, or remove everything where the bin stood; the
 * other actions give way meanwhile.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../../../src/i18n';
import { SyncControls, SyncResult } from '../../../src/components/connections/ConnectionRow';
import type { SafeConnection, SyncAccountReport, SyncReport } from '../../../src/types/connections';

const connection = { id: 'conn-1', lastSyncAt: '2026-11-23T19:06:00.000Z', lastErrorCode: null } as unknown as SafeConnection;

describe('<SyncControls />', () => {
    it('turns the bin into the choice in place, then removes as chosen', async () => {
        const onDelete = vi.fn(async () => undefined);
        render(
            <SyncControls connection={connection} syncing={false} disabled={false} onSync={vi.fn()} onDelete={onDelete}>
                <button type="button">Reconnect</button>
            </SyncControls>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Remove this source' }));
        expect(screen.getByRole('alert').textContent).toContain('Keep what it recorded');
        expect(screen.queryByRole('button', { name: /Sync now/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
        // Removing everything is the last action, where the bin was
        const buttons = screen.getAllByRole('button');
        expect(buttons[buttons.length - 1].textContent).toBe('Remove everything');

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.getByRole('button', { name: /Sync now/ })).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: 'Remove this source' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove everything' }));
        await waitFor(() => expect(onDelete).toHaveBeenLastCalledWith({ keepHistory: false }));
    });

    it('every source offers to keep its history (TGLA-254, TGLA-368)', async () => {
        const onDelete = vi.fn(async () => undefined);
        render(<SyncControls connection={connection} syncing={false} disabled={false} onSync={vi.fn()} onDelete={onDelete} />);

        fireEvent.click(screen.getByRole('button', { name: 'Remove this source' }));
        fireEvent.click(screen.getByRole('button', { name: 'Remove, keep the history' }));
        await waitFor(() => expect(onDelete).toHaveBeenLastCalledWith({ keepHistory: true }));
    });
});

describe('<SyncResult /> of a bank', () => {
    const reportOf = (account: Partial<SyncAccountReport>): SyncReport => ({
        connectionId: 'conn-1', status: 'ok',
        accounts: [{ externalAccountId: 'pea-1', accountId: 'acc-pea', imported: 2, skippedDuplicates: 0, drift: [], ...account }],
    } as unknown as SyncReport);

    it('says what the bank corrected or cancelled in a securities account (TGLA-360)', () => {
        render(<SyncResult report={reportOf({ updated: 1, removed: 2 })} />);
        expect(screen.getByText('Bank operations: 1 updated, 2 cancelled by the bank, 0 coming.')).toBeTruthy();
    });

    it('says nothing of corrections when there is none, and why operations are missing', () => {
        render(<SyncResult report={reportOf({ updated: 0, removed: 0, historyWarnings: ['market_history_unavailable', 'trades_without_quantity'] })} />);
        expect(screen.queryByText(/Bank operations:/)).toBeNull();
        expect(screen.getByText(/does not give the operations of this securities account/)).toBeTruthy();
        expect(screen.getByText(/does not say how many shares/)).toBeTruthy();
    });
});

/**
 * The entry form on operations that move an asset instead of money (TGLA-359): coins received, sent or spent on a
 * network fee have a quantity, and a price only when somebody knows it.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../../src/i18n';

const service = vi.hoisted(() => ({ previewManualEntry: vi.fn(), recordManualEntry: vi.fn(), previewOperationUpdate: vi.fn(), updateOperation: vi.fn() }));
const refreshData = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/services/import/manualEntryService', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../../src/services/import/manualEntryService')>()),
  previewManualEntry: service.previewManualEntry,
  recordManualEntry: service.recordManualEntry,
}));
vi.mock('../../../../src/services/import/operationEditService', () => ({ previewOperationUpdate: service.previewOperationUpdate, updateOperation: service.updateOperation }));
vi.mock('../../../../src/services/assetSearchService', () => ({ searchLiveAssetsWithStatus: vi.fn().mockResolvedValue({ results: [], answered: true }) }));
vi.mock('../../../../src/context/DataContext', () => ({ useData: () => ({ positions: [], refreshData }) }));

import ManualEntryForm from '../../../../src/components/import/ManualEntryForm';
import type { ManualEntryInput } from '../../../../src/services/import/manualEntryService';

const checked = (total: number | null) => ({ success: true, duplicate: false, warnings: [], total, currency: 'EUR', newAsset: false });

const show = (props: { initial?: ManualEntryInput; editingId?: string; onSaved?: () => void } = {}) => render(
  <MemoryRouter><ManualEntryForm accountId="acc-1" accountName="Ledger" accountCurrency="EUR" {...props} /></MemoryRouter>
);
const type = (label: RegExp | string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };

describe('ManualEntryForm', () => {
  beforeEach(() => {
    Object.values(service).forEach(mock => mock.mockReset().mockResolvedValue(checked(null)));
    refreshData.mockReset().mockResolvedValue(undefined);
  });

  it('asks for an amount of money by default', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Deposit' }));

    expect(screen.getByLabelText('Amount')).toBeTruthy();
    expect(screen.queryByLabelText('Quantity')).toBeNull();
  });

  it('records coins received without a price', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Deposit' }));
    fireEvent.click(screen.getByRole('button', { name: 'An asset (coins, shares)' }));
    type(/^Symbol or ISIN/, 'eth');
    type('Quantity', '1,5');
    fireEvent.click(screen.getByRole('button', { name: 'Save the operation' }));

    await waitFor(() => expect(service.recordManualEntry).toHaveBeenCalled());
    const [entry] = service.recordManualEntry.mock.calls[0];
    expect(entry).toMatchObject({ kind: 'deposit', symbol: 'ETH', quantity: 1.5 });
    expect(entry.price).toBeUndefined();
    expect(entry.amount).toBeUndefined();
  });

  it('says that the value is unknown rather than zero', async () => {
    show({ initial: { accountId: 'acc-1', kind: 'deposit', date: '2026-03-02', symbol: 'ETH', quantity: 2 } });

    expect(await screen.findByText('Unknown')).toBeTruthy();
  });

  it('opens a stored deposit of coins on its quantity, and saves the price typed', async () => {
    show({ editingId: 'tx-1', initial: { accountId: 'acc-1', kind: 'deposit', date: '2026-03-02', symbol: 'ETH', name: 'Ethereum', quantity: 2 } });

    expect((screen.getByLabelText('Quantity') as HTMLInputElement).value).toBe('2');
    type('Unit price that day (optional)', '1800');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(service.updateOperation).toHaveBeenCalledWith('tx-1', expect.objectContaining({ kind: 'deposit', symbol: 'ETH', quantity: 2, price: 1800 }), expect.anything()));
  });

  it('says what stands for the price of coins read on a blockchain', async () => {
    service.previewOperationUpdate.mockResolvedValue({ ...checked(null), dayPrice: 1750 });
    show({ editingId: 'tx-1', initial: { accountId: 'acc-1', kind: 'deposit', date: '2026-03-02', symbol: 'ETH', name: 'Ethereum', quantity: 2 } });

    expect(await screen.findByText(/^Without a price, GlassFolio counts what they were worth that day \(€1,750\.00 each\)/)).toBeTruthy();
    expect(screen.queryByText(/enter the portfolio at a cost of zero/)).toBeNull();
  });

  it('needs a price to turn it into a purchase', () => {
    show({ editingId: 'tx-1', initial: { accountId: 'acc-1', kind: 'deposit', date: '2026-03-02', symbol: 'ETH', quantity: 2 } });

    fireEvent.click(screen.getByRole('button', { name: 'Buy' }));

    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    type('Unit price', '1700');
    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('records once, however often « Save » is clicked before the dialog closes', async () => {
    let refreshed = (): void => undefined;
    refreshData.mockReturnValue(new Promise<void>(resolve => { refreshed = resolve; }));
    const onSaved = vi.fn();
    show({ onSaved, initial: { accountId: 'acc-1', kind: 'deposit', date: '2026-03-02', symbol: 'ETH', quantity: 2 } });
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save the operation' });

    fireEvent.click(save);
    await waitFor(() => expect(refreshData).toHaveBeenCalled());
    fireEvent.click(save);

    expect(service.recordManualEntry).toHaveBeenCalledTimes(1);
    await act(async () => refreshed());
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

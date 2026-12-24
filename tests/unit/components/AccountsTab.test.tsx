/**
 * Settings → Institutions & accounts: synced accounts point to Connections and cannot be deleted here; the others
 * are renamed in place and deleted after a confirmation that says what goes with them.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/i18n';

vi.mock('../../../src/context/DataContext', () => ({ useData: () => ({ refreshData: vi.fn(async () => undefined) }) }));
const service = vi.hoisted(() => ({
  listInstitutions: vi.fn(),
  renameInstitution: vi.fn(async () => ({ success: true })),
  renameAccount: vi.fn(async () => ({ success: true })),
  deleteAccount: vi.fn(async () => ({ success: true, operations: 2 })),
  deleteInstitution: vi.fn(async () => ({ success: true, operations: 2 })),
  setInstitutionDetails: vi.fn(async (_id: string, _details: unknown): Promise<{ success: boolean; error?: string }> => ({ success: true })),
  setAccountDetails: vi.fn(async (_id: string, _details: unknown): Promise<{ success: boolean; error?: string }> => ({ success: true })),
}));
vi.mock('../../../src/services/accountManagementService', () => ({ accountManagementService: service }));

import { AccountsTab } from '../../../src/components/accounts/AccountsTab';
import { appStorage } from '../../../src/services/storage/appStorage';
import { HOUSEHOLD_STORAGE_KEY } from '../../../src/services/tax/household/householdService';

service.listInstitutions.mockResolvedValue([
  { id: 'inst-bourso', name: 'BoursoBank', type: 'bank', accounts: [
    { id: 'acc-pea', name: 'PEA CATAU', type: 'investment', wrapperType: 'PEA', currency: 'EUR', operations: 7, syncedBy: { connectionId: 'c1', label: 'BoursoBank', sourceId: 'woob' } },
  ] },
  { id: 'inst-old', name: 'Old broker', type: 'broker', accounts: [
    { id: 'acc-cto', name: 'CTO', type: 'investment', wrapperType: 'CTO', currency: 'EUR', operations: 2, syncedBy: null, openedAt: '2019-05-02T09:00:00.000Z', closedAt: '2025-03-31', numberEnding: '1234' },
  ], legalName: 'Old Broker Ltd' },
]);

describe('<AccountsTab />', () => {
  // Nobody but the user: whose account it is is not asked
  beforeEach(() => appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [], years: {} })));

  it('shows what feeds each account, renames in place and deletes after confirming', async () => {
    render(<MemoryRouter><AccountsTab /></MemoryRouter>);

    expect(await screen.findByText('Synced · BoursoBank')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete PEA CATAU' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete BoursoBank' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rename CTO' }));
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: 'CTO Degiro' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(service.renameAccount).toHaveBeenCalledWith('acc-cto', 'CTO Degiro'));

    fireEvent.click(screen.getByRole('button', { name: 'Delete CTO' }));
    expect(screen.getByRole('alert').textContent).toContain('its 2 operations');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    await waitFor(() => expect(service.deleteAccount).toHaveBeenCalledWith('acc-cto'));
  });

  it('completes what a declaration asks about an institution, and shows why it is refused', async () => {
    render(<MemoryRouter><AccountsTab /></MemoryRouter>);
    const toggle = await screen.findByRole('button', { name: 'Details of Old broker' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const form = within(screen.getByRole('form', { name: 'Details of Old broker' }));
    expect((form.getByLabelText('Registered name') as HTMLInputElement).value).toBe('Old Broker Ltd');
    fireEvent.change(form.getByLabelText('Postal address'), { target: { value: '1 Main Street, Dublin' } });
    fireEvent.change(form.getByLabelText('Website'), { target: { value: 'nowhere' } });
    service.setInstitutionDetails.mockResolvedValueOnce({ success: false, error: 'invalid_website' });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(form.getByRole('alert').textContent).toContain('website'));
    expect(service.setInstitutionDetails).toHaveBeenCalledWith('inst-old', { legalName: 'Old Broker Ltd', address: '1 Main Street, Dublin', website: 'nowhere' });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Details of Old broker' })).toBeNull());
  });

  it('fills in what the app knows of an institution, until the user writes something else (TGLA-392)', async () => {
    const known = { legalName: 'flatexDEGIRO Bank Dutch Branch', address: 'Amstelplein 1, 1096 HA Amsterdam', country: 'NL', website: 'https://www.degiro.fr', sourceUrl: 'https://www.degiro.fr/' };
    service.listInstitutions.mockResolvedValueOnce([{ id: 'inst-degiro', name: 'Degiro', type: 'broker', known, website: 'https://mine.example', accounts: [] }]);
    render(<MemoryRouter><AccountsTab /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Details of Degiro' }));
    expect(screen.getByRole('option', { name: 'Netherlands (NL), proposed' })).toBeTruthy();
    const form = within(screen.getByRole('form', { name: 'Details of Degiro' }));
    expect(form.getByLabelText('Postal address')).toHaveProperty('value', known.address);
    expect(form.getByLabelText('Website')).toHaveProperty('value', 'https://mine.example');
    expect(form.getByRole('link', { name: 'Source' }).getAttribute('href')).toBe(known.sourceUrl);
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(service.setInstitutionDetails).toHaveBeenCalledWith('inst-degiro', { legalName: known.legalName, address: known.address, website: 'https://mine.example' }));
  });

  it('completes the dates and the end of the number of an account, and says when it is closed', async () => {
    render(<MemoryRouter><AccountsTab /></MemoryRouter>);
    expect(await screen.findByText(/Closed on Mar 31, 2025/)).toBeTruthy();
    expect(screen.getByText(/…1234/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Details of CTO' }));
    const form = within(screen.getByRole('form', { name: 'Details of CTO' }));
    // The date field takes a day, whatever is stored
    expect((form.getByLabelText('Opening date') as HTMLInputElement).value).toBe('2019-05-02');
    fireEvent.change(form.getByLabelText('Closing date'), { target: { value: '' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(service.setAccountDetails).toHaveBeenCalledWith('acc-cto', { openedAt: '2019-05-02', closedAt: '', numberEnding: '1234' }));
  });

  it('names who shares a joint account when there were several partners (TGLA-388)', async () => {
    const partner = (id: string, name: string) => ({ id, relation: 'partner', name });
    appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [partner('partner-2', 'Camille'), partner('partner', 'Alex')], years: {} }));
    render(<MemoryRouter><AccountsTab /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Details of CTO' }));
    const options = within(screen.getByRole('form', { name: 'Details of CTO' })).getAllByRole('option').map(option => option.textContent);
    expect(options).toEqual(expect.arrayContaining(['Camille', 'Alex', 'Joint account with Camille', 'Joint account with Alex']));
  });

  it('asks nothing about a wallet, held with no institution', async () => {
    service.listInstitutions.mockResolvedValueOnce([{ id: 'inst-cold', name: 'Ledger', type: 'wallet', accounts: [{ id: 'acc-cold', name: 'Cold', type: 'crypto_spot', currency: 'EUR', operations: 0, syncedBy: null }] }]);
    render(<MemoryRouter><AccountsTab /></MemoryRouter>);
    expect(await screen.findByText('Cold')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Details of/ })).toBeNull();
  });
});

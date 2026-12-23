/**
 * After an import, the pages read the new data whichever way the user leaves the wizard (TGLA-376): the menu does not
 * reload anything, so the wizard does it as soon as the import is written.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import '../../../src/i18n';
import i18n from '../../../src/i18n';

vi.mock('../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../src/context/AuthContext', () => {
  const user = { id: 'u', email: 'import.refresh@example.test', preferences: { language: 'en', currency: 'EUR' } };
  return { useAuth: () => ({ user, updateProfile: async () => undefined }) };
});

import CashImportWizard from '../../../src/components/CashImportWizard';
import SnapshotWizard from '../../../src/components/SnapshotWizard';
import { DataProvider, useData } from '../../../src/context/DataContext';
import ImportWizard from '../../../src/pages/ImportWizard';
import { db } from '../../../src/services/db';
import { importService } from '../../../src/services/importService';
import { portfolioService } from '../../../src/services/portfolioService';
import { LocalAuthProvider } from '../../../src/services/security/authService';
import { vaultService } from '../../../src/services/security/vaultService';
import { parseCSVText } from '../../../src/services/import/importManager';
import { readTestData } from '../../fixtures/testData';

/** What a page already open shows. */
const OpenPage: React.FC = () => {
  const { positions, isLoading } = useData();
  const { pathname } = useLocation();
  return (
    <>
      <output data-testid="held">{(positions ?? []).map(position => `${position.symbol} ${position.quantity}`).sort().join(', ')}</output>
      <output data-testid="loading">{String(isLoading)}</output>
      <output data-testid="path">{pathname}</output>
    </>
  );
};
const held = (): string => screen.getByTestId('held').textContent ?? '';

const open = async (content: React.ReactNode): Promise<void> => {
  render(<MemoryRouter initialEntries={['/import']}><DataProvider>{content}<OpenPage /></DataProvider></MemoryRouter>);
  await waitFor(() => expect(screen.getByTestId('loading').textContent).toBe('false'));
  expect(held()).toBe('');
};
const press = async (name: RegExp): Promise<void> => {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
};

beforeEach(async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  await i18n.changeLanguage('en');
  localStorage.clear();
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('import.refresh@example.test', 'Import-Refresh-Key-2026!#xx', 'Refresh');
  db.saveInstitutes([{ id: 'inst-1', ownerId: 'u', name: 'Broker', type: 'broker', country: 'FR' } as never]);
  db.saveAccounts([
    { id: 'acc-1', ownerId: 'u', instituteId: 'inst-1', name: 'My shares', type: 'investment', wrapperType: 'CTO', defaultCurrency: 'EUR', isActive: true },
    { id: 'acc-2', ownerId: 'u', instituteId: 'inst-1', name: 'My savings', type: 'savings', wrapperType: 'LIVRET', defaultCurrency: 'EUR', isActive: true },
  ] as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a file of operations', () => {
  const importFile = async (): Promise<void> => {
    await open(<ImportWizard />);
    await press(/^Broker/);
    await press(/My shares/);
    await press(/^Continue/);
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('input[type="file"]');
      if (!found) throw new Error('no file input yet');
      return found;
    });
    fireEvent.change(input, { target: { files: [new File([readTestData('traderepublic_official_2025.csv')], 'trades.csv', { type: 'text/csv' })] } });
    await press(/Analyze Data/);
    await press(/Import 4 Transactions/);
  };

  it('is in the open pages as soon as it is imported, before any button is pressed', async () => {
    await importFile();
    await screen.findByText('Import complete', { selector: 'h2' });
    await waitFor(() => expect(held()).toMatch(/IE00B4L5Y983 1\.5, US0378331005 2$/));
    expect(screen.getByTestId('path').textContent).toBe('/import');

    // The end screen stays, and another file can follow
    await press(/Import More/);
    expect(await screen.findByText(/Select Institution/)).toBeTruthy();
  });

  it('reads nothing again when the import fails', async () => {
    vi.spyOn(importService, 'commitBatch').mockResolvedValue({ success: false, error: 'Refused' } as never);
    const read = vi.spyOn(portfolioService, 'getPositions');
    await importFile();
    expect(await screen.findByText('Refused')).toBeTruthy();
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('a snapshot', () => {
  it('is in the open pages as soon as it is imported', async () => {
    const csv = readTestData('bitget_snapshot.csv');
    const { headers, rows } = parseCSVText(csv);
    await open(<SnapshotWizard accountId="acc-1" accountName="My shares" rawCSVText={csv} headers={headers} previewRows={rows.slice(0, 5)} userId="u" fileName="snapshot.csv" onBack={vi.fn()} onComplete={vi.fn()} />);
    await press(/^Next/);
    await press(/^Analyze/);
    await press(/^Import Positions/);
    await waitFor(() => expect(held()).toContain('NEAR'));
  });
});

describe('the balance of a savings account', () => {
  const save = async (): Promise<void> => {
    await open(<CashImportWizard accountId="acc-2" accountName="My savings" defaultCurrency="EUR" onBack={vi.fn()} />);
    await press(/^Manual entry/);
    fireEvent.change(document.querySelector('input[type="number"]') as HTMLInputElement, { target: { value: '1500' } });
    await press(/Record Balance/);
  };

  it('is in the open pages as soon as it is saved', async () => {
    await save();
    await waitFor(() => expect(held()).toBe('EUR 1500'));
  });

  it('leads to the dashboard, as its button says', async () => {
    await save();
    await press(/Go to Dashboard/);
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/'));
  });
});

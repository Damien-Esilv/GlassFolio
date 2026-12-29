/**
 * Review of an import (Epic E55 — TGLA-360): a line of an exchange moves several assets. The review shows them with their
 * direction, and says that the lines of one operation were read together.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/i18n';
import i18n from '../../../src/i18n';
import type { StagedTransaction } from '../../../src/services/import/importManager';

const staged = (id: string, fields: Partial<StagedTransaction>): StagedTransaction => ({
    id, rowIndex: 0, originalRow: {}, originalRowArray: [], parsed: {}, status: 'valid', resolution: 'pending', errors: [], rowHash: id, ...fields,
} as StagedTransaction);

const purchase = staged('purchase', {
    parsed: { transactionDate: '2025-02-01T10:00:00.000Z', type: 'BUY', assetSymbol: 'BTC', quantity: '0.01', amountPrimary: '900' },
    also: [
        { type: 'WITHDRAW', assetSymbol: 'EUR', quantity: '900', amountPrimary: '-900' },
        { type: 'EXPENSE', subType: 'NETWORK_FEE', assetSymbol: 'BNB', quantity: '0.002', amountPrimary: '0' },
    ],
});
const deposit = staged('deposit', { parsed: { transactionDate: '2025-02-02T10:00:00.000Z', type: 'DEPOSIT', assetSymbol: 'EUR', quantity: '50', amountPrimary: '50' } });

const wizard = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', preferences: { language: 'en', currency: 'EUR' } } }) }));
vi.mock('../../../src/hooks/importHooks', () => ({
    useImportWizard: () => ({
        step: 4,
        importMode: 'history',
        error: null,
        isLoading: false,
        institutes: [],
        accounts: [],
        stagedTransactions: wizard.rows,
        stats: { total: wizard.rows.length, valid: wizard.rows.length, warnings: 0, errors: 0, duplicates: 0 },
        instruments: [],
        editingRowId: null,
        importableTxCount: 0,
        goToStep: vi.fn(),
        goBack: vi.fn(),
        reset: vi.fn(),
    }),
}));

import ImportWizard from '../../../src/pages/ImportWizard';

const renderReview = (rows: StagedTransaction[]): void => {
    wizard.rows = rows;
    render(<MemoryRouter initialEntries={['/import']}><ImportWizard /></MemoryRouter>);
};

beforeEach(async () => { await i18n.changeLanguage('en'); });

describe('review of an import', () => {
    it('shows what a line also moves, and its fee', () => {
        renderReview([purchase, deposit]);
        const [, first, second] = screen.getAllByRole('row');
        expect(within(first).getByText('-900 EUR')).toBeTruthy();
        expect(within(first).getByText('Fee: -0.002 BNB')).toBeTruthy();
        expect(within(second).queryByText(/EUR$/)?.textContent).toBe('EUR');
        expect(screen.getByText(/lines of one operation are read together/i)).toBeTruthy();
    });

    it('says nothing of it for a file with one line per operation', () => {
        renderReview([deposit]);
        expect(screen.queryByText(/lines of one operation are read together/i)).toBeNull();
    });
});

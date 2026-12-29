/** Creating an institution and an account from the import follows the country where the user pays tax (Epic E55). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../../src/i18n';

const state = vi.hoisted(() => ({ jurisdiction: 'UK' as 'FR' | 'UK' }));

vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', preferences: { language: 'en', currency: 'EUR', fiscalProfile: { jurisdiction: state.jurisdiction } } } }) }));
vi.mock('../../../src/hooks/importHooks', () => ({
    useImportWizard: () => ({
        step: 1, importMode: 'history', setImportMode: vi.fn(), goToStep: vi.fn(), goBack: vi.fn(), reset: vi.fn(), error: null, isLoading: false,
        institutes: [], selectedInstituteId: 'inst', selectedInstitute: { id: 'inst', name: 'Broker' }, selectInstitute: vi.fn(),
        accounts: [], selectedAccountId: null, selectedAccount: null, selectAccount: vi.fn(), createInstitute: vi.fn(), createAccount: vi.fn(),
    }),
}));

import ImportWizard from '../../../src/pages/ImportWizard';

const openForms = (): void => {
    render(<MemoryRouter initialEntries={['/import']}><ImportWizard /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'New' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create new account' }));
};

beforeEach(async () => { await i18n.changeLanguage('en'); });

describe('a new institution', () => {
    it('starts in the United Kingdom, in pounds and without the French form, for a UK resident', () => {
        state.jurisdiction = 'UK';
        openForms();
        expect((screen.getByRole('combobox', { name: 'Country of domicile' }) as HTMLSelectElement).value).toBe('GB');
        expect((screen.getByRole('combobox', { name: 'Currency' }) as HTMLSelectElement).value).toBe('GBP');
        expect(screen.queryByText(/3916/)).toBeNull();
        fireEvent.change(screen.getByRole('combobox', { name: 'Country of domicile' }), { target: { value: 'MT' } });
        expect(screen.queryByText(/3916/)).toBeNull();
    });

    it('starts in France, in euros, and says when form 3916 is needed, for a French resident', () => {
        state.jurisdiction = 'FR';
        openForms();
        expect((screen.getByRole('combobox', { name: 'Country of domicile' }) as HTMLSelectElement).value).toBe('FR');
        expect((screen.getByRole('combobox', { name: 'Currency' }) as HTMLSelectElement).value).toBe('EUR');
        fireEvent.change(screen.getByRole('combobox', { name: 'Country of domicile' }), { target: { value: 'MT' } });
        expect(screen.getByText(/Mandatory declaration \(Form 3916/)).toBeTruthy();
    });

    it('names each of its fields for a screen reader', () => {
        openForms();
        expect(screen.getByRole('textbox', { name: 'Institution name' })).toBeTruthy();
        expect(screen.getByRole('combobox', { name: 'Kind of institution' })).toBeTruthy();
        expect(screen.getByRole('textbox', { name: 'Account name' })).toBeTruthy();
    });
});

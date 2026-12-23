/** Household form of « Prepare my return » (TGLA-384): only the questions the country asks, shares worked out live. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params?.shares !== undefined ? `${key}:${params.shares}` : key), i18n: { language: 'fr' } }),
}));

import { HouseholdForm } from '../../../../../src/components/tax/prepare/HouseholdForm';
import { HOUSEHOLD_STORAGE_KEY, householdService } from '../../../../../src/services/tax/household/householdService';
import { appStorage } from '../../../../../src/services/storage/appStorage';

const label = (key: string): HTMLElement => screen.getByLabelText(new RegExp(`^tax:household\\.${key.replaceAll('.', '\\.')}`));

describe('HouseholdForm', () => {
    // Nobody entered yet, as in a new vault (the demo has a household)
    beforeEach(() => appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [], years: {} })));

    it('saves a student who files alone, with what they know of their parents', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.change(await screen.findByLabelText('tax:household.birthDate'), { target: { value: '2004-03-02' } });
        fireEvent.click(label('studying'));
        fireEvent.change(label('parents.taxableIncome'), { target: { value: '60 000' } });
        fireEvent.change(label('parents.shares'), { target: { value: '2,5' } });
        fireEvent.click(label('parents.couple'));
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.yearOf('FR', '2025')).toEqual({
            status: 'single', filing: 'own', dependants: [], birthDate: '2004-03-02', studying: true, parents: { taxableIncome: 60000, shares: 2.5, couple: true },
        });
    });

    it('does not offer to be attached to someone too old for it', async () => {
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={vi.fn()} />);
        fireEvent.change(await screen.findByLabelText('tax:household.birthDate'), { target: { value: '1990-03-02' } });
        expect(screen.queryByLabelText(/^tax:household\.attached/)).not.toBeInTheDocument();
    });

    it('works out the shares of a couple with two children, before saving', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.change(await screen.findByLabelText('tax:household.status'), { target: { value: 'married' } });
        fireEvent.change(label('partnerName'), { target: { value: 'Camille' } });
        fireEvent.click(screen.getByText('tax:household.addChild'));
        fireEvent.click(screen.getByText('tax:household.addChild'));
        expect(screen.getByText('tax:household.shares:3')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.members().map(member => member.relation)).toEqual(['partner', 'child', 'child']);
        expect(householdService.yearOf('FR', '2025')?.dependants.map(({ care }) => care)).toEqual(['full', 'full']);
    });

    it('keeps in earlier years someone who left the household', async () => {
        await householdService.save('FR', '2024', { members: [{ id: 'member-1', relation: 'child', name: 'Lou', birthDate: '2010-01-01' }], year: { status: 'single', filing: 'own', dependants: [{ memberId: 'member-1', care: 'full' }] } });
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        expect(await screen.findByText('tax:household.carried')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:household.removePerson'));
        fireEvent.click(screen.getByText('tax:household.save'));
        await waitFor(() => expect(onSaved).toHaveBeenCalled());
        expect(householdService.yearOf('FR', '2025')?.dependants).toEqual([]);
        expect(householdService.yearOf('FR', '2024')?.dependants).toHaveLength(1);
    });

    it('refuses an amount that is not one, and saves nothing', async () => {
        const onSaved = vi.fn();
        render(<HouseholdForm jurisdiction="FR" taxYear="2025" onSaved={onSaved} />);
        fireEvent.click(await screen.findByText('tax:household.addChild'));
        fireEvent.change(label('care'), { target: { value: 'supported' } });
        fireEvent.change(label('supportPaid'), { target: { value: 'abc' } });
        fireEvent.click(screen.getByText('tax:household.save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('tax:household.errors.invalid_amount');
        expect(onSaved).not.toHaveBeenCalled();
        expect(householdService.yearOf('FR', '2025')).toBeNull();
    });

    it('asks a British taxpayer only what the United Kingdom needs', async () => {
        render(<HouseholdForm jurisdiction="UK" taxYear="2025-26" onSaved={vi.fn()} />);
        await screen.findByLabelText('tax:household.status');
        expect(label('studying')).toBeInTheDocument();
        for (const key of ['livesAlone', 'disabled', 'attached']) expect(screen.queryByLabelText(new RegExp(`^tax:household\\.${key}`))).not.toBeInTheDocument();
        expect(screen.queryByText(/^tax:household\.shares/)).not.toBeInTheDocument();
    });
});

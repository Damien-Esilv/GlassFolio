/** Businesses of the year (TGLA-413): one record each, with the figures its country and its kind ask for. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params?.name ? `${key}:${params.name}` : key), i18n: { language: 'fr' } }) }));

import { BusinessPanel } from '../../../../../src/components/tax/prepare/BusinessPanel';
import { BUSINESS_YEARS_STORAGE_KEY, businessYearService } from '../../../../../src/services/tax/business/businessYearService';
import { emptyHouseholdYear, JOINT_ID, PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../../src/services/tax/household/householdService';
import { appStorage } from '../../../../../src/services/storage/appStorage';

const field = (name: string): HTMLElement => screen.getByLabelText(`tax:business.fields.${name}`);
const type = (element: HTMLElement, value: string): void => { fireEvent.change(element, { target: { value } }); };
const open = async (jurisdiction: 'FR' | 'UK', taxYear: string, onChange = vi.fn()): Promise<ReturnType<typeof vi.fn>> => {
    render(<BusinessPanel jurisdiction={jurisdiction} taxYear={taxYear} onChange={onChange} />);
    fireEvent.click(await screen.findByText('tax:business.add'));
    return onChange;
};

describe('BusinessPanel', () => {
    beforeEach(() => {
        appStorage.setItem(BUSINESS_YEARS_STORAGE_KEY, JSON.stringify({ version: 1, items: [] }));
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [], years: {} }));
    });

    it('records a sole trader who started during the year', async () => {
        const onChange = await open('UK', '2025-26');
        type(screen.getByLabelText('tax:business.name'), 'Design');
        type(field('turnover'), '18 500');
        type(field('otherCosts'), '2 100,50');
        type(screen.getByLabelText('tax:business.startDate'), '2025-09-01');
        fireEvent.click(screen.getByLabelText('tax:business.flags.voluntaryClass2'));
        fireEvent.click(screen.getByText('tax:business.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(businessYearService.ofYear('UK', '2025-26')).toEqual([expect.objectContaining({
            name: 'Design', kind: 'trade', amounts: { turnover: 18_500, otherCosts: 2_100.5 }, flags: ['voluntaryClass2'], startDate: '2025-09-01',
        })]);
        expect(await screen.findByText('Design')).toBeInTheDocument();
    });

    it('asks a partner for their share only, and forgets what no longer applies', async () => {
        const onChange = await open('UK', '2025-26');
        type(screen.getByLabelText('tax:business.name'), 'Smith & Co');
        type(field('turnover'), '5000');
        fireEvent.click(screen.getByLabelText('tax:business.flags.accruals'));
        type(screen.getByLabelText('tax:business.kind'), 'partnership');
        expect(screen.queryByLabelText('tax:business.fields.turnover')).not.toBeInTheDocument();
        type(field('share'), '30000');
        fireEvent.click(screen.getByText('tax:business.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        const [saved] = businessYearService.ofYear('UK', '2025-26');
        expect(saved).toMatchObject({ kind: 'partnership', amounts: { share: 30_000 } });
        expect(saved).not.toHaveProperty('flags');
    });

    it('asks a French micro-entrepreneur for receipts alone', async () => {
        await open('FR', '2025');
        for (const name of ['sales', 'services', 'liberal']) expect(field(name)).toBeInTheDocument();
        expect(screen.queryByLabelText('tax:business.fields.otherCosts')).not.toBeInTheDocument();
        expect(screen.getByLabelText('tax:business.flags.flatTax')).toBeInTheDocument();
    });

    it('says what is wrong, and keeps what was typed', async () => {
        const onChange = await open('UK', '2025-26');
        type(field('turnover'), 'abc');
        fireEvent.click(screen.getByText('tax:business.save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('tax:business.errors.invalid_amount');
        type(field('turnover'), '100');
        fireEvent.click(screen.getByText('tax:business.save'));
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('tax:business.errors.invalid_name'));
        expect(field('turnover')).toHaveValue('100');
        expect(onChange).not.toHaveBeenCalled();
    });

    it('says which business is on the return shown, corrects one and removes another', async () => {
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Sam' }], years: { 'UK:2025-26': { ...emptyHouseholdYear(), status: 'married' } } }));
        const save = (name: string, holderId?: string) => businessYearService.save({ jurisdiction: 'UK', taxYear: '2025-26', name, kind: 'trade', amounts: { turnover: 1_000 }, ...(holderId ? { holderId } : {}) });
        await save('Mine');
        await save('Theirs', PARTNER_ID);
        await save('Ours', JOINT_ID);
        const onChange = vi.fn();
        render(<BusinessPanel jurisdiction="UK" taxYear="2025-26" onChange={onChange} />);
        expect(await screen.findByText('tax:business.kinds.trade · tax:business.share.none')).toBeInTheDocument();
        expect(screen.getByText('tax:business.kinds.trade · tax:business.share.half')).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText('tax:business.edit:Mine'));
        expect(field('turnover')).toHaveValue('1000');
        type(field('turnover'), '1500');
        fireEvent.click(screen.getByText('tax:business.save'));
        await waitFor(() => expect(businessYearService.ofYear('UK', '2025-26').find(({ name }) => name === 'Mine')?.amounts).toEqual({ turnover: 1_500 }));
        await waitFor(() => expect(screen.queryByText('tax:business.save')).not.toBeInTheDocument());
        fireEvent.click(screen.getByLabelText('tax:business.delete:Theirs'));
        fireEvent.click(await screen.findByText('common:buttons.delete'));
        await waitFor(() => expect(businessYearService.ofYear('UK', '2025-26')).toHaveLength(2));
    });
});

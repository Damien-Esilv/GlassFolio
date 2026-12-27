/** Let properties of the year (TGLA-384): typed, ticked in the bank operations, read on a loan or a document. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
const sources = vi.hoisted(() => ({ operations: vi.fn(), loans: vi.fn() }));
vi.mock('../../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: sources.operations } }));
const prefill = vi.hoisted(() => vi.fn());
vi.mock('../../../../../src/services/tax/rental/rentalPrefill', () => ({ prefillRental: prefill }));
vi.mock('../../../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: sources.loans } }));

import { RentalPanel } from '../../../../../src/components/tax/prepare/RentalPanel';
import { RentalForm } from '../../../../../src/components/tax/prepare/RentalForm';
import { rentalYearService, RENTAL_YEARS_STORAGE_KEY } from '../../../../../src/services/tax/rental/rentalYearService';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../../src/services/tax/household/householdService';
import { emptyHouseholdYear, JOINT_ID, PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { appStorage } from '../../../../../src/services/storage/appStorage';

const field = (name: string): HTMLElement => screen.getByLabelText(`tax:rental.fields.${name}`);
const operation = (id: string, amount: number, rawLabel: string): object => ({ id, amount, rawLabel, date: '2025-03-04', label: rawLabel });

describe('RentalPanel', () => {
    beforeEach(() => {
        // Nothing recorded yet; without the key, the demo shows its studio
        appStorage.setItem(RENTAL_YEARS_STORAGE_KEY, JSON.stringify({ version: 1, items: [] }));
        sources.operations.mockReset().mockResolvedValue([]);
        sources.loans.mockReset().mockResolvedValue([]);
        prefill.mockReset().mockResolvedValue(null);
    });

    it("adds a home to the partner's name on their own return", async () => {
        render(<RentalPanel jurisdiction="FR" taxYear="2025" properties={[]} onChange={vi.fn()} covers={[PARTNER_ID]} />);
        fireEvent.click(await screen.findByText('tax:rental.add'));
        fireEvent.change(screen.getByLabelText('tax:rental.name'), { target: { value: 'Studio' } });
        fireEvent.change(field('rents'), { target: { value: '7200' } });
        fireEvent.click(screen.getByText('tax:rental.save'));
        await waitFor(() => expect(rentalYearService.ofYear('FR', '2025')).toEqual([expect.objectContaining({ holderId: PARTNER_ID })]));
    });

    it('adds a property by hand and tells the page', async () => {
        const onChange = vi.fn();
        render(<RentalPanel jurisdiction="FR" taxYear="2025" properties={[]} onChange={onChange} />);
        fireEvent.click(await screen.findByText('tax:rental.add'));
        fireEvent.change(screen.getByLabelText('tax:rental.name'), { target: { value: 'Studio Lyon' } });
        fireEvent.change(field('rents'), { target: { value: '7 200' } });
        fireEvent.change(field('propertyTax'), { target: { value: '640,50' } });
        fireEvent.click(screen.getByText('tax:rental.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(rentalYearService.ofYear('FR', '2025')).toEqual([expect.objectContaining({ name: 'Studio Lyon', kind: 'unfurnished', amounts: { rents: 7200, propertyTax: 640.5 }, origins: { rents: 'manual', propertyTax: 'manual' } })]);
        expect(await screen.findByText('Studio Lyon')).toBeInTheDocument();
    });

    it('says which properties are not on the return, or only for half (TGLA-387)', async () => {
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Camille' }], years: { 'FR:2025': { ...emptyHouseholdYear(), status: 'divorced' } } }));
        const save = (name: string, holderId?: string): Promise<unknown> => rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name, kind: 'unfurnished', amounts: { rents: 6000 }, ...(holderId ? { holderId } : {}) });
        await save('Studio');
        await save('Maison', PARTNER_ID);
        await save('Garage', JOINT_ID);
        render(<RentalPanel jurisdiction="FR" taxYear="2025" properties={[]} onChange={vi.fn()} />);
        const line = async (name: string): Promise<HTMLElement> => (await screen.findByText(name)).closest('li') as HTMLElement;
        expect(await line('Studio')).not.toHaveTextContent('tax:rental.share');
        expect(await line('Maison')).toHaveTextContent('tax:rental.share.none');
        expect(await line('Garage')).toHaveTextContent('tax:rental.share.half');
        appStorage.removeItem(HOUSEHOLD_STORAGE_KEY);
    });

    it('starts from how the property is let (TGLA-391)', async () => {
        render(<RentalPanel jurisdiction="FR" taxYear="2025" properties={[{ id: 'p1', name: 'Studio', kind: 'longTerm' }]} onChange={vi.fn()} />);
        fireEvent.click(await screen.findByRole('button', { name: 'tax:rental.complete' }));
        expect(await screen.findByLabelText('tax:rental.kind')).toHaveValue('longTerm');
        expect(screen.getByLabelText('tax:rental.name')).toHaveValue('Studio');
    });

    it('opens with what the app knows of the property, and never over what is typed (TGLA-398)', async () => {
        let known: (value: unknown) => void = () => undefined;
        prefill.mockReturnValue(new Promise(resolve => { known = resolve; }));
        render(<RentalPanel jurisdiction="FR" taxYear="2025" properties={[{ id: 'p1', name: 'Studio', kind: 'longTerm' }]} onChange={vi.fn()} />);
        fireEvent.click(await screen.findByRole('button', { name: 'tax:rental.complete' }));
        fireEvent.change(field('loanInterest'), { target: { value: '900' } });
        known({ name: 'Studio', kind: 'longTerm', instrumentId: 'p1', amounts: { rents: 6240, loanInterest: 850, propertyPrice: 86500 }, origins: { rents: 'cashflow', loanInterest: 'loan', propertyPrice: 'portfolio' }, operationIds: ['a'] });
        await waitFor(() => expect(field('rents')).toHaveValue('6240'));
        expect(prefill).toHaveBeenCalledWith('FR', '2025', 'p1');
        expect(field('loanInterest')).toHaveValue('900');
        expect(screen.getByText('tax:rental.prefilled')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:rental.save'));
        await waitFor(() => expect(rentalYearService.ofYear('FR', '2025')).toEqual([expect.objectContaining({
            amounts: { rents: 6240, loanInterest: 900, propertyPrice: 86500 }, origins: { rents: 'cashflow', loanInterest: 'manual', propertyPrice: 'portfolio' }, operationIds: ['a'],
        })]));
    });

    it('takes the bank operations left ticked', async () => {
        sources.operations.mockResolvedValue([operation('a', 600, 'VIR LOYER MARS'), operation('b', 600, 'VIR LOYER AVRIL'), operation('c', -900, 'TAXE FONCIERE 2025'), operation('d', -30, 'BOULANGERIE')]);
        render(<RentalForm jurisdiction="FR" taxYear="2025" properties={[]} rentals={[]} initial={{ name: 'Studio' }} onSaved={vi.fn()} onCancel={vi.fn()} />);
        fireEvent.click(screen.getByText('tax:rental.fromBank'));
        expect(await screen.findAllByRole('checkbox')).toHaveLength(3);
        fireEvent.click(screen.getByLabelText(/AVRIL/));
        fireEvent.click(screen.getByText('tax:rental.useOperations'));
        expect(field('rents')).toHaveValue('600');
        expect(field('propertyTax')).toHaveValue('900');
        fireEvent.click(screen.getByText('tax:rental.save'));
        await waitFor(() => expect(rentalYearService.ofYear('FR', '2025')).toEqual([expect.objectContaining({ operationIds: ['a', 'c'], origins: { rents: 'cashflow', propertyTax: 'cashflow' } })]));
        expect(sources.operations).toHaveBeenCalledWith(expect.objectContaining({ start: '2025-01-01', end: '2026-01-01', currency: 'EUR' }));
    });

    it('does not offer again an operation already used for another property', async () => {
        sources.operations.mockResolvedValue([operation('a', 600, 'VIR LOYER MARS')]);
        const other = { id: 'x', jurisdiction: 'FR' as const, taxYear: '2025', name: 'Maison', kind: 'unfurnished' as const, amounts: { rents: 600 }, operationIds: ['a'], updatedAt: '' };
        render(<RentalForm jurisdiction="FR" taxYear="2025" properties={[]} rentals={[other]} initial={{ name: 'Studio' }} onSaved={vi.fn()} onCancel={vi.fn()} />);
        fireEvent.click(screen.getByText('tax:rental.fromBank'));
        expect(await screen.findByText('tax:rental.noOperations')).toBeInTheDocument();
    });

    it('adds the figures of a document to the property it is about', async () => {
        await rentalYearService.save({ jurisdiction: 'FR', taxYear: '2025', name: 'Studio', kind: 'unfurnished', amounts: { rents: 7000, propertyTax: 500 } });
        const rentals = rentalYearService.ofYear('FR', '2025');
        render(<RentalForm jurisdiction="FR" taxYear="2025" properties={[]} rentals={rentals} read={{ amounts: { rents: 7200, management: 430 }, fileName: 'gerance.pdf' }} onSaved={vi.fn()} onCancel={vi.fn()} />);
        fireEvent.change(screen.getByLabelText('tax:rental.property'), { target: { value: rentals[0].id } });
        expect(field('rents')).toHaveValue('7200');
        expect(field('propertyTax')).toHaveValue('500');
        fireEvent.click(screen.getByText('tax:rental.save'));
        await waitFor(() => expect(rentalYearService.ofYear('FR', '2025')).toEqual([expect.objectContaining({ id: rentals[0].id, documentName: 'gerance.pdf', amounts: { rents: 7200, propertyTax: 500, management: 430 } })]));
    });

    it('asks only for the rent of a room let in a British home', () => {
        render(<RentalForm jurisdiction="UK" taxYear="2025-26" properties={[]} rentals={[]} initial={{ name: 'Room', kind: 'lodger' }} onSaved={vi.fn()} onCancel={vi.fn()} />);
        expect(field('rents')).toBeInTheDocument();
        expect(screen.queryByLabelText('tax:rental.fields.repairs')).not.toBeInTheDocument();
    });
});

/** Letting simulators that start from the user's own homes and can fill the sheet of the year (Epic E57 — TGLA-398). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en', exists: () => false } }) }));
const services = vi.hoisted(() => ({ starts: vi.fn(), save: vi.fn() }));
vi.mock('../../../../src/services/tax/rental/rentalPrefill', () => ({ rentalStarts: services.starts }));
vi.mock('../../../../src/services/tax/rental/rentalYearService', () => ({ rentalYearService: { save: services.save } }));

import { FrRentalSimulator } from '../../../../src/components/tax/rental/FrRentalSimulator';
import { UkRentalSimulator } from '../../../../src/components/tax/rental/UkRentalSimulator';

const amount = (key: string): HTMLElement => screen.getByLabelText(`tax:optimization.rental.${key}`);
const studio = { key: 'property:p1', recorded: false, name: 'Studio', kind: 'longTerm', instrumentId: 'p1', amounts: { rents: 6_240, loanInterest: 850, loanInsurance: 50, propertyPrice: 86_500 }, origins: { rents: 'cashflow', loanInterest: 'loan', loanInsurance: 'loan', propertyPrice: 'portfolio' }, operationIds: ['a'] };
const sheet = { key: 's1', recorded: true, name: 'Flat', kind: 'unfurnished', amounts: { rents: 9_600, management: 600, insurance: 100, propertyTax: 900, repairs: 400, energyWorks: 1_000, loanInterest: 700, earlierLosses: 300 }, origins: {}, operationIds: [] };
const parts = { key: 'property:p2', recorded: false, name: 'SCPI', kind: 'scpi', amounts: {}, origins: {}, operationIds: [] };

beforeEach(() => {
    services.starts.mockReset().mockResolvedValue([]);
    services.save.mockReset().mockResolvedValue({ success: true });
});

describe('French letting simulator', () => {
    it('stays a blank one without a let property', async () => {
        render(<FrRentalSimulator taxYear="2025" otherIncome={30_000} shares={1} />);
        await waitFor(() => expect(services.starts).toHaveBeenCalledWith('FR', '2025'));
        expect(amount('rents')).toHaveValue(0);
        expect(screen.queryByLabelText('tax:optimization.rental.startFrom')).not.toBeInTheDocument();
        expect(screen.queryByText('tax:optimization.rental.saveSheet')).not.toBeInTheDocument();
    });

    it('starts from a home of the user, leaving SCPI parts out', async () => {
        services.starts.mockResolvedValue([sheet, studio, parts]);
        render(<FrRentalSimulator taxYear="2025" otherIncome={30_000} shares={1} />);
        const choice = await screen.findByLabelText('tax:optimization.rental.startFrom');
        expect([...choice.querySelectorAll('option')].map(({ textContent }) => textContent)).toEqual(['Flat', 'Studio', 'tax:rental.newProperty']);
        expect(screen.getByLabelText('tax:optimization.rental.kind')).toHaveValue('unfurnished');
        expect([amount('rents'), amount('charges'), amount('works'), amount('energyWorks'), amount('loanInterest'), amount('carried')].map(input => (input as HTMLInputElement).value)).toEqual(['9600', '1600', '400', '1000', '700', '300']);
        // The year's sheet is already there: it is edited on its own page
        expect(screen.queryByText('tax:optimization.rental.saveSheet')).not.toBeInTheDocument();

        fireEvent.change(choice, { target: { value: 'property:p1' } });
        expect(amount('rents')).toHaveValue(6_240);
        expect(amount('loanInterest')).toHaveValue(900);
        expect(amount('propertyPrice')).toHaveValue(86_500);
        fireEvent.change(choice, { target: { value: '' } });
        expect(amount('rents')).toHaveValue(0);
    });

    it('fills the sheet of the year with the figures shown', async () => {
        services.starts.mockResolvedValue([studio]);
        render(<FrRentalSimulator taxYear="2025" otherIncome={30_000} shares={1} />);
        await screen.findByLabelText('tax:optimization.rental.startFrom');
        fireEvent.change(amount('charges'), { target: { value: '700' } });
        fireEvent.click(screen.getByText('tax:optimization.rental.saveSheet'));
        await waitFor(() => expect(services.save).toHaveBeenCalledWith({
            jurisdiction: 'FR', taxYear: '2025', name: 'Studio', kind: 'longTerm', instrumentId: 'p1', operationIds: ['a'],
            amounts: { rents: 6_240, otherCosts: 700, loanInterest: 850, loanInsurance: 50, propertyPrice: 86_500 },
            origins: { rents: 'cashflow', otherCosts: 'manual', loanInterest: 'loan', loanInsurance: 'loan', propertyPrice: 'portfolio' },
        }));
        expect(await screen.findByText('tax:optimization.rental.sheetSaved')).toBeInTheDocument();
        expect(screen.queryByText('tax:optimization.rental.saveSheet')).not.toBeInTheDocument();
    });
});

describe('British letting simulator', () => {
    it('starts from a home of the user and fills its sheet', async () => {
        services.starts.mockResolvedValue([{ ...studio, kind: 'let', amounts: { rents: 12_000, loanInterest: 2_000 }, origins: {}, operationIds: [] }]);
        render(<UkRentalSimulator taxYear="2025-26" otherIncome={30_000} />);
        await screen.findByLabelText('tax:optimization.rental.startFrom');
        expect(services.starts).toHaveBeenCalledWith('UK', '2025-26');
        expect(amount('rents')).toHaveValue(12_000);
        expect(amount('financeCosts')).toHaveValue(2_000);
        fireEvent.change(amount('expenses'), { target: { value: '1500' } });
        fireEvent.click(screen.getByText('tax:optimization.rental.saveSheet'));
        await waitFor(() => expect(services.save).toHaveBeenCalledWith(expect.objectContaining({ jurisdiction: 'UK', kind: 'let', amounts: { rents: 12_000, otherCosts: 1_500, loanInterest: 2_000 } })));
    });
});

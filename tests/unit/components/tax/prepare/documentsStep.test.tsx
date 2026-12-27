/** Documents of « Prepare my return » (TGLA-384): what is expected, what was read, corrected then saved. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
const reader = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../../../src/services/tax/documents/taxDocument', async original => ({ ...(await original<object>()), readTaxDocumentFile: reader.read }));
vi.mock('../../../../../src/components/tax/EarnedIncomePanel', () => ({ EarnedIncomePanel: ({ file, covers }: { file?: File; covers?: readonly string[] }) => <p>payslip:{file?.name} for {covers?.join()}</p> }));

import { DocumentsStep } from '../../../../../src/components/tax/prepare/DocumentsStep';
import { TAX_DOCUMENTS_STORAGE_KEY, taxDocumentService } from '../../../../../src/services/tax/documents/taxDocumentService';
import { PARTNER_ID } from '../../../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../../src/services/tax/household/householdService';
import { RENTAL_YEARS_STORAGE_KEY } from '../../../../../src/services/tax/rental/rentalYearService';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { line, preparedDeclaration, type ContextInput } from '../../../helpers/declarationContext';

const drop = (name: string): void => {
    const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(8) });
    fireEvent.change(screen.getByTestId('tax-document-file'), { target: { files: [file] } });
};
const show = (input: ContextInput = {}): { onChange: ReturnType<typeof vi.fn> } => {
    const onChange = vi.fn();
    render(<DocumentsStep prepared={preparedDeclaration(input)} years={['2024', '2025']} onChange={onChange} goTo={vi.fn()} />);
    return { onChange };
};

describe('DocumentsStep', () => {
    beforeEach(() => { appStorage.removeItem(TAX_DOCUMENTS_STORAGE_KEY); reader.read.mockReset(); });

    it('lists the documents that concern the user', () => {
        show({ lines: [line('dividends_with_allowance', 120)] });
        expect(screen.getByText('tax:documents.kinds.fr_prefilled')).toBeInTheDocument();
        expect(screen.getByText(/tax:documents.kinds.fr_ifu/)).toHaveTextContent('Courtier Paris');
        expect(screen.queryByText('tax:documents.kinds.fr_rental_statement')).not.toBeInTheDocument();
    });

    it('shows what was read on a bank statement, corrects it, and keeps only the figures', async () => {
        reader.read.mockResolvedValue({ status: 'read', reading: { kind: 'fr_ifu', issuer: 'Courtier Paris', taxYear: '2025', amounts: { dividends_with_allowance: 118, advance_flat_tax_paid: 15 } } });
        const { onChange } = show({ lines: [line('dividends_with_allowance', 120)] });
        drop('ifu-2025.pdf');
        const dividends = await screen.findByLabelText(/^2DC/);
        expect(dividends).toHaveValue('118');
        expect(screen.getByLabelText('tax:documents.institution')).toHaveValue('broker');
        fireEvent.change(dividends, { target: { value: '119,5' } });
        fireEvent.click(screen.getByText('tax:documents.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(taxDocumentService.ofYear('FR', '2025')).toEqual([expect.objectContaining({ kind: 'fr_ifu', instituteId: 'broker', fileName: 'ifu-2025.pdf', amounts: { dividends_with_allowance: 119.5, advance_flat_tax_paid: 15 } })]);
    });

    it('files last year\'s tax notice in its own year, with the losses left', async () => {
        reader.read.mockResolvedValue({ status: 'read', reading: { kind: 'fr_assessment', issuer: '', taxYear: '2024', amounts: {}, facts: { referenceIncome: 21000, securitiesLosses: { 2021: 340 } } } });
        const { onChange } = show();
        drop('avis.pdf');
        expect(await screen.findByLabelText('tax:documents.facts.referenceIncome')).toHaveValue('21000');
        fireEvent.click(screen.getByText('tax:documents.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(taxDocumentService.ofYear('FR', '2025')).toEqual([]);
        expect(taxDocumentService.ofYear('FR', '2024')).toEqual([expect.objectContaining({ kind: 'fr_assessment', facts: { referenceIncome: 21000, securitiesLosses: { 2021: 340 } } })]);
    });

    it('asks to copy the figures of a scanned document', async () => {
        reader.read.mockResolvedValue({ status: 'scanned' });
        show();
        drop('scan.pdf');
        expect(await screen.findByText('tax:documents.scanned')).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('tax:documents.kind'), { target: { value: 'fr_prefilled' } });
        expect(screen.getByLabelText(/^1AJ/)).toHaveValue('');
    });

    it('refuses an amount that is not one', async () => {
        const { onChange } = show();
        fireEvent.click(screen.getAllByText('tax:documents.copy')[0]);
        fireEvent.change(screen.getByLabelText(/^1AJ/), { target: { value: 'douze' } });
        fireEvent.click(screen.getByText('tax:documents.save'));
        expect(await screen.findByRole('alert')).toHaveTextContent('tax:documents.errors.invalid_amount');
        expect(onChange).not.toHaveBeenCalled();
    });

    it('hands a payslip to the income form and a letting statement to the property form', async () => {
        reader.read.mockResolvedValueOnce({ status: 'read', reading: { kind: 'fr_payslip', issuer: 'ACME', amounts: {}, payslip: {} } });
        show();
        drop('paie.pdf');
        expect(await screen.findByText('payslip:paie.pdf for self')).toBeInTheDocument();
        reader.read.mockResolvedValueOnce({ status: 'read', reading: { kind: 'fr_rental_statement', issuer: 'Agence', taxYear: '2025', amounts: { gross_rents: 7200 } } });
        drop('gerance.pdf');
        expect(await screen.findByLabelText('tax:rental.fields.rents')).toHaveValue('7200');
    });

    it("gives the documents of the partner's return to the partner", async () => {
        // Nothing let yet; without the key, the demo shows its studio
        appStorage.setItem(RENTAL_YEARS_STORAGE_KEY, JSON.stringify({ version: 1, items: [] }));
        appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({ version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Alex' }], years: {} }));
        render(<DocumentsStep prepared={{ ...preparedDeclaration(), returnId: 'partner', scope: { main: PARTNER_ID, members: [PARTNER_ID], household: null } }} years={['2025']} onChange={vi.fn()} goTo={vi.fn()} />);
        reader.read.mockResolvedValueOnce({ status: 'read', reading: { kind: 'fr_payslip', issuer: 'ACME', amounts: {}, payslip: {} } });
        drop('paie.pdf');
        expect(await screen.findByText('payslip:paie.pdf for partner')).toBeInTheDocument();
        reader.read.mockResolvedValueOnce({ status: 'read', reading: { kind: 'fr_rental_statement', issuer: 'Agence', taxYear: '2025', amounts: { gross_rents: 7200 } } });
        drop('gerance.pdf');
        expect(await screen.findByLabelText('tax:rental.holder')).toHaveValue(PARTNER_ID);
        appStorage.removeItem(HOUSEHOLD_STORAGE_KEY);
        appStorage.removeItem(RENTAL_YEARS_STORAGE_KEY);
    });
});

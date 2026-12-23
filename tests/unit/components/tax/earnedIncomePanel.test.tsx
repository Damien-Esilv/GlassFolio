/**
 * Earned income panel of the declaration page (TGLA-374): an unknown year opens it, a line is entered by hand, a
 * payslip is read on the device and confirmed, a scanned one falls back to typing, the cash flow gives an estimate.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }),
}));

const reader = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../../src/services/tax/documents/payslip', () => ({ readPayslipFile: reader.read }));

const operations = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: operations.list } }));

import { EarnedIncomePanel } from '../../../../src/components/tax/EarnedIncomePanel';
import { earnedIncomeService, EARNED_INCOME_STORAGE_KEY } from '../../../../src/services/tax/income/earnedIncomeService';
import { appStorage } from '../../../../src/services/storage/appStorage';

const YEARS = ['2024', '2025', '2026'];

const pdf = (name: string): File => {
    const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(8) });
    return file;
};

describe('EarnedIncomePanel', () => {
    beforeEach(() => {
        appStorage.setItem(EARNED_INCOME_STORAGE_KEY, JSON.stringify({ version: 1, lines: [], actualExpenses: {}, legacyMigrated: true }));
        reader.read.mockReset();
        operations.list.mockReset();
    });

    it('opens on an unknown year and saves a line entered by hand', async () => {
        const onChange = vi.fn();
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={onChange} />);
        expect(await screen.findByText('tax:earnedIncome.unknown')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:earnedIncome.addManual'));
        fireEvent.change(screen.getByLabelText('tax:earnedIncome.fields.label'), { target: { value: 'ACME SAS' } });
        fireEvent.change(screen.getByLabelText('tax:earnedIncome.fields.amount'), { target: { value: '32000' } });
        fireEvent.click(screen.getByText('tax:earnedIncome.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(await screen.findByText('ACME SAS')).toBeInTheDocument();
        expect(earnedIncomeService.yearSummary('FR', '2025')).toMatchObject({ known: true, byKind: { salary: 32000 } });
        // France offers actual costs once there is a salary
        expect(screen.getByLabelText(/tax:earnedIncome.actualExpenses/)).toBeInTheDocument();
    });

    it('reads a payslip, shows its figures to check, and files them in the year of the payslip', async () => {
        reader.read.mockResolvedValue({
            status: 'read',
            reading: { kind: 'fr_payslip', employer: 'ACME SAS', periodStart: '2024-12-01', periodEnd: '2024-12-31', periodAmount: 2400, yearToDateAmount: 28800, periodTaxWithheld: 180, yearToDateTaxWithheld: 2160 },
        });
        const onChange = vi.fn();
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={onChange} />);
        await screen.findByText('tax:earnedIncome.unknown');
        fireEvent.change(screen.getByTestId('payslip-file'), { target: { files: [pdf('bulletin-2024-12.pdf')] } });
        expect(await screen.findByText('tax:earnedIncome.payslip.cumulative.fr_payslip')).toBeInTheDocument();
        expect(screen.getByLabelText('tax:earnedIncome.fields.amount')).toHaveValue(28800);
        expect(screen.getByLabelText('tax:earnedIncome.fields.taxWithheld')).toHaveValue(2160);
        expect(screen.getByLabelText('tax:earnedIncome.fields.taxYear')).toHaveValue('2024');
        fireEvent.click(screen.getByText('tax:earnedIncome.payslip.save'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(screen.getByText('tax:earnedIncome.savedOtherYear')).toBeInTheDocument();
        expect(earnedIncomeService.linesOf('FR', '2024')).toEqual([
            expect.objectContaining({ label: 'ACME SAS', amount: 28800, taxWithheld: 2160, source: 'payslip', fileName: 'bulletin-2024-12.pdf' }),
        ]);
    });

    it('asks for the figures by hand when the PDF is a scan', async () => {
        reader.read.mockResolvedValue({ status: 'scanned' });
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={vi.fn()} />);
        await screen.findByText('tax:earnedIncome.unknown');
        fireEvent.change(screen.getByTestId('payslip-file'), { target: { files: [pdf('scan.pdf')] } });
        expect(await screen.findByText('tax:earnedIncome.payslip.scanned')).toBeInTheDocument();
        expect(screen.getByLabelText('tax:earnedIncome.fields.amount')).toHaveValue(null);
    });

    it('uses the cash flow estimate, marked as such', async () => {
        operations.list.mockResolvedValue([
            { merchantKey: 'acme', label: 'ACME SAS', amount: 3250, excluded: false },
            { merchantKey: 'acme', label: 'ACME SAS', amount: 3250, excluded: false },
        ]);
        const onChange = vi.fn();
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={onChange} />);
        await screen.findByText('tax:earnedIncome.unknown');
        fireEvent.click(screen.getByText('tax:earnedIncome.estimateFromCashflow'));
        expect(await screen.findByText('tax:earnedIncome.cashflow.netWarning')).toBeInTheDocument();
        fireEvent.click(screen.getByText('tax:earnedIncome.cashflow.use'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(await screen.findByText('tax:earnedIncome.sources.cashflow')).toBeInTheDocument();
        expect(earnedIncomeService.yearSummary('FR', '2025')).toMatchObject({ estimated: true, byKind: { salary: 6500 } });
    });

    it('offers British documents and no actual costs in the United Kingdom', async () => {
        await earnedIncomeService.addLine({ jurisdiction: 'UK', taxYear: '2025-26', kind: 'salary', label: 'ACME Ltd', amount: 48500, source: 'manual' });
        render(<EarnedIncomePanel jurisdiction="UK" taxYear="2025-26" years={['2024-25', '2025-26']} onChange={vi.fn()} />);
        // A known year starts folded
        fireEvent.click(await screen.findByText('tax:earnedIncome.show'));
        expect(screen.getByText('tax:earnedIncome.import.uk_p60')).toBeInTheDocument();
        expect(screen.queryByLabelText(/tax:earnedIncome.actualExpenses/)).not.toBeInTheDocument();
    });
});

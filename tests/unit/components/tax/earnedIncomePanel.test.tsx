/**
 * Earned income panel of the declaration page (TGLA-374): an unknown year opens it, a line is entered by hand, a
 * payslip is read on the device and confirmed, a scanned one falls back to typing, the cash flow gives an estimate.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }),
}));

const reader = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../../src/services/tax/documents/payslip', () => ({ readPayslipFile: reader.read }));

const operations = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('../../../../src/services/cashflow/cashflowService', () => ({ cashflowService: { listOperations: operations.list } }));

import { EarnedIncomePanel } from '../../../../src/components/tax/EarnedIncomePanel';
import { earnedIncomeService, EARNED_INCOME_STORAGE_KEY } from '../../../../src/services/tax/income/earnedIncomeService';
import { HOUSEHOLD_STORAGE_KEY } from '../../../../src/services/tax/household/householdService';
import { emptyHouseholdYear, PARTNER_ID, type HouseholdYear } from '../../../../src/services/tax/household/household';
import { appStorage } from '../../../../src/services/storage/appStorage';

const YEARS = ['2024', '2025', '2026'];

const pdf = (name: string): File => {
    const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new ArrayBuffer(8) });
    return file;
};

/** Camille is still among the people of the household, whatever the situation of the year. */
const household = (year: Partial<HouseholdYear>): void => appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({
    version: 1, members: [{ id: PARTNER_ID, relation: 'partner', name: 'Camille' }], years: { 'FR:2025': { ...emptyHouseholdYear(), ...year } },
}));
const salary = (label: string, amount: number, memberId?: string): ReturnType<typeof earnedIncomeService.addLine> =>
    earnedIncomeService.addLine({ jurisdiction: 'FR', taxYear: '2025', kind: 'salary', label, amount, source: 'manual', ...(memberId ? { memberId } : {}) });
const digits = (element: HTMLElement): string => (element.textContent ?? '').replace(/\D/g, '');

describe('EarnedIncomePanel', () => {
    beforeEach(() => {
        appStorage.removeItem(HOUSEHOLD_STORAGE_KEY);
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

    it('leaves the income of someone who is not on the return out of the total, and still shows it (TGLA-387)', async () => {
        household({ status: 'single' });
        await salary('ACME SAS', 32000);
        await salary('Mairie Exemple', 25100, PARTNER_ID);
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={vi.fn()} />);
        fireEvent.click(await screen.findByText('tax:earnedIncome.show'));
        const own = screen.getByRole('list', { name: 'tax:earnedIncome.onReturn' });
        expect(within(own).getByText('ACME SAS')).toBeInTheDocument();
        expect(within(own).queryByText('Mairie Exemple')).not.toBeInTheDocument();
        expect(digits(screen.getByTestId('earned-income-total'))).toBe('3200000');
        const apart = screen.getByRole('list', { name: 'tax:earnedIncome.offReturn' });
        expect(within(apart).getByText('Mairie Exemple')).toBeInTheDocument();
        // Its owner is kept while it is edited
        fireEvent.click(within(apart).getByLabelText('tax:earnedIncome.edit'));
        expect(screen.getByLabelText('tax:earnedIncome.fields.member')).toHaveValue(PARTNER_ID);
    });

    it('says the year is not entered when only someone else has an income', async () => {
        household({ status: 'single' });
        await salary('Mairie Exemple', 25100, PARTNER_ID);
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={vi.fn()} />);
        expect(await screen.findByText('tax:earnedIncome.unknown')).toBeInTheDocument();
        expect(screen.getByText('Mairie Exemple')).toBeInTheDocument();
    });

    it('counts both partners on a joint return, and lets a couple filing apart enter both', async () => {
        household({ status: 'married' });
        await salary('ACME SAS', 32000);
        await salary('Mairie Exemple', 25100, PARTNER_ID);
        const { unmount } = render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={vi.fn()} />);
        fireEvent.click(await screen.findByText('tax:earnedIncome.show'));
        expect(digits(screen.getByTestId('earned-income-total'))).toBe('5710000');
        expect(screen.queryByRole('list', { name: 'tax:earnedIncome.offReturn' })).not.toBeInTheDocument();
        unmount();

        household({ status: 'married', unionDate: '2025-06-14', separateReturns: true });
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={vi.fn()} />);
        fireEvent.click(await screen.findByText('tax:earnedIncome.show'));
        expect(digits(screen.getByTestId('earned-income-total'))).toBe('3200000');
        fireEvent.click(screen.getByText('tax:earnedIncome.addManual'));
        expect(within(screen.getByLabelText('tax:earnedIncome.fields.member')).getByText('Camille')).toBeInTheDocument();
    });

    it('asks for the income of a partner without a union, and shows it on their return (TGLA-388)', async () => {
        household({ status: 'single', cohabiting: true });
        await salary('ACME SAS', 32000);
        await salary('Mairie Exemple', 25100, PARTNER_ID);
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={vi.fn()} covers={[PARTNER_ID]} />);
        fireEvent.click(await screen.findByText('tax:earnedIncome.show'));
        expect(within(screen.getByRole('list', { name: 'tax:earnedIncome.onReturn' })).getByText('Mairie Exemple')).toBeInTheDocument();
        expect(digits(screen.getByTestId('earned-income-total'))).toBe('2510000');
        fireEvent.click(screen.getByText('tax:earnedIncome.addManual'));
        expect(within(screen.getByLabelText('tax:earnedIncome.fields.member')).getAllByRole('option').map(({ textContent }) => textContent)).toEqual(['tax:earnedIncome.you', 'Camille']);
        // What is added on their return is theirs unless the user says otherwise
        expect(screen.getByLabelText('tax:earnedIncome.fields.member')).toHaveValue(PARTNER_ID);
    });

    it('takes the actual costs of each person who works, on one return (TGLA-388)', async () => {
        household({ status: 'married' });
        await salary('ACME SAS', 32000);
        await salary('Mairie Exemple', 25100, PARTNER_ID);
        const onChange = vi.fn();
        render(<EarnedIncomePanel jurisdiction="FR" taxYear="2025" years={YEARS} onChange={onChange} />);
        fireEvent.click(await screen.findByText('tax:earnedIncome.show'));
        const [, theirs] = screen.getAllByLabelText(/^tax:earnedIncome\.actualExpensesOf/);
        fireEvent.change(theirs, { target: { value: '4200' } });
        fireEvent.blur(theirs);
        await waitFor(() => expect(onChange).toHaveBeenCalled());
        expect(earnedIncomeService.actualExpenses('FR', '2025', PARTNER_ID)).toBe(4200);
        expect(earnedIncomeService.actualExpenses('FR', '2025')).toBeUndefined();
    });
});

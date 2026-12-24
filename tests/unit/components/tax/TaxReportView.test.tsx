/** How the report's own words read on the page (TGLA-362): counts are not amounts, and a missing price can be typed. */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../../src/services/tax/taxI18n';

vi.mock('../../../../src/services/tax/taxReportService', () => ({ taxReportService: { setManualPrices: vi.fn() } }));

import { AnomalyPanel, ReportHeadline, FormSheetsView, StepList } from '../../../../src/components/tax/TaxReportView';
import type { FormBox, TaxAnomaly, TaxReport } from '../../../../src/services/tax/engine/report';

describe('<StepList />', () => {
    it('writes quantities and counts as numbers, values as money', () => {
        render(<StepList currency="GBP" steps={[
            { key: 'cryptoRewards', params: { receipts: 31, quantity: 0.01234567, symbol: 'SOL' } },
            { key: 'marketValue', params: { quantity: 0.005, symbol: 'BTC', value: 250 } },
            { key: 'networkFees', params: { count: 12, quantity: 0.02, symbol: 'ETH' } },
        ]} />);
        expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
            '0.01234567 SOL received in 31 payment(s), each at the value of its day.',
            'Value at the market price of the day: 0.005 BTC = £250.00.',
            'Fees paid in ETH on 12 day(s): 0.02 in all, at the price of each day.',
        ]);
    });
});

describe('<ReportHeadline />', () => {
    it('explains the estimated tax inside a well-formed definition list', () => {
        const report = { currency: 'EUR', headline: { gains: 300, losses: 0, taxableIncome: 0, estimatedTax: 94.2 } } as unknown as TaxReport;
        const { container } = render(<ReportHeadline report={report} />);
        expect(screen.getByText(/Excludes tax on your salary/)).toBeTruthy();
        const misplaced = [...container.querySelectorAll('dl > div > *')].filter(element => !['DT', 'DD'].includes(element.tagName));
        expect(misplaced).toEqual([]);
    });
});

describe('<AnomalyPanel />', () => {
    const report = (...anomalies: TaxAnomaly[]): TaxReport => ({ currency: 'EUR', anomalies, missingPrices: [{ symbol: 'GHOST', day: '2025-06-02' }] } as unknown as TaxReport);
    const anomaly = (key: string, severity: TaxAnomaly['severity']): TaxAnomaly => ({ key, severity, transactionIds: ['a', 'b'], params: { symbols: 'GHOST, SPOOK' } });

    it('names the assets, and asks for the missing prices once, under the most serious point they settle', () => {
        render(<AnomalyPanel report={report(anomaly('cryptoCostAssumed', 'warning'), anomaly('cryptoPriceMissing', 'blocking'), anomaly('cryptoCostUnknown', 'blocking'))} onDataChanged={() => undefined} />);
        const items = screen.getAllByRole('listitem').filter(item => item.textContent?.includes('GHOST, SPOOK'));
        expect(items).toHaveLength(3);
        expect(screen.getAllByRole('button', { name: 'Save prices' })).toHaveLength(1);
        expect(items[0].textContent).toContain('No market price on the day of a transaction');
        expect(items[0].contains(screen.getByRole('button', { name: 'Save prices' }))).toBe(true);
        expect(items[2].textContent).toContain('2 receipt(s) without a purchase price');
    });

    it('opens the settings where an account abroad is completed', () => {
        render(<MemoryRouter><AnomalyPanel report={report({ key: 'foreignAccountIncomplete', severity: 'info', transactionIds: [], params: { names: 'IBKR · CTO' } })} /></MemoryRouter>);
        expect(screen.getByRole('listitem').textContent).toContain('IBKR · CTO');
        expect(screen.getByRole('link', { name: 'Institutions & accounts' }).getAttribute('href')).toBe('/settings?tab=accounts');
    });
});

describe('<FormSheetsView />', () => {
    const box = (boxId: string, label: string, answer: Partial<FormBox>): FormBox => ({ boxId, labelKey: `tax:report.boxes.3916.${label}`, amount: 0, kind: 'text', confidence: 'determined', steps: [], ...answer });

    it('names each account abroad and words what to write, what to copy and what is missing', () => {
        render(<FormSheetsView report={{ currency: 'EUR', forms: [{
            formId: '3916', boxes: [], notes: [{ key: 'frForeignToState' }],
            rows: [{ key: 'a', title: 'IBKR · CTO', boxes: [
                box('2', 'nature', { textKey: 'tax:report.foreign.kinds.bank' }), box('3.1', 'number', { textKey: 'tax:report.foreign.numberEnding', textParams: { ending: '1234' } }),
                box('3.1', 'opened', { text: '2019-05-02' }), box('3.1', 'address', { textKey: 'tax:report.toComplete' }),
            ] }],
        }] } as unknown as TaxReport} />);
        expect(screen.getByText('IBKR · CTO')).toBeTruthy();
        expect(screen.queryByText('Line 1')).toBeNull();
        const cells = within(screen.getByRole('table')).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent));
        expect(cells).toEqual([
            ['2', 'Kind of account', 'Bank or securities account'], ['3.1', 'Account number', 'Ends with 1234: copy it in full from a statement or your online profile'],
            ['3.1', 'Opening date', 'May 2, 2019'], ['3.1', 'Address of the institution', 'To complete'],
        ]);
        expect(screen.getByText(/frames 3.2 and 4.3/)).toBeTruthy();
    });
});

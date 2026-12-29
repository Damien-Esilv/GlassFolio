/**
 * Payslips read on the device (TGLA-374): synthetic texts shaped like what the local PDF reader returns.
 */
import { describe, expect, it } from 'vitest';
import { britishAmounts, frenchAmounts, parsePayslipText } from '../../../../../src/services/tax/documents/payslip';

const FRENCH = [
    '--- Page 1 ---',
    'ACME CONSEIL SAS',
    '12 rue de la Paix',
    '75002 PARIS',
    'SIRET : 123 456 789 00012 Code NAF : 6202A',
    'BULLETIN DE PAIE',
    'Période du 01/12/2025 au 31/12/2025',
    'Salaire de base 151,67 3 000,00',
    'Net à payer avant impôt sur le revenu 2 345,67',
    'Impôt sur le revenu prélevé à la source Base 2 400,00 Taux 7,50 % 180,00',
    'Net payé 2 165,67',
    'Net imposable 2 400,00 28 800,00',
].join('\n');

describe('payslip reading', () => {
    it('reads French amounts, never a percentage or an identifier', () => {
        expect(frenchAmounts('Base 2 400,00 Taux 7,50 % 180,00')).toEqual([2400, 180]);
        expect(frenchAmounts('SIRET : 123 456 789 00012')).toEqual([]);
        expect(frenchAmounts('Net imposable 2.400,00')).toEqual([2400]);
        expect(britishAmounts('In this employment £35,000.00 £4,486.00')).toEqual([35000, 4486]);
    });

    it('reads a French payslip: employer, period, net taxable of the month and of the year, tax withheld', () => {
        expect(parsePayslipText(FRENCH)).toEqual({
            kind: 'fr_payslip',
            employer: 'ACME CONSEIL SAS',
            periodStart: '2025-12-01',
            periodEnd: '2025-12-31',
            periodAmount: 2400,
            yearToDateAmount: 28800,
            periodTaxWithheld: 180,
        });
    });

    it('reads the month from its name when the payslip gives no dates', () => {
        const reading = parsePayslipText('Bulletin de salaire\nPaie de février 2024\nNet imposable 1 900,00');
        expect(reading).toMatchObject({ kind: 'fr_payslip', periodStart: '2024-02-01', periodEnd: '2024-02-29', periodAmount: 1900 });
        expect(reading.yearToDateAmount).toBeUndefined();
    });

    it('reads a P60: tax year, pay and tax of this employment, employer', () => {
        const text = [
            'P60 End of Year Certificate',
            'Tax year to 5 April 2025',
            "Employee's details",
            'Pay and Income Tax details',
            'In previous employment(s) £0.00 £0.00',
            'In this employment £35,000.00 £4,486.00',
            'Total for year £35,000.00 £4,486.00',
            "Employer's full name and address",
            'ACME LTD, 1 HIGH STREET, LONDON',
        ].join('\n');
        expect(parsePayslipText(text)).toEqual({
            kind: 'uk_p60',
            employer: 'ACME LTD, 1 HIGH STREET, LONDON',
            taxYear: '2024-25',
            periodStart: '2024-04-06',
            periodEnd: '2025-04-05',
            yearToDateAmount: 35000,
            yearToDateTaxWithheld: 4486,
        });
    });

    it('reads a P45: pay and tax to the leaving date, in the tax year it falls in', () => {
        const text = ['P45 Part 1A', 'Leaving date 30 09 2025', 'Total pay to date £18,000.00', 'Total tax to date £2,100.00', 'Employer name and address', 'ACME LTD'].join('\n');
        expect(parsePayslipText(text)).toEqual({
            kind: 'uk_p45',
            employer: 'ACME LTD',
            taxYear: '2025-26',
            periodStart: '2025-04-06',
            periodEnd: '2025-09-30',
            yearToDateAmount: 18000,
            yearToDateTaxWithheld: 2100,
        });
    });

    it('says when a text is no payslip at all', () => {
        expect(parsePayslipText('Facture n° 42\nTotal TTC 120,00')).toEqual({ kind: 'unknown', employer: '' });
    });
});

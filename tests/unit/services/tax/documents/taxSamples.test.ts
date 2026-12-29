/** The fictitious documents of test-data/tax/, read as the user's own PDF would be (Epic E58 — TGLA-386). */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readTaxDocumentFile, type TaxDocumentReading } from '../../../../../src/services/tax/documents/taxDocument';
import { testDataFiles, testDataPath } from '../../../../fixtures/testData';

// The browser build of the reader needs APIs jsdom has not; the legacy build is the same reader for Node
vi.mock('pdfjs-dist', () => pdfjs);
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: `${process.cwd()}/node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs` }));

const EXPECTED: Record<string, Partial<TaxDocumentReading>> = {
    'fr_prefilled_student_2025.pdf': { kind: 'fr_prefilled', taxYear: '2025', amounts: { salaries: 9000, withholding_tax: 312, other_investment_income: 45, advance_flat_tax_paid: 6 } },
    'fr_assessment_2024.pdf': { kind: 'fr_assessment', taxYear: '2024', facts: { shares: 3, referenceIncome: 62300, taxableIncome: 60100, securitiesLosses: { '2022': 1250, '2024': 300 }, propertyDeficits: 2100, retirementCaps: [9137, 4637] } },
    'fr_ifu_2025.pdf': { kind: 'fr_ifu', taxYear: '2025', issuer: 'BANQUE FICTIVE SA' },
    'fr_rental_statement_2025.pdf': { kind: 'fr_rental_statement', taxYear: '2025', issuer: 'AGENCE DU PARC', amounts: { gross_rents: 9600, management_costs: 691.2, insurance_premiums: 240, repair_costs: 1150, property_taxes: 820, condominium_provisions: 960 } },
    'fr_loan_interest_2025.pdf': { kind: 'fr_loan_interest', taxYear: '2025', issuer: 'CRÉDIT EXEMPLE', amounts: { loan_interest: 2480.35, loan_insurance: 312 } },
    'uk_landlord_statement_2025-26.pdf': { kind: 'uk_rental_statement', taxYear: '2025-26', issuer: 'PARK LETTINGS', amounts: { property_income: 12000, property_professional_fees: 1440, property_repairs: 350.5, property_rent_rates_insurance: 180 } },
};

describe('sample tax documents', () => {
    const readings: Record<string, TaxDocumentReading> = {};
    beforeAll(async () => {
        for (const name of testDataFiles('tax')) {
            const result = await readTaxDocumentFile(new Uint8Array(readFileSync(testDataPath(name))), name.startsWith('uk') ? 'UK' : 'FR');
            if (result.status !== 'read') throw new Error(`${name}: ${result.status}`);
            readings[name] = result.reading;
        }
    });

    it.each(Object.entries(EXPECTED))('reads %s', (name, expected) => {
        expect(readings[name]).toMatchObject(expected);
    });

    it('reads every box of the yearly statement of a bank', () => {
        expect(Object.values(readings['fr_ifu_2025.pdf'].amounts).sort((a, b) => a - b)).toEqual([41, 46, 320, 361, 1100]);
    });

    it('reads the payslip and the P60 with the tax already withheld', () => {
        expect(readings['fr_payslip_student_2025.pdf']).toMatchObject({ kind: 'fr_payslip', issuer: 'LIBRAIRIE EXEMPLE SARL', taxYear: '2025', payslip: { yearToDateAmount: 9000, yearToDateTaxWithheld: 312 } });
        expect(readings['uk_p60_2025-26.pdf']).toMatchObject({ kind: 'uk_p60', issuer: 'EXAMPLE STORES LTD', taxYear: '2025-26', payslip: { yearToDateAmount: 31200, yearToDateTaxWithheld: 3726 } });
    });
});

/** Tax documents read on the device (Epic E58 — TGLA-380): invented documents, laid out as the real ones are. */
import { describe, expect, it } from 'vitest';
import { readBoxAmounts, readTaxDocumentText } from '../../../../../src/services/tax/documents/taxDocument';

const boxes = (text: string): Record<string, number> => readBoxAmounts(text.split('\n'), new Set(['1AJ', '1BJ', '2DC', '2TR', '2CK', '2CH', '2BH', '3VG', '8HV', '6NS']));

describe('box codes', () => {
    it('reads the amount after a code, whole euros or cents, several codes on a line', () => {
        expect(boxes('Salaires 1AJ 23 456 1BJ 12 000\n2DC Dividendes 1 234,56 €\n2TR : 78')).toEqual({ '1AJ': 23456, '1BJ': 12000, '2DC': 1234.56, '2TR': 78 });
    });

    it('reads an amount written before its code, or alone on the next line', () => {
        expect(boxes('Plus-values 1 500 3VG\n2CK\n128')).toEqual({ '3VG': 1500, '2CK': 128 });
    });

    it('never takes a rate, a date or a duration for an amount', () => {
        expect(boxes('2DC Revenus ouvrant droit à abattement de 40 %\n2CH Contrats de plus de 8 ans\n2TR versements depuis le 27/09/2017')).toEqual({});
        expect(boxes('2CH Contrats de plus de 8 ans 1 200')).toEqual({ '2CH': 1200 });
    });

    it('ignores codes no form of the year has, and adds nothing up when a code is repeated', () => {
        expect(boxes('9ZZ 100\n1AJ 20 000\nRappel 1AJ 20 000')).toEqual({ '1AJ': 20000 });
    });
});

describe('French documents', () => {
    it('recognises a pre-filled return and its income year', () => {
        const reading = readTaxDocumentText(`DIRECTION GÉNÉRALE DES FINANCES PUBLIQUES
DÉCLARATION PRÉREMPLIE DES REVENUS 2025
N° 2042 K
Traitements et salaires connus 1AJ 9 000 1BJ
Retenue à la source déjà payée 8HV 312
Intérêts 2TR 45`, 'FR');
        expect(reading).toMatchObject({ kind: 'fr_prefilled', taxYear: '2025', amounts: { salaries: 9000, withholding_tax: 312, other_investment_income: 45 } });
    });

    it("recognises last year's return", () => {
        const reading = readTaxDocumentText('DÉCLARATION DES REVENUS 2024\nN° 2042\nSalaires 1AJ 18 200\nMoins-values 3VH 640', 'FR');
        expect(reading).toMatchObject({ kind: 'fr_return', taxYear: '2024', amounts: { salaries: 18200, securities_net_loss: 640 } });
    });

    it('takes from a tax notice the shares, the reference income and what carries over', () => {
        const reading = readTaxDocumentText(`AVIS D'IMPÔT ÉTABLI EN 2025
IMPÔT SUR LES REVENUS DE L'ANNÉE 2024
Nombre de parts : 2,50
Revenu fiscal de référence : 41 230 €
Revenu imposable 38 900
Pertes sur valeurs mobilières de 2022 restant à reporter 1 250
Pertes sur valeurs mobilières de 2024 restant à reporter 300
Déficits fonciers restant à reporter 2 100
PLAFOND ÉPARGNE RETRAITE
Plafond pour les cotisations versées en 2025 9 137 4 637`, 'FR');
        expect(reading.kind).toBe('fr_assessment');
        expect(reading.taxYear).toBe('2024');
        expect(reading.facts).toEqual({
            shares: 2.5, referenceIncome: 41230, taxableIncome: 38900, securitiesLosses: { '2022': 1250, '2024': 300 }, propertyDeficits: 2100, retirementCaps: [9137, 4637],
        });
    });

    it('reads the tax itself on a notice, to compare it with the calculation of the app', () => {
        const { kind, facts } = readTaxDocumentText(`AVIS D'IMPÔT 2026
Impôt sur les revenus 2025
Nombre de parts 1,00
Revenu imposable 54 000
Impôt sur les revenus soumis au barème 8 104
Impôt sur le revenu net avant corrections 8 104
Impôt sur le revenu net 7 906
Retenue à la source prélevée par vos employeurs 5 000
Total des prélèvements sociaux nets 172
Revenu fiscal de référence 54 000`, 'FR');
        expect(kind).toBe('fr_assessment');
        expect(facts).toEqual({ shares: 1, taxableIncome: 54_000, incomeTax: 7_906, withheld: 5_000, socialContributions: 172, referenceIncome: 54_000 });
    });

    it("reads HMRC's calculations: the SA302 and the P800", () => {
        expect(readTaxDocumentText(`HM Revenue & Customs
Tax calculation SA302
Tax year 2025-26
Total income received £45,000.00
minus Personal Allowance £12,570.00
Total income on which tax is due £32,430.00
Income Tax due £6,486.00
minus Tax deducted £5,000.00`, 'UK')).toMatchObject({ kind: 'uk_sa302', taxYear: '2025-26', facts: { taxableIncome: 32_430, incomeTax: 6_486, withheld: 5_000 } });
        expect(readTaxDocumentText(`HM Revenue & Customs
P800 Tax Calculation for the year ended 5 April 2026
Taxable income £32,430.00
Total tax due £6,486.00
Tax paid £5,000.00`, 'UK')).toMatchObject({ kind: 'uk_p800', taxYear: '2025-26', facts: { taxableIncome: 32_430, incomeTax: 6_486, withheld: 5_000 } });
    });

    it('reads the yearly statement of a bank by its codes, then by its labels', () => {
        const coded = readTaxDocumentText(`BANQUE FICTIVE SA
IMPRIMÉ FISCAL UNIQUE - REVENUS 2025
Revenus éligibles à l'abattement de 40 % 2DC 320
Produits de placement à revenu fixe 2TR 41
Prélèvement forfaitaire non libératoire 2CK 46
Plus-values 3VG 1 100`, 'FR');
        expect(coded).toMatchObject({ kind: 'fr_ifu', taxYear: '2025', issuer: 'BANQUE FICTIVE SA', amounts: { dividends_with_allowance: 320, other_investment_income: 41, advance_flat_tax_paid: 46, securities_net_gain: 1100 } });
        const labelled = readTaxDocumentText(`COURTIER EXEMPLE
Déclaration récapitulative des opérations sur valeurs mobilières (2561 ter) 2025
Dividendes éligibles à l'abattement 210,40
Intérêts 12,30
Moins-value nette de cession 530,00`, 'FR');
        expect(labelled).toMatchObject({ kind: 'fr_ifu', amounts: { dividends_with_allowance: 210.4, other_investment_income: 12.3, securities_net_loss: 530 } });
    });

    it("reads a letting agent's yearly statement, by the lines of the 2044 or by its labels", () => {
        const coded = readTaxDocumentText(`AGENCE DU PORT
Aide à la déclaration des revenus fonciers 2025 (2044)
Ligne 211 Loyers bruts 9 600,00
Ligne 221 Honoraires de gestion 672,00
Ligne 224 Travaux 410,50
Ligne 227 Taxe foncière 890,00`, 'FR');
        expect(coded).toMatchObject({ kind: 'fr_rental_statement', taxYear: '2025', issuer: 'AGENCE DU PORT', amounts: { gross_rents: 9600, management_costs: 672, repair_costs: 410.5, property_taxes: 890 } });
        const labelled = readTaxDocumentText(`AGENCE DU PORT
Compte rendu de gérance - année 2025
Total des loyers encaissés 9 600,00
Honoraires de gérance 672,00
Assurance loyers impayés 240,00
Provisions pour charges de copropriété 600,00`, 'FR');
        expect(labelled).toMatchObject({ kind: 'fr_rental_statement', amounts: { gross_rents: 9600, management_costs: 672, insurance_premiums: 240, condominium_provisions: 600 } });
    });

    it('reads the yearly statement of an SCPI, its costs, its interest and its share taxed abroad', () => {
        const reading = readTaxDocumentText(`PIERRE EXEMPLE SCPI
Relevé fiscal des revenus 2025
Revenus fonciers bruts 1 240 €
Frais et charges déductibles 210 €
Intérêts d'emprunt de la société 95 €
Intérêts personnels non compris
Revenus ouvrant droit à un crédit d'impôt égal à l'impôt français 430 €`, 'FR');
        expect(reading).toMatchObject({
            kind: 'fr_scpi_statement', taxYear: '2025',
            amounts: { company_gross_income: 1240, company_costs: 210, company_loan_interest: 95, income_with_french_tax_credit: 430 },
        });
    });

    it('reads the interest certificate of a loan', () => {
        const reading = readTaxDocumentText(`CRÉDIT FICTIF
Attestation d'intérêts d'emprunt - année 2025
Capital remboursé 4 200,00
Intérêts payés 1 834,22
Cotisations d'assurance 216,00`, 'FR');
        expect(reading).toMatchObject({ kind: 'fr_loan_interest', taxYear: '2025', amounts: { loan_interest: 1834.22, loan_insurance: 216 } });
    });

    it('leaves a payslip to its own reader, and says when it knows nothing', () => {
        expect(readTaxDocumentText('BULLETIN DE PAIE\nPériode du 01/12/2025 au 31/12/2025\nCumul net imposable 9 000,00', 'FR')).toMatchObject({ kind: 'fr_payslip', payslip: { yearToDateAmount: 9000 } });
        expect(readTaxDocumentText('Recette de la tarte aux pommes\nSucre 100', 'FR')).toMatchObject({ kind: 'unknown', amounts: {} });
    });
});

describe('British documents', () => {
    it('reads a P60, a letting agent statement and a mortgage interest certificate', () => {
        expect(readTaxDocumentText('P60 End of Year Certificate\nTax year to 5 April 2026\nIn this employment 32,000.00 3,886.00', 'UK')).toMatchObject({ kind: 'uk_p60', taxYear: '2025-26' });
        expect(readTaxDocumentText(`HARBOUR LETTINGS
Landlord annual statement 6 April 2025 to 5 April 2026
Total rent received £12,000.00
Management fees £1,200.00
Repairs and maintenance £350.00`, 'UK')).toMatchObject({ kind: 'uk_rental_statement', taxYear: '2025-26', amounts: { property_income: 12000, property_professional_fees: 1200, property_repairs: 350 } });
        expect(readTaxDocumentText(`EXAMPLE BANK
Certificate of mortgage interest
Tax year 2025/26
Interest charged £3,410.55`, 'UK')).toMatchObject({ kind: 'uk_mortgage_interest', taxYear: '2025-26', amounts: { residential_finance_costs: 3410.55 } });
    });
});

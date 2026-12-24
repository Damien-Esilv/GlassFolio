/**
 * Writes the fictitious tax documents of `test-data/tax/` (Epic E58 — TGLA-386): invented people, employers and banks,
 * laid out like the real papers so the reader can be tried on them. Run it again after changing a line below.
 * Usage: node scripts/generate-tax-samples.mjs [folder]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const folder = process.argv[2] ?? fileURLToPath(new URL('../test-data/tax/', import.meta.url));

/** Each line is [label, right-hand column]; a title has no column. */
const SAMPLES = {
    'fr_prefilled_student_2025.pdf': [
        ['DIRECTION GÉNÉRALE DES FINANCES PUBLIQUES'], ['DÉCLARATION PRÉREMPLIE DES REVENUS 2025'], ['N° 2042 K'], ['Exemple fictif : LOU EXEMPLE'], [],
        ['Traitements et salaires connus', '1AJ 9 000'], ['Retenue à la source déjà payée', '8HV 312'], ['Intérêts et autres produits de placement à revenu fixe', '2TR 45'],
        ['Prélèvement forfaitaire non libératoire déjà versé', '2CK 6'],
    ],
    'fr_payslip_student_2025.pdf': [
        ['LIBRAIRIE EXEMPLE SARL'], ['SIRET 000 000 000 00000'], ['BULLETIN DE PAIE'], ['Période du 01/12/2025 au 31/12/2025'], [],
        ['Salaire de base', '65,00 780,00'], ['Net à payer avant impôt sur le revenu', '640,00'], ['Net imposable', '660,00 9 000,00'], ['Impôt sur le revenu prélevé à la source', '26,00'], ['Cumul annuel impôt sur le revenu prélevé à la source', '312,00'],
    ],
    'fr_assessment_2024.pdf': [
        ["AVIS D'IMPÔT ÉTABLI EN 2025"], ["IMPÔT SUR LES REVENUS DE L'ANNÉE 2024"], ['Exemple fictif : foyer EXEMPLE'], [],
        ['Nombre de parts', '3,00'], ['Revenu fiscal de référence', '62 300'], ['Revenu imposable', '60 100'],
        ['Pertes sur valeurs mobilières de 2022 restant à reporter', '1 250'], ['Pertes sur valeurs mobilières de 2024 restant à reporter', '300'],
        ['Déficits fonciers restant à reporter', '2 100'], ['PLAFOND ÉPARGNE RETRAITE'], ['Plafond pour les cotisations versées en 2025', '9 137 4 637'],
    ],
    'fr_ifu_2025.pdf': [
        ['BANQUE FICTIVE SA'], ['IMPRIMÉ FISCAL UNIQUE - REVENUS 2025'], ['Récapitulatif à reporter sur la déclaration n° 2042'], [],
        ["Revenus éligibles à l'abattement de 40 %", '2DC 320'], ['Produits de placement à revenu fixe', '2TR 41'], ['Prélèvement forfaitaire non libératoire', '2CK 46'],
        ['Revenus déjà soumis aux prélèvements sociaux, avec CSG déductible', '2BH 361'], ['Plus-values de cession', '3VG 1 100'],
    ],
    'fr_rental_statement_2025.pdf': [
        ['AGENCE DU PARC'], ['COMPTE RENDU DE GÉRANCE - ANNÉE 2025'], ['Appartement T2, rue des Exemples'], [],
        ['Loyers encaissés', '9 600,00'], ['Honoraires de gestion', '691,20'], ['Assurance loyers impayés', '240,00'], ['Travaux et réparations', '1 150,00'],
        ['Taxe foncière', '820,00'], ['Provisions pour charges de copropriété', '960,00'],
    ],
    'fr_loan_interest_2025.pdf': [
        ['CRÉDIT EXEMPLE'], ["ATTESTATION D'INTÉRÊTS D'EMPRUNT IMMOBILIER"], ['Année 2025'], [],
        ['Intérêts payés', '2 480,35'], ['Assurance emprunteur', '312,00'],
    ],
    'uk_p60_2025-26.pdf': [
        ['P60 End of Year Certificate'], ['Tax year to 5 April 2026'], ["Employer's full name", 'EXAMPLE STORES LTD'], [],
        ['In this employment', '£31,200.00 £3,726.00'], ['Total for year', '£31,200.00 £3,726.00'],
    ],
    'uk_landlord_statement_2025-26.pdf': [
        ['PARK LETTINGS'], ['Annual landlord statement 2025-26'], ['Flat 2, Example Road'], [],
        ['Total rent received', '£12,000.00'], ['Management fees', '£1,440.00'], ['Repairs and maintenance', '£350.50'], ['Landlord insurance', '£180.00'],
    ],
};

mkdirSync(folder, { recursive: true });
for (const [name, lines] of Object.entries(SAMPLES)) {
    const pdf = await PDFDocument.create();
    // Fixed dates: the same lines give the same file
    pdf.setCreationDate(new Date('2026-01-01T00:00:00Z'));
    pdf.setModificationDate(new Date('2026-01-01T00:00:00Z'));
    pdf.setTitle(name.replace('.pdf', ''));
    const [regular, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
    const page = pdf.addPage([595, 842]);
    lines.forEach(([label, value], index) => {
        if (!label) return;
        const y = 780 - index * 24;
        page.drawText(label, { x: 50, y, size: 11, font: value === undefined ? bold : regular });
        if (value !== undefined) page.drawText(value, { x: 545 - regular.widthOfTextAtSize(value, 11), y, size: 11, font: regular });
    });
    const note = name.startsWith('uk') ? 'Fictitious sample: not an official document.' : 'Exemple fictif : ce document n\'a aucune valeur.';
    page.drawText(note, { x: 50, y: 40, size: 9, font: regular, color: rgb(0.4, 0.4, 0.4) });
    writeFileSync(join(folder, name), await pdf.save());
}

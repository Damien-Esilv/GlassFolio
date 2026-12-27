/**
 * Tax documents read on the device (Epic E58 — TGLA-380): the pre-filled return, last year's return and tax notice,
 * the yearly statement of a bank or broker (IFU), a letting agent's statement, a loan's interest certificate, and
 * payslips, P60s and P45s through their own reader. Nothing leaves the machine, and the document is never kept.
 *
 * Official boxes are printed with their code (1AJ, 2DC…), so codes are read first; layouts without codes are read by
 * their labels. Reading is a best guess on free text: the user confirms or corrects every figure.
 */
import { listRegistryTaxYears, resolveRegistryEntry } from '../registry/loadRegistry';
import type { JurisdictionId } from '../jurisdictions/types';
import { parsePayslipText, type PayslipReading } from './payslip';

export const TAX_DOCUMENT_KINDS = [
    'fr_payslip', 'uk_p60', 'uk_p45',
    'fr_prefilled', 'fr_return', 'fr_assessment', 'fr_ifu', 'fr_rental_statement', 'fr_scpi_statement', 'fr_loan_interest',
    'uk_rental_statement', 'uk_mortgage_interest', 'uk_sa302', 'uk_p800',
    'unknown',
] as const;
export type TaxDocumentKind = typeof TAX_DOCUMENT_KINDS[number];

/** What a tax notice says besides the boxes: it is compared with the app's calculation, and serves the following year. */
export interface TaxDocumentFacts {
    shares?: number;
    referenceIncome?: number;
    taxableIncome?: number;
    /** Income tax of the year, reductions and credits taken off, before what was already withheld */
    incomeTax?: number;
    capitalGainsTax?: number;
    socialContributions?: number;
    /** Tax already withheld or paid in the year */
    withheld?: number;
    /** Securities losses left to use, by the year they arose */
    securitiesLosses?: Record<string, number>;
    propertyDeficits?: number;
    /** Retirement savings limit left, the user's then the partner's */
    retirementCaps?: number[];
}

export interface TaxDocumentReading {
    kind: TaxDocumentKind;
    /** Bank, letting agent or employer; empty when not found */
    issuer: string;
    /** Tax year of the income on the document, as the jurisdiction names it */
    taxYear?: string;
    /** Amounts by registry concept (`salaries`, `dividends_with_allowance`, `gross_rents`…) */
    amounts: Record<string, number>;
    facts?: TaxDocumentFacts;
    payslip?: PayslipReading;
}

export type TaxDocumentFileResult = { status: 'read'; reading: TaxDocumentReading } | { status: 'scanned' } | { status: 'unreadable' };

/** Lower case, without accents, spaces of every width and apostrophes made plain: what the patterns read. */
const normalize = (line: string): string =>
    line.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[\u2019\u2018]/g, "'").toLowerCase();

/** 1 234 · 1.234 · 1234 · 1 234,56, but no date, rate or part of a longer number */
const FRENCH_NUMBER = String.raw`(?<![\d.,/-])\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?(?![\d/,]|\.\d)|(?<![\d.,/])\d+(?:,\d{1,2})?(?![\d/,]|\.\d)`;
const CURRENCY_END = String.raw`\s*(?:€|eur|euros)?\s*[.;)]?\s*$`;
const LAST_FRENCH = new RegExp(`(${FRENCH_NUMBER})${CURRENCY_END}`, 'i');

const frenchValue = (text: string): number => Number(text.replace(/[ .]/g, '').replace(',', '.'));

/** The amount a piece of line ends with; a number followed by words ("8 ans") or a sign ("40 %") is not one. */
function endingAmount(text: string): number | undefined {
    const match = LAST_FRENCH.exec(text.replace(/[\u00a0\u202f\u2009]/g, ' '));
    return match ? frenchValue(match[1]) : undefined;
}

const isAmountOnly = (line: string): boolean => new RegExp(`^\\s*(?:${FRENCH_NUMBER})${CURRENCY_END}`, 'i').test(line);

/**
 * Amounts by box code. The amount follows its code up to the next one; else it stands alone on the next line, or just
 * before the code. A code met twice keeps its first amount: a document repeats its figures, it does not add them.
 */
export function readBoxAmounts(rawLines: readonly string[], codes: ReadonlySet<string>): Record<string, number> {
    const lines = rawLines.map(line => line.replace(/[\u00a0\u202f\u2009]/g, ' '));
    const found: Record<string, number> = {};
    lines.forEach((line, index) => {
        const marks = [...line.matchAll(/(?<![A-Z0-9])([1-9][A-Z]{2})(?![A-Z0-9])/g)].filter(match => codes.has(match[1]));
        marks.forEach((mark, rank) => {
            const start = (mark.index ?? 0) + mark[0].length;
            let amount = endingAmount(line.slice(start, marks[rank + 1]?.index ?? line.length));
            if (amount === undefined && marks.length === 1 && line.slice(start).trim() === '') {
                amount = endingAmount(line.slice(0, mark.index)) ?? (isAmountOnly(lines[index + 1] ?? '') ? endingAmount(lines[index + 1]) : undefined);
            }
            if (amount !== undefined) found[mark[1]] ??= amount;
        });
    });
    return found;
}

type LabelRule = readonly [concept: string, pattern: RegExp];

/** The first line that carries a label and ends with an amount, for each concept. */
function readLabels(lines: readonly string[], rules: readonly LabelRule[], amountOf: (line: string) => number | undefined): Record<string, number> {
    const found: Record<string, number> = {};
    for (const line of lines) {
        const plain = normalize(line);
        const rule = rules.find(([, pattern]) => pattern.test(plain));
        const amount = rule ? amountOf(line) : undefined;
        if (rule && amount !== undefined) found[rule[0]] ??= amount;
    }
    return found;
}

const IFU_LABELS: readonly LabelRule[] = [
    ['advance_flat_tax_paid', /prelevement forfaitaire.*(non liberatoire|deja (verse|paye))/],
    ['foreign_tax_credit', /credit d'impot.*(etrang|conventionnel)/],
    ['securities_net_loss', /moins-values?.*(nette|cession)|pertes? nettes? de cession/],
    ['securities_net_gain', /plus-values?.*(nette|cession)|gains? nets? de cession/],
    ['dividends_with_allowance', /(dividendes|revenus distribues|revenus).*(abattement|eligibles)/],
    ['other_investment_income', /^(total (des )?)?(interets|produits de placements? a revenu fixe|revenus (des )?(obligations|creances))/],
];

const FR_RENTAL_LABELS: readonly LabelRule[] = [
    ['insurance_premiums', /assurance|garantie loyers impayes|\bgli\b/],
    ['property_taxes', /taxes? fonciere/],
    ['condominium_provisions', /(provisions?|charges).*copropriete|copropriete.*(provisions?|charges)/],
    ['repair_costs', /travaux|reparations?|entretien/],
    ['management_costs', /(honoraires|frais|commission).*(gestion|gerance|agence|location)/],
    ['gross_rents', /loyers? (bruts?|encaisses?|percus?|recus?)|total des loyers/],
];

/** Yearly tax statement of an SCPI: what goes on lines 111 to 113 of the 2044, and what was taxed abroad */
const FR_SCPI_LABELS: readonly LabelRule[] = [
    ['income_with_french_tax_credit', /credit d'impot egal a l'impot francais|\b8tk\b/],
    ['company_loan_interest', /interets/],
    ['company_costs', /(frais|charges)/],
    ['company_gross_income', /(revenus?|recettes|loyers?).*bruts?/],
];

const FR_LOAN_LABELS: readonly LabelRule[] = [
    ['loan_insurance', /assurance/],
    ['loan_interest', /interets/],
];

const UK_RENTAL_LABELS: readonly LabelRule[] = [
    ['property_professional_fees', /(management|agent|letting|professional).*(fees?|commission)/],
    ['property_repairs', /repairs?|maintenance/],
    ['property_rent_rates_insurance', /insurance|ground rent|service charge|council tax/],
    ['property_income', /rents? (received|collected|income)|total (gross )?rent/],
];

const UK_LOAN_LABELS: readonly LabelRule[] = [['residential_finance_costs', /interest (charged|paid|payable)|total interest/]];

/** £1,234.56 or 1234.56 at the end of a line */
const britishEnding = (line: string): number | undefined => {
    const match = /(?<![\d.,])£?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{2})?\s*$/.exec(line);
    return match ? Number(`${match[1].replace(/,/g, '')}${match[2] ?? ''}`) : undefined;
};

/** The income year of a French document: "revenus (de l'année) 2025", "année 2025", else the only year it names. */
function frenchYear(plain: string): string | undefined {
    const named = /revenus\s+(?:de\s+l'annee\s+|percus\s+en\s+|fonciers\s+|de\s+|-\s+)?(20\d{2})\b/.exec(plain) ?? /annee\s+(20\d{2})\b/.exec(plain);
    if (named) return named[1];
    const years = new Set([...plain.matchAll(/(?<![\d/.])(20\d{2})(?![\d/])/g)].map(match => match[1]));
    return years.size === 1 ? [...years][0] : undefined;
}

function ukYear(plain: string): string | undefined {
    const named = /(20\d{2})\s*[/-]\s*(?:20)?(\d{2})\b/.exec(plain);
    if (named && Number(named[2]) === (Number(named[1]) + 1) % 100) return `${named[1]}-${named[2]}`;
    const ending = /5\s+april\s+(20\d{2})(?![\s\S]*5\s+april)/.exec(plain);
    return ending ? `${Number(ending[1]) - 1}-${ending[1].slice(2)}` : undefined;
}

/** The first line made of a name: neither a title of the document nor an address. */
function issuerOf(lines: readonly string[]): string {
    const title = /declaration|imprime|fiscal|avis d'impot|compte rendu|releve|attestation|certificate|statement|annee|page|tax year|direction generale/;
    const line = lines.slice(0, 6).find(candidate => /[a-z]{3}/i.test(candidate) && !/\d{4}/.test(candidate) && !title.test(normalize(candidate)));
    return line?.replace(/\s{2,}/g, ' ').trim() ?? '';
}

/** Codes and lines of the country's forms, by what they mean. */
function boxConcepts(jurisdiction: JurisdictionId, taxYear: string | undefined): Array<{ formId: string; boxId: string; concept: string }> {
    const years = listRegistryTaxYears(jurisdiction);
    const entry = resolveRegistryEntry(jurisdiction, taxYear && years.includes(taxYear) ? taxYear : years[years.length - 1])?.entry;
    return entry ? [...entry.forms] : [];
}

function codedAmounts(lines: readonly string[], taxYear: string | undefined): Record<string, number> {
    const conceptOf = new Map(boxConcepts('FR', taxYear).filter(box => box.formId.startsWith('2042')).map(box => [box.boxId, box.concept]));
    return Object.fromEntries(Object.entries(readBoxAmounts(lines, new Set(conceptOf.keys()))).map(([code, amount]) => [conceptOf.get(code) ?? code, amount]));
}

/** "Ligne 211 … 9 600,00": the lines of the 2044, as agents print them. */
function propertyLines(lines: readonly string[], taxYear: string | undefined): Record<string, number> {
    const conceptOf = new Map(boxConcepts('FR', taxYear).filter(box => box.formId === '2044').map(box => [box.boxId, box.concept]));
    const found: Record<string, number> = {};
    for (const line of lines) {
        const code = /^\s*(?:lignes?\s*)?(2\d{2})\b(?!,)(.*)$/i.exec(line);
        const concept = code ? conceptOf.get(code[1]) : undefined;
        const amount = code && concept ? endingAmount(code[2]) : undefined;
        if (concept && amount !== undefined) found[concept] ??= amount;
    }
    return found;
}

function assessmentFacts(lines: readonly string[]): TaxDocumentFacts {
    const facts: TaxDocumentFacts = {};
    for (const line of lines) {
        const plain = normalize(line);
        const amount = endingAmount(line);
        if (amount === undefined) continue;
        const lossYear = /(?:pertes?|moins-values?).*\b(20\d{2})\b.*report/.exec(plain);
        if (/nombre de parts?/.test(plain)) facts.shares ??= amount;
        else if (/revenu fiscal de reference/.test(plain)) facts.referenceIncome ??= amount;
        else if (/revenu (net )?imposable/.test(plain)) facts.taxableIncome ??= amount;
        else if (/impot sur le revenu net(?! avant)/.test(plain)) facts.incomeTax ??= amount;
        else if (/(total|montant) (des |net des )?prelevements sociaux/.test(plain)) facts.socialContributions ??= amount;
        else if (/retenue a la source (prelevee|deja)|prelevement a la source deja/.test(plain)) facts.withheld ??= amount;
        else if (lossYear) facts.securitiesLosses = { ...facts.securitiesLosses, [lossYear[1]]: amount };
        else if (/deficits? fonciers?.*report/.test(plain)) facts.propertyDeficits ??= amount;
        else if (/plafond.*cotisations versees en 20\d{2}/.test(plain)) {
            const after = line.replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/^.*?en 20\d{2}/i, '');
            facts.retirementCaps ??= [...after.matchAll(new RegExp(FRENCH_NUMBER, 'g'))].map(match => frenchValue(match[0]));
        }
    }
    return facts;
}

function readFrench(lines: readonly string[]): TaxDocumentReading {
    const plain = normalize(lines.join('\n'));
    const taxYear = frenchYear(plain);
    const base = { issuer: issuerOf(lines), ...(taxYear ? { taxYear } : {}) };
    if (/avis d'(impot|imposition)|avis de situation declarative/.test(plain)) {
        return { ...base, kind: 'fr_assessment', issuer: '', amounts: codedAmounts(lines, taxYear), facts: assessmentFacts(lines) };
    }
    if (/imprime fiscal unique|\b2561\b|operations sur valeurs mobilieres/.test(plain)) {
        const coded = codedAmounts(lines, taxYear);
        return { ...base, kind: 'fr_ifu', amounts: Object.keys(coded).length > 0 ? coded : readLabels(lines, IFU_LABELS, endingAmount) };
    }
    if (/preremplie/.test(plain) && /revenus/.test(plain)) return { ...base, kind: 'fr_prefilled', issuer: '', amounts: codedAmounts(lines, taxYear) };
    if (/compte rendu de (gerance|gestion)|declaration des revenus fonciers|releve de gerance/.test(plain)) {
        return { ...base, kind: 'fr_rental_statement', amounts: { ...readLabels(lines, FR_RENTAL_LABELS, endingAmount), ...propertyLines(lines, taxYear) } };
    }
    if (/\bscpi\b|societes? civiles? de placement immobilier/.test(plain) && /revenus? (fonciers? )?bruts?|recettes brutes/.test(plain)) {
        return { ...base, kind: 'fr_scpi_statement', amounts: readLabels(lines, FR_SCPI_LABELS, endingAmount) };
    }
    if (/interets/.test(plain) && /(attestation|certificat|releve|tableau).*(interets|pret|emprunt)/.test(plain)) {
        return { ...base, kind: 'fr_loan_interest', amounts: readLabels(lines.filter(line => !/attestation|certificat/.test(normalize(line))), FR_LOAN_LABELS, endingAmount) };
    }
    if (/declaration des revenus|\b2042\b/.test(plain)) return { ...base, kind: 'fr_return', issuer: '', amounts: codedAmounts(lines, taxYear) };
    return { ...base, kind: 'unknown', amounts: {} };
}

/** HMRC's own calculation: the lines of an SA302 or a P800. */
function calculationFacts(lines: readonly string[]): TaxDocumentFacts {
    const facts: TaxDocumentFacts = {};
    for (const line of lines) {
        const plain = normalize(line);
        const amount = britishEnding(line);
        if (amount === undefined) continue;
        if (/total income on which tax|^(total )?taxable income/.test(plain)) facts.taxableIncome ??= amount;
        else if (/capital gains tax/.test(plain)) facts.capitalGainsTax ??= amount;
        else if (/tax (already )?(deducted|paid)/.test(plain)) facts.withheld ??= amount;
        else if (/(income tax|total tax) (due|charged)/.test(plain)) facts.incomeTax ??= amount;
    }
    return facts;
}

function readBritish(lines: readonly string[]): TaxDocumentReading {
    const plain = normalize(lines.join('\n'));
    const taxYear = ukYear(plain);
    const base = { issuer: issuerOf(lines), ...(taxYear ? { taxYear } : {}) };
    if (/\bp800\b/.test(plain)) return { ...base, issuer: '', kind: 'uk_p800', amounts: {}, facts: calculationFacts(lines) };
    if (/\bsa302\b|total income on which tax/.test(plain)) return { ...base, issuer: '', kind: 'uk_sa302', amounts: {}, facts: calculationFacts(lines) };
    if (/(landlord|letting|rental).*statement|statement.*(landlord|rent)/.test(plain)) return { ...base, kind: 'uk_rental_statement', amounts: readLabels(lines, UK_RENTAL_LABELS, britishEnding) };
    if (/(certificate|statement).*(mortgage|interest)|mortgage interest/.test(plain)) return { ...base, kind: 'uk_mortgage_interest', amounts: readLabels(lines, UK_LOAN_LABELS, britishEnding) };
    return { ...base, kind: 'unknown', amounts: {} };
}

/** What a document's text says; `unknown` when it is none of those above. */
export function readTaxDocumentText(text: string, jurisdiction: JurisdictionId): TaxDocumentReading {
    const lines = text.split('\n').map(line => line.trim()).filter(line => line && !/^--- page \d+ ---$/i.test(line));
    const reading = jurisdiction === 'FR' ? readFrench(lines) : readBritish(lines);
    if (reading.kind !== 'unknown') return reading;
    const payslip = parsePayslipText(text);
    if (payslip.kind === 'unknown') return reading;
    const taxYear = payslip.taxYear ?? payslip.periodEnd?.slice(0, 4) ?? reading.taxYear;
    return { kind: payslip.kind, issuer: payslip.employer, ...(taxYear ? { taxYear } : {}), amounts: {}, payslip };
}

/** Reads a PDF on the device. A scanned page (an image) cannot be read here: the user enters the figures. */
export async function readTaxDocumentFile(bytes: Uint8Array, jurisdiction: JurisdictionId): Promise<TaxDocumentFileResult> {
    try {
        const { extractPdfLocally } = await import('../../ai/pdfReader');
        const extracted = await extractPdfLocally(bytes, { allowImageFallback: false });
        if (extracted.mode !== 'pdf_text') return { status: 'scanned' };
        return { status: 'read', reading: readTaxDocumentText(extracted.text, jurisdiction) };
    } catch (error) {
        return { status: error instanceof Error && error.name === 'PdfScannedNeedsVisionError' ? 'scanned' : 'unreadable' };
    }
}

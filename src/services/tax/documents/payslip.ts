/**
 * Payslips read on the device (Epic E55 — TGLA-374): a French bulletin de paie (net imposable of the month and its
 * yearly total, income tax withheld at source, period, employer), a British P60 (pay and tax of the tax year) or P45
 * (pay and tax to the leaving date). The text comes from the local PDF reader: nothing leaves the machine, and only
 * the figures the user confirms are kept, never the document.
 *
 * Reading is a best guess on free text: the confirmation screen shows every figure, and the user corrects it.
 */

export type PayslipKind = 'fr_payslip' | 'uk_p60' | 'uk_p45' | 'unknown';

export interface PayslipReading {
    kind: PayslipKind;
    /** Employer name, empty when not found */
    employer: string;
    /** Pay period (France) or the tax year's span (UK), YYYY-MM-DD */
    periodStart?: string;
    periodEnd?: string;
    /** France: net taxable of the period */
    periodAmount?: number;
    /** France: net taxable of the year so far; UK: pay in this employment for the year (P60) or to date (P45) */
    yearToDateAmount?: number;
    periodTaxWithheld?: number;
    yearToDateTaxWithheld?: number;
    /** UK tax year read on the document, as 2024-25 */
    taxYear?: string;
}

export type PayslipFileResult = { status: 'read'; reading: PayslipReading } | { status: 'scanned' } | { status: 'unreadable' };

const FR_MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const EN_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** Lower case, without accents, spaces of every width made plain: what the patterns read. */
function normalize(line: string): string {
    return line.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u00a0\u202f\u2009]/g, ' ').toLowerCase();
}

const pad = (value: number): string => String(value).padStart(2, '0');

const lastDayOf = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** French amounts: 2 345,67 or 2.345,67 or 2345,67 (never a percentage, never a date). */
export function frenchAmounts(line: string): number[] {
    const text = line.replace(/[\u00a0\u202f\u2009]/g, ' ');
    const found: number[] = [];
    const pattern = /(?<![\d,./])-?\d{1,3}(?:[ .]\d{3})*,\d{2}(?![\d/])(?!\s?%)|(?<![\d,./])-?\d+,\d{2}(?![\d/])(?!\s?%)/g;
    for (const match of text.matchAll(pattern)) {
        const value = Number(match[0].replace(/[ .]/g, '').replace(',', '.'));
        if (Number.isFinite(value)) found.push(value);
    }
    return found;
}

/** British amounts: £35,000.00 or 35000.00. */
export function britishAmounts(line: string): number[] {
    const found: number[] = [];
    for (const match of line.matchAll(/(?<![\d.,])£?\s?(\d{1,3}(?:,\d{3})+|\d+)\.\d{2}(?![\d%])/g)) {
        const value = Number(match[0].replace(/[£,\s]/g, ''));
        if (Number.isFinite(value)) found.push(value);
    }
    return found;
}

const frenchDay = (text: string): string | undefined => {
    const match = /(\d{2})[/.](\d{2})[/.](\d{4})/.exec(text);
    return match ? `${match[3]}-${match[2]}-${match[1]}` : undefined;
};

/** The employer: an explicit label, else the name above the SIRET block. */
function frenchEmployer(lines: readonly string[]): string {
    for (const line of lines) {
        const labelled = /(?:employeur|raison sociale|entreprise)\s*:\s*(.+)/i.exec(line);
        if (labelled) return labelled[1].trim();
    }
    const siret = lines.findIndex(line => /\bsire[tn]\b/i.test(line));
    for (let index = siret - 1; index >= Math.max(0, siret - 4); index--) {
        const line = lines[index]?.trim() ?? '';
        const plain = normalize(line);
        if (!line || /\d{5}/.test(line) || /\b(rue|avenue|av\.|bd|boulevard|chemin|place|allee|impasse|cedex|bp)\b/.test(plain)) continue;
        if (/[a-z]{2,}/i.test(line)) return line.replace(/\s{2,}/g, ' ');
    }
    return '';
}

function readFrench(lines: readonly string[]): PayslipReading {
    const reading: PayslipReading = { kind: 'fr_payslip', employer: frenchEmployer(lines) };
    for (const line of lines) {
        const plain = normalize(line);
        const amounts = frenchAmounts(line);
        if (/net\s+(imposable|fiscal)/.test(plain) && amounts.length > 0) {
            if (/cumul|annuel|annee/.test(plain)) reading.yearToDateAmount ??= amounts[amounts.length - 1];
            else {
                reading.periodAmount ??= amounts[0];
                // "Net imposable 2 400,00 7 200,00": the month, then the year so far
                if (amounts.length > 1 && amounts[amounts.length - 1] > amounts[0]) reading.yearToDateAmount ??= amounts[amounts.length - 1];
            }
        }
        if (/prelevement\s+a\s+la\s+source|impot\s+sur\s+le\s+revenu\s+preleve/.test(plain) && amounts.length > 0) {
            if (/cumul|annuel|annee/.test(plain)) reading.yearToDateTaxWithheld ??= Math.abs(amounts[amounts.length - 1]);
            else reading.periodTaxWithheld ??= Math.abs(amounts[amounts.length - 1]);
        }
        if (!reading.periodStart) {
            const span = /periode\s*(?:du|:)?\s*(\d{2}[/.]\d{2}[/.]\d{4})\s*(?:au|-|a)\s*(\d{2}[/.]\d{2}[/.]\d{4})/.exec(plain);
            if (span) {
                reading.periodStart = frenchDay(span[1]);
                reading.periodEnd = frenchDay(span[2]);
            }
        }
    }
    if (!reading.periodStart) {
        for (const line of lines) {
            const month = new RegExp(`\\b(${FR_MONTHS.join('|')})\\s+(\\d{4})\\b`).exec(normalize(line));
            if (!month) continue;
            const index = FR_MONTHS.indexOf(month[1]) + 1;
            const year = Number(month[2]);
            reading.periodStart = `${year}-${pad(index)}-01`;
            reading.periodEnd = `${year}-${pad(index)}-${pad(lastDayOf(year, index))}`;
            break;
        }
    }
    return reading;
}

/** The text that follows a label, on the same line or the next one. */
function after(lines: readonly string[], label: RegExp): string {
    const index = lines.findIndex(line => label.test(line));
    if (index < 0) return '';
    const rest = lines[index].replace(label, '').replace(/^[\s:,-]+/, '').trim();
    return rest || (lines[index + 1] ?? '').trim();
}

const ukTaxYearEnding = (year: number): { taxYear: string; start: string; end: string } => ({
    taxYear: `${year - 1}-${String(year).slice(2)}`,
    start: `${year - 1}-04-06`,
    end: `${year}-04-05`,
});

function readP60(lines: readonly string[]): PayslipReading {
    const reading: PayslipReading = { kind: 'uk_p60', employer: after(lines, /employer'?s\s+(full\s+)?name(\s+and\s+address)?/i) };
    const year = /tax\s+year\s+to\s+5\s+april\s+(\d{4})/i.exec(lines.join('\n'));
    if (year) {
        const span = ukTaxYearEnding(Number(year[1]));
        reading.taxYear = span.taxYear;
        reading.periodStart = span.start;
        reading.periodEnd = span.end;
    }
    const row = lines.find(line => /in\s+this\s+employment/i.test(line)) ?? lines.find(line => /total\s+for\s+year/i.test(line));
    const amounts = row ? britishAmounts(row) : [];
    if (amounts.length > 0) reading.yearToDateAmount = amounts[0];
    if (amounts.length > 1) reading.yearToDateTaxWithheld = amounts[1];
    return reading;
}

function readP45(lines: readonly string[]): PayslipReading {
    const reading: PayslipReading = { kind: 'uk_p45', employer: after(lines, /employer\s+name(\s+and\s+address)?/i) };
    const pay = lines.find(line => /total\s+pay\s+to\s+date/i.test(line));
    const tax = lines.find(line => /total\s+tax\s+to\s+date/i.test(line));
    if (pay) reading.yearToDateAmount = britishAmounts(pay)[0];
    if (tax) reading.yearToDateTaxWithheld = britishAmounts(tax)[0];
    const leaving = /leaving\s+date[^\d]*(\d{1,2})[\s/.-]+(\d{1,2}|[a-z]+)[\s/.-]+(\d{4})/i.exec(lines.join('\n'));
    if (leaving) {
        const monthText = leaving[2].toLowerCase();
        const month = /^\d+$/.test(monthText) ? Number(monthText) : EN_MONTHS.findIndex(name => name.startsWith(monthText.slice(0, 3))) + 1;
        const day = Number(leaving[1]);
        const yearValue = Number(leaving[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
            const left = `${yearValue}-${pad(month)}-${pad(day)}`;
            // The tax year runs from 6 April: a leaving date before it belongs to the year ending that April
            const endYear = left >= `${yearValue}-04-06` ? yearValue + 1 : yearValue;
            const span = ukTaxYearEnding(endYear);
            reading.taxYear = span.taxYear;
            reading.periodStart = span.start;
            reading.periodEnd = left;
        }
    }
    return reading;
}

/** What a payslip's text says; `unknown` when it is none of the documents above. */
export function parsePayslipText(text: string): PayslipReading {
    const lines = text.split('\n').map(line => line.trim()).filter(line => line && !/^--- page \d+ ---$/i.test(line));
    const all = normalize(lines.join('\n'));
    if (/\bp60\b/.test(all) && /tax\s+year\s+to/.test(all)) return readP60(lines);
    if (/\bp45\b/.test(all) && /pay\s+to\s+date|leaving\s+date/.test(all)) return readP45(lines);
    if (/net\s+(imposable|fiscal)|bulletin\s+de\s+(paie|salaire)|net\s+a\s+payer/.test(all)) return readFrench(lines);
    return { kind: 'unknown', employer: '' };
}

/** Reads a PDF payslip on the device. A scanned page (an image) cannot be read here: the user enters the figures. */
export async function readPayslipFile(bytes: Uint8Array): Promise<PayslipFileResult> {
    try {
        const { extractPdfLocally } = await import('../../ai/pdfReader');
        const extracted = await extractPdfLocally(bytes, { allowImageFallback: false, maxPages: 4 });
        if (extracted.mode !== 'pdf_text') return { status: 'scanned' };
        return { status: 'read', reading: parsePayslipText(extracted.text) };
    } catch (error) {
        if (error instanceof Error && error.name === 'PdfScannedNeedsVisionError') return { status: 'scanned' };
        return { status: 'unreadable' };
    }
}

/**
 * CSV the app writes for spreadsheets. A text read in a file, a bank label or a blockchain may start like a formula: it is
 * neutralised with an apostrophe (OWASP, CSV injection), while amounts stay numbers (« -50.25 »).
 */

/** UTF-8 byte order mark: lets Excel display accented characters correctly. */
export const CSV_BOM = '\uFEFF';

const NUMBER = /^[+-]?\d+(\.\d+)?$/;
const FORMULA_START = /^\s*[=+\-@%\t\r|]/;

export function csvCell(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') return `"${JSON.stringify(value).replace(/"/g, '""')}"`;
    const raw = String(value);
    const text = typeof value === 'string' && !NUMBER.test(raw.trim()) && FORMULA_START.test(raw) ? `'${raw}` : raw;
    return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const csvRow = (cells: readonly unknown[]): string => cells.map(csvCell).join(',');

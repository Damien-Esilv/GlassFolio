/**
 * The tax report as a real PDF document (Epic E55 — TGLA-362): A4 pages built on the device with pdf-lib, loaded only
 * when the user asks for the file. Two steps, both without i18n of their own: `taxReportDocument` turns the report
 * into blocks of already translated text (the page passes its translator and formatters), `renderTaxPdf` lays the
 * blocks out on pages, with page numbers. Standard PDF fonts only (Helvetica, WinAnsi): accents, €, £ and the usual
 * punctuation print as they are; any other character is replaced, never dropped silently.
 */
import type { PDFFont, PDFPage } from 'pdf-lib';
import type { Declaration } from '../declaration/declaration';
import { boxText, type TaxFigure, type TaxReport } from '../engine/report';
import type { RegistryInfo } from '../registry/loadRegistry';

export type PdfBlock =
    | { kind: 'heading'; text: string }
    | { kind: 'subheading'; text: string }
    | { kind: 'paragraph'; text: string; tone?: 'muted' | 'warning' }
    | { kind: 'figures'; rows: Array<{ label: string; value: string; strong?: boolean }> }
    | { kind: 'table'; columns: Array<{ title: string; width: number; align?: 'left' | 'right' }>; rows: string[][] }
    | { kind: 'list'; items: Array<{ title?: string; text: string }>; numbered?: boolean };

export interface TaxPdfDocument {
    title: string;
    /** Lines under the title: country and year, rates used, date */
    subtitle: string[];
    blocks: PdfBlock[];
    /** Printed at the foot of every page */
    footer: string;
    pageLabel: (page: number, total: number) => string;
    metadata: { title: string; subject: string; language: string };
}

/** What the page lends the document builder: its translator and its formatters */
export interface PdfTexts {
    t: (key: string, options?: Record<string, unknown>) => string;
    money: (value: number) => string;
    /** Step and figure parameters made readable (rates as percentages, dates, amounts) */
    params: (raw: Record<string, number | string> | undefined) => Record<string, string>;
    date: (iso: string) => string;
    language: string;
    /** Today, already formatted */
    today: string;
    /** Name of someone of the household, by id */
    person?: (id: string) => string;
    /** Which return it is, when the year has two */
    returnName?: string;
}

/** Under a title: the rates used, and when the document was made. */
export const madeWith = (registry: Omit<RegistryInfo, 'sources'>, engine: number, { t, date, today }: PdfTexts): string[] => [
    t('tax:pdf.registry', { year: registry.entryTaxYear, revision: registry.revision, verified: date(registry.lastVerifiedAt) })
        + (registry.status === 'provisional' ? ` · ${t('tax:pdf.provisional')}` : '')
        + (registry.corrections ? ` · ${t('tax:rates.updated', { count: registry.corrections })}` : ''),
    t('tax:pdf.generated', { date: today, engine }),
];

/** Where the rates are written. */
export const sourceBlocks = (sources: RegistryInfo['sources'], { t }: PdfTexts): PdfBlock[] => [
    { kind: 'heading', text: t('tax:pdf.sources') },
    { kind: 'list', items: sources.map(source => ({ title: t('tax:pdf.source', { name: source.sourceName, reference: source.officialReference }), text: source.sourceUrl })) },
];

const SEVERITY_ORDER = ['blocking', 'warning', 'info'] as const;
/** Figures that count disposals rather than sum money, as on the page */
const COUNT_FIGURES = new Set(['disposals', 'exemptDisposals']);

/** The return the user prepared: the tax of the year, the options taken, the points left to settle. */
function declarationBlocks(declaration: Declaration, { t, money, params, person }: PdfTexts): PdfBlock[] {
    const nameOf = (id: string | undefined): string => (id ? person?.(id) : undefined) ?? t(id ? 'tax:earnedIncome.memberUnnamed' : 'tax:earnedIncome.you');
    const { tax, choices, checks } = declaration;
    const outcome = tax.balance > 0 ? 'toPay' : tax.balance < 0 ? 'toReceive' : 'nothingLeft';
    const label = (key: string): string => t(`tax:prepare.tax.${key}`);
    const points = checks.filter(({ key }) => key !== 'reportAnomalies');
    return [
        { kind: 'heading', text: t('tax:prepare.summary.taxTitle') },
        ...(declaration.complete ? [{
            kind: 'figures' as const,
            rows: [
                ...tax.lines.map(({ key, amount }) => ({ label: label(key), value: money(amount) })),
                { label: t('tax:prepare.summary.total'), value: money(tax.total), strong: true },
                ...tax.alreadyPaid.map(({ key, amount }) => ({ label: label(key), value: money(-amount) })),
                { label: t(`tax:prepare.summary.${outcome}`), value: money(Math.abs(tax.balance)), strong: true },
            ],
        }] : [{ kind: 'paragraph' as const, text: t(declaration.duty.status === 'attached' ? 'tax:prepare.summary.attached' : 'tax:prepare.summary.incomplete'), tone: 'warning' as const }]),
        ...(choices.length > 0 ? [
            { kind: 'subheading' as const, text: t('tax:prepare.steps.best') },
            {
                kind: 'list' as const,
                items: choices.map(({ id, chosen, params: raw, memberId }) => {
                    const base = `tax:prepare.choices.${id.split(':')[0]}`;
                    const values = { ...params(raw), name: nameOf(memberId) };
                    return { title: t(`${base}.title`, values), text: t(`${base}.options.${chosen}`, values) };
                }),
            },
        ] : []),
        ...(points.length > 0 ? [
            { kind: 'subheading' as const, text: t('tax:prepare.checks.title') },
            { kind: 'list' as const, items: points.map(({ key, params: raw, memberId }) => ({ text: t(`tax:prepare.checks.${key}`, { ...params(raw), ...(typeof raw?.count === 'number' ? { count: raw.count } : {}), name: nameOf(memberId) }) })) },
        ] : []),
    ];
}

/** The report as blocks of translated text, in the order of the declaration page; with the prepared return first. */
export function taxReportDocument(report: TaxReport, texts: PdfTexts, declaration?: Declaration): TaxPdfDocument {
    const { t, money, params, date } = texts;
    const blocks: PdfBlock[] = [];
    const year = report.taxYear;
    const country = t(`tax:jurisdictions.${report.jurisdiction}`);
    // Same reading as the page: counts as counts, a loss with its minus sign
    const figureRow = (figure: TaxFigure): { label: string; value: string; strong: boolean } => ({
        label: t(`tax:report.figures.${figure.key}`, params(figure.params)),
        value: COUNT_FIGURES.has(figure.key)
            ? new Intl.NumberFormat(texts.language).format(figure.amount)
            : money(figure.tone === 'negative' ? -Math.abs(figure.amount) : figure.amount),
        strong: figure.tone === 'highlight',
    });

    blocks.push({ kind: 'paragraph', text: t(`tax:report.disclaimer.${report.jurisdiction}`), tone: 'warning' });

    if (declaration) blocks.push(...declarationBlocks(declaration, texts));
    // The return has every box, those of the report included
    const forms = declaration?.forms ?? report.forms;

    // ---- Summary ----
    blocks.push({ kind: 'heading', text: t('tax:pdf.summary') });
    blocks.push({ kind: 'figures', rows: report.summary.figures.map(figureRow) });
    if (report.summary.steps.length > 0) {
        blocks.push({ kind: 'list', numbered: true, items: report.summary.steps.map(step => ({ text: t(`tax:report.steps.${step.key}`, params(step.params)) })) });
    }

    // ---- Points to check ----
    blocks.push({ kind: 'heading', text: t('tax:report.anomaliesTitle') });
    if (report.anomalies.length === 0) {
        blocks.push({ kind: 'paragraph', text: t('tax:report.noAnomalies'), tone: 'muted' });
    } else {
        blocks.push({
            kind: 'list',
            items: [...report.anomalies]
                .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))
                .map(anomaly => ({
                    title: t(`tax:report.anomalies.${anomaly.key}.title`),
                    text: t(`tax:report.anomalies.${anomaly.key}.text`, { ...params(anomaly.params), count: typeof anomaly.params?.count === 'number' ? anomaly.params.count : anomaly.transactionIds.length }),
                })),
        });
    }

    // ---- Forms, box by box ----
    blocks.push({ kind: 'heading', text: t('tax:report.tabs.forms') });
    if (forms.length === 0) blocks.push({ kind: 'paragraph', text: t('tax:report.noForms'), tone: 'muted' });
    else blocks.push({ kind: 'paragraph', text: t('tax:report.formsIntro'), tone: 'muted' });
    const boxValue = (box: TaxReport['forms'][number]['boxes'][number]): string => {
        if (box.kind === 'text') return boxText(box, t, date);
        if (box.kind === 'count') return new Intl.NumberFormat(texts.language).format(box.amount);
        return money(box.amount);
    };
    const boxTable = (boxes: TaxReport['forms'][number]['boxes']): PdfBlock => ({
        kind: 'table',
        columns: [
            { title: t('tax:report.columns.box'), width: 0.14 },
            { title: t('tax:report.columns.label'), width: 0.62 },
            { title: t('tax:report.columns.value'), width: 0.24, align: 'right' },
        ],
        rows: boxes.map(box => [
            box.boxId || '-',
            box.confidence === 'determined' ? t(box.labelKey) : `${t(box.labelKey)} (${t(`tax:declaration.confidence.${box.confidence}`)})`,
            boxValue(box),
        ]),
    });
    for (const form of forms) {
        blocks.push({ kind: 'subheading', text: t(`tax:report.forms.${form.formId}`) });
        for (const note of form.notes ?? []) blocks.push({ kind: 'paragraph', text: t(`tax:report.notes.${note.key}`, params(note.params)), tone: 'muted' });
        if (form.boxes.length > 0) blocks.push(boxTable(form.boxes));
        (form.rows ?? []).forEach((row, index) => {
            blocks.push({ kind: 'paragraph', text: row.title ?? t('tax:report.formRow', { index: index + 1 }), tone: 'muted' });
            blocks.push(boxTable(row.boxes));
        });
    }
    if (report.carryforwards.length > 0) {
        blocks.push({ kind: 'subheading', text: t('tax:report.carryforwardsTitle') });
        blocks.push({
            kind: 'figures',
            rows: report.carryforwards.map(item => ({
                label: item.expiresAfter ? t('tax:report.carryforwardUntil', { year: item.fromYear, until: item.expiresAfter }) : item.fromYear,
                value: money(item.amount),
            })),
        });
    }

    // ---- Disposals and income, line by line ----
    for (const section of report.sections) {
        if (section.lines.length === 0) continue;
        blocks.push({ kind: 'heading', text: t(`tax:report.sections.${section.id}.title`) });
        blocks.push({ kind: 'figures', rows: section.figures.map(figureRow) });
        // Income alone has no cost: an amount column instead of a sale price and a cost price
        const incomeOnly = section.lines.every(line => line.kind === 'income');
        const asset = (line: TaxReport['sections'][number]['lines'][number]): string => [
            line.symbol || line.name,
            line.kind === 'exempt' ? `(${t('tax:report.exempt')})` : '',
            line.confidence === 'determined' ? '' : `(${t(`tax:declaration.confidence.${line.confidence}`)})`,
        ].filter(Boolean).join(' ');
        blocks.push(incomeOnly
            ? {
                kind: 'table',
                columns: [
                    { title: t('tax:pdf.columns.date'), width: 0.15 },
                    { title: t('tax:pdf.columns.asset'), width: 0.45 },
                    { title: t('tax:report.columns.amount'), width: 0.2, align: 'right' },
                    { title: t('tax:pdf.columns.result'), width: 0.2, align: 'right' },
                ],
                rows: section.lines.map(line => [date(line.date), asset(line), money(line.proceeds), money(line.result)]),
            }
            : {
                kind: 'table',
                columns: [
                    { title: t('tax:pdf.columns.date'), width: 0.15 },
                    { title: t('tax:pdf.columns.asset'), width: 0.25 },
                    { title: t('tax:report.columns.proceeds'), width: 0.2, align: 'right' },
                    { title: t('tax:report.columns.cost'), width: 0.2, align: 'right' },
                    { title: t('tax:pdf.columns.result'), width: 0.2, align: 'right' },
                ],
                rows: section.lines.map(line => [date(line.date), asset(line), money(line.proceeds), line.kind === 'income' ? '' : money(line.cost), money(line.result)]),
            });
    }

    // ---- Sources ----
    blocks.push(...sourceBlocks(report.registry.sources, texts));

    const title = t('tax:pdf.title', { country, year });
    return {
        title,
        subtitle: [
            ...(texts.returnName ? [texts.returnName] : []),
            ...madeWith(report.registry, report.engineVersion, texts),
        ],
        blocks,
        footer: t('tax:pdf.footer'),
        pageLabel: (page, total) => t('tax:pdf.page', { page, total }),
        metadata: { title, subject: t('tax:pdf.subject'), language: texts.language },
    };
}

// ---------------------------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------------------------

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { x: 48, top: 56, bottom: 64 };
const CONTENT_WIDTH = PAGE.width - MARGIN.x * 2;
const SIZE = { title: 18, subtitle: 9, heading: 13, subheading: 10.5, body: 9.5, small: 8 };
const LEADING = 1.35;
/** Space kept at the right of a right-aligned amount */
const CELL_PADDING = 4;
/** Room for the bullet or the number of a list */
const LIST_INDENT = 14;

/** Characters WinAnsi has beyond Latin-1 (0x80–0x9F) */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const REPLACEMENTS: Record<string, string> = {
    '\u202f': '\u00a0', // narrow no-break space of French numbers: still no break
    '\u2007': '\u00a0',
    '\u2009': ' ',
    '\u200b': '',
    '\u2010': '-',
    '\u2011': '-',
    '\u2212': '-',
    '\u2190': '<-',
    '\u2192': '->',
    '\u21d2': '=>',
    '\u2264': '<=',
    '\u2265': '>=',
    '\u2248': '~',
    '\u2713': 'v',
    '\t': ' ',
    '\n': ' ',
};

/** Text the standard fonts can print: known characters swapped, any other one shown as "?" */
export function toWinAnsi(text: string): string {
    let out = '';
    for (const char of text) {
        const replaced = REPLACEMENTS[char];
        if (replaced !== undefined) {
            out += replaced;
            continue;
        }
        const code = char.codePointAt(0) ?? 0;
        out += (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(char) ? char : '?';
    }
    return out;
}

/** Lines of at most `width` points; a word longer than a line (an address) is cut */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
    const lines: string[] = [];
    // Line breaks of the text are kept: split first, then make each paragraph printable
    for (const paragraph of text.split(/\r?\n/).map(toWinAnsi)) {
        let line = '';
        for (const word of paragraph.split(' ')) {
            const candidate = line ? `${line} ${word}` : word;
            if (font.widthOfTextAtSize(candidate, size) <= width) {
                line = candidate;
                continue;
            }
            if (line) lines.push(line);
            line = '';
            let rest = word;
            while (font.widthOfTextAtSize(rest, size) > width) {
                let cut = rest.length - 1;
                while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
                lines.push(rest.slice(0, cut));
                rest = rest.slice(cut);
            }
            line = rest;
        }
        lines.push(line);
    }
    return lines;
}

/** Lays the document out on A4 pages and returns the file's bytes. */
export async function renderTaxPdf(document: TaxPdfDocument): Promise<Uint8Array> {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    pdf.setTitle(toWinAnsi(document.metadata.title));
    pdf.setSubject(toWinAnsi(document.metadata.subject));
    pdf.setLanguage(document.metadata.language);
    pdf.setCreator('GlassFolio');
    pdf.setProducer('GlassFolio');
    const regular = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const ink = rgb(0.1, 0.11, 0.13);
    const muted = rgb(0.38, 0.4, 0.44);
    const rule = rgb(0.85, 0.86, 0.88);
    const warning = rgb(0.55, 0.33, 0.02);
    const band = rgb(0.96, 0.96, 0.97);

    let page: PDFPage = pdf.addPage([PAGE.width, PAGE.height]);
    let y = PAGE.height - MARGIN.top;

    const newPage = (): void => {
        page = pdf.addPage([PAGE.width, PAGE.height]);
        y = PAGE.height - MARGIN.top;
    };
    /** Room for `height` points on this page, or a new page */
    const ensure = (height: number): void => {
        if (y - height < MARGIN.bottom) newPage();
    };
    const text = (value: string, x: number, size: number, font: PDFFont, color = ink): void => {
        page.drawText(value, { x, y: y - size, size, font, color });
    };
    const lines = (value: string, size: number, font: PDFFont, color = ink, indent = 0, width = CONTENT_WIDTH - indent): void => {
        for (const line of wrap(value, font, size, width)) {
            ensure(size * LEADING);
            text(line, MARGIN.x + indent, size, font, color);
            y -= size * LEADING;
        }
    };

    // ---- Title ----
    lines(document.title, SIZE.title, bold);
    y -= 2;
    for (const line of document.subtitle) lines(line, SIZE.subtitle, regular, muted);
    y -= 6;
    page.drawLine({ start: { x: MARGIN.x, y }, end: { x: PAGE.width - MARGIN.x, y }, thickness: 0.8, color: rule });
    y -= 12;

    for (const block of document.blocks) {
        switch (block.kind) {
            case 'heading':
                // A heading never ends a page alone
                ensure(SIZE.heading * LEADING + SIZE.body * LEADING * 3);
                y -= 8;
                lines(block.text, SIZE.heading, bold);
                y -= 2;
                break;
            case 'subheading':
                ensure(SIZE.subheading * LEADING + SIZE.body * LEADING * 3);
                y -= 4;
                lines(block.text, SIZE.subheading, bold);
                break;
            case 'paragraph':
                lines(block.text, block.tone ? SIZE.small + 0.5 : SIZE.body, regular, block.tone === 'warning' ? warning : block.tone === 'muted' ? muted : ink);
                y -= 4;
                break;
            case 'figures': {
                const valueWidth = CONTENT_WIDTH * 0.3;
                for (const row of block.rows) {
                    const font = row.strong ? bold : regular;
                    const labelLines = wrap(row.label, font, SIZE.body, CONTENT_WIDTH - valueWidth - 12);
                    const height = labelLines.length * SIZE.body * LEADING + 4;
                    ensure(height);
                    if (row.strong) page.drawRectangle({ x: MARGIN.x - 4, y: y - height + 2, width: CONTENT_WIDTH + 8, height, color: band });
                    const value = toWinAnsi(row.value);
                    // Right edge shared with the tables' amount columns
                    text(value, PAGE.width - MARGIN.x - CELL_PADDING - font.widthOfTextAtSize(value, SIZE.body), SIZE.body, font);
                    for (const line of labelLines) {
                        text(line, MARGIN.x, SIZE.body, font);
                        y -= SIZE.body * LEADING;
                    }
                    y -= 4;
                }
                y -= 4;
                break;
            }
            case 'list': {
                // « 10. » is wider than « 9. »
                const indent = block.numbered && block.items.length > 9 ? LIST_INDENT + 6 : LIST_INDENT;
                block.items.forEach((item, index) => {
                    const marker = block.numbered ? `${index + 1}.` : '•';
                    const size = item.title ? SIZE.small + 0.5 : SIZE.body;
                    const count = (value: string, font: PDFFont, at: number): number => wrap(value, font, at, CONTENT_WIDTH - indent).length;
                    // An entry stays whole: its title never ends a page without its text
                    ensure((item.title ? count(item.title, bold, SIZE.body) * SIZE.body * LEADING : 0) + count(item.text, regular, size) * size * LEADING);
                    text(marker, MARGIN.x, SIZE.body, regular, muted);
                    if (item.title) lines(item.title, SIZE.body, bold, ink, indent);
                    lines(item.text, size, regular, item.title ? muted : ink, indent);
                    y -= 3;
                });
                y -= 4;
                break;
            }
            case 'table': {
                const widths = block.columns.map(column => column.width * CONTENT_WIDTH);
                const rows = block.rows.map(row => {
                    const cells = row.map((cell, index) => wrap(cell, regular, SIZE.small + 0.5, widths[index] - 8));
                    return { cells, height: Math.max(...cells.map(cell => cell.length)) * (SIZE.small + 0.5) * LEADING + 4 };
                });
                const header = (): void => {
                    let x = MARGIN.x;
                    block.columns.forEach((column, index) => {
                        const title = toWinAnsi(column.title);
                        const offset = column.align === 'right' ? widths[index] - bold.widthOfTextAtSize(title, SIZE.small) - CELL_PADDING : 0;
                        text(title, x + offset, SIZE.small, bold, muted);
                        x += widths[index];
                    });
                    y -= SIZE.small * LEADING + 2;
                    page.drawLine({ start: { x: MARGIN.x, y }, end: { x: PAGE.width - MARGIN.x, y }, thickness: 0.6, color: rule });
                    y -= 4;
                };
                // The head of a table never ends a page alone
                ensure(SIZE.small * LEADING + 6 + (rows[0]?.height ?? 0));
                header();
                for (const { cells, height } of rows) {
                    if (y - height < MARGIN.bottom) {
                        newPage();
                        header();
                    }
                    let x = MARGIN.x;
                    cells.forEach((cell, index) => {
                        let lineY = y;
                        for (const line of cell) {
                            const offset = block.columns[index].align === 'right' ? widths[index] - regular.widthOfTextAtSize(line, SIZE.small + 0.5) - CELL_PADDING : 0;
                            page.drawText(line, { x: x + offset, y: lineY - (SIZE.small + 0.5), size: SIZE.small + 0.5, font: regular, color: ink });
                            lineY -= (SIZE.small + 0.5) * LEADING;
                        }
                        x += widths[index];
                    });
                    y -= height;
                    page.drawLine({ start: { x: MARGIN.x, y: y + 2 }, end: { x: PAGE.width - MARGIN.x, y: y + 2 }, thickness: 0.3, color: rule });
                }
                y -= 6;
                break;
            }
        }
    }

    // ---- Foot of every page ----
    const pages = pdf.getPages();
    pages.forEach((item, index) => {
        const footer = wrap(document.footer, regular, SIZE.small, CONTENT_WIDTH * 0.75)[0] ?? '';
        const label = toWinAnsi(document.pageLabel(index + 1, pages.length));
        item.drawLine({ start: { x: MARGIN.x, y: MARGIN.bottom - 18 }, end: { x: PAGE.width - MARGIN.x, y: MARGIN.bottom - 18 }, thickness: 0.4, color: rule });
        item.drawText(footer, { x: MARGIN.x, y: MARGIN.bottom - 30, size: SIZE.small, font: regular, color: muted });
        item.drawText(label, { x: PAGE.width - MARGIN.x - regular.widthOfTextAtSize(label, SIZE.small), y: MARGIN.bottom - 30, size: SIZE.small, font: regular, color: muted });
    });

    return pdf.save();
}

/** The report's PDF, ready to save. */
export async function buildTaxReportPdf(report: TaxReport, texts: PdfTexts, declaration?: Declaration): Promise<Uint8Array> {
    return renderTaxPdf(taxReportDocument(report, texts, declaration));
}

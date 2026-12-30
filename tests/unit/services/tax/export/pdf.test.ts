/**
 * The tax report as a real PDF (TGLA-362): built with pdf-lib, then read back with pdfjs-dist, the reader the app
 * already ships. Real French and English texts, so accents, € and £ go through the standard fonts.
 */
import { describe, expect, it } from 'vitest';
import type { i18n as I18n } from 'i18next';
import type { Account, Institute, Instrument, UnifiedTransaction, WrapperType } from '../../../../../src/types/types.backend';
import { computeFrReport } from '../../../../../src/services/tax/jurisdictions/fr/compute';
import { computeUkReport } from '../../../../../src/services/tax/jurisdictions/uk/compute';
import { buildTaxReportPdf, renderTaxPdf, toWinAnsi, type PdfTexts, type TaxPdfDocument } from '../../../../../src/services/tax/export/pdf';
import type { Declaration } from '../../../../../src/services/tax/declaration/declaration';
import type { TaxReport } from '../../../../../src/services/tax/engine/report';
import frTax from '../../../../../locales/fr/tax.json';
import { readPdf, readRuns, translator } from './pdfText';

const STAMP = '2024-01-01T00:00:00Z';
const account = (id: string, wrapperType: WrapperType, currency = 'EUR'): Account => ({
    id, ownerId: 'u', instituteId: 'broker', name: id, type: 'investment', defaultCurrency: currency, isActive: true, wrapperType, createdAt: STAMP, updatedAt: STAMP,
} as Account);
const instrument = (id: string, currency = 'EUR'): Instrument => ({
    id, ownerId: 'u', name: id, type: 'stock', marketIdentifier: { symbol: id }, isMarketReady: true, denominationCurrency: currency, createdAt: STAMP, updatedAt: STAMP,
} as Instrument);
let seq = 0;
const tx = (accountId: string, instrumentId: string, type: UnifiedTransaction['type'], date: string, fields: Partial<UnifiedTransaction>): UnifiedTransaction => ({
    id: `t${++seq}`, ownerId: 'u', accountId, instrumentId, batchId: 'b', rowHash: `h${seq}`, sourceOrigin: 'MANUAL', isSynthetic: false, isFiscal: true,
    sourceMode: 'history', transactionDate: `${date}T12:00:00Z`, type, rawType: type, assetSymbol: instrumentId, createdAt: STAMP, updatedAt: STAMP, version: 1,
    ...fields,
} as UnifiedTransaction);

/** Forty shares sold one by one through the year: enough lines for the cession table to run over several pages */
const SYMBOLS = Array.from({ length: 40 }, (_, index) => `ACTION${String(index + 1).padStart(2, '0')}`);
function journal(year: number): UnifiedTransaction[] {
    return SYMBOLS.flatMap((symbol, index) => [
        tx('cto', symbol, 'BUY', `${year - 1}-03-01`, { quantity: '10', priceUnit: '100', amountPrimary: '-1000' }),
        tx('cto', symbol, 'SELL', `${year}-${String((index % 9) + 1).padStart(2, '0')}-15`, { quantity: '10', priceUnit: index % 3 === 0 ? '80' : '130', amountPrimary: index % 3 === 0 ? '800' : '1300' }),
    ]);
}

function textsFor(instance: I18n, locale: string, currency: string): PdfTexts {
    const money = (value: number): string => new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);
    return {
        t: (key, options) => instance.t(key, options ?? {}),
        money,
        params: raw => Object.fromEntries(Object.entries(raw ?? {}).map(([key, value]) => [key, typeof value === 'number' ? money(value) : value])),
        date: iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' }),
        language: instance.language,
        today: '22 décembre 2026',
    };
}

describe('the prepared return in the PDF (TGLA-384)', () => {
    const declaration = {
        jurisdiction: 'FR', taxYear: '2025', currency: 'EUR', complete: true, duty: { status: 'required', attachable: false }, shares: 2, amounts: [], fields: [], saving: 0, documents: [],
        tax: { lines: [{ key: 'grossTax', amount: 3000, steps: [] }], total: 3000, alreadyPaid: [{ key: 'withheld', amount: 3400 }], balance: -400, marginalRate: 0.11 },
        choices: [{ id: 'expenses:member-1', memberId: 'member-1', options: [{ value: 'standard' }, { value: 'actual' }], chosen: 'actual', saving: 0 }],
        checks: [{ key: 'reportAnomalies', tone: 'warning', params: { count: 2 } }],
        forms: [{ formId: '2042', titleKey: 'tax:report.forms.2042', boxes: [{ boxId: '1AJ', labelKey: 'tax:report.boxes.2042.1AJ', amount: 30000, confidence: 'determined', steps: [] }] }],
    } as unknown as Declaration;
    const build = async (change: Partial<Declaration> = {}, returnName?: string): Promise<string> => {
        const texts = { ...textsFor(await translator('fr'), 'fr-FR', 'EUR'), returnName, person: (id: string) => (id === 'member-1' ? 'Lou' : id) };
        const report = computeFrReport({ transactions: [], accounts: [], institutes: [], instruments: [], rateLookup: () => ({ rate: 1, estimated: false }) }, { taxYear: '2025', profile: { fiscalShares: 2, otherTaxableIncome: 0, hasOpted2OP: false } } as never);
        return (await readPdf(await buildTaxReportPdf(report, texts, { ...declaration, ...change }))).pages.join(' ');
    };

    it('starts with the tax, what is already paid, what is left and the choices, people by their name', async () => {
        const text = await build();
        expect(text).toContain(frTax.prepare.summary.taxTitle);
        expect(text).toContain(frTax.prepare.summary.toReceive);
        expect(text).toMatch(/400,00 €/);
        expect(text).toContain('Lou');
        expect(text).toContain(frTax.prepare.choices.expenses.options.actual);
        expect(text).toContain('1AJ');
        expect(text).not.toMatch(/member-1|tax:|prepare\.|\{\{/);
    });

    it('says which return it is when the year has two (TGLA-388)', async () => {
        expect(await build({}, 'Déclaration de Camille')).toContain('Déclaration de Camille');
    });

    it('announces no tax while the income is unknown', async () => {
        const text = await build({ complete: false });
        expect(text).toContain(frTax.prepare.summary.incomplete.slice(0, 30));
        expect(text).not.toContain(frTax.prepare.summary.toReceive);
    });
});

describe('the pages of a document', () => {
    it('leaves room for the number of a long list', async () => {
        const items = Array.from({ length: 12 }, (_, index) => ({ title: `Step ${index + 1}`, text: 'What to do' }));
        const bytes = await renderTaxPdf({ title: 'Steps', subtitle: [], blocks: [{ kind: 'list', numbered: true, items }], footer: '', pageLabel: page => `${page}`, metadata: { title: 'Steps', subject: '', language: 'en' } });
        const runs = await readRuns(bytes);
        const [marker, title] = ['10.', 'Step 10'].map(text => runs.find(run => run.text === text)!);
        expect(title.x).toBeGreaterThan(marker.x + marker.width + 2);
    });
});

describe('tax report PDF (TGLA-362)', () => {
    it('prints the French report on numbered A4 pages: summary, forms box by box, every disposal, sources', async () => {
        const fr = await translator('fr');
        const report = computeFrReport({
            transactions: journal(2025),
            accounts: [account('cto', 'CTO')],
            institutes: [{ id: 'broker', ownerId: 'u', name: 'Courtier', type: 'broker', isCustom: true, country: 'FR', createdAt: STAMP, updatedAt: STAMP } as Institute],
            instruments: SYMBOLS.map(symbol => instrument(symbol)),
        }, { taxYear: '2025', profile: { fiscalShares: 1, otherTaxableIncome: 40000, hasOpted2OP: false } });

        const bytes = await buildTaxReportPdf(report, textsFor(fr, 'fr-FR', 'EUR'));
        expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
        const { pages, title } = await readPdf(bytes);
        const all = pages.join(' ');

        expect(pages.length).toBeGreaterThan(1);
        expect(title).toBe('Rapport fiscal 2025 · France');
        pages.forEach((text, index) => expect(text).toContain(`Page ${index + 1} sur ${pages.length}`));
        expect(pages[0]).toContain('Rapport fiscal 2025 · France');
        expect(pages[0]).toContain(`Barème 2025, révision ${report.registry.revision}`);
        expect(all).toContain('Synthèse');
        expect(all).toContain('Formulaire 2042');
        expect(all).toContain('3VG');
        // The count of disposals reads as a count, the losses with their minus sign, as on the page
        expect(all).toMatch(/40 Cessions/);
        expect(all).toMatch(/-2\s800,00\s€ Moins-values/);
        expect(all).toContain('Prix de cession');
        // Every disposal of the year has its line, money in euros with French separators
        for (const symbol of SYMBOLS) expect(all).toContain(symbol);
        expect(all).toMatch(/1\s300,00\s€/);
        expect(all).toContain(report.registry.sources[0].sourceName);
        expect(all).toContain('Aide préparatoire, pas une déclaration');
    });

    it('prints a British report in pounds, in English', async () => {
        const en = await translator('en');
        const report = computeUkReport({
            transactions: journal(2025),
            accounts: [account('cto', 'GIA', 'GBP')],
            institutes: [{ id: 'broker', ownerId: 'u', name: 'Broker', type: 'broker', isCustom: true, country: 'GB', createdAt: STAMP, updatedAt: STAMP } as Institute],
            instruments: SYMBOLS.map(symbol => instrument(symbol, 'GBP')),
        }, { taxYear: '2025-26', profile: { otherTaxableIncome: 40000, capitalLossesBroughtForward: 0 }, nation: 'england' });

        const { pages, title } = await readPdf(await buildTaxReportPdf(report, textsFor(en, 'en-GB', 'GBP')));
        const all = pages.join(' ');
        expect(title).toBe('Tax report 2025-26 · United Kingdom');
        expect(all).toContain('SA108');
        expect(all).toMatch(/£1,300\.00/);
        expect(pages.at(-1)).toContain(`Page ${pages.length} of ${pages.length}`);
        expect(all).toContain(`${report.registry.sources[0].sourceName}: ${report.registry.sources[0].officialReference}`.replace(/\s+/g, ' '));
    });

    it('prints one block for each account abroad, by its name, with what is left to complete', async () => {
        const fr = await translator('fr');
        const report = computeFrReport({
            transactions: [],
            accounts: [{ ...account('cto', 'CTO'), name: 'CTO', openedAt: '2019-05-02', numberEnding: '1234' }],
            institutes: [{ id: 'broker', ownerId: 'u', name: 'Courtier', type: 'broker', isCustom: true, country: 'IE', createdAt: STAMP, updatedAt: STAMP } as Institute],
            instruments: [],
        }, { taxYear: '2025', profile: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } });
        const all = (await readPdf(await buildTaxReportPdf(report, textsFor(fr, 'fr-FR', 'EUR')))).pages.join(' ');
        for (const text of ['Courtier · CTO', 'Se termine par 1234', '02/05/2019', 'Irlande', 'À compléter', '8UU', 'cadres 3.2 et 4.3']) expect(all).toContain(text);
        expect(all).not.toContain('Ligne 1');
    });

    it('keeps every character the standard fonts can print and replaces the others', () => {
        expect(toWinAnsi('1\u202f234,56\u00a0€')).toBe('1\u00a0234,56\u00a0€');
        expect(toWinAnsi('Éléonore — « là » · 50 £ ‰')).toBe('Éléonore — « là » · 50 £ ‰');
        expect(toWinAnsi('gain \u2212 perte → net ≥ 0')).toBe('gain - perte -> net >= 0');
        expect(toWinAnsi('fusée 🚀 漢')).toBe('fusée ? ?');
    });

    it('keeps an entry of a list on one page, its title with its text', async () => {
        const items = Array.from({ length: 60 }, (_, index) => ({ title: `Titre ${index} `.repeat(30), text: `texte-${index}-` }));
        const bytes = await renderTaxPdf({ title: 'T', subtitle: [], blocks: [{ kind: 'list', items }], footer: 'P', pageLabel: page => `${page}`, metadata: { title: 'T', subject: 'S', language: 'fr' } });
        const { pages } = await readPdf(bytes);
        expect(pages.length).toBeGreaterThan(2);
        items.forEach((_, index) => {
            const page = pages.find(text => text.includes(`texte-${index}-`));
            expect(page?.split(`Titre ${index} `).length, `entry ${index}`).toBe(31);
        });
    });

    it('never ends a page with the head of a table alone', async () => {
        // From one line to a full page before it: the head falls on the last lines of the page for some of them
        for (let before = 40; before <= 56; before++) {
            const blocks: TaxPdfDocument['blocks'] = [
                { kind: 'paragraph', text: Array.from({ length: before }, (_, index) => `ligne ${index}`).join('\n') },
                { kind: 'table', columns: [{ title: 'Colonne', width: 1 }], rows: [['premier'], ['second']] },
            ];
            const { pages } = await readPdf(await renderTaxPdf({ title: 'T', subtitle: [], blocks, footer: 'P', pageLabel: page => `${page}`, metadata: { title: 'T', subject: 'S', language: 'fr' } }));
            const heads = pages.filter(text => text.includes('Colonne'));
            expect(heads.every(text => text.includes('premier') || text.includes('second')), `${before} lines before`).toBe(true);
        }
    });

    it('cuts a word longer than the line and keeps the line breaks of a text', async () => {
        const url = `https://www.impots.gouv.fr/${'a'.repeat(300)}`;
        const bytes = await renderTaxPdf({
            title: 'Titre',
            subtitle: [],
            blocks: [{ kind: 'paragraph', text: `Première ligne\nDeuxième ligne ${url}` }, { kind: 'list', items: [{ title: 'Source', text: url }] }],
            footer: 'Pied',
            pageLabel: (page, total) => `${page}/${total}`,
            metadata: { title: 'Titre', subject: 'Sujet', language: 'fr' },
        });
        const { pages } = await readPdf(bytes);
        expect(pages).toHaveLength(1);
        expect(pages[0]).toContain('Première ligne');
        expect(pages[0]).toContain('Deuxième ligne');
        expect(pages[0]).toContain('1/1');
    });

    it('never needs the report to be complete: an empty year still gives a valid document', async () => {
        const fr = await translator('fr');
        const report: TaxReport = computeFrReport({ transactions: [], accounts: [], institutes: [], instruments: [] }, { taxYear: '2025', profile: { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false } });
        const { pages } = await readPdf(await buildTaxReportPdf(report, textsFor(fr, 'fr-FR', 'EUR')));
        expect(pages[0]).toContain('Aucune case à remplir');
        expect(pages.at(-1)).toContain(`Page ${pages.length} sur ${pages.length}`);
    });
});

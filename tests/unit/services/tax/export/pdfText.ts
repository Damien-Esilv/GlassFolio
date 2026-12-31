/** Real texts in, a real PDF out: what the tests of the documents share. */
import i18next, { type i18n as I18n } from 'i18next';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import enCommon from '../../../../../locales/en/common.json';
import enEstate from '../../../../../locales/en/estate.json';
import enTax from '../../../../../locales/en/tax.json';
import frCommon from '../../../../../locales/fr/common.json';
import frEstate from '../../../../../locales/fr/estate.json';
import frTax from '../../../../../locales/fr/tax.json';

/** The app's own words, in one language */
export async function translator(language: 'fr' | 'en'): Promise<I18n> {
    const instance = i18next.createInstance();
    await instance.init({
        lng: language, interpolation: { escapeValue: false },
        resources: { fr: { common: frCommon, tax: frTax, estate: frEstate }, en: { common: enCommon, tax: enTax, estate: enEstate } },
    });
    return instance;
}

/** Every page's text, as pdfjs reads it */
export async function readPdf(bytes: Uint8Array): Promise<{ pages: string[]; title: string | undefined }> {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        const content = await page.getTextContent();
        pages.push(content.items.map(item => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' '));
    }
    const metadata = await pdf.getMetadata();
    const info = metadata.info as { Title?: string };
    await task.destroy();
    return { pages, title: info.Title };
}

/** Each run of text of the first page, with where it starts and how wide it is */
export async function readRuns(bytes: Uint8Array): Promise<Array<{ text: string; x: number; width: number }>> {
    const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
    const { items } = await (await (await task.promise).getPage(1)).getTextContent();
    await task.destroy();
    return items.flatMap(item => ('str' in item ? [{ text: item.str, x: Number(item.transform[4]), width: item.width }] : []));
}

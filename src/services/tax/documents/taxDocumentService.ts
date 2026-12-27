/**
 * Figures confirmed from tax documents (Epic E58 — TGLA-380), kept encrypted in `glassfolio_tax_documents`: the kind of
 * document, its amounts by box, the name of the file. The document itself is never kept. Typing the same figures by
 * hand gives the same record.
 */
import { delay } from '../../db';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { cleanAmounts } from '../yearAmounts';
import { yearStore } from '../yearStore';
import { TAX_DOCUMENT_KINDS, type TaxDocumentFacts, type TaxDocumentKind } from './taxDocument';

export const TAX_DOCUMENTS_STORAGE_KEY = 'glassfolio_tax_documents';

export interface TaxDocument {
    id: string;
    jurisdiction: JurisdictionId;
    /** Tax year of the income it shows */
    taxYear: string;
    kind: TaxDocumentKind;
    issuer: string;
    /** Institution of the portfolio it comes from: its figures replace the app's for that institution */
    instituteId?: string;
    /** Name of the file read; absent when typed by hand */
    fileName?: string;
    amounts: Record<string, number>;
    facts?: TaxDocumentFacts;
    savedAt: string;
}

export type TaxDocumentInput = Omit<TaxDocument, 'id' | 'savedAt'> & { id?: string };
export type TaxDocumentError = 'invalid_kind' | 'invalid_year' | 'invalid_amount';
export type TaxDocumentResult = { success: true; document: TaxDocument } | { success: false; error: TaxDocumentError };

const MAX_NAME = 120;
const store = yearStore<TaxDocument>(TAX_DOCUMENTS_STORAGE_KEY, item => TAX_DOCUMENT_KINDS.includes(item.kind) && typeof item.amounts === 'object' && item.amounts !== null);

/** One pre-filled return, one notice a year; one statement a year for each bank. */
const standsFor = (document: TaxDocument, other: TaxDocument): boolean =>
    other.jurisdiction === document.jurisdiction && other.taxYear === document.taxYear && other.kind === document.kind
    && (document.kind !== 'fr_ifu' || (document.instituteId
        ? other.instituteId === document.instituteId
        : !other.instituteId && other.issuer.trim().toLowerCase() === document.issuer.trim().toLowerCase()));

export const taxDocumentService = {
    ofYear: (jurisdiction: JurisdictionId, taxYear: string): TaxDocument[] => store.ofYear(jurisdiction, taxYear),

    async list(jurisdiction: JurisdictionId, taxYear: string): Promise<TaxDocument[]> {
        await delay(100);
        return store.ofYear(jurisdiction, taxYear);
    },

    async save(input: TaxDocumentInput): Promise<TaxDocumentResult> {
        await delay(150);
        if (!TAX_DOCUMENT_KINDS.includes(input.kind) || input.kind === 'unknown') return { success: false, error: 'invalid_kind' };
        if (!getJurisdiction(input.jurisdiction).taxYear.window(input.taxYear)) return { success: false, error: 'invalid_year' };
        const amounts = cleanAmounts(input.amounts);
        if (!amounts) return { success: false, error: 'invalid_amount' };
        const document: TaxDocument = {
            ...input,
            id: input.id ?? crypto.randomUUID(),
            issuer: input.issuer.trim().slice(0, MAX_NAME),
            ...(input.fileName ? { fileName: input.fileName.slice(0, MAX_NAME) } : {}),
            amounts,
            savedAt: new Date().toISOString(),
        };
        store.put(document, other => standsFor(document, other));
        return { success: true, document };
    },

    async remove(id: string): Promise<boolean> {
        await delay(100);
        return store.remove(id);
    },
};

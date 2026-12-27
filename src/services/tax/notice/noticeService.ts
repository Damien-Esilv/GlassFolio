/**
 * The notice of a year against the return the app prepared for it (TGLA-401): the one saved among the tax documents, or
 * figures only compared, never kept.
 */
import type { FiscalProfile } from '../../../types/types.backend';
import { declarationService } from '../declaration/declarationService';
import { SELF_ID } from '../household/household';
import type { TaxDocumentKind } from '../documents/taxDocument';
import { taxDocumentService, type TaxDocument } from '../documents/taxDocumentService';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import type { ReturnId } from '../jurisdictions/types';
import { taxReportService } from '../taxReportService';
import { compareNotice, explainNotice, figuresFrom, type NoticeComparison, type NoticeFigures, type NoticeReason, type NoticeRemedy } from './notice';

export type NoticeCheck =
    | { status: 'none' }
    /** The return cannot be worked out yet: the income of the year is missing */
    | { status: 'incomplete' }
    | ({ status: 'done'; kind: TaxDocumentKind; document?: TaxDocument; reasons: NoticeReason[]; remedies: NoticeRemedy[] } & NoticeComparison);

const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

export const noticeService = {
    /** The notice saved for a year: the user's own. */
    ofYear(jurisdiction: JurisdictionId, taxYear: string): TaxDocument | undefined {
        const kinds = getJurisdiction(jurisdiction).declaration.notice.kinds.map(({ kind }) => kind);
        const found = taxDocumentService.ofYear(jurisdiction, taxYear).filter(({ kind, facts }) => kinds.includes(kind) && Object.keys(figuresFrom(facts)).length > 0);
        return found.sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0];
    },

    async check(taxYear: string, profile: FiscalProfile | undefined, { returnId, figures, kind, today = dayOf(new Date()) }: {
        returnId?: ReturnId;
        /** Figures to compare instead of the saved notice's */
        figures?: NoticeFigures;
        kind?: TaxDocumentKind;
        today?: string;
    } = {}): Promise<NoticeCheck> {
        const resolved = taxReportService.resolveProfile(profile);
        if (!resolved) return { status: 'none' };
        const spec = getJurisdiction(resolved.jurisdiction).declaration.notice;
        const document = figures ? undefined : noticeService.ofYear(resolved.jurisdiction, taxYear);
        const notice = figures ?? figuresFrom(document?.facts);
        if (Object.keys(notice).length === 0) return { status: 'none' };

        const prepared = await declarationService.load(taxYear, profile, returnId);
        const { declaration } = prepared;
        if (!declaration.complete) return { status: 'incomplete' };
        const app = spec.figuresOf(declaration);
        const comparison = compareNotice(app, notice);
        const own = prepared.scope.members === null || prepared.scope.members.includes(SELF_ID);
        const reasons = await explainNotice({
            declaration, app, notice,
            // Only the user's own amounts can be supposed: on the partner's return, no cause is named
            without: async concept => (own ? spec.figuresOf((await declarationService.load(taxYear, profile, returnId, { supposed: { amounts: { [concept]: 0 } } })).declaration) : app),
        });
        const read = document?.kind ?? kind ?? spec.kinds[0].kind;
        return { status: 'done', kind: read, ...(document ? { document } : {}), ...comparison, reasons, remedies: comparison.verdict === 'same' || comparison.verdict === 'none' ? [] : spec.remedies(read, taxYear, today) };
    },
};

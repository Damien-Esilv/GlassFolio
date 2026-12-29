/**
 * Pages of the return the app fills whole (Epic E63 — TGLA-413, TGLA-419, TGLA-421): one block per business on the
 * self-employment and partnership pages, and the residence page. An amount, a day or a box to tick, by registry
 * concept. Pure.
 */
import type { ResidenceYear } from '../../../../types/types.backend';
import type { FormBox, FormSheet } from '../../engine/report';
import { UK_FORM_URLS, type UkFormId } from './formLinks';

export type PageValue = number | string | true;
/** Something the form asks for and the app does not know */
export const TO_COMPLETE = 'toComplete';

type RegistryBox = { formId: string; boxId: string; concept: string };

/** The first boxes of the SA100 are named by concept in the texts, the later ones by number, like the SA102 and the SA105 */
const BY_CONCEPT = new Set(['uk_interest_untaxed', 'foreign_interest_small', 'uk_dividends', 'other_dividends', 'foreign_dividends_small', 'other_taxable_income']);
const NUMBERED = new Set(['SA100', 'SA102', 'SA105']);

/** `tax:report.boxes.*`: the short and the full self-employment pages share their words */
export function boxLabel({ formId, boxId, concept }: RegistryBox): string {
    const group = formId === 'SA103F' || concept.startsWith('class') ? 'SA103S' : formId;
    return `tax:report.boxes.${group}.${NUMBERED.has(formId) && !BY_CONCEPT.has(concept) ? boxId : concept}`;
}

export const formUrl = (formId: string): string | undefined => UK_FORM_URLS[formId as UkFormId];

const boxOf = (box: RegistryBox, value: PageValue): FormBox => ({
    boxId: box.boxId, labelKey: boxLabel(box), confidence: 'determined', steps: [],
    ...(typeof value === 'number' ? { amount: value }
        : { amount: 0, kind: 'text', ...(value === TO_COMPLETE ? { textKey: 'tax:report.toComplete' } : { text: value === true ? 'X' : value }) }),
});

/** The boxes of a page, in the order of the form */
export function pageBoxes(formId: string, values: Readonly<Record<string, PageValue>>, registry: readonly RegistryBox[]): FormBox[] {
    return registry.filter(box => box.formId === formId && values[box.concept] !== undefined).map(box => boxOf(box, values[box.concept]));
}

/** One sheet per form, one block per business */
export function businessSheets(pages: ReadonlyArray<{ formId: string; key: string; title: string; values: Record<string, PageValue> }>, registry: readonly RegistryBox[]): FormSheet[] {
    return [...new Set(pages.map(({ formId }) => formId))].map(formId => ({
        formId, officialUrl: formUrl(formId), boxes: [],
        rows: pages.filter(page => page.formId === formId).map(({ key, title, values }) => ({ key, title, boxes: pageBoxes(formId, values, registry) })),
    }));
}

/** Boxes of the SA109: where the user lived, and the relief of new residents (ITTOIA 2005, ss. 845A–845H) */
export function residencePage(residence: ResidenceYear | undefined, claims: { income: boolean; gains: boolean }): Record<string, PageValue> {
    const { status, date, allowances } = residence ?? {};
    const claiming = claims.income || claims.gains;
    return {
        ...(status === 'abroad' ? { not_resident: true, days_in_country: TO_COMPLETE, ...(allowances ? { non_resident_allowances: true, nationality: TO_COMPLETE } : {}) } : {}),
        ...(status === 'arrived' || status === 'left' ? { split_year: true, split_year_date: date ?? TO_COMPLETE, ...(status === 'left' ? { resident_year_before: true } : {}) } : {}),
        ...(claiming ? { arrival_date: status === 'arrived' && date ? date : TO_COMPLETE } : {}),
        ...(claims.income ? { foreign_income_claim: true } : {}),
        ...(claims.gains ? { foreign_gains_claim: true } : {}),
    };
}

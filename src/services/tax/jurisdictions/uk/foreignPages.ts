/**
 * Where foreign interest and dividends go (Epic E63 — TGLA-409): on the main return while both are small and nothing
 * else comes from abroad, otherwise all of them on the foreign pages (SA100 notes, boxes 3 and 6). Pure.
 */
import type { FiscalConfidence } from '../../../../types/types.backend';
import { round2, type FormBox, type FormSheet } from '../../engine/report';
import type { UkParams } from '../../registry/schema';

export interface ForeignIncome {
    interest: number;
    dividends: number;
}

export function needsForeignPages({ interest, dividends }: ForeignIncome, { selfAssessment: rules }: UkParams): boolean {
    return interest > rules.foreignInterestOnMainReturn.value || dividends > rules.foreignDividendsOnMainReturn.value;
}

export function foreignPages(income: ForeignIncome, taxPaid: number, { selfAssessment: rules }: UkParams, confidence: { interest?: FiscalConfidence; dividends?: FiscalConfidence } = {}): FormSheet {
    const steps = [{ key: 'ukForeignIncomeLimit', params: { interest: rules.foreignInterestOnMainReturn.value, dividends: rules.foreignDividendsOnMainReturn.value } }];
    const box = (concept: string, amount: number, certainty: FiscalConfidence, why: FormBox['steps']): FormBox[] =>
        (amount > 0 ? [{ boxId: '', labelKey: `tax:report.boxes.SA106.${concept}`, amount: round2(amount), confidence: certainty, steps: why }] : []);
    return {
        formId: 'SA106',
        officialUrl: 'https://www.gov.uk/government/publications/self-assessment-foreign-sa106',
        boxes: [
            ...box('foreign_interest', income.interest, confidence.interest ?? 'determined', steps),
            ...box('foreign_dividends', income.dividends, confidence.dividends ?? 'determined', steps),
            ...box('foreign_tax_paid', taxPaid, 'estimated', []),
        ],
    };
}

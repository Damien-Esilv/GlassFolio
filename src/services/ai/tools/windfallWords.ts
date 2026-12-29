/** A sum received once and what to do about it, in the words of the page, for the AI tools (Epic E59 — TGLA-394). */
import type { ReportText, ReportTranslate } from '../../tax/export/reportText';
import { SELF_ID } from '../../tax/household/household';
import { householdService } from '../../tax/household/householdService';
import { personName } from '../../tax/household/personName';
import type { WindfallNote, WindfallView } from '../../tax/windfall/windfall';

/** One sum and what to do about it, worded like the page. */
export function windfallInWords({ windfall, advice }: WindfallView, t: ReportTranslate, text: ReportText): Record<string, unknown> {
  const say = (group: string, { key, params }: WindfallNote): string => t(`tax:windfall.${group}.${key}`, { ...text.params(params), ...(typeof params?.count === 'number' ? { count: params.count } : {}) });
  const { verdict, duty, figures, declare, notes, legalRef, officialUrl } = advice;
  const { id, kind, date, amount, from, tie, memberId, declared } = windfall;
  return {
    id,
    kind,
    title: t(`tax:windfall.kinds.${kind}`),
    date,
    amount,
    ...(from ? { from } : {}),
    ...(tie ? { tie } : {}),
    receivedBy: personName(memberId ?? SELF_ID, householdService.members(), t),
    verdict: say('verdicts', verdict),
    figures: figures.map(({ key, amount: value }) => ({ label: t(`tax:windfall.figures.${key}`), amount: value })),
    ...(duty ? { estimatedDuty: duty } : {}),
    ...(declare ? { whatToDeclare: say('declare', { key: declare.key, params: { ...declare.params, ...(declare.by ? { by: declare.by } : {}) } }), ...(declare.by ? { before: declare.by } : {}), declared: Boolean(declared) } : {}),
    notes: notes.map(note => say('notes', note)),
    legalRef,
    officialUrl,
  };
}

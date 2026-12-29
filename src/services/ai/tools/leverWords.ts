/** A tax lever in the words of its card, for every tool that lists some (TGLA-402). */
import type { ReportText, ReportTranslate } from '../../tax/export/reportText';
import type { TaxLever } from '../../tax/engine/levers';

export function leverWords(lever: TaxLever, t: ReportTranslate, text: ReportText, exists: (key: string) => boolean): Record<string, unknown> {
  const base = `tax:levers.${lever.id}`;
  const values = text.params(lever.params);
  const detail = `${base}.${lever.detailKey ?? 'detail'}`;
  return {
    title: t(`${base}.title`, values),
    explanation: t(`${base}.text`, values),
    ...(exists(detail) ? { forYou: t(detail, values) } : {}),
    how: t(`${base}.how`, values).split('\n').filter(Boolean),
    // before: the last day to act · from: the first day worth waiting for
    ...(lever.when ? { timing: lever.when.kind, date: lever.when.date } : {}),
    ...(lever.saving !== undefined ? { saving: lever.saving } : {}),
    ...(lever.legalRef ? { legalRef: lever.legalRef } : {}),
    ...(lever.officialUrl ? { officialUrl: lever.officialUrl } : {}),
  };
}

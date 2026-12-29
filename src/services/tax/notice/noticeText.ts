/** The words of a notice's reasons and remedies (TGLA-401): the page and the assistant say the same sentence. */
import { formatLocalizedDay } from '../../../utils/date';
import type { ReportText, ReportTranslate } from '../export/reportText';
import type { NoticeReason, NoticeRemedy } from './notice';

export function noticeReasonText({ key, params }: NoticeReason, t: ReportTranslate, text: ReportText, nameOf: (id: string) => string): string {
    if (key === 'choice') {
        const [kind, member] = String(params.choice).split(':');
        const name = nameOf(member || 'self');
        return t('tax:notice.reasons.choice', { choice: t(`tax:prepare.choices.${kind}.title`, { name }), option: t(`tax:prepare.choices.${kind}.options.${params.option}`, { name }) });
    }
    if (key === 'leftOut') return t('tax:notice.reasons.leftOut', { box: params.box, label: t(String(params.labelKey)), amount: text.money(Number(params.amount)) });
    // The plural is picked from the number itself, not from its written form
    return t(`tax:notice.reasons.${key}`, { ...text.params(params), ...(typeof params.count === 'number' ? { count: params.count } : {}) });
}

export const noticeRemedyText = ({ key, until }: NoticeRemedy, t: ReportTranslate, language: string): string =>
    t(`tax:notice.remedies.${key}`, until ? { date: formatLocalizedDay(until, language, 'long') } : {});

/** What time changes for a file (Epic E60 — TGLA-442): a gift possible again, an age that opens or ends something, a law that starts. */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { useEstateDates } from '../../../hooks/useEstateDates';
import { Card, Fold } from '../prepare/shared';
import { ReminderWords } from '../ReminderWords';
import type { EstateStepProps } from './AssetsStep';

/** Shown at once; those after them are folded */
const NEAREST = 3;

export const DatesCard: React.FC<Pick<EstateStepProps, 'item' | 'side'>> = ({ item, side }) => {
    const { t } = useTranslation();
    const { main, partner } = item.file;
    const dates = useEstateDates(item, side);
    const list = (some: typeof dates): React.ReactNode => (
        <ul className="divide-y divide-subtle">
            {some.map(({ date, text }) => <li key={date.id} className="py-4 first:pt-0 last:pb-0"><ReminderWords reminder={date} text={text} /></li>)}
        </ul>
    );
    const later = dates.slice(NEAREST);
    return (
        <Card id="estate-dates" title={t('estate:dates.title')} intro={t('estate:dates.intro')}>
            {dates.length === 0 ? <p className="text-sm text-secondary">{t('estate:dates.none')}</p> : list(dates.slice(0, NEAREST))}
            {later.length > 0 && <Fold title={`${t('estate:dates.later')} (${later.length})`}>{list(later)}</Fold>}
            {[main, ...(partner ? [partner] : [])].some(({ birthDate }) => !birthDate) && <p className="text-xs text-secondary">{t('estate:dates.missing')}</p>}
        </Card>
    );
};

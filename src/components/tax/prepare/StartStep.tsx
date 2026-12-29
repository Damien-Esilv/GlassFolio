/** Before starting (Epic E58 — TGLA-384): do I file, by when, how the first time, and what is never declared. */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays } from 'lucide-react';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import { formatLocalizedDay } from '../../../utils/date';
import { Card, LineList, OfficialLink, type StepProps } from './shared';

export const StartStep: React.FC<StepProps & { subdivisionId?: string }> = ({ prepared, subdivisionId }) => {
    const { t, i18n } = useTranslation();
    const { jurisdiction, taxYear, duty } = prepared.declaration;
    const module = getJurisdiction(jurisdiction);
    const { firstTime } = module.declaration.officialUrls;
    return (
        <div className="space-y-6">
            <Card id="prepare-duty" title={t(`tax:prepare.duty.${duty.status}.title`)} intro={t(`tax:prepare.duty.${duty.status}.text`)} />
            <Card id="prepare-dates" title={t('tax:prepare.start.dates')}>
                <ul className="space-y-2 text-sm">
                    {module.calendar(taxYear, subdivisionId).map(({ id, date, labelKey }) => (
                        <li key={id} className="flex items-start gap-3">
                            <CalendarDays size={16} className="mt-0.5 shrink-0 text-secondary" aria-hidden="true" />
                            <span className="min-w-0 flex-1 text-secondary">{t(labelKey)}</span>
                            <span className="font-medium text-primary">{formatLocalizedDay(date, i18n.language)}</span>
                        </li>
                    ))}
                </ul>
            </Card>
            <Card id="prepare-first" title={t('tax:prepare.start.firstTitle')}>
                <LineList ordered text={t(`tax:prepare.start.first.${jurisdiction}`)} />
                <OfficialLink href={firstTime}>{t('tax:optimization.officialSource')}</OfficialLink>
            </Card>
            <Card id="prepare-exempt" title={t('tax:prepare.start.exemptTitle')} intro={t('tax:prepare.start.exemptIntro')}>
                <LineList text={t(`tax:prepare.start.exempt.${jurisdiction}`)} />
            </Card>
            <Card id="prepare-scope" title={t('tax:prepare.start.scopeTitle')}>
                <LineList text={t(`tax:prepare.start.scope.${jurisdiction}`)} />
            </Card>
        </div>
    );
};

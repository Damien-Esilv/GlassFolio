/** Student loan and residence of the year (Epic E63 — TGLA-412, TGLA-421), shown where a country asks about them. */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { RESIDENCE_STATUSES, type HouseholdYear } from '../../../services/tax/household/household';
import type { ResidenceYear } from '../../../types/types.backend';
import { Card, CheckField, SelectField, TextField } from './shared';

interface Props {
    year: HouseholdYear;
    onChange: (patch: Partial<HouseholdYear>) => void;
}

export const StudentLoanCard: React.FC<Props & { plans: readonly string[] }> = ({ year: { studentLoan }, plans, onChange }) => {
    const { t } = useTranslation();
    return (
        <Card id="household-loan" title={t('tax:household.studentLoan.title')} intro={t('tax:household.studentLoan.intro')}>
            <SelectField label={t('tax:household.studentLoan.plan')} value={studentLoan?.plan ?? ''} onChange={plan => onChange({ studentLoan: { ...studentLoan, plan: plan || undefined } })}
                options={[{ value: '', label: t('tax:household.studentLoan.none') }, ...plans.map(value => ({ value, label: t(`tax:household.studentLoan.plans.${value}`) }))]} />
            <CheckField label={t('tax:household.studentLoan.postgraduate')} checked={Boolean(studentLoan?.postgraduate)} onChange={postgraduate => onChange({ studentLoan: { ...studentLoan, postgraduate } })} />
        </Card>
    );
};

export const ResidenceCard: React.FC<Props> = ({ year: { residence }, onChange }) => {
    const { t } = useTranslation();
    const { status, date, newcomer } = residence ?? {};
    const set = (patch: Partial<ResidenceYear>): void => onChange({ residence: { ...residence, ...patch } });
    return (
        <Card id="household-residence" title={t('tax:household.residence.title')}>
            <div className="grid gap-3 sm:grid-cols-2">
                <SelectField label={t('tax:household.residence.status')} value={status ?? ''}
                    onChange={value => onChange({ residence: { newcomer, ...(value ? { status: value as ResidenceYear['status'] } : {}) } })}
                    options={[{ value: '', label: t('tax:household.residence.statuses.here') }, ...RESIDENCE_STATUSES.map(value => ({ value, label: t(`tax:household.residence.statuses.${value}`) }))]} />
                {(status === 'arrived' || status === 'left') && (
                    <TextField label={t(status === 'arrived' ? 'tax:household.residence.arrivalDate' : 'tax:household.residence.departureDate')} type="date" value={date ?? ''} onChange={value => set({ date: value || undefined })} />
                )}
            </div>
            {status === 'abroad'
                ? <CheckField label={t('tax:household.residence.allowances')} hint={t('tax:household.residence.allowancesHint')} checked={Boolean(residence?.allowances)} onChange={allowances => set({ allowances })} />
                : <CheckField label={t('tax:household.residence.newcomer')} hint={t('tax:household.residence.newcomerHint')} checked={Boolean(newcomer)} onChange={value => set({ newcomer: value })} />}
        </Card>
    );
};

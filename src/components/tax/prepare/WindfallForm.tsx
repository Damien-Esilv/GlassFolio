/** One sum received once (Epic E59 — TGLA-390): its kind, then only the questions whose answer changes what to do. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '../../Button';
import { usePersonName } from '../../../hooks/usePersonName';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import { SELF_ID } from '../../../services/tax/household/household';
import { householdService } from '../../../services/tax/household/householdService';
import { GIVER_TIES, SOLD_GOODS, type GiverTie, type ReceivedWindfall, type SoldGoods, type WindfallKind, type WindfallQuestion } from '../../../services/tax/windfall/windfall';
import { windfallService } from '../../../services/tax/windfall/windfallService';
import { useReportFormat } from '../TaxReportView';
import { CheckField, readAmount, SelectField, TextField } from './shared';

type YesNo = Extract<WindfallQuestion, 'occasion' | 'giverAged' | 'giverHasChildren' | 'lateContributions' | 'professional'>;
const YES_NO: ReadonlySet<WindfallQuestion> = new Set<WindfallQuestion>(['occasion', 'giverAged', 'giverHasChildren', 'lateContributions', 'professional']);
const isYesNo = (question: WindfallQuestion): question is YesNo => YES_NO.has(question);

export const WindfallForm: React.FC<{
    jurisdiction: JurisdictionId;
    taxYear: string;
    initial: Partial<ReceivedWindfall>;
    onSaved: () => void | Promise<void>;
    onCancel: () => void;
}> = ({ jurisdiction, taxYear, initial, onSaved, onCancel }) => {
    const { t } = useTranslation();
    const personName = usePersonName();
    const { windfalls, taxYear: years, currency } = getJurisdiction(jurisdiction);
    const { params } = useReportFormat(currency);
    const [draft, setDraft] = useState<Partial<ReceivedWindfall> & { kind: WindfallKind }>({ ...initial, kind: initial.kind ?? windfalls.kinds[0] });
    const [amount, setAmount] = useState(initial.amount === undefined ? '' : String(initial.amount));
    const [interest, setInterest] = useState(initial.interest === undefined ? '' : String(initial.interest));
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const change = (over: Partial<ReceivedWindfall>): void => setDraft(current => ({ ...current, ...over }));
    const facts = { ...draft, amount: readAmount(amount) ?? 0, taxYear };
    const asked = windfalls.questions(facts);
    const people = householdService.members().map(({ id }) => id);

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const received = readAmount(interest);
        if (!facts.amount || received === null) {
            setError('invalid_amount');
            return;
        }
        setSaving(true);
        setError(null);
        const result = await windfallService.save({ ...draft, jurisdiction, date: draft.date ?? '', amount: facts.amount, interest: received });
        if (result.success) await onSaved();
        else setError(result.error);
        setSaving(false);
    };

    return (
        <form onSubmit={event => { void submit(event); }} noValidate className="space-y-4 rounded-xl border border-subtle p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <SelectField label={t('tax:windfall.kind')} value={draft.kind} onChange={kind => change({ kind: kind as WindfallKind })} options={windfalls.kinds.map(value => ({ value, label: t(`tax:windfall.kinds.${value}`) }))} />
                <TextField label={t('tax:windfall.amount')} type="amount" value={amount} onChange={setAmount} />
                <TextField label={t('tax:windfall.date')} type="date" value={draft.date ?? ''} onChange={date => change({ date })} />
                {people.length > 0 && (
                    <SelectField label={t('tax:windfall.member')} value={draft.memberId ?? SELF_ID} onChange={memberId => change({ memberId })} options={[SELF_ID, ...people].map(value => ({ value, label: personName(value) }))} />
                )}
                {asked.includes('tie') && (
                    <SelectField label={t('tax:windfall.questions.tie')} value={draft.tie ?? ''} onChange={tie => change({ tie: tie === '' ? undefined : tie as GiverTie })}
                        options={[{ value: '', label: t('tax:windfall.choose') }, ...GIVER_TIES.map(value => ({ value, label: t(`tax:windfall.ties.${value}`) }))]} />
                )}
                {asked.includes('from') && <TextField label={t('tax:windfall.questions.from')} hint={t('tax:windfall.hints.from')} value={draft.from ?? ''} onChange={from => change({ from })} />}
                {asked.includes('deathDate') && <TextField label={t('tax:windfall.questions.deathDate')} type="date" value={draft.deathDate ?? ''} onChange={deathDate => change({ deathDate })} />}
                {asked.includes('goods') && (
                    <SelectField label={t('tax:windfall.questions.goods')} value={draft.goods ?? SOLD_GOODS[0]} onChange={goods => change({ goods: goods as SoldGoods })} options={SOLD_GOODS.map(value => ({ value, label: t(`tax:windfall.goods.${value}`) }))} />
                )}
                {asked.includes('interest') && <TextField label={t('tax:windfall.questions.interest')} hint={t('tax:windfall.hints.interest')} type="amount" value={interest} onChange={setInterest} />}
            </div>
            {asked.some(isYesNo) && (
                <div className="space-y-2">
                    {asked.filter(isYesNo).map(name => (
                        <CheckField key={name} label={t(`tax:windfall.questions.${name}`, params(windfalls.questionParams(taxYear)))} hint={name === 'occasion' ? t('tax:windfall.hints.occasion') : undefined} checked={draft[name] ?? false} onChange={value => change({ [name]: value })} />
                    ))}
                </div>
            )}
            {draft.date && years.containing(draft.date) !== taxYear && /^\d{4}-/.test(draft.date) && <p className="text-xs text-secondary">{t('tax:windfall.otherYear', { year: years.containing(draft.date) })}</p>}
            {error && <p role="alert" className="text-xs text-negative">{t(`tax:windfall.errors.${error}`)}</p>}
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={saving}>{t('tax:windfall.save')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
};

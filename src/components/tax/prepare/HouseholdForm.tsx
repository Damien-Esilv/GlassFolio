/**
 * The household of a tax year (Epic E58 — TGLA-384): the country's module says which questions matter, how each person
 * may count from their age, and how many shares it makes. Everything is saved at once, for this year only.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, UserPlus } from 'lucide-react';
import Button from '../../Button';
import { getJurisdiction, type JurisdictionId } from '../../../services/tax/jurisdictions';
import type { HouseholdQuestion } from '../../../services/tax/jurisdictions/types';
import {
    emptyHouseholdYear, HOUSEHOLD_STATUSES, PARTNER_ID, SCHOOLING_LEVELS, SELF_ID,
    type DependantCare, type DependantYear, type HouseholdMember, type HouseholdStatus, type HouseholdYearView, type SchoolingLevel,
} from '../../../services/tax/household/household';
import { householdService } from '../../../services/tax/household/householdService';
import { Card, CheckField, readAmount, SelectField, TextField } from './shared';

interface Draft {
    members: HouseholdMember[];
    year: HouseholdYearView;
    /** Amounts as typed: support and family size by person, the parents' income and shares */
    texts: Record<string, string>;
    /** Members already saved: they stay in earlier years when they leave this one */
    known: string[];
}

const asText = (value: number | undefined): string => (value === undefined ? '' : String(value));
const isCouple = (status: HouseholdStatus): boolean => status === 'married' || status === 'civil_partnership';

function draftOf(members: HouseholdMember[], year: HouseholdYearView | null): Draft {
    const current = year ?? emptyHouseholdYear();
    const texts: Record<string, string> = { parentsIncome: asText(current.parents?.taxableIncome), parentsShares: asText(current.parents?.shares) };
    for (const dependant of current.dependants) {
        texts[`support:${dependant.memberId}`] = asText(dependant.supportPaid);
        texts[`family:${dependant.memberId}`] = asText(dependant.familySize);
    }
    return { members, year: current, texts, known: members.map(({ id }) => id) };
}

/** Undefined keys left out, so that two identical households are identical once saved */
const compact = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined && item !== false && item !== '')) as T;

export const HouseholdForm: React.FC<{ jurisdiction: JurisdictionId; taxYear: string; onSaved: () => void | Promise<void> }> = ({ jurisdiction, taxYear, onSaved }) => {
    const { t, i18n } = useTranslation();
    const spec = getJurisdiction(jurisdiction).household;
    const asks = (question: HouseholdQuestion): boolean => spec.questions.includes(question);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setDraft(null);
        setError(null);
        void householdService.get(jurisdiction, taxYear).then(({ members, year }) => { if (!cancelled) setDraft(draftOf(members, year)); });
        return () => { cancelled = true; };
    }, [jurisdiction, taxYear]);

    if (!draft) return <div className="h-40 rounded-2xl bg-card border border-subtle animate-skeleton motion-reduce:animate-none" aria-busy="true" />;

    const { members, year, texts } = draft;
    const couple = isCouple(year.status);
    const partner = members.find(({ id }) => id === PARTNER_ID);
    const setYear = (patch: Partial<HouseholdYearView>): void => setDraft({ ...draft, year: { ...year, ...patch } });
    const setText = (key: string, value: string): void => setDraft({ ...draft, texts: { ...texts, [key]: value } });
    const setMember = (id: string, patch: Partial<HouseholdMember>): void => setDraft({ ...draft, members: members.map(member => (member.id === id ? { ...member, ...patch } : member)) });

    const setStatus = (status: HouseholdStatus): void => {
        const next = isCouple(status) && !partner ? [{ id: PARTNER_ID, relation: 'partner' as const, name: '' }, ...members] : members;
        setDraft({ ...draft, members: next, year: { ...year, status, ...(isCouple(status) ? { filing: 'own' as const } : { unionDate: undefined, separateReturns: undefined }) } });
    };

    const caresOf = (member: HouseholdMember, facts: { studying?: boolean; disabled?: boolean }): DependantCare[] =>
        spec.cares(member, { studying: Boolean(facts.studying), disabled: Boolean(facts.disabled) }, taxYear);
    // The user, seen as somebody's child: the same rule says whether they can be attached to their parents' return
    const attachable = asks('filing') && !couple && Boolean(year.birthDate) && caresOf({ id: SELF_ID, relation: 'child', name: '', birthDate: year.birthDate }, year).includes('attached');

    const setDependant = (id: string, patch: Partial<DependantYear>, member?: Partial<HouseholdMember>): void => {
        const people = members.map(item => (item.id === id ? { ...item, ...member } : item));
        const person = people.find(item => item.id === id);
        setDraft({
            ...draft,
            members: people,
            year: {
                ...year,
                dependants: year.dependants.map(dependant => {
                    if (dependant.memberId !== id) return dependant;
                    const next = { ...dependant, ...patch };
                    const cares = person ? caresOf(person, next) : [];
                    return cares.length === 0 || cares.includes(next.care) ? next : { ...next, care: cares[0] };
                }),
            },
        });
    };
    const include = (member: HouseholdMember): void => setDraft({
        ...draft,
        members: members.some(({ id }) => id === member.id) ? members : [...members, member],
        year: { ...year, dependants: [...year.dependants, { memberId: member.id, care: caresOf(member, {})[0] ?? 'full' }] },
    });
    const removePerson = (id: string): void => setDraft({
        ...draft,
        members: draft.known.includes(id) ? members : members.filter(member => member.id !== id),
        year: { ...year, dependants: year.dependants.filter(dependant => dependant.memberId !== id) },
    });

    const people = members.filter(({ id }) => id !== PARTNER_ID);
    const counted = new Set(year.dependants.map(({ memberId }) => memberId));
    const attached = attachable && year.filing === 'attached';
    const effective: HouseholdYearView = { ...year, filing: attached ? 'attached' : 'own' };
    const shares = spec.shares(members, effective);
    const issues = spec.issues(members, effective, taxYear);

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const read = Object.fromEntries(Object.entries(texts).map(([key, value]) => [key, readAmount(value)]));
        const used = year.dependants.flatMap(({ memberId, care }) => (care === 'supported' ? [`support:${memberId}`] : care === 'attached_family' ? [`family:${memberId}`] : []));
        if ([...used, ...(attachable ? ['parentsIncome', 'parentsShares'] : [])].some(key => read[key] === null)) {
            setError('invalid_amount');
            return;
        }
        const { carriedFrom: _carriedFrom, parents, dependants, ...rest } = effective;
        const income = read.parentsIncome;
        const parentShares = read.parentsShares;
        const saved = {
            ...compact(rest),
            dependants: dependants.map(({ supportPaid: _support, familySize: _family, ...dependant }) => compact<DependantYear>({
                ...dependant,
                livesWithUs: dependant.care === 'supported' ? dependant.livesWithUs : undefined,
                supportPaid: dependant.care === 'supported' ? read[`support:${dependant.memberId}`] ?? undefined : undefined,
                familySize: dependant.care === 'attached_family' ? read[`family:${dependant.memberId}`] ?? undefined : undefined,
            })),
            ...(attachable && typeof income === 'number' && typeof parentShares === 'number' ? { parents: { taxableIncome: income, shares: parentShares, couple: Boolean(parents?.couple) } } : {}),
        };
        setSaving(true);
        setError(null);
        const result = await householdService.save(jurisdiction, taxYear, { members: members.map(member => ({ ...compact(member), name: member.name })), year: saved });
        if (!result.success) {
            setSaving(false);
            setError(result.error);
            return;
        }
        await onSaved();
        setSaving(false);
    };

    return (
        <form onSubmit={event => { void submit(event); }} noValidate className="space-y-4">
            {year.carriedFrom && <p className="rounded-xl border border-brand/30 bg-brand/10 p-3 text-xs text-secondary">{t('tax:household.carried', { year: year.carriedFrom })}</p>}

            <Card id="household-you" title={t('tax:household.youTitle')}>
                <div className="grid gap-3 sm:grid-cols-2">
                    <SelectField label={t('tax:household.status')} value={year.status} onChange={value => setStatus(value as HouseholdStatus)}
                        options={HOUSEHOLD_STATUSES.map(value => ({ value, label: t(`tax:household.statuses.${jurisdiction}.${value}`) }))} />
                    <TextField label={t('tax:household.birthDate')} type="date" value={year.birthDate ?? ''} onChange={value => setYear({ birthDate: value || undefined })} />
                </div>
                <div className="space-y-2">
                    {asks('studying') && <CheckField label={t('tax:household.studying')} hint={t('tax:household.studyingHint')} checked={Boolean(year.studying)} onChange={studying => setYear({ studying })} />}
                    {asks('disabled') && <CheckField label={t('tax:household.disabled')} hint={t('tax:household.disabledHint')} checked={Boolean(year.disabled)} onChange={disabled => setYear({ disabled })} />}
                    {asks('livesAlone') && !couple && <CheckField label={t('tax:household.livesAlone')} hint={t('tax:household.livesAloneHint')} checked={Boolean(year.livesAlone)} onChange={livesAlone => setYear({ livesAlone })} />}
                    {asks('raisedChildAlone') && !couple && year.livesAlone && year.dependants.length === 0 && (
                        <CheckField label={t('tax:household.raisedChildAlone')} hint={t('tax:household.raisedChildAloneHint')} checked={Boolean(year.raisedChildAlone)} onChange={raisedChildAlone => setYear({ raisedChildAlone })} />
                    )}
                </div>
            </Card>

            {attachable && (
                <Card id="household-parents" title={t('tax:household.parents.title')} intro={t('tax:household.parents.intro')}>
                    <CheckField label={t('tax:household.attached')} hint={t('tax:household.attachedHint')} checked={attached} onChange={value => setYear({ filing: value ? 'attached' : 'own' })} />
                    <div className="grid gap-3 sm:grid-cols-2">
                        <TextField label={t('tax:household.parents.taxableIncome')} type="amount" value={texts.parentsIncome ?? ''} onChange={value => setText('parentsIncome', value)} hint={t('tax:household.parents.taxableIncomeHint')} />
                        <TextField label={t('tax:household.parents.shares')} type="amount" value={texts.parentsShares ?? ''} onChange={value => setText('parentsShares', value)} hint={t('tax:household.parents.sharesHint')} />
                    </div>
                    <CheckField label={t('tax:household.parents.couple')} checked={Boolean(year.parents?.couple)}
                        onChange={value => setYear({ parents: { taxableIncome: 0, shares: 1, ...year.parents, couple: value } })} />
                </Card>
            )}

            {couple && partner && (
                <Card id="household-partner" title={t('tax:household.partnerTitle')}>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <TextField label={t('tax:household.partnerName')} value={partner.name} onChange={name => setMember(PARTNER_ID, { name })} />
                        <TextField label={t('tax:household.partnerBirthDate')} type="date" value={partner.birthDate ?? ''} onChange={value => setMember(PARTNER_ID, { birthDate: value || undefined })} />
                        {asks('separateReturns') && <TextField label={t('tax:household.unionDate')} type="date" value={year.unionDate ?? ''} hint={t('tax:household.unionDateHint')} onChange={value => setYear({ unionDate: value || undefined, ...(value ? {} : { separateReturns: undefined }) })} />}
                    </div>
                    <div className="space-y-2">
                        {asks('separateReturns') && year.unionDate && <CheckField label={t('tax:household.separateReturns')} hint={t('tax:household.separateReturnsHint')} checked={Boolean(year.separateReturns)} onChange={separateReturns => setYear({ separateReturns })} />}
                        {asks('disabled') && <CheckField label={t('tax:household.partnerDisabled')} checked={Boolean(year.partnerDisabled)} onChange={partnerDisabled => setYear({ partnerDisabled })} />}
                    </div>
                </Card>
            )}

            {!attached && (
                <Card id="household-people" title={t(`tax:household.people.title.${jurisdiction}`)} intro={t(`tax:household.people.intro.${jurisdiction}`)}>
                    {year.dependants.map(dependant => {
                        const member = members.find(({ id }) => id === dependant.memberId);
                        if (!member) return null;
                        const cares = caresOf(member, dependant);
                        const name = member.name || t(`tax:household.relations.${member.relation}`);
                        return (
                            <fieldset key={member.id} className="rounded-xl border border-subtle p-4 space-y-3">
                                <legend className="px-1 text-xs font-semibold text-primary">{name}</legend>
                                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                    <TextField label={t('tax:household.firstName')} value={member.name} onChange={value => setMember(member.id, { name: value })} />
                                    <TextField label={t('tax:household.personBirthDate')} type="date" value={member.birthDate ?? ''} onChange={value => setDependant(member.id, {}, { birthDate: value || undefined })} />
                                    {cares.length > 1 && <SelectField label={t('tax:household.care')} value={dependant.care} onChange={value => setDependant(member.id, { care: value as DependantCare })} options={cares.map(value => ({ value, label: t(`tax:household.cares.${value}`) }))} />}
                                    {asks('schooling') && member.relation === 'child' && dependant.care !== 'supported' && dependant.care !== 'attached_family' && (
                                        <SelectField label={t('tax:household.schooling')} value={dependant.schooling ?? ''} onChange={value => setDependant(member.id, { schooling: (value || undefined) as SchoolingLevel | undefined })}
                                            options={[{ value: '', label: t('tax:household.schoolingLevels.none') }, ...SCHOOLING_LEVELS.map(value => ({ value, label: t(`tax:household.schoolingLevels.${value}`) }))]} />
                                    )}
                                    {dependant.care === 'supported' && <TextField label={t('tax:household.supportPaid')} type="amount" value={texts[`support:${member.id}`] ?? ''} onChange={value => setText(`support:${member.id}`, value)} hint={t('tax:household.supportPaidHint')} />}
                                    {dependant.care === 'attached_family' && <TextField label={t('tax:household.familySize')} type="amount" value={texts[`family:${member.id}`] ?? ''} onChange={value => setText(`family:${member.id}`, value)} />}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                    {asks('support') && member.relation === 'child' && <CheckField label={t('tax:household.personStudying')} checked={Boolean(dependant.studying)} onChange={studying => setDependant(member.id, { studying })} />}
                                    {asks('disabled') && <CheckField label={t('tax:household.personDisabled')} checked={Boolean(dependant.disabled)} onChange={disabled => setDependant(member.id, { disabled })} />}
                                    {dependant.care === 'supported' && <CheckField label={t('tax:household.livesWithUs')} checked={Boolean(dependant.livesWithUs)} onChange={livesWithUs => setDependant(member.id, { livesWithUs })} />}
                                    <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => removePerson(member.id)}>{t('tax:household.removePerson', { name })}</Button>
                                </div>
                            </fieldset>
                        );
                    })}
                    <div className="flex flex-wrap gap-2">
                        {people.filter(({ id }) => !counted.has(id)).map(member => (
                            <Button key={member.id} type="button" size="sm" variant="secondary" onClick={() => include(member)}>{t('tax:household.addBack', { name: member.name || t(`tax:household.relations.${member.relation}`) })}</Button>
                        ))}
                        <Button type="button" size="sm" variant="secondary" onClick={() => include({ id: householdService.newMemberId(), relation: 'child', name: '' })}><UserPlus size={14} aria-hidden="true" />{t('tax:household.addChild')}</Button>
                        {asks('support') && <Button type="button" size="sm" variant="secondary" onClick={() => include({ id: householdService.newMemberId(), relation: 'other', name: '' })}><UserPlus size={14} aria-hidden="true" />{t('tax:household.addOther')}</Button>}
                    </div>
                </Card>
            )}

            {issues.length > 0 && (
                <ul className="space-y-1 rounded-xl border border-warning/30 bg-warning/5 p-3 text-xs text-secondary">
                    {issues.map(issue => (
                        <li key={`${issue.key}-${issue.memberId ?? ''}`} className="flex gap-2">
                            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                            {t(`tax:household.issues.${issue.key}`, { name: members.find(({ id }) => id === issue.memberId)?.name || t('tax:earnedIncome.memberUnnamed') })}
                        </li>
                    ))}
                </ul>
            )}
            {error && <p role="alert" className="text-xs text-negative">{t(`tax:household.errors.${error}`)}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-semibold text-primary" aria-live="polite">{shares !== null && t('tax:household.shares', { shares: new Intl.NumberFormat(i18n.language).format(shares) })}</p>
                <Button type="submit" isLoading={saving} disabled={saving}>{t('tax:household.save')}</Button>
            </div>
        </form>
    );
};

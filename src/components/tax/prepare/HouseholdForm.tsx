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
    CHILD_PARENTS, claimOf, consistentYear, emptyHouseholdYear, hasPartner, HOUSEHOLD_STATUSES, isPaidFor, isPartnerId, isUnion, livesTogether, partnerDied, partnerIdOf, RETURN_CLAIMS, SCHOOLING_LEVELS, withPartner,
    type ChildParents, type DependantCare, type DependantYear, type HouseholdMember, type HouseholdStatus, type HouseholdYearView, type ReturnClaim, type SchoolingLevel, type UnionStatus,
} from '../../../services/tax/household/household';
import { householdService } from '../../../services/tax/household/householdService';
import { usePersonName } from '../../../hooks/usePersonName';
import { ResidenceCard, StudentLoanCard } from './HouseholdCountryCards';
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
/** Living together without a union is an answer of its own on the page; the law still counts two single people. */
const TOGETHER = 'cohabiting';
const SITUATIONS = ['single', 'married', 'civil_partnership', TOGETHER, 'divorced', 'widowed'] as const;
type Situation = typeof SITUATIONS[number];
type LegalStatus = Exclude<HouseholdStatus, UnionStatus>;
const LEGAL_STATUSES = HOUSEHOLD_STATUSES.filter((status): status is LegalStatus => !isUnion(status));
/** Money paid for someone, whoever receives it */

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
    const personName = usePersonName();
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
    const union = isUnion(year.status);
    const together = livesTogether(year);
    const partnerId = partnerIdOf(year);
    const partner = hasPartner(year) ? members.find(({ id }) => id === partnerId) : undefined;
    const partners = members.filter(({ id }) => isPartnerId(id));
    /** Someone to share the year with is added as soon as the situation has one */
    const setYear = (patch: Partial<HouseholdYearView>): void => {
        const next = { ...year, ...patch };
        const wanted = partnerIdOf(next);
        const missing = hasPartner(next) && !members.some(({ id }) => id === wanted);
        setDraft({ ...draft, members: missing ? [{ id: wanted, relation: 'partner', name: '' }, ...members] : members, year: next });
    };
    const setText = (key: string, value: string): void => setDraft({ ...draft, texts: { ...texts, [key]: value } });
    const setMember = (id: string, patch: Partial<HouseholdMember>): void => setDraft({ ...draft, members: members.map(member => (member.id === id ? { ...member, ...patch } : member)) });

    const setSituation = (situation: Situation): void => {
        if (situation === TOGETHER) setYear({ status: union ? 'single' : year.status, cohabiting: true, deathDate: undefined });
        else setYear({ status: situation, cohabiting: undefined, ...(isUnion(situation) ? { filing: 'own' as const } : { unionDate: undefined, separateReturns: undefined }) });
    };
    const setPartner = (id: string): void => {
        const known = members.some(member => member.id === id);
        setDraft({
            ...draft,
            members: known ? members : [{ id, relation: 'partner', name: '' }, ...members.filter(member => member.id !== partnerId || draft.known.includes(partnerId))],
            year: withPartner(year, id),
        });
    };

    const caresOf = (member: HouseholdMember, facts: { studying?: boolean; disabled?: boolean }): DependantCare[] =>
        spec.cares(member, { studying: Boolean(facts.studying), disabled: Boolean(facts.disabled) }, taxYear);
    const attachable = asks('filing') && spec.attachable(members, year, taxYear);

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
    // Whose child it is matters once the couple files two returns, or can
    const asksWhose = asks('separateReturns') && (together || (union && Boolean(year.unionDate)));
    const include = (member: HouseholdMember): void => setDraft({
        ...draft,
        members: members.some(({ id }) => id === member.id) ? members : [...members, member],
        year: { ...year, dependants: [...year.dependants, { memberId: member.id, care: caresOf(member, {})[0] ?? 'full', ...(asksWhose && member.relation === 'child' ? { childOf: 'both' as const } : {}) }] },
    });
    const removePerson = (id: string): void => setDraft({
        ...draft,
        members: draft.known.includes(id) ? members : members.filter(member => member.id !== id),
        year: { ...year, dependants: year.dependants.filter(dependant => dependant.memberId !== id) },
    });

    const partnerName = partner?.name || personName(partnerId);
    const people = members.filter(({ id }) => !isPartnerId(id));
    const counted = new Set(year.dependants.map(({ memberId }) => memberId));
    const attached = attachable && year.filing === 'attached';
    // What contradicts the situation is left out, as it will be once saved
    const effective: HouseholdYearView = { ...consistentYear(year), filing: attached ? 'attached' : 'own' };
    const filesTwo = spec.returns(members, effective, taxYear).some(({ id }) => id === 'partner');
    const shares = spec.shares(members, effective, taxYear);
    const issues = spec.issues(members, effective, taxYear);

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const read = Object.fromEntries(Object.entries(texts).map(([key, value]) => [key, readAmount(value)]));
        const used = year.dependants.flatMap(({ memberId, care }) => (isPaidFor(care) ? [`support:${memberId}`] : care === 'attached_family' ? [`family:${memberId}`] : []));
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
                supportsFamily: dependant.care === 'supported' ? dependant.supportsFamily : undefined,
                supportPaid: isPaidFor(dependant.care) ? read[`support:${dependant.memberId}`] ?? undefined : undefined,
                familySize: dependant.care === 'attached_family' ? read[`family:${dependant.memberId}`] ?? undefined : undefined,
            })),
            ...(attachable && typeof income === 'number' && typeof parentShares === 'number' ? { parents: { taxableIncome: income, shares: parentShares, couple: Boolean(parents?.couple) } } : {}),
        };
        // A partner added by a situation the user changed their mind about was never anybody
        const kept = members.filter(({ id }) => !isPartnerId(id) || draft.known.includes(id) || (hasPartner(effective) && id === partnerId));
        setSaving(true);
        setError(null);
        const result = await householdService.save(jurisdiction, taxYear, { members: kept.map(member => ({ ...compact(member), name: member.name })), year: saved });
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
                    <SelectField label={t('tax:household.status')} value={together ? TOGETHER : year.status} onChange={value => setSituation(value as Situation)}
                        options={SITUATIONS.map(value => ({ value, label: t(`tax:household.statuses.${jurisdiction}.${value}`) }))} />
                    <TextField label={t('tax:household.birthDate')} type="date" value={year.birthDate ?? ''} onChange={value => setYear({ birthDate: value || undefined })} />
                    {together && (
                        <SelectField label={t('tax:household.together.own')} value={year.status} hint={t('tax:household.together.hint')} onChange={value => setYear({ status: value as LegalStatus })}
                            options={LEGAL_STATUSES.map(value => ({ value, label: t(`tax:household.statuses.${jurisdiction}.${value}`) }))} />
                    )}
                    {asks('separation') && year.status === 'divorced' && <TextField label={t('tax:household.separationDate')} type="date" value={year.separationDate ?? ''} hint={t('tax:household.separationDateHint')} onChange={value => setYear({ separationDate: value || undefined })} />}
                    {asks('death') && year.status === 'widowed' && !together && <TextField label={t('tax:household.deathDate')} type="date" value={year.deathDate ?? ''} hint={t(`tax:household.deathDateHint.${jurisdiction}`)} onChange={value => setYear({ deathDate: value || undefined })} />}
                    {asks('separateReturns') && partnerDied(year) && (
                        <SelectField label={t('tax:household.lastUnion')} value={year.lastUnion ?? 'married'} onChange={value => setYear({ lastUnion: value as UnionStatus })}
                            options={(['married', 'civil_partnership'] as const).map(value => ({ value, label: t(`tax:household.lastUnions.${value}`) }))} />
                    )}
                </div>
                <div className="space-y-2">
                    {asks('studying') && <CheckField label={t('tax:household.studying')} hint={t('tax:household.studyingHint')} checked={Boolean(year.studying)} onChange={studying => setYear({ studying })} />}
                    {asks('disabled') && <CheckField label={t('tax:household.disabled')} hint={t('tax:household.disabledHint')} checked={Boolean(year.disabled)} onChange={disabled => setYear({ disabled })} />}
                    {asks('blind') && <CheckField label={t('tax:household.blind')} hint={t('tax:household.blindHint')} checked={Boolean(year.blind)} onChange={blind => setYear({ blind })} />}
                    {asks('veteran') && <CheckField label={t('tax:household.veteran')} hint={t('tax:household.veteranHint')} checked={Boolean(year.veteran)} onChange={veteran => setYear({ veteran })} />}
                    {asks('veteran') && !union && <CheckField label={t('tax:household.warWidow')} checked={Boolean(year.warWidow)} onChange={warWidow => setYear({ warWidow })} />}
                    {asks('livesAlone') && !union && !together && <CheckField label={t('tax:household.livesAlone')} hint={t('tax:household.livesAloneHint')} checked={Boolean(year.livesAlone)} onChange={livesAlone => setYear({ livesAlone })} />}
                    {asks('raisedChildAlone') && !union && !together && year.livesAlone && year.dependants.length === 0 && (
                        <CheckField label={t('tax:household.raisedChildAlone')} hint={t('tax:household.raisedChildAloneHint')} checked={Boolean(year.raisedChildAlone)} onChange={raisedChildAlone => setYear({ raisedChildAlone })} />
                    )}
                </div>
            </Card>

            {asks('studentLoan') && <StudentLoanCard year={year} plans={spec.loanPlans?.(taxYear) ?? []} onChange={setYear} />}
            {asks('residence') && <ResidenceCard year={year} onChange={setYear} />}

            {attachable && (
                <Card id="household-parents" title={t(union ? 'tax:household.parents.coupleTitle' : 'tax:household.parents.title')} intro={t(union ? 'tax:household.parents.coupleIntro' : 'tax:household.parents.intro')}>
                    <CheckField label={t(union ? 'tax:household.attachedCouple' : 'tax:household.attached')} hint={t(union ? 'tax:household.attachedCoupleHint' : 'tax:household.attachedHint')} checked={attached} onChange={value => setYear({ filing: value ? 'attached' : 'own' })} />
                    <div className="grid gap-3 sm:grid-cols-2">
                        <TextField label={t('tax:household.parents.taxableIncome')} type="amount" value={texts.parentsIncome ?? ''} onChange={value => setText('parentsIncome', value)} hint={t('tax:household.parents.taxableIncomeHint')} />
                        <TextField label={t('tax:household.parents.shares')} type="amount" value={texts.parentsShares ?? ''} onChange={value => setText('parentsShares', value)} hint={t('tax:household.parents.sharesHint')} />
                    </div>
                    <CheckField label={t('tax:household.parents.couple')} checked={Boolean(year.parents?.couple)}
                        onChange={value => setYear({ parents: { taxableIncome: 0, shares: 1, ...year.parents, couple: value } })} />
                </Card>
            )}

            {partner && (
                <Card id="household-partner" title={t('tax:household.partnerTitle')} intro={together ? t(`tax:household.together.intro.${jurisdiction}`) : undefined}>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {partners.length > 1 && (
                            <SelectField label={t('tax:household.withWhom')} value={partnerId} onChange={setPartner} options={partners.map(({ id, name }) => ({ value: id, label: name || t('tax:household.newPartner') }))} />
                        )}
                        <TextField label={t('tax:household.partnerName')} value={partner.name} onChange={name => setMember(partnerId, { name })} />
                        <TextField label={t('tax:household.partnerBirthDate')} type="date" value={partner.birthDate ?? ''} onChange={value => setMember(partnerId, { birthDate: value || undefined })} />
                        {together && (
                            <SelectField label={t('tax:household.together.partner')} value={year.partnerStatus ?? 'single'} onChange={value => setYear({ partnerStatus: value === 'single' ? undefined : value as LegalStatus })}
                                options={LEGAL_STATUSES.map(value => ({ value, label: t(`tax:household.statuses.${jurisdiction}.${value}`) }))} />
                        )}
                        {asks('separateReturns') && union && <TextField label={t('tax:household.unionDate')} type="date" value={year.unionDate ?? ''} hint={t('tax:household.unionDateHint')} onChange={value => setYear({ unionDate: value || undefined, ...(value ? {} : { separateReturns: undefined }) })} />}
                    </div>
                    <div className="space-y-2">
                        {asks('separateReturns') && union && year.unionDate && !attached && <CheckField label={t('tax:household.separateReturns')} hint={t('tax:household.separateReturnsHint')} checked={Boolean(year.separateReturns)} onChange={separateReturns => setYear({ separateReturns })} />}
                        {asks('disabled') && <CheckField label={t('tax:household.partnerDisabled')} checked={Boolean(year.partnerDisabled)} onChange={partnerDisabled => setYear({ partnerDisabled })} />}
                        {asks('blind') && union && <CheckField label={t('tax:household.partnerBlind')} checked={Boolean(year.partnerBlind)} onChange={partnerBlind => setYear({ partnerBlind })} />}
                        {asks('veteran') && union && <CheckField label={t('tax:household.partnerVeteran')} checked={Boolean(year.partnerVeteran)} onChange={partnerVeteran => setYear({ partnerVeteran })} />}
                        {asks('studying') && <CheckField label={t('tax:household.partnerStudying')} checked={Boolean(year.partnerStudying)} onChange={partnerStudying => setYear({ partnerStudying })} />}
                    </div>
                    {draft.known.includes(partnerId) && <Button type="button" size="sm" variant="ghost" onClick={() => setPartner(householdService.newPartnerId())}><UserPlus size={14} aria-hidden="true" />{t('tax:household.otherPartner')}</Button>}
                </Card>
            )}

            {(!attached || union || year.dependants.length > 0) && (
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
                                    {cares.length > 1 && <SelectField label={t('tax:household.care')} value={dependant.care} onChange={value => setDependant(member.id, { care: value as DependantCare })} options={cares.map(value => ({ value, label: t(`tax:household.cares.${value}`) }))}
                                        hint={year.status === 'divorced' && year.separationDate && member.relation === 'child' ? t('tax:household.careHint') : undefined} />}
                                    {asksWhose && member.relation === 'child' && (
                                        <SelectField label={t('tax:household.childOf')} value={dependant.childOf ?? 'self'} onChange={value => setDependant(member.id, { childOf: value as ChildParents, claimedBy: undefined })}
                                            options={CHILD_PARENTS.map(value => ({ value, label: t(`tax:household.parentsOf.${value}`, { name: partnerName }) }))} />
                                    )}
                                    {filesTwo && !isPaidFor(dependant.care) && (
                                        <SelectField label={t('tax:household.claimedBy')} value={claimOf(dependant)} onChange={value => setDependant(member.id, { claimedBy: value as ReturnClaim })}
                                            options={RETURN_CLAIMS.filter(value => value !== 'shared' || dependant.care === 'full').map(value => ({ value, label: t(`tax:household.claims.${value}`, { name: partnerName }) }))} />
                                    )}
                                    {asks('schooling') && member.relation === 'child' && !isPaidFor(dependant.care) && dependant.care !== 'attached_family' && (
                                        <SelectField label={t('tax:household.schooling')} value={dependant.schooling ?? ''} onChange={value => setDependant(member.id, { schooling: (value || undefined) as SchoolingLevel | undefined })}
                                            options={[{ value: '', label: t('tax:household.schoolingLevels.none') }, ...SCHOOLING_LEVELS.map(value => ({ value, label: t(`tax:household.schoolingLevels.${value}`) }))]} />
                                    )}
                                    {isPaidFor(dependant.care) && <TextField label={t('tax:household.supportPaid')} type="amount" value={texts[`support:${member.id}`] ?? ''} onChange={value => setText(`support:${member.id}`, value)} hint={t('tax:household.supportPaidHint')} />}
                                    {dependant.care === 'attached_family' && <TextField label={t('tax:household.familySize')} type="amount" value={texts[`family:${member.id}`] ?? ''} onChange={value => setText(`family:${member.id}`, value)} />}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                    {asks('support') && member.relation === 'child' && <CheckField label={t('tax:household.personStudying')} checked={Boolean(dependant.studying)} onChange={studying => setDependant(member.id, { studying })} />}
                                    {asks('disabled') && <CheckField label={t('tax:household.personDisabled')} checked={Boolean(dependant.disabled)} onChange={disabled => setDependant(member.id, { disabled })} />}
                                    {dependant.care === 'supported' && member.relation === 'child' && <CheckField label={t('tax:household.supportsFamily')} hint={t('tax:household.supportsFamilyHint')} checked={Boolean(dependant.supportsFamily)} onChange={supportsFamily => setDependant(member.id, { supportsFamily })} />}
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

/** Who can inherit, what was decided and what was given already (Epic E60 — TGLA-433). */
import React, { useState } from 'react';
import { useEstateText } from '../../../hooks/useEstateText';
import {
    ESTATE_RELATIONS, ESTATE_UNIONS, otherSide, PARTNER, viewOf,
    type EstateGift, type EstateLegacy, type EstateMember, type EstateOwner, type EstatePerson, type EstateRegime, type EstateRelation, type EstateSide, type EstateUnion, type EstateWishes,
} from '../../../services/tax/estate/estate';
import type { EstateError } from '../../../services/tax/estate/estateSchema';
import { HOUSEHOLD_CASE } from '../../../services/tax/estate/estateService';
import { choiceName, linesOf } from '../../../services/tax/estate/estateWords';
import { PARENTS } from '../../../services/tax/estate/family';
import { getJurisdiction } from '../../../services/tax/jurisdictions';
import { asPercent, Card, CheckField, readAmount, SelectField, TextField } from '../prepare/shared';
import { ResultRow } from '../rental/fields';
import type { EstateStepProps } from './AssetsStep';
import { EditableLines, type LineFormProps } from './EditableLines';
import { FieldGrid, LineForm } from './LineForm';
import { SavedField } from './SavedField';

type FormProps<T extends { id: string }> = LineFormProps<T> & Omit<EstateStepProps, 'update'>;

/** « 12.5 », out of 100, as a part of one */
function readPercent(text: string): number | null {
    const value = readAmount(text);
    return typeof value === 'number' && value <= 100 ? value / 100 : null;
}

/** The couple, or the person alone: saved as it is answered. */
const SituationCard: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const { t, spec, member, asks } = useEstateText(item, side);
    const { file } = item;
    const { subdivision } = getJurisdiction(file.jurisdiction);
    const say = (who: EstateSide, facts: Partial<EstateMember>): Promise<EstateError | null> => update(current => ({
        ...current, [who]: Object.fromEntries(Object.entries({ ...current[who], ...facts }).filter(([, value]) => value !== '' && value !== false)),
    }));
    const unused = (field: 'threshold' | 'home') => async (text: string): Promise<EstateError | null> => {
        const part = text ? readPercent(text) : 0;
        if (part === null) return 'invalid_amount';
        return update(({ unusedBands = { threshold: 0, home: 0 }, ...rest }) => ({ ...rest, unusedBands: { ...unusedBands, [field]: part } }));
    };
    const members = file.partner ? (['main', 'partner'] as const) : (['main'] as const);
    return (
        <Card id="estate-situation" title={t('estate:situation.title')}>
            <FieldGrid>
                {item.id !== HOUSEHOLD_CASE && <SavedField label={t('estate:people.name')} value={file.main.name ?? ''} onSave={name => (name ? say('main', { name }) : Promise.resolve('missing_name'))} />}
                <SavedField label={t('estate:situation.birthDate', { name: member('main') })} type="date" value={file.main.birthDate ?? ''} onSave={birthDate => say('main', { birthDate })} />
                <SelectField label={t('estate:situation.union')} value={file.union} onChange={union => { void update(current => ({ ...current, union: union as EstateUnion })); }}
                    options={ESTATE_UNIONS.map(value => ({ value, label: t(`tax:household.statuses.${file.jurisdiction}.${value}`) }))} />
                {file.union === 'married' && spec.regimes.length > 0 && (
                    <SelectField label={t('estate:situation.regime')} value={file.regime ?? spec.regimes[0]} onChange={regime => { void update(current => ({ ...current, regime: regime as EstateRegime })); }}
                        options={spec.regimes.map(value => ({ value, label: t(`estate:regimes.${value}.name`) }))} hint={t(`estate:regimes.${file.regime ?? spec.regimes[0]}.hint`)} />
                )}
                {file.partner && <SavedField label={t('estate:situation.partnerName')} value={file.partner.name ?? ''} onSave={name => say('partner', { name })} />}
                {file.partner && <SavedField label={t('estate:situation.birthDate', { name: member('partner') })} type="date" value={file.partner.birthDate ?? ''} onSave={birthDate => say('partner', { birthDate })} />}
                {subdivision?.kind === 'region' && (
                    <SelectField label={t(subdivision.labelKey)} value={file.region ?? ''} onChange={region => { void update(({ region: _region, ...rest }) => ({ ...rest, ...(region ? { region } : {}) })); }}
                        options={[{ value: '', label: t(`tax:settings.selectSubdivision.${subdivision.kind}`) }, ...subdivision.options().map(option => ({ value: option.id, label: option.labelKey ? t(option.labelKey) : option.label ?? option.id }))]} />
                )}
            </FieldGrid>
            {file.union === 'cohabiting' && asks('disabled') && members.map(who => (
                <CheckField key={who} label={t('estate:situation.disabled', { name: member(who) })} checked={file[who]?.disabled ?? false} onChange={disabled => { void say(who, { disabled }); }} />
            ))}
            {file.union === 'widowed' && asks('unusedBands') && (
                <fieldset className="space-y-3">
                    <legend className="text-xs font-medium text-secondary">{t('estate:situation.unusedIntro')}</legend>
                    <FieldGrid>
                        <SavedField label={t('estate:situation.unusedThreshold')} type="amount" hint={t('estate:situation.unusedHint')} value={asPercent(file.unusedBands?.threshold ?? 0)} onSave={unused('threshold')} />
                        <SavedField label={t('estate:situation.unusedHome')} type="amount" hint={t('estate:situation.unusedHint')} value={asPercent(file.unusedBands?.home ?? 0)} onSave={unused('home')} />
                    </FieldGrid>
                </fieldset>
            )}
        </Card>
    );
};

const PersonForm: React.FC<FormProps<EstatePerson>> = ({ item, side, line, id, onSave, onClose }) => {
    const { t, member, person, asks, figures } = useEstateText(item, side);
    const { file } = item;
    const self = id === item.self;
    const [draft, setDraft] = useState<EstatePerson>(line ?? { id, name: '', relation: 'child', ...(file.partner ? { of: 'both' as const } : {}) });
    const { relation } = draft;
    const above = PARENTS[relation];
    const parents = file.people.filter(other => other.id !== id && other.relation === above);
    const couple = Boolean(file.partner) && !above && relation !== 'friend' && relation !== 'charity';
    const set = (facts: Partial<EstatePerson>): void => setDraft(current => ({ ...current, ...facts }));
    const read = (): EstatePerson | EstateError => {
        if (!draft.name.trim() && !self) return 'missing_name';
        if (above && !parents.some(parent => parent.id === draft.parentId)) return 'missing_person';
        const { id: _id, name, relation: _relation, of, parentId, birthDate, ...facts } = draft;
        const asked: Partial<Record<keyof typeof facts, boolean>> = { deceased: relation !== 'charity', disabled: asks('disabled'), livesElsewhere: relation === 'child' && asks('livesElsewhere'), spared: relation === 'sibling' && asks('spared') };
        const said = Object.fromEntries(Object.entries(facts).filter(([field, value]) => value && asked[field as keyof typeof facts]));
        return { id, name: name.trim(), relation, ...(couple ? { of: of ?? 'main' } : {}), ...(above && parentId ? { parentId } : {}), ...(birthDate ? { birthDate } : {}), ...said };
    };
    const owners: readonly EstateOwner[] = relation === 'child' ? ['both', 'main', 'partner'] : ['main', 'partner'];
    return (
        <LineForm read={read} onSave={onSave} onClose={onClose}>
            <FieldGrid>
                {!self && <TextField label={t('estate:people.name')} value={draft.name} onChange={name => set({ name })} />}
                {!self && (
                    <SelectField label={t('estate:people.relation')} value={relation} options={ESTATE_RELATIONS.map(value => ({ value, label: t(`estate:relations.${value}`) }))}
                        onChange={value => setDraft(({ parentId: _parentId, of: _of, ...rest }) => ({ ...rest, relation: value as EstateRelation, ...(value === 'child' && file.partner ? { of: 'both' } : {}) }))} />
                )}
                {above && !self && (
                    <SelectField label={t('estate:people.parent')} hint={parents.length === 0 ? t('estate:people.addFirst') : undefined} value={draft.parentId ?? ''} onChange={parentId => set({ parentId })}
                        options={[{ value: '', label: t('tax:windfall.choose') }, ...parents.map(parent => ({ value: parent.id, label: person(parent.id) }))]} />
                )}
                {couple && (
                    <SelectField label={t(relation === 'child' ? 'estate:people.parent' : 'estate:people.family')} value={draft.of ?? 'main'} onChange={of => set({ of: of as EstateOwner })}
                        options={owners.map(value => ({ value, label: value === 'both' ? t('estate:people.bothParents') : member(value) }))} />
                )}
                {relation !== 'charity' && <TextField label={t('estate:people.birthDate')} type="date" value={draft.birthDate ?? ''} onChange={birthDate => set({ birthDate })} />}
            </FieldGrid>
            {relation !== 'charity' && !self && <CheckField label={t('estate:people.deceased')} checked={draft.deceased ?? false} onChange={deceased => set({ deceased })} />}
            {relation !== 'charity' && asks('disabled') && <CheckField label={t('estate:people.disabled')} checked={draft.disabled ?? false} onChange={disabled => set({ disabled })} />}
            {relation === 'child' && asks('livesElsewhere') && <CheckField label={t('estate:people.livesElsewhere')} checked={draft.livesElsewhere ?? false} onChange={livesElsewhere => set({ livesElsewhere })} />}
            {relation === 'sibling' && asks('spared') && <CheckField label={t('estate:people.spared', figures)} checked={draft.spared ?? false} onChange={spared => set({ spared })} />}
        </LineForm>
    );
};

/** People to choose from; who is missing is added to the family first. */
const PersonField: React.FC<Omit<EstateStepProps, 'update'> & { label: string; ids: readonly string[]; value: string; onChange: (personId: string) => void }> = ({ item, side, label, ids, value, onChange }) => {
    const { t, person } = useEstateText(item, side);
    return (
        <SelectField label={label} hint={ids.length === 0 ? t('estate:people.addFirst') : undefined} value={value} onChange={onChange}
            options={[{ value: '', label: t('tax:windfall.choose') }, ...ids.map(id => ({ value: id, label: person(id) }))]} />
    );
};

const LEFT = ['asset', 'amount', 'share'] as const;

const LegacyForm: React.FC<FormProps<EstateLegacy>> = ({ item, side, line, id, onSave, onClose }) => {
    const { t, asks, assetName } = useEstateText(item, side);
    const { file } = item;
    const [personId, setPersonId] = useState(line?.personId ?? '');
    const [what, setWhat] = useState<typeof LEFT[number]>(line?.share !== undefined ? 'share' : line?.assetId ? 'asset' : 'amount');
    const [assetId, setAssetId] = useState(line?.assetId ?? '');
    const [amount, setAmount] = useState(line?.amount === undefined ? '' : String(line.amount));
    const [share, setShare] = useState(line?.share === undefined ? '' : asPercent(line.share));
    // What a spouse is left is said above, except where the law looks at it apart
    const toPartner = Boolean(file.partner) && (file.union !== 'married' || asks('spouseLegacy'));
    const receivers = [...(toPartner ? [PARTNER] : []), ...file.people.filter(({ deceased }) => !deceased).map(other => other.id)];
    const read = (): EstateLegacy | EstateError => {
        if (!personId) return 'missing_person';
        if (what === 'asset') return assetId ? { id, personId, assetId } : 'missing_asset';
        const value = what === 'share' ? readPercent(share) : readAmount(amount);
        return typeof value === 'number' ? { id, personId, [what]: value } : 'invalid_amount';
    };
    return (
        <LineForm read={read} onSave={onSave} onClose={onClose}>
            <FieldGrid>
                <PersonField item={item} side={side} label={t('estate:wishes.to')} ids={receivers} value={personId} onChange={setPersonId} />
                <SelectField label={t('estate:wishes.what')} value={what} onChange={value => setWhat(value as typeof what)} options={LEFT.map(value => ({ value, label: t(`estate:wishes.whats.${value}`) }))} />
                {what === 'asset' && (
                    <SelectField label={t('estate:wishes.asset')} value={assetId} onChange={setAssetId}
                        options={[{ value: '', label: t('tax:windfall.choose') }, ...file.assets.map(asset => ({ value: asset.id, label: assetName(asset) }))]} />
                )}
                {what === 'amount' && <TextField label={t('estate:wishes.amount')} type="amount" value={amount} onChange={setAmount} />}
                {what === 'share' && <TextField label={t('estate:wishes.share')} type="amount" value={share} onChange={setShare} />}
            </FieldGrid>
        </LineForm>
    );
};

const GiftForm: React.FC<FormProps<EstateGift>> = ({ item, side, line, id, onSave, onClose }) => {
    const { t, asks } = useEstateText(item, side);
    const [draft, setDraft] = useState<EstateGift>(line ?? { id, personId: '', date: '', amount: 0, ...(side === 'partner' ? { from: side } : {}) });
    const [amount, setAmount] = useState(line ? String(line.amount) : '');
    const read = (): EstateGift | EstateError => {
        if (!draft.personId) return 'missing_person';
        if (!draft.date) return 'invalid_date';
        const value = readAmount(amount);
        const { familyCash, extra, ...rest } = draft;
        return typeof value === 'number' ? { ...rest, amount: value, ...(familyCash ? { familyCash } : {}), ...(extra ? { extra } : {}) } : 'invalid_amount';
    };
    return (
        <LineForm read={read} onSave={onSave} onClose={onClose}>
            <FieldGrid>
                <PersonField item={item} side={side} label={t('estate:gifts.to')} ids={item.file.people.map(other => other.id)} value={draft.personId} onChange={personId => setDraft({ ...draft, personId })} />
                <TextField label={t('estate:gifts.date')} type="date" value={draft.date} onChange={date => setDraft({ ...draft, date })} />
                <TextField label={t('estate:gifts.amount')} type="amount" value={amount} onChange={setAmount} />
            </FieldGrid>
            {asks('familyCash') && <CheckField label={t('estate:gifts.familyCash')} hint={t('estate:gifts.familyCashHint')} checked={draft.familyCash ?? false} onChange={familyCash => setDraft({ ...draft, familyCash })} />}
            {asks('extra') && <CheckField label={t('estate:gifts.extra')} hint={t('estate:gifts.extraHint')} checked={draft.extra ?? false} onChange={extra => setDraft({ ...draft, extra })} />}
        </LineForm>
    );
};

export const FamilyStep: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const text = useEstateText(item, side);
    const { t, spec, day, member, figures } = text;
    const { file, known } = item;
    const words = linesOf(item, text);
    const wishes = file.wishes[side] ?? {};
    const choices = file.partner ? spec.partnerChoices(viewOf(file, side, day)) : [];
    const wish = (change: (wishes: EstateWishes) => EstateWishes): Promise<EstateError | null> => update(current => ({ ...current, wishes: { ...current.wishes, [side]: change(current.wishes[side] ?? {}) } }));
    const mine = (gifts: readonly EstateGift[]): EstateGift[] => gifts.filter(({ from = 'main' }) => from === side);
    return (
        <>
            <SituationCard item={item} side={side} update={update} />
            <EditableLines
                id="estate-people" title={t('estate:people.title')} intro={t('estate:people.intro')} addLabel={t('estate:people.add')}
                lines={file.people} known={known.people} wordsOf={words.person} canRemove={({ id }) => id !== item.self}
                form={props => <PersonForm key={props.id} item={item} side={side} {...props} />}
                onChange={change => update(current => ({ ...current, people: change(current.people) }))}
            />
            {file.partner && <p className="text-sm font-medium text-primary">{t('estate:who.concerned', { name: member(side) })}</p>}
            {choices.length > 0 && (
                <Card id="estate-wishes" title={t('estate:wishes.title')} intro={t('estate:wishes.intro')}>
                    {choices.length === 1 ? <dl className="max-w-md text-sm"><ResultRow label={t('estate:wishes.partner')} value={choiceName(choices[0], t)} /></dl> : (
                        <FieldGrid>
                            <SelectField label={t('estate:wishes.partner')} value={choices.find(({ id }) => id === wishes.partner)?.id ?? choices[0].id}
                                onChange={id => { void wish(({ partner: _partner, ...rest }) => (id === choices[0].id ? rest : { ...rest, partner: choices.find(choice => choice.id === id)?.id })); }}
                                options={choices.map(choice => ({ value: choice.id, label: choiceName(choice, t) }))} />
                        </FieldGrid>
                    )}
                </Card>
            )}
            <EditableLines
                id="estate-legacies" title={t('estate:wishes.legacies')} intro={t('estate:wishes.legaciesIntro')} addLabel={t('estate:wishes.add')}
                lines={wishes.legacies ?? []} wordsOf={words.legacy}
                form={props => <LegacyForm key={props.id} item={item} side={side} {...props} />}
                onChange={change => wish(({ legacies = [], ...rest }) => ({ ...rest, legacies: change(legacies) }))}
            />
            <EditableLines
                id="estate-gifts" title={t('estate:gifts.title')} intro={t('estate:gifts.intro', figures)} addLabel={t('estate:gifts.add')}
                lines={mine(file.gifts)} known={mine(known.gifts)} wordsOf={words.gift}
                form={props => <GiftForm key={props.id} item={item} side={side} {...props} />}
                onChange={change => update(current => ({ ...current, gifts: [...current.gifts.filter(({ from = 'main' }) => from === otherSide(side)), ...change(mine(current.gifts))] }))}
            />
        </>
    );
};

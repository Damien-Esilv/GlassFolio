/** What is owned, what contracts hold and what is owed (Epic E60 — TGLA-433), as the app knows it, corrected by the user. */
import React, { useState } from 'react';
import type { EstateState, UpdateEstate } from '../../../hooks/useEstate';
import { useEstateText } from '../../../hooks/useEstateText';
import {
    ownedBy, ownerOf, PARTNER, wealthOf,
    type EstateAsset, type EstateAssetKind, type EstateContract, type EstateContractKind, type EstateDebt, type EstateOwner, type EstateSide,
} from '../../../services/tax/estate/estate';
import { hasChanges } from '../../../services/tax/estate/estateChanges';
import { addUp, type EstateError } from '../../../services/tax/estate/estateSchema';
import { HOUSEHOLD_CASE, type EstateCase } from '../../../services/tax/estate/estateService';
import { asksOwner, linesOf } from '../../../services/tax/estate/estateWords';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { asPercent, Card, CheckField, readAmount, SelectField, TextField } from '../prepare/shared';
import { EditableLines, type LineFormProps } from './EditableLines';
import { FieldGrid, LineForm } from './LineForm';

export interface EstateStepProps {
    item: EstateCase;
    side: EstateSide;
    update: UpdateEstate;
}

type FormProps<T extends { id: string }> = LineFormProps<T> & Omit<EstateStepProps, 'update'>;

const asText = (amount: number | undefined): string => (amount === undefined ? '' : String(amount));

/** Whose something is; kept only when the couple's marriage would say otherwise. */
const OwnerField = <T extends EstateAsset | EstateDebt>({ item, side, draft, onChange }: Omit<EstateStepProps, 'update'> & { draft: T; onChange: (draft: T) => void }): React.ReactElement | null => {
    const { t, member } = useEstateText(item, side);
    const { file } = item;
    if (!asksOwner(file)) return null;
    return (
        <SelectField label={t('estate:side.label')} hint={file.regime === 'community' ? t('estate:side.hint') : undefined} value={ownerOf(draft, file)} onChange={value => onChange(ownedBy(draft, value as EstateOwner, file))}
            options={[{ value: 'main', label: member('main') }, { value: PARTNER, label: member('partner') }, { value: 'both', label: t('estate:side.both') }]} />
    );
};

const AssetForm: React.FC<FormProps<EstateAsset>> = ({ item, side, line, id, onSave, onClose }) => {
    const { t, spec, kindName, kindSays } = useEstateText(item, side);
    // A second home is rarely the main one
    const [draft, setDraft] = useState<EstateAsset>(line ?? { id, label: '', kind: item.file.assets.some(({ kind }) => kind === 'home') ? 'other' : 'home', value: 0 });
    const [value, setValue] = useState(asText(line?.value));
    const [gain, setGain] = useState(asText(line?.gain));
    const asked = spec.assetQuestions[draft.kind];
    const read = (): EstateAsset | EstateError => {
        const [amount, gained] = [value, asked === 'gain' ? gain : ''].map(readAmount);
        if (typeof amount !== 'number' || gained === null) return 'invalid_amount';
        const { gain: _gain, ...rest } = draft;
        return { ...rest, value: amount, ...(gained === undefined ? {} : { gain: gained }) };
    };
    return (
        <LineForm read={read} onSave={onSave} onClose={onClose}>
            <FieldGrid>
                <TextField label={t('estate:assets.name')} value={draft.label} onChange={label => setDraft({ ...draft, label })} />
                <SelectField label={t('estate:assets.kind')} hint={draft.kind === 'movables' && spec.assetKinds.includes('movables') && spec.objects !== 'movables' ? t('estate:assets.inventory') : undefined} value={draft.kind} onChange={kind => setDraft({ ...draft, kind: kind as EstateAssetKind })}
                    options={spec.assetKinds.map(kind => ({ value: kind, label: kindName(kind) }))} />
                <TextField label={t('estate:assets.value')} type="amount" value={value} onChange={setValue} />
                {asked === 'gain' && <TextField label={t('estate:assets.gain')} hint={t('estate:assets.gainHint')} type="amount" value={gain} onChange={setGain} />}
                <OwnerField item={item} side={side} draft={draft} onChange={setDraft} />
            </FieldGrid>
            {asked === 'committed' && (
                <CheckField label={t(`estate:kinds.${item.file.jurisdiction}.${draft.kind}.committed`)} hint={kindSays(draft.kind, 'hint')} checked={draft.committed ?? false} onChange={committed => setDraft({ ...draft, committed })} />
            )}
        </LineForm>
    );
};

const DebtForm: React.FC<FormProps<EstateDebt>> = ({ item, side, line, id, onSave, onClose }) => {
    const { t, assetName } = useEstateText(item, side);
    const [draft, setDraft] = useState<EstateDebt>(line ?? { id, label: '', amount: 0 });
    const [amount, setAmount] = useState(asText(line?.amount));
    const read = (): EstateDebt | EstateError => {
        const left = readAmount(amount);
        return typeof left === 'number' ? { ...draft, amount: left } : 'invalid_amount';
    };
    const paidFor = (assetId: string): void => {
        const { assetId: _assetId, ...rest } = draft;
        setDraft(assetId ? { ...rest, assetId } : rest);
    };
    return (
        <LineForm read={read} onSave={onSave} onClose={onClose}>
            <FieldGrid>
                <TextField label={t('estate:assets.name')} value={draft.label} onChange={label => setDraft({ ...draft, label })} />
                <TextField label={t('estate:debts.amount')} type="amount" value={amount} onChange={setAmount} />
                {item.file.assets.length > 0 && (
                    <SelectField label={t('estate:debts.paidFor')} value={draft.assetId ?? ''} onChange={paidFor}
                        options={[{ value: '', label: t('estate:debts.nothing') }, ...item.file.assets.map(asset => ({ value: asset.id, label: assetName(asset) }))]} />
                )}
                <OwnerField item={item} side={side} draft={draft} onChange={setDraft} />
            </FieldGrid>
            <CheckField label={t('estate:debts.insured')} hint={t('estate:debts.insuredHint')} checked={draft.insured ?? false} onChange={insured => setDraft({ ...draft, insured })} />
        </LineForm>
    );
};

const ContractForm: React.FC<FormProps<EstateContract>> = ({ item, side, line, id, onSave, onClose }) => {
    const { t, spec, member, person, kindName, asks, figures } = useEstateText(item, side);
    const { file } = item;
    const [draft, setDraft] = useState<EstateContract>(line ?? { id, kind: spec.contractKinds[0], label: '', value: 0 });
    const [texts, setTexts] = useState({ value: asText(line?.value), contributions: asText(line?.contributions), late: asText(line?.lateContributions) });
    const [shares, setShares] = useState<Record<string, string> | null>(line?.beneficiaries ? Object.fromEntries(line.beneficiaries.map(({ personId, share }) => [personId, asPercent(share)])) : null);
    const asksPayments = asks('contributions') && draft.kind === 'life_insurance';
    const asksSplit = asks('split') && file.partner && draft.kind !== 'pension_account';
    const receivers = [...(file.partner ? [PARTNER] : []), ...file.people.filter(({ deceased }) => !deceased).map(({ id: personId }) => personId)];
    const type = (field: keyof typeof texts) => (text: string): void => setTexts(current => ({ ...current, [field]: text }));

    const read = (): EstateContract | EstateError => {
        const [value, contributions, late] = [texts.value, texts.contributions, texts.late].map(readAmount);
        if (typeof value !== 'number' || contributions === null || late === null) return 'invalid_amount';
        const { contributions: _contributions, lateContributions: _late, beneficiaries: _beneficiaries, split, ...rest } = draft;
        const contract: EstateContract = { ...rest, value, ...(asksSplit && split ? { split } : {}), ...(asksPayments && contributions !== undefined ? { contributions } : {}), ...(asksPayments && late !== undefined ? { lateContributions: late } : {}) };
        if (!shares) return contract;
        const parts = receivers.map(personId => ({ personId, share: readAmount(shares[personId] ?? '') }));
        if (parts.some(({ share }) => share === null)) return 'invalid_amount';
        const beneficiaries = parts.flatMap(({ personId, share }) => (share ? [{ personId, share: share / 100 }] : []));
        return addUp(beneficiaries) ? { ...contract, beneficiaries } : 'invalid_shares';
    };
    return (
        <LineForm read={read} onSave={onSave} onClose={onClose}>
            <FieldGrid>
                <TextField label={t('estate:assets.name')} value={draft.label} onChange={label => setDraft({ ...draft, label })} />
                <SelectField label={t('estate:assets.kind')} value={draft.kind} onChange={kind => setDraft({ ...draft, kind: kind as EstateContractKind })}
                    options={spec.contractKinds.map(kind => ({ value: kind, label: kindName(kind) }))} />
                <TextField label={t('estate:assets.value')} type="amount" value={texts.value} onChange={type('value')} />
                {file.partner && (
                    <SelectField label={t('estate:side.label')} value={draft.holder ?? 'main'} onChange={holder => setDraft({ ...draft, holder: holder as EstateSide })}
                        options={(['main', 'partner'] as const).map(value => ({ value, label: member(value) }))} />
                )}
                {asksPayments && <TextField label={t('estate:contracts.contributions')} type="amount" value={texts.contributions} onChange={type('contributions')} />}
                {asksPayments && <TextField label={t('estate:contracts.lateContributions', figures)} type="amount" value={texts.late} onChange={type('late')} />}
                {receivers.length > 0 && (
                    <SelectField label={t('estate:contracts.receivers')} value={shares ? 'chosen' : 'default'} onChange={choice => setShares(choice === 'chosen' ? {} : null)}
                        options={[{ value: 'default', label: t('estate:contracts.byDefault') }, { value: 'chosen', label: t('estate:contracts.chosen') }]} />
                )}
            </FieldGrid>
            {shares && (
                <fieldset className="space-y-3">
                    <legend className="text-xs font-medium text-secondary">{t('estate:contracts.shares')}</legend>
                    <FieldGrid>
                        {receivers.map(personId => <TextField key={personId} label={person(personId)} type="amount" value={shares[personId] ?? ''} onChange={text => setShares({ ...shares, [personId]: text })} />)}
                    </FieldGrid>
                </fieldset>
            )}
            {asksSplit && <CheckField label={t('estate:contracts.split')} hint={t('estate:contracts.splitHint')} checked={draft.split ?? false} onChange={split => setDraft({ ...draft, split })} />}
        </LineForm>
    );
};

/** What is owned, held and owed, then what is left; and the part of each of a couple. */
const WealthSummary: React.FC<Omit<EstateStepProps, 'update'>> = ({ item, side }) => {
    const { t, money, member } = useEstateText(item, side);
    const wealth = wealthOf(item.file);
    return (
        <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
                {([['assets', wealth.assets], ['contracts', wealth.contracts], ['debts', -wealth.debts], ['net', wealth.net]] as const).map(([key, amount]) => (
                    <div key={key} className="rounded-2xl border border-subtle bg-card p-4">
                        <dt className="mb-2 text-xs text-secondary">{t(`estate:summary.${key}`)}</dt>
                        <dd className="text-lg font-bold tabular-nums text-primary">{money(amount === 0 ? 0 : amount)}</dd>
                    </div>
                ))}
            </dl>
            {item.file.partner && (
                <ul aria-label={t('estate:summary.net')} className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-secondary">
                    {(['main', 'partner'] as const).map(who => (
                        <li key={who} className="flex gap-2"><span>{member(who)}</span><span className="font-semibold tabular-nums text-primary">{money(wealthOf(item.file, who).net)}</span></li>
                    ))}
                </ul>
            )}
        </div>
    );
};

export const AssetsStep: React.FC<EstateStepProps & Pick<EstateState, 'remove'>> = ({ item, side, update, remove }) => {
    const text = useEstateText(item, side);
    const { t } = text;
    const { file, known } = item;
    const own = item.id === HOUSEHOLD_CASE;
    const words = linesOf(item, text);
    const intro = [t(own ? 'estate:assets.known' : 'estate:assets.typed'), file.union === 'married' && file.regime === 'community' && t('estate:side.community')].filter(Boolean).join(' ');
    return (
        <>
            <WealthSummary item={item} side={side} />
            <EditableLines
                id="estate-assets" title={t('estate:assets.title')} intro={intro} addLabel={t('estate:assets.add')}
                lines={file.assets} known={known.assets} wordsOf={words.asset}
                form={props => <AssetForm key={props.id} item={item} side={side} {...props} />}
                onChange={change => update(current => ({ ...current, assets: change(current.assets) }))}
            />
            <EditableLines
                id="estate-contracts" title={t('estate:contracts.title')} intro={t('estate:contracts.intro')} addLabel={t('estate:contracts.add')}
                lines={file.contracts} known={known.contracts} wordsOf={words.contract}
                form={props => <ContractForm key={props.id} item={item} side={side} {...props} />}
                onChange={change => update(current => ({ ...current, contracts: change(current.contracts) }))}
            />
            <EditableLines
                id="estate-debts" title={t('estate:debts.title')} intro={t(own ? 'estate:debts.known' : 'estate:debts.typed')} addLabel={t('estate:debts.add')}
                lines={file.debts} known={known.debts} wordsOf={words.debt}
                form={props => <DebtForm key={props.id} item={item} side={side} {...props} />}
                onChange={change => update(current => ({ ...current, debts: change(current.debts) }))}
            />
            {(!own || hasChanges(known, file)) && (
                <Card id="estate-file" title={t('estate:who.file')}>
                    <div className="flex flex-wrap items-center gap-3">
                        <p className="min-w-0 flex-1 text-xs text-secondary leading-relaxed">{t(own ? 'estate:who.resetText' : 'estate:who.deleteText', { name: file.main.name })}</p>
                        <DeleteInPlace label={t(own ? 'estate:who.reset' : 'estate:who.delete', { name: file.main.name })} warning={t(own ? 'estate:who.resetWarning' : 'estate:who.deleteWarning', { name: file.main.name })} confirmLabel={t('common:buttons.delete')} onDelete={remove} />
                    </div>
                </Card>
            )}
        </>
    );
};

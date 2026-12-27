/**
 * The boxes of a step with their amount and where it comes from (Epic E58 — TGLA-384). Typed by hand wins over a
 * document, a document over the app, the app over an estimate; every gap is shown and undone in one click.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus } from 'lucide-react';
import Button from '../../Button';
import { useReportFormat } from '../TaxReportView';
import { usePersonName } from '../../../hooks/usePersonName';
import { declarationService } from '../../../services/tax/declaration/declarationService';
import type { AmountSource, DeclarationField, DeclaredAmount } from '../../../services/tax/declaration/declaration';
import { readAmount, SelectField, TextField, type StepProps } from './shared';

const SOURCE_TONE: Record<AmountSource, string> = {
    manual: 'bg-brand/10 text-brand',
    document: 'bg-positive/10 text-positive',
    app: 'bg-subtle text-secondary',
    estimate: 'bg-warning/10 text-warning',
};

type Item = DeclarationField & { value?: DeclaredAmount; typed?: number };

const AmountRow: React.FC<{ item: Item; money: (value: number) => string; save: (concept: string, amount: number | null) => Promise<void>; keepApp: (concept: string, keep: boolean) => Promise<void> }> = ({ item, money, save, keepApp }) => {
    const { t, i18n } = useTranslation();
    const personName = usePersonName();
    const [text, setText] = useState<string | null>(null);
    const [invalid, setInvalid] = useState(false);
    const { value, typed, concept } = item;
    const show = (amount: number): string => (item.kind === 'count' ? new Intl.NumberFormat(i18n.language).format(amount) : money(amount));
    const label = t(item.labelKey);

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const amount = readAmount(text ?? '');
        if (typeof amount !== 'number') {
            setInvalid(true);
            return;
        }
        await save(concept, amount);
        setText(null);
    };

    return (
        <li className="py-3">
            <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                <span className="w-10 shrink-0 font-mono text-xs text-primary pt-0.5">{item.boxId}</span>
                <div className="min-w-0 flex-1 basis-56">
                    <p className="text-sm text-primary">{label}{item.memberId && <span className="text-secondary"> · {personName(item.memberId)}</span>}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
                        <span className={`rounded-full px-2 py-0.5 font-medium ${SOURCE_TONE[value?.source ?? 'manual']}`}>{t(`tax:prepare.sources.${value?.source ?? 'manual'}`)}</span>
                        {value?.derived && <span>{t(value.derived === 'business' ? 'tax:prepare.amounts.derivedBusiness' : 'tax:prepare.amounts.derived')}</span>}
                        {!value && <span>{t('tax:prepare.amounts.unused')}</span>}
                        {value?.app !== undefined && <span>{t('tax:prepare.amounts.appSays', { amount: show(value.app) })}</span>}
                        {value?.statement !== undefined && <span>{t('tax:prepare.amounts.documentSays', { amount: show(value.statement) })}</span>}
                        {value?.prefilled !== undefined && value.prefilled !== value.amount && <span>{t('tax:prepare.amounts.prefilledSays', { amount: show(value.prefilled) })}</span>}
                        {value?.source === 'document' && value.app !== undefined && <button type="button" className="font-medium text-brand hover:underline" onClick={() => { void keepApp(concept, true); }}>{t('tax:prepare.amounts.useApp')}</button>}
                        {value?.source === 'app' && value.statement !== undefined && <button type="button" className="font-medium text-brand hover:underline" onClick={() => { void keepApp(concept, false); }}>{t('tax:prepare.amounts.useDocument')}</button>}
                        {typed !== undefined && <button type="button" className="font-medium text-brand hover:underline" onClick={() => { void save(concept, null); }}>{t('tax:prepare.amounts.reset')}</button>}
                    </div>
                </div>
                <span className="ml-auto text-sm font-semibold tabular-nums text-primary">{show(value?.amount ?? typed ?? 0)}</span>
                {!value?.derived && (
                    <Button size="sm" variant="ghost" aria-label={t('tax:prepare.amounts.edit', { name: label })} aria-expanded={text !== null}
                        onClick={() => { setInvalid(false); setText(text === null ? String(value?.amount ?? typed ?? '') : null); }}>
                        <Pencil size={14} aria-hidden="true" />
                    </Button>
                )}
            </div>
            {text !== null && (
                <form onSubmit={event => { void submit(event); }} noValidate className="mt-2 flex flex-wrap items-end gap-2 sm:pl-13">
                    <TextField type="amount" label={t('tax:prepare.amounts.value')} value={text} onChange={next => { setInvalid(false); setText(next); }} />
                    <Button type="submit" size="sm">{t('common:buttons.save')}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setText(null)}>{t('common:buttons.cancel')}</Button>
                    {invalid && <p role="alert" className="w-full text-xs text-negative">{t('tax:prepare.amounts.invalid')}</p>}
                </form>
            )}
        </li>
    );
};

export const AmountsList: React.FC<StepProps & { step: 'income' | 'charges' }> = ({ prepared, step, onChange }) => {
    const { t } = useTranslation();
    const personName = usePersonName();
    const { declaration, answers, returnId } = prepared;
    const { jurisdiction, taxYear, amounts, fields } = declaration;
    const { money } = useReportFormat(declaration.currency, { wholeAmounts: true });
    const [concept, setConcept] = useState('');
    const [text, setText] = useState('');
    const [invalid, setInvalid] = useState(false);

    const save = async (target: string, amount: number | null): Promise<void> => {
        await declarationService.setAmount(jurisdiction, taxYear, target, amount, returnId);
        onChange();
    };
    const keepApp = async (target: string, keep: boolean): Promise<void> => {
        await declarationService.keepAppAmount(jurisdiction, taxYear, target, keep, returnId);
        onChange();
    };

    const shown = amounts.filter(amount => amount.step === step);
    const known = new Set(amounts.map(amount => amount.concept));
    // Typed, but left out of the return: actual costs below the flat deduction, for instance
    const unused = fields.filter(field => field.step === step && !known.has(field.concept) && answers.amounts[field.concept] !== undefined);
    const items: Item[] = [
        ...shown.map(value => ({ ...value, value, ...(answers.amounts[value.concept] !== undefined ? { typed: answers.amounts[value.concept] } : {}) })),
        ...unused.map(field => ({ ...field, typed: answers.amounts[field.concept] })),
    ];
    const free = fields.filter(field => field.step === step && !items.some(item => item.concept === field.concept));

    const add = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const amount = readAmount(text);
        if (!concept || typeof amount !== 'number') {
            setInvalid(true);
            return;
        }
        await save(concept, amount);
        setConcept('');
        setText('');
    };

    return (
        <div className="space-y-4">
            {items.length === 0
                ? <p className="py-4 text-center text-sm text-secondary">{t(`tax:prepare.amounts.empty.${step}`)}</p>
                : <ul className="divide-y divide-subtle">{items.map(item => <AmountRow key={item.concept} item={item} money={money} save={save} keepApp={keepApp} />)}</ul>}
            {free.length > 0 && (
                <form onSubmit={event => { void add(event); }} noValidate className="space-y-3 rounded-xl border border-subtle bg-subtle/30 p-4">
                    <SelectField label={t('tax:prepare.amounts.box')} value={concept} onChange={value => { setInvalid(false); setConcept(value); }}
                        options={[{ value: '', label: t('tax:prepare.amounts.chooseBox') }, ...free.map(field => ({ value: field.concept, label: `${field.boxId} · ${t(field.labelKey)}${field.memberId ? ` · ${personName(field.memberId)}` : ''}` }))]} />
                    <div className="flex flex-wrap items-end gap-3">
                        <TextField type="amount" label={t('tax:prepare.amounts.value')} value={text} onChange={value => { setInvalid(false); setText(value); }} />
                        <Button type="submit" size="sm" variant="secondary"><Plus size={14} aria-hidden="true" />{t('tax:prepare.amounts.add')}</Button>
                    </div>
                    {invalid && <p role="alert" className="text-xs text-negative">{t('tax:prepare.amounts.invalid')}</p>}
                </form>
            )}
        </div>
    );
};

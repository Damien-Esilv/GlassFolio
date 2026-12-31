/**
 * Manual entry form (Epic E35): one investment operation typed by hand, saved as its own import batch
 * (undone from the import history) through manualEntryService. The Import page shows it for its chosen
 * account (TGLA-268); dialogs reuse it to edit a stored operation (TGLA-271), duplicate one, or buy and
 * sell from a position (TGLA-273), with the account to choose.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, PenLine } from 'lucide-react';
import Button from '../Button';
import { useData } from '../../context/DataContext';
import { formatCurrency } from '../../utils/currency';
import {
    ASSET_ENTRY_KINDS,
    MANUAL_ENTRY_KINDS,
    MOVE_ENTRY_KINDS,
    ManualEntryError,
    ManualEntryInput,
    ManualEntryKind,
    ManualEntryPreview,
    TRADE_ENTRY_KINDS,
    previewManualEntry,
    recordManualEntry,
} from '../../services/import/manualEntryService';
import { previewOperationUpdate, updateOperation } from '../../services/import/operationEditService';
import { formatFieldError } from './formatFieldError';
import AssetSymbolField from './AssetSymbolField';

const FIELD = 'w-full bg-subtle text-primary border border-subtle rounded-lg p-3 focus:ring-1 focus:ring-primary focus:border-primary';
const LABEL = 'block space-y-1 text-xs font-semibold text-secondary';
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'] as const;

/** A decimal typed with a comma or a dot; undefined when empty, NaN when unreadable. */
const readNumber = (raw: string): number | undefined => {
    const text = raw.trim().replace(/\s/g, '').replace(',', '.');
    return text === '' ? undefined : Number(text);
};

/** An investment account the form can record on (dialogs let the user pick it). */
export interface ManualEntryAccount {
    id: string;
    name: string;
    currency: string;
}

interface ManualEntryFormProps {
    accountId: string;
    accountName: string;
    accountCurrency: string;
    /** Values to start from: an operation to edit or duplicate, a position to buy or sell */
    initial?: ManualEntryInput;
    /** Edits this stored operation instead of recording a new one */
    editingId?: string;
    /** Accounts to choose from; without it the form records on `accountId` */
    accounts?: ManualEntryAccount[];
    /** Inside a dialog: no heading, and called once saved */
    onSaved?: () => void;
    /** Actions shown at the start of the button row (delete, in a dialog) */
    footerStart?: React.ReactNode;
}

/** A number as the form shows it (empty when absent). */
const text = (value: number | undefined): string => (value === undefined || !Number.isFinite(value) ? '' : String(value));

const ManualEntryForm: React.FC<ManualEntryFormProps> = ({ accountId, accountName, accountCurrency, initial, editingId, accounts, onSaved, footerStart }) => {
    const { t, i18n } = useTranslation('transactions');
    const { positions, refreshData } = useData();
    const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
    const inDialog = onSaved !== undefined;

    const [account, setAccount] = useState(initial?.accountId ?? accountId);
    const [kind, setKind] = useState<ManualEntryKind>(initial?.kind ?? 'buy');
    const [date, setDate] = useState(initial?.date?.slice(0, 10) ?? today);
    const [symbol, setSymbol] = useState(initial?.symbol ?? '');
    const [name, setName] = useState(initial?.name ?? '');
    const [quantity, setQuantity] = useState(text(initial?.quantity));
    const [price, setPrice] = useState(text(initial?.price));
    const [amount, setAmount] = useState(text(initial?.amount));
    const [fees, setFees] = useState(text(initial?.fees));
    const [tax, setTax] = useState(text(initial?.tax));
    const chosenAccount = accounts?.find(item => item.id === account);
    const currentCurrency = (chosenAccount?.currency ?? accountCurrency).toUpperCase();
    const [currency, setCurrency] = useState((initial?.currency ?? currentCurrency).toUpperCase());
    const [label, setLabel] = useState(initial?.label ?? '');
    /** A deposit, a withdrawal, a fee or an interest made of an asset (coins received, network fee), not of money */
    const [ofAsset, setOfAsset] = useState(initial !== undefined && MOVE_ENTRY_KINDS.has(initial.kind) && initial.symbol !== undefined);
    const [preview, setPreview] = useState<ManualEntryPreview | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<ManualEntryError | null>(null);
    const [confirmDuplicate, setConfirmDuplicate] = useState(false);
    const [saved, setSaved] = useState<string | null>(null);

    const isTrade = TRADE_ENTRY_KINDS.has(kind);
    const canMoveAsset = MOVE_ENTRY_KINDS.has(kind);
    const inUnits = isTrade || (canMoveAsset && ofAsset);
    const needsAsset = inUnits || ASSET_ENTRY_KINDS.has(kind);
    const currencies = useMemo(
        () => Array.from(new Set([currentCurrency, currency, ...CURRENCIES])),
        [currentCurrency, currency]
    );
    /** Assets already held, offered while typing the symbol */
    const knownAssets = useMemo(() => {
        const seen = new Map<string, string>();
        for (const position of positions) {
            // Cash lines are not securities: deposits and withdrawals pick their currency on their own
            if (position.type === 'Cash') continue;
            if (position.symbol && !seen.has(position.symbol)) seen.set(position.symbol, position.instrument);
        }
        return Array.from(seen, ([symbol, name]) => ({ symbol, name: name || symbol }));
    }, [positions]);

    const input: ManualEntryInput = useMemo(() => ({
        accountId: account,
        kind,
        date,
        ...(needsAsset ? { symbol: symbol.trim(), name: name.trim() || undefined } : {}),
        ...(inUnits
            ? { quantity: readNumber(quantity), price: readNumber(price) }
            : { amount: readNumber(amount) }),
        ...(isTrade || kind === 'dividend' ? { fees: readNumber(fees) } : {}),
        ...(kind === 'dividend' ? { tax: readNumber(tax) } : {}),
        currency,
        label: label.trim() || undefined,
    }), [account, kind, date, needsAsset, symbol, name, isTrade, inUnits, quantity, price, amount, fees, tax, currency, label]);

    const complete = (!needsAsset || symbol.trim() !== '')
        && (inUnits ? quantity.trim() !== '' && (!isTrade || price.trim() !== '') : amount.trim() !== '');

    // Live check: total, duplicate and oversell warnings, without saving
    useEffect(() => {
        setConfirmDuplicate(false);
        setError(null);
        if (!complete) {
            setPreview(null);
            return;
        }
        let cancelled = false;
        const timer = window.setTimeout(() => {
            const check = editingId ? previewOperationUpdate(editingId, input) : previewManualEntry(input);
            void check.then(result => { if (!cancelled) setPreview(result); });
        }, 300);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [input, complete, editingId]);

    /** A new account brings its currency, unless another one was chosen */
    const changeAccount = (id: string): void => {
        const next = accounts?.find(item => item.id === id);
        if (next && currency === currentCurrency) setCurrency(next.currency.toUpperCase());
        setAccount(id);
    };

    const resetFields = () => {
        setSymbol('');
        setName('');
        setQuantity('');
        setPrice('');
        setAmount('');
        setFees('');
        setTax('');
        setLabel('');
        setPreview(null);
        setConfirmDuplicate(false);
    };

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        setError(null);
        setSaved(null);
        const result = editingId
            ? await updateOperation(editingId, input, { allowDuplicate: confirmDuplicate })
            : await recordManualEntry(input, { allowDuplicate: confirmDuplicate });
        if (result.success === false) {
            setSaving(false);
            if (result.error === 'duplicate') setConfirmDuplicate(true);
            else setError(result.error);
            return;
        }
        if (onSaved) {
            await refreshData();
            onSaved();
            return;
        }
        setSaving(false);
        setSaved(t(`importWizard.manualEntry.kinds.${kind}`));
        resetFields();
        await refreshData();
    };

    const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-US';
    const previewOk = preview?.success === true ? preview : null;
    const previewError = preview?.success === false ? preview : null;

    return (
        <form onSubmit={submit} className={inDialog ? 'space-y-5' : 'mt-6 space-y-5 border-t border-subtle pt-6'} aria-label={t('importWizard.manualEntry.title')}>
            {!inDialog && (
                <div className="flex items-start gap-3">
                    <PenLine className="text-brand shrink-0 mt-0.5" size={20} aria-hidden="true" />
                    <div>
                        <h3 className="text-base font-bold text-primary">{t('importWizard.manualEntry.title')}</h3>
                        <p className="text-sm text-secondary">{t('importWizard.manualEntry.intro', { account: accountName })}</p>
                    </div>
                </div>
            )}

            {accounts && accounts.length > 0 && (
                <label className={LABEL}>
                    <span>{t('importWizard.manualEntry.account')}</span>
                    <select value={account} onChange={e => changeAccount(e.target.value)} className={FIELD}>
                        {accounts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </label>
            )}

            <div role="group" aria-label={t('importWizard.manualEntry.kindLabel')} className="flex flex-wrap gap-2">
                {MANUAL_ENTRY_KINDS.map(option => (
                    <button
                        key={option}
                        type="button"
                        aria-pressed={kind === option}
                        onClick={() => setKind(option)}
                        className={`px-3 py-2 rounded-lg border-2 text-sm font-semibold transition-colors ${kind === option
                            ? 'border-brand bg-brand/10 text-brand'
                            : 'border-subtle bg-subtle text-secondary hover:bg-card-hover'}`}
                    >
                        {t(`importWizard.manualEntry.kinds.${option}`)}
                    </button>
                ))}
            </div>

            {canMoveAsset && (
                <div role="group" aria-label={t('importWizard.manualEntry.moved.label')} className="inline-flex p-1 bg-subtle rounded-lg border border-subtle gap-1">
                    {([['money', false], ['asset', true]] as const).map(([option, value]) => (
                        <button
                            key={option}
                            type="button"
                            aria-pressed={ofAsset === value}
                            onClick={() => setOfAsset(value)}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${ofAsset === value
                                ? 'bg-card text-primary'
                                : 'text-secondary hover:text-primary'}`}
                        >
                            {t(`importWizard.manualEntry.moved.${option}`)}
                        </button>
                    ))}
                </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className={LABEL}>
                    <span>{t('importWizard.manualEntry.date')}</span>
                    <input type="date" value={date} max={today} onChange={e => setDate(e.target.value)} className={FIELD} required />
                </label>
                <label className={LABEL}>
                    <span>{t('importWizard.manualEntry.currency')}</span>
                    <select value={currency} onChange={e => setCurrency(e.target.value)} className={FIELD}>
                        {currencies.map(code => <option key={code} value={code}>{code}</option>)}
                    </select>
                </label>
            </div>

            {needsAsset && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <AssetSymbolField
                        value={symbol}
                        onChange={setSymbol}
                        onPick={asset => { setSymbol(asset.symbol.toUpperCase()); setName(asset.name); }}
                        heldAssets={knownAssets}
                        inputClassName={FIELD}
                        labelClassName={LABEL}
                    />
                    <label className={LABEL}>
                        <span>{t('importWizard.manualEntry.name')}</span>
                        <input type="text" value={name} maxLength={140} placeholder={t('importWizard.manualEntry.namePlaceholder')} onChange={e => setName(e.target.value)} className={FIELD} />
                    </label>
                </div>
            )}

            {inUnits ? (
                <div className={`grid grid-cols-1 gap-4 ${isTrade ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                    <label className={LABEL}>
                        <span>{t('importWizard.manualEntry.quantity')}</span>
                        <input type="text" inputMode="decimal" value={quantity} onChange={e => setQuantity(e.target.value)} className={`${FIELD} tabular-nums`} required />
                    </label>
                    <label className={LABEL}>
                        <span>{t(isTrade ? 'importWizard.manualEntry.price' : 'importWizard.manualEntry.priceIfKnown')}</span>
                        <input type="text" inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} className={`${FIELD} tabular-nums`} required={isTrade} />
                    </label>
                    {isTrade && (
                        <label className={LABEL}>
                            <span>{t('importWizard.manualEntry.fees')}</span>
                            <input type="text" inputMode="decimal" value={fees} placeholder="0" onChange={e => setFees(e.target.value)} className={`${FIELD} tabular-nums`} />
                        </label>
                    )}
                    {kind === 'deposit' && (
                        <p className="text-xs text-tertiary sm:col-span-2">
                            {previewOk?.dayPrice === undefined
                                ? t('importWizard.manualEntry.depositPriceHint')
                                : t('importWizard.manualEntry.dayPriceHint', { price: formatCurrency(previewOk.dayPrice, previewOk.currency, locale) })}
                        </p>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <label className={LABEL}>
                        <span>{t(kind === 'dividend' ? 'importWizard.manualEntry.grossAmount' : 'importWizard.manualEntry.amount')}</span>
                        <input type="text" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className={`${FIELD} tabular-nums`} required />
                    </label>
                    {kind === 'dividend' && (
                        <>
                            <label className={LABEL}>
                                <span>{t('importWizard.manualEntry.tax')}</span>
                                <input type="text" inputMode="decimal" value={tax} placeholder="0" onChange={e => setTax(e.target.value)} className={`${FIELD} tabular-nums`} />
                            </label>
                            <label className={LABEL}>
                                <span>{t('importWizard.manualEntry.fees')}</span>
                                <input type="text" inputMode="decimal" value={fees} placeholder="0" onChange={e => setFees(e.target.value)} className={`${FIELD} tabular-nums`} />
                            </label>
                        </>
                    )}
                </div>
            )}

            <label className={LABEL}>
                <span>{t('importWizard.manualEntry.note')}</span>
                <input type="text" value={label} maxLength={140} placeholder={t('importWizard.manualEntry.notePlaceholder')} onChange={e => setLabel(e.target.value)} className={FIELD} />
            </label>

            {/* Live check */}
            {previewOk && (
                <div className="rounded-xl border border-subtle bg-subtle p-4 space-y-2 text-sm" aria-live="polite">
                    <p className="flex justify-between gap-4">
                        <span className="text-secondary">{t(`importWizard.manualEntry.totalLabel.${inUnits && !isTrade ? 'value' : kind}`)}</span>
                        <span className="font-bold text-primary tabular-nums">
                            {previewOk.total === null ? t('importWizard.manualEntry.unknownValue') : formatCurrency(previewOk.total, previewOk.currency, locale)}
                        </span>
                    </p>
                    {previewOk.newAsset && <p className="text-xs text-tertiary">{t('importWizard.manualEntry.newAsset')}</p>}
                    {previewOk.warnings.map((warning, index) => (
                        <p key={index} className="flex items-start gap-2 text-warning text-xs">
                            <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                            {formatFieldError(t, warning)}
                        </p>
                    ))}
                    {previewOk.duplicate && (
                        <p className="flex items-start gap-2 text-warning text-xs">
                            <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                            {t('importWizard.manualEntry.duplicateHint')}
                        </p>
                    )}
                </div>
            )}
            {previewError && previewError.error !== 'invalid_row' && (
                <p className="text-sm text-error" role="alert">{t(`importWizard.manualEntry.errors.${previewError.error}`)}</p>
            )}
            {previewError?.errors?.filter(e => e.severity !== 'warning').map((fieldError, index) => (
                <p key={index} className="text-sm text-error" role="alert">{formatFieldError(t, fieldError)}</p>
            ))}
            {error && <p className="text-sm text-error" role="alert">{t(`importWizard.manualEntry.errors.${error}`)}</p>}

            {confirmDuplicate && (
                <div className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm text-warning flex items-start gap-2" role="alert">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{t('importWizard.manualEntry.duplicateConfirm')}</span>
                </div>
            )}

            {saved && (
                <div className="rounded-xl border border-positive/30 bg-positive/10 p-4 text-sm flex items-start gap-2 animate-success-pulse" role="status">
                    <CheckCircle2 size={16} className="text-positive shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="text-primary">
                        {t('importWizard.manualEntry.saved', { kind: saved })}{' '}
                        <Link to="/transactions" className="text-brand hover:underline">{t('importWizard.manualEntry.seeTransactions')}</Link>
                        {' · '}
                        <Link to="/import-history" className="text-brand hover:underline">{t('importWizard.manualEntry.undoHint')}</Link>
                    </span>
                </div>
            )}

            <div className={`flex items-center gap-3 ${footerStart ? 'justify-between' : 'justify-end'}`}>
                {footerStart}
                <Button type="submit" size="lg" disabled={saving || !complete || previewError !== null}>
                    {t(confirmDuplicate
                        ? 'importWizard.manualEntry.saveAnyway'
                        : editingId ? 'importWizard.manualEntry.saveChanges' : 'importWizard.manualEntry.save')}
                </Button>
            </div>
        </form>
    );
};

export default ManualEntryForm;

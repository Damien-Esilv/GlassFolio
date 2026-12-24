import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Building2, Check, Link2, Pencil, Wallet, X } from 'lucide-react';
import Button from '../Button';
import { DeleteInPlace as SharedDeleteInPlace } from '../ui/DeleteInPlace';
import { DetailsForm, DetailsToggle } from './DetailsForm';
import { useData } from '../../context/DataContext';
import { accountManagementService, type CashAccountKind, type ManagedInstitution, type ManagementResult } from '../../services/accountManagementService';
import { cashKindsFor, fieldsToAccountKind, investmentWrappersFor, type AccountKind } from '../../constants/accountKinds';
import { useAuth } from '../../context/AuthContext';
import { normalizeFiscalProfile } from '../../services/tax/jurisdictions';
import type { AccountType, WrapperType } from '../../types/types.backend';
import { WrapperBadge } from '../icons/assets/WrapperBadge';
import { INSTITUTION_COUNTRIES } from '../../constants/institutionCountries';
import { localDay } from '../../services/portfolio/valuationHistory';
import { isPartnerId, jointPartnerOf, SELF_ID } from '../../services/tax/household/household';
import { householdService } from '../../services/tax/household/householdService';
import { formatLocalizedDay } from '../../utils/date';

/** The value the cash-kind select sends for each account kind it offers. */
const CASH_KIND_VALUE: Partial<Record<AccountKind, CashAccountKind>> = { CASH: 'checking', LIVRET: 'livret', SAVINGS: 'savings' };

/** What a declaration asks about an institution; the app fills in what it knows of it */
const DETAIL_KEYS = ['legalName', 'address', 'website'] as const;

const cardStyle = 'bg-card rounded-2xl p-6 border border-border';
const inputClass = 'w-full px-3 py-1.5 rounded-lg text-sm bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary';

/** A name shown with a pencil; editing turns it into a field with Save / Cancel. */
const RenamableName: React.FC<{ name: string; label: string; className: string; onRename: (name: string) => Promise<ManagementResult> }> = ({ name, label, className, onRename }) => {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState(name);
    const [saving, setSaving] = useState(false);
    if (!editing) {
        return (
            <span className="flex items-center gap-1.5 min-w-0">
                <span className={`${className} truncate`}>{name}</span>
                <button type="button" onClick={() => { setValue(name); setEditing(true); }} aria-label={t('settings:accounts.renameLabel', { name: label })}
                    title={t('settings:accounts.rename')} className="p-1 rounded-sm text-tertiary hover:text-primary hover:bg-card-hover focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary">
                    <Pencil size={14} aria-hidden="true" />
                </button>
            </span>
        );
    }
    const save = async (): Promise<void> => {
        if (!value.trim()) return;
        setSaving(true);
        try {
            if ((await onRename(value)).success) setEditing(false);
        } finally {
            setSaving(false);
        }
    };
    return (
        <form className="flex items-center gap-2 min-w-0 flex-1" onSubmit={event => { event.preventDefault(); void save(); }}>
            <input autoFocus value={value} maxLength={80} aria-label={t('settings:accounts.newName')} onChange={event => setValue(event.target.value)}
                onKeyDown={event => { if (event.key === 'Escape') setEditing(false); }} className={`${inputClass} max-w-xs`} />
            <Button type="submit" size="sm" isLoading={saving} disabled={saving || !value.trim()} aria-label={t('common:buttons.save')}>
                <Check size={14} aria-hidden="true" />
            </Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(false)} aria-label={t('common:buttons.cancel')}>
                <X size={14} aria-hidden="true" />
            </Button>
        </form>
    );
};

/** The bin, which turns into "Confirm deletion" in place with what will be deleted (same pattern as Connections). */

/** The shared in-place confirmation, with this tab's confirm label. */
const DeleteInPlace: React.FC<{ label: string; warning: string; onDelete: () => Promise<void> }> = props => {
    const { t } = useTranslation();
    return <SharedDeleteInPlace {...props} confirmLabel={t('settings:accounts.confirmDelete')} />;
};

/**
 * Settings → Institutions & accounts: every institution and account, what feeds each one (a sync or the user's own
 * imports), renaming, and deleting with everything recorded in it. Synced accounts are removed from Connections.
 */
export const AccountsTab: React.FC = () => {
    const { t, i18n } = useTranslation();
    const { refreshData } = useData();
    const { user } = useAuth();
    // An investment account's wrapper decides its tax: the choices follow the tax jurisdiction (Epic E55)
    const wrapperChoices = investmentWrappersFor(normalizeFiscalProfile(user?.preferences?.fiscalProfile).jurisdiction);
    const cashChoices = cashKindsFor(normalizeFiscalProfile(user?.preferences?.fiscalProfile).jurisdiction);
    const [institutions, setInstitutions] = useState<ManagedInstitution[] | null>(null);
    const [error, setError] = useState('');
    /** The institution or account whose details are open, one at a time */
    const [detailsOf, setDetailsOf] = useState<string | null>(null);
    const holders = householdService.holders().map(({ id, name }) => {
        const joint = jointPartnerOf(id) !== null;
        if (id === SELF_ID || (joint && !name)) return { value: id, label: t(`settings:accounts.holders.${joint ? 'joint' : 'self'}`) };
        return { value: id, label: joint ? t('settings:accounts.holders.jointWith', { name }) : name || t(`settings:accounts.holders.${isPartnerId(id) ? 'partner' : 'member'}`) };
    });
    const toggleDetails = (id: string): void => setDetailsOf(current => (current === id ? null : id));

    const load = useCallback(async (): Promise<void> => setInstitutions(await accountManagementService.listInstitutions()), []);
    useEffect(() => {
        void load();
    }, [load]);

    const apply = async (action: () => Promise<ManagementResult>, dataChanged: boolean): Promise<ManagementResult> => {
        setError('');
        const result = await action();
        if (!result.success) setError(t(`settings:accounts.errors.${result.error ?? 'not_found'}`));
        await load();
        if (dataChanged && result.success) await refreshData();
        return result;
    };

    /** The form says itself why a detail is refused */
    const saveDetails = async (action: Promise<ManagementResult>): Promise<ManagementResult> => {
        const result = await action;
        if (result.success) {
            await load();
            await refreshData();
        }
        return result;
    };

    return (
        <div className="space-y-6">
            <div className={`${cardStyle}`}>
                <div className="flex items-start gap-3">
                    <Building2 size={20} className="text-brand shrink-0 mt-1" aria-hidden="true" />
                    <div>
                        <h3 className="text-lg font-semibold text-primary">{t('settings:accounts.title')}</h3>
                        <p className="text-sm text-secondary mt-1">{t('settings:accounts.description')}</p>
                    </div>
                </div>
                {error && <p role="alert" className="text-xs text-negative mt-3">{error}</p>}
            </div>

            {institutions !== null && institutions.length === 0 && (
                <div className={`${cardStyle} text-center`}>
                    <p className="text-sm text-secondary">{t('settings:accounts.empty')}</p>
                    <Link to="/import" className="text-sm text-brand mt-2 inline-block">{t('settings:accounts.emptyAction')}</Link>
                </div>
            )}

            {institutions?.map(institution => {
                const synced = institution.accounts.some(account => account.syncedBy !== null);
                const operations = institution.accounts.reduce((total, account) => total + account.operations, 0);
                // A wallet whose keys the holder keeps is held with nobody: no country, no contract, nothing to declare
                const isHeldWithSomeone = institution.type !== 'wallet' && institution.type !== 'other';
                return (
                    <section key={institution.id} aria-label={institution.name} className={`${cardStyle} space-y-4`}>
                        <div className="flex flex-wrap items-center gap-3">
                            <Building2 size={18} className="text-brand shrink-0" aria-hidden="true" />
                            <div className="flex-1 min-w-0">
                                <RenamableName name={institution.name} label={institution.name} className="font-semibold text-primary"
                                    onRename={name => apply(() => accountManagementService.renameInstitution(institution.id, name), true)} />
                                <p className="flex flex-wrap items-center gap-x-2 text-xs text-tertiary">
                                    <span>{t('settings:accounts.accountCount', { count: institution.accounts.length })}</span>
                                    {isHeldWithSomeone && (
                                        // The country decides whether its accounts are held abroad (form 3916 / 3916-bis)
                                        <select
                                            value={institution.country ?? ''}
                                            aria-label={t('settings:accounts.country', { name: institution.name })}
                                            onChange={event => event.target.value && void apply(() => accountManagementService.setInstitutionCountry(institution.id, event.target.value), true)}
                                            className={`h-7 min-w-0 max-w-full truncate pl-2 pr-7 rounded-lg bg-subtle border border-subtle focus:ring-primary focus:border-primary text-xs ${institution.country || institution.known ? 'text-primary' : 'text-warning'}`}
                                        >
                                            {!institution.country && (
                                                <option value="">{institution.known
                                                    ? t('settings:accounts.countryProposed', { country: t(`transactions:importWizard.context.countries.${institution.known.country}`) })
                                                    : t('settings:accounts.countryMissing')}</option>
                                            )}
                                            {institution.country && !(INSTITUTION_COUNTRIES as readonly string[]).includes(institution.country) && (
                                                <option value={institution.country}>{institution.country}</option>
                                            )}
                                            {INSTITUTION_COUNTRIES.map(code => (
                                                <option key={code} value={code}>{t(`transactions:importWizard.context.countries.${code}`)}</option>
                                            ))}
                                        </select>
                                    )}
                                    {isHeldWithSomeone && <DetailsToggle name={institution.name} open={detailsOf === institution.id} onToggle={() => toggleDetails(institution.id)} />}
                                </p>
                            </div>
                            {synced ? (
                                <span className="text-xs text-tertiary">{t('settings:accounts.institutionSynced')}</span>
                            ) : (
                                <DeleteInPlace label={t('settings:accounts.deleteInstitution', { name: institution.name })}
                                    warning={t('settings:accounts.deleteInstitutionWarning', { count: institution.accounts.length, operations })}
                                    onDelete={async () => { await apply(() => accountManagementService.deleteInstitution(institution.id), true); }} />
                            )}
                            {detailsOf === institution.id && (
                                <DetailsForm name={institution.name} onClose={() => setDetailsOf(null)}
                                    sourceUrl={DETAIL_KEYS.some(key => !institution[key]) ? institution.known?.sourceUrl : undefined}
                                    fields={DETAIL_KEYS.map(key => ({ key, value: institution[key] || institution.known?.[key] || '' }))}
                                    onSave={values => saveDetails(accountManagementService.setInstitutionDetails(institution.id, values))} />
                            )}
                        </div>

                        {institution.accounts.length > 0 && (
                            <ul className="divide-y divide-border border border-border rounded-lg">
                                {institution.accounts.map(account => (
                                    <li key={account.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                                        <Wallet size={16} className="text-tertiary shrink-0" aria-hidden="true" />
                                        {/* Asks for room first: on a narrow card the badge goes to the next line instead of squeezing the name */}
                                        <div className="flex-1 basis-56 min-w-0">
                                            <RenamableName name={account.name} label={account.name} className="text-sm font-medium text-primary"
                                                onRename={name => apply(() => accountManagementService.renameAccount(account.id, name), true)} />
                                            <p className="flex flex-wrap items-center gap-1 text-xs text-secondary">
                                                <WrapperBadge wrapper={account.wrapperType as WrapperType | undefined} className="mr-1" />
                                                {account.type === 'checking' || account.type === 'savings' ? (
                                                    // A checking account takes bank operations, a savings account its operations or its balance
                                                    <select
                                                        value={account.type === 'checking' ? 'checking' : account.wrapperType === 'LIVRET' ? 'livret' : 'savings'}
                                                        aria-label={t('settings:accounts.cashKind', { name: account.name })}
                                                        onChange={event => void apply(() => accountManagementService.setCashAccountKind(account.id, event.target.value as CashAccountKind), true)}
                                                        className="h-7 min-w-0 max-w-full truncate pl-2 pr-7 rounded-lg bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary text-xs"
                                                    >
                                                        {cashChoices.map(kind => (
                                                            <option key={kind} value={CASH_KIND_VALUE[kind]}>{t(`transactions:importWizard.context.accountKinds.${kind}`)}</option>
                                                        ))}
                                                        {account.wrapperType === 'LIVRET' && !cashChoices.includes('LIVRET') && (
                                                            <option value="livret">{t('transactions:importWizard.context.accountKinds.LIVRET')}</option>
                                                        )}
                                                    </select>
                                                ) : account.type === 'investment' ? (
                                                    <select
                                                        value={account.wrapperType ?? ''}
                                                        aria-label={t('settings:accounts.wrapperKind', { name: account.name })}
                                                        onChange={event => void apply(() => accountManagementService.setAccountWrapper(account.id, event.target.value as WrapperType), true)}
                                                        className="h-7 min-w-0 max-w-full truncate pl-2 pr-7 rounded-lg bg-subtle text-primary border border-subtle focus:ring-primary focus:border-primary text-xs"
                                                    >
                                                        {account.wrapperType && !wrapperChoices.includes(account.wrapperType as WrapperType) && (
                                                            <option value={account.wrapperType}>{t(`settings:connections.banks.wrappers.${account.wrapperType}`)}</option>
                                                        )}
                                                        {!account.wrapperType && <option value="">{t('settings:connections.banks.wrappers.OTHER')}</option>}
                                                        {wrapperChoices.map(wrapper => (
                                                            <option key={wrapper} value={wrapper}>{t(`settings:connections.banks.wrappers.${wrapper}`)}</option>
                                                        ))}
                                                    </select>
                                                ) : (
                                                    <span>{t(`transactions:importWizard.context.accountKinds.${fieldsToAccountKind(account.type as AccountType, account.wrapperType as WrapperType | undefined)}`)}</span>
                                                )}
                                            </p>
                                            <p className="flex flex-wrap items-center gap-x-2 mt-1 text-xs text-secondary">
                                                <span>{[
                                                    account.currency,
                                                    t('settings:accounts.operations', { count: account.operations }),
                                                    ...(account.numberEnding ? [`…${account.numberEnding}`] : []),
                                                    ...(account.closedAt ? [t('settings:accounts.closedOn', { date: formatLocalizedDay(account.closedAt, i18n.language) })] : []),
                                                ].join(' · ')}</span>
                                                {isHeldWithSomeone && <DetailsToggle name={account.name} open={detailsOf === account.id} onToggle={() => toggleDetails(account.id)} />}
                                            </p>
                                        </div>
                                        {account.syncedBy ? (
                                            <>
                                                <Link to="/settings?tab=connections" title={t('settings:accounts.syncedHelp')}
                                                    className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full bg-positive-subtle text-positive">
                                                    <Link2 size={14} aria-hidden="true" />
                                                    {t('settings:accounts.syncedBy', { source: account.syncedBy.label })}
                                                </Link>
                                                {/* One account of a bank can stop syncing and go, its other accounts keep syncing (TGLA-254) */}
                                                {account.syncedBy.sourceId === 'woob' && (
                                                    <DeleteInPlace label={t('settings:accounts.deleteSyncedAccount', { name: account.name })}
                                                        warning={t('settings:accounts.deleteSyncedAccountWarning', { count: account.operations, source: account.syncedBy.label })}
                                                        onDelete={async () => { await apply(() => accountManagementService.deleteAccount(account.id, { stopSync: true }), true); }} />
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                <span className="text-xs px-2 py-1 rounded-full bg-subtle text-secondary">{t('settings:accounts.manual')}</span>
                                                <DeleteInPlace label={t('settings:accounts.deleteAccount', { name: account.name })}
                                                    warning={t('settings:accounts.deleteAccountWarning', { count: account.operations })}
                                                    onDelete={async () => { await apply(() => accountManagementService.deleteAccount(account.id), true); }} />
                                            </>
                                        )}
                                        {detailsOf === account.id && (
                                            <DetailsForm name={account.name} onClose={() => setDetailsOf(null)}
                                                fields={[
                                                    { key: 'openedAt', type: 'date', value: account.openedAt?.slice(0, 10) ?? '', max: localDay() },
                                                    { key: 'closedAt', type: 'date', value: account.closedAt?.slice(0, 10) ?? '', max: localDay(), hasHelp: true },
                                                    { key: 'numberEnding', value: account.numberEnding ?? '', hasHelp: true },
                                                    // Asked only once someone else is in the household (E58)
                                                    ...(holders.length > 0 ? [{ key: 'holderId' as const, value: account.holderId ?? SELF_ID, hasHelp: true, options: holders }] : []),
                                                ]}
                                                onSave={values => saveDetails(accountManagementService.setAccountDetails(account.id, values))} />
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                );
            })}
        </div>
    );
};

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertTriangle, Briefcase, Check, Scale } from 'lucide-react';
import type { FiscalProfile } from '../../types';
import {
    getJurisdiction,
    isJurisdictionId,
    listAvailableJurisdictions,
    normalizeFiscalProfile,
    toStoredFiscalProfile,
    type JurisdictionId,
    type JurisdictionProfiles,
    type NormalizedFiscalProfile,
} from '../../services/tax/jurisdictions';
import type { ProfileFieldSpec } from '../../services/tax/jurisdictions/types';
import { CURRENCY_SYMBOLS } from '../../utils/currency';
import { TaxRegistryBadge } from '../tax/TaxRegistryBadge';

interface FiscalProfileSettingsProps {
    fiscalProfile: FiscalProfile | undefined;
    onSave: (next: FiscalProfile) => Promise<void>;
    savedMessage: string;
}

const FIELD_CLASS = 'bg-subtle border border-subtle text-primary text-sm rounded-lg p-2 focus:ring-primary focus:border-primary';

type ProfileValues = Record<string, string | number | boolean | Record<string, number> | undefined>;

const SettingRow: React.FC<{ label: string; info: string; first?: boolean; children: React.ReactNode }> = ({ label, info, first, children }) => (
    <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-3 ${first ? '' : 'border-t border-border pt-5'}`}>
        {/* The controls move under the label when the card is too narrow for both, instead of squeezing it */}
        <div className="flex-1 min-w-[14rem]">
            <p className="text-sm font-medium text-primary mb-0.5">{label}</p>
            <p className="text-xs text-tertiary">{info}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0 max-w-full">{children}</div>
    </div>
);

const Switch: React.FC<{ checked: boolean; label: string; onChange: (next: boolean) => void }> = ({ checked, label, onChange }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`w-10 h-5 rounded-full transition-colors relative p-0.5 inline-flex items-center shrink-0 ${checked ? 'bg-primary' : 'bg-subtle border border-subtle'}`}
    >
        <div className={`w-4 h-4 bg-white rounded-full transition-transform ${checked ? 'translate-x-[20px]' : 'translate-x-0'}`} />
    </button>
);

/**
 * Settings → Tax (Epic E55 — TGLA-352): the jurisdiction, its subdivision and the questions its module asks, drawn
 * from `module.profile.fields`; nothing here knows which country is selected.
 */
export const FiscalProfileSettings: React.FC<FiscalProfileSettingsProps> = ({ fiscalProfile, onSave, savedMessage }) => {
    const { t } = useTranslation(['tax']);
    const [profile, setProfile] = useState<NormalizedFiscalProfile>(() => normalizeFiscalProfile(fiscalProfile));
    const jurisdictions = listAvailableJurisdictions();
    const module = profile.jurisdiction ? getJurisdiction(profile.jurisdiction) : null;
    const today = new Date().toISOString().slice(0, 10);

    // A profile changed elsewhere (an AI tool) shows here, except while an answer given here is being saved: what comes
    // back then may be an earlier keystroke
    const savesInProgress = useRef(0);
    const storedKey = JSON.stringify(fiscalProfile ?? null);
    useEffect(() => {
        if (savesInProgress.current === 0) setProfile(normalizeFiscalProfile(fiscalProfile));
    }, [storedKey]); // eslint-disable-line react-hooks/exhaustive-deps -- fiscalProfile is read through storedKey

    const save = (next: NormalizedFiscalProfile): void => {
        setProfile(next);
        savesInProgress.current += 1;
        onSave(toStoredFiscalProfile(next, fiscalProfile))
            .catch(error => console.error('Failed to save the fiscal profile', error))
            .finally(() => { savesInProgress.current -= 1; });
    };

    const changeJurisdiction = (value: string): void => {
        const jurisdiction: JurisdictionId | null = isJurisdictionId(value) ? value : null;
        // A subdivision belongs to its country: keep it only when the country does not change
        save({ ...profile, jurisdiction, subdivisionId: jurisdiction === profile.jurisdiction ? profile.subdivisionId : null });
    };

    const changeField = (key: string, value: ProfileValues[string]): void => {
        if (!profile.jurisdiction) return;
        const id = profile.jurisdiction;
        const current = profile.byJurisdiction[id] as unknown as ProfileValues;
        const updated = { ...current, [key]: value } as unknown as JurisdictionProfiles[typeof id];
        const parsed = getJurisdiction(id).profile.schema.safeParse(updated);
        if (!parsed.success) return;
        save({ ...profile, byJurisdiction: { ...profile.byJurisdiction, [id]: parsed.data } });
    };

    const renderField = (field: ProfileFieldSpec, values: ProfileValues, first: boolean): React.ReactNode => {
        const label = t(field.labelKey);
        const info = t(field.infoKey);
        const value = values[field.key];
        switch (field.kind) {
            case 'select':
                return (
                    <SettingRow key={field.key} label={label} info={info} first={first}>
                        <select
                            aria-label={label}
                            value={typeof value === 'string' ? value : ''}
                            onChange={event => changeField(field.key, event.target.value || undefined)}
                            className={`${FIELD_CLASS} min-w-[180px]`}
                        >
                            {field.allowEmpty && <option value="">—</option>}
                            {field.options.map(option => <option key={option.value} value={option.value}>{t(option.labelKey)}</option>)}
                        </select>
                    </SettingRow>
                );
            case 'number_choice':
                return (
                    <SettingRow key={field.key} label={label} info={info} first={first}>
                        <select
                            aria-label={label}
                            value={typeof value === 'number' ? value : field.options[0]}
                            onChange={event => changeField(field.key, Number(event.target.value))}
                            className={`${FIELD_CLASS} min-w-[80px]`}
                        >
                            {field.options.map(option => <option key={option} value={option}>{option}</option>)}
                        </select>
                    </SettingRow>
                );
            case 'amount':
                return (
                    <SettingRow key={field.key} label={label} info={info} first={first}>
                        <div className="relative">
                            <input
                                type="number"
                                inputMode="decimal"
                                aria-label={label}
                                min={0}
                                step={field.step}
                                value={typeof value === 'number' ? value : 0}
                                onChange={event => changeField(field.key, Math.max(0, Number(event.target.value) || 0))}
                                className={`${FIELD_CLASS} pr-8 w-36 text-right tabular-nums`}
                            />
                            {module && <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary text-sm">{CURRENCY_SYMBOLS[module.currency] ?? module.currency}</span>}
                        </div>
                    </SettingRow>
                );
            case 'toggle':
                return (
                    <SettingRow key={field.key} label={label} info={info} first={first}>
                        <Switch checked={value === true} label={label} onChange={next => changeField(field.key, next)} />
                    </SettingRow>
                );
            case 'year_amounts': {
                const amounts = value && typeof value === 'object' ? value : {};
                const asOf = values[field.asOfKey];
                const lastYear = Number((currentTaxYear ?? today).slice(0, 4)) - 1;
                const years = Array.from({ length: field.years }, (_, index) => String(lastYear - index));
                const setAmount = (year: string, amount: number): void => {
                    const next = { ...amounts, [year]: amount };
                    if (!(amount > 0)) delete next[year];
                    changeField(field.key, Object.keys(next).length > 0 ? next : undefined);
                };
                return (
                    <div key={field.key} className={`space-y-3 ${first ? '' : 'border-t border-border pt-5'}`}>
                        <div>
                            <p className="text-sm font-medium text-primary mb-0.5">{label}</p>
                            <p className="text-xs text-tertiary">{info}</p>
                        </div>
                        <label className="flex flex-wrap items-center gap-2 text-xs text-secondary">
                            {t(field.asOfLabelKey)}
                            <select
                                value={typeof asOf === 'string' ? asOf : ''}
                                onChange={event => changeField(field.asOfKey, event.target.value || undefined)}
                                className={`${FIELD_CLASS} min-w-[180px]`}
                            >
                                <option value="">{t('tax:settings.lossNoticeLatest')}</option>
                                {years.map(year => <option key={year} value={year}>{t('tax:settings.lossNoticeYear', { year })}</option>)}
                            </select>
                        </label>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                            {years.map(year => (
                                <label key={year} className="text-xs text-secondary space-y-1">
                                    <span>{t('tax:settings.lossOfYear', { year })}</span>
                                    <div className="relative">
                                        <input
                                            type="number"
                                            inputMode="decimal"
                                            min={0}
                                            step={100}
                                            value={amounts[year] ?? ''}
                                            placeholder="0"
                                            onChange={event => setAmount(year, Math.max(0, Number(event.target.value) || 0))}
                                            className={`${FIELD_CLASS} pr-7 w-full text-right tabular-nums`}
                                        />
                                        {module && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-secondary text-xs">{CURRENCY_SYMBOLS[module.currency] ?? module.currency}</span>}
                                    </div>
                                </label>
                            ))}
                        </div>
                    </div>
                );
            }
        }
    };

    const values = profile.jurisdiction ? (profile.byJurisdiction[profile.jurisdiction] as unknown as ProfileValues) : {};
    const required = module?.profile.fields.filter(field => field.group === 'required') ?? [];
    const optional = module?.profile.fields.filter(field => field.group === 'optional') ?? [];
    const subdivision = module?.subdivision;
    const subdivisionBadge = subdivision && profile.subdivisionId ? subdivision.badgeKey?.(profile.subdivisionId) : undefined;
    const currentTaxYear = module ? module.taxYear.containing(today) : null;

    return (
        <div className="bg-card rounded-2xl p-6 border border-border">
            <div className="flex items-center justify-between mb-2 gap-3">
                <div className="flex items-center gap-2">
                    <Scale size={20} className="text-brand" aria-hidden="true" />
                    <h2 className="text-xl font-semibold text-primary">{t('tax:settings.title')}</h2>
                </div>
                {savedMessage && (
                    <span className="text-success text-xs font-medium flex items-center gap-1" role="status">
                        <Check size={14} aria-hidden="true" />
                        {savedMessage}
                    </span>
                )}
            </div>
            <p className="text-xs text-tertiary mb-6">{t('tax:settings.subtitle')}</p>

            <div className="space-y-5">
                <div className="text-xs font-semibold text-brand">{t('tax:settings.requiredFields')}</div>

                <SettingRow label={t('tax:settings.taxResidence')} info={t('tax:settings.taxResidenceInfo')} first>
                    <select
                        aria-label={t('tax:settings.taxResidence')}
                        value={profile.jurisdiction ?? ''}
                        onChange={event => changeJurisdiction(event.target.value)}
                        className={`${FIELD_CLASS} w-52 max-w-full`}
                    >
                        <option value="">{t('tax:settings.noneOrUnspecified')}</option>
                        {jurisdictions.map(jurisdiction => <option key={jurisdiction.id} value={jurisdiction.id}>{t(jurisdiction.labelKey)}</option>)}
                    </select>
                </SettingRow>

                {module && subdivision && (
                    <SettingRow label={t(subdivision.labelKey)} info={t(subdivision.infoKey)}>
                        <select
                            aria-label={t(subdivision.labelKey)}
                            value={profile.subdivisionId ?? ''}
                            onChange={event => save({ ...profile, subdivisionId: event.target.value || null })}
                            className={`${FIELD_CLASS} w-52 max-w-full`}
                        >
                            <option value="">{t(`tax:settings.selectSubdivision.${subdivision.kind}`)}</option>
                            {subdivision.options().map(option => (
                                <option key={option.id} value={option.id}>{option.labelKey ? t(option.labelKey) : option.label}</option>
                            ))}
                        </select>
                        {subdivisionBadge && (
                            <span className="px-2.5 py-1 rounded-lg bg-brand/10 text-brand text-xs font-bold shrink-0">{t(subdivisionBadge)}</span>
                        )}
                    </SettingRow>
                )}
                {module && subdivision && profile.subdivisionId && !subdivision.isSupported(profile.subdivisionId) && (
                    <p className="flex items-start gap-2 text-xs text-warning">
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                        {t('tax:jurisdictions.subdivisionNotSupported')}
                    </p>
                )}

                {required.map(field => renderField(field, values, false))}

                {module && (
                    <p className="flex items-start gap-2 rounded-xl bg-subtle/60 p-3 text-xs text-secondary">
                        <Briefcase size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
                        <span>
                            {t('tax:earnedIncome.settingsHint')}{' '}
                            <Link to="/tax/declaration" className="font-medium text-brand hover:underline">{t('tax:earnedIncome.settingsLink')}</Link>
                            <span className="mt-1 block">
                                {t('tax:prepare.settingsHint')}{' '}
                                <Link to="/tax/prepare" className="font-medium text-brand hover:underline">{t('tax:prepare.title')}</Link>
                            </span>
                        </span>
                    </p>
                )}

                {optional.length > 0 && (
                    <>
                        <div className="border-t border-border pt-5">
                            <div className="text-xs font-semibold text-secondary">{t('tax:settings.optionalFields')}</div>
                        </div>
                        {optional.map((field, index) => renderField(field, values, index === 0))}
                    </>
                )}

                {module && currentTaxYear && (
                    <div className="border-t border-border pt-5">
                        <TaxRegistryBadge jurisdiction={module.id} taxYear={currentTaxYear} />
                    </div>
                )}
            </div>
        </div>
    );
};

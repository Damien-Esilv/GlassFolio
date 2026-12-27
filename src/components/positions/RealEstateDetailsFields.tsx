/**
 * Fields of a property (TGLA-278): what it is, what it is used for, where it stands, its lease when it is let (E57), and
 * (when the purchase is entered) the notary fees and works paid for the whole property. SCPI parts have their own facts.
 */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { PropertyLetting, PropertyNature, PropertyTenancy, PropertyUse, RealEstateDetails, ScpiFacts, ScpiHolding } from '../../types';
import { PROPERTY_LETTINGS, PROPERTY_NATURES, PROPERTY_USES, SCPI_HOLDINGS, buildRealEstateDetails, isLet, type RealEstateInput } from '../../services/portfolio/realEstate';

interface RealEstateDetailsFieldsProps {
    value: RealEstateInput;
    onChange: (value: RealEstateInput) => void;
    fieldClass: string;
    labelClass: string;
    /** Notary fees and works are entered with the purchase; afterwards they belong to the buy operation */
    showCosts: boolean;
    /** Currency of the amounts */
    currency: string;
}

const numberText = (value: number | undefined): string => (value === undefined ? '' : String(value));
const parseNumber = (text: string): number | undefined => {
    const value = parseFloat(text.replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
};

export const RealEstateDetailsFields: React.FC<RealEstateDetailsFieldsProps> = ({ value, onChange, fieldClass, labelClass, showCosts, currency }) => {
    const { t } = useTranslation('portfolio');
    const id = useId();
    const set = (patch: Partial<RealEstateInput>): void => onChange({ ...value, ...patch });
    const setTenancy = (patch: Partial<PropertyTenancy>): void => set({ tenancy: { ...value.tenancy, ...patch } });
    const setScpi = (patch: Partial<ScpiFacts>): void => set({ scpi: { ...value.scpi, ...patch } });
    const { nature = 'dwelling', use, tenancy = {}, scpi = {} } = value;
    const built = buildRealEstateDetails(value);

    const numberField = (key: string, label: string, amount: number | undefined, change: (next: number | undefined) => void, max?: number): React.ReactElement => (
        <div>
            <label htmlFor={`${id}-${key}`} className={labelClass}>{label}</label>
            <input
                id={`${id}-${key}`}
                type="number"
                inputMode="decimal"
                min="0"
                max={max}
                step="any"
                value={numberText(amount)}
                onChange={event => change(parseNumber(event.target.value))}
                className={`${fieldClass} font-mono`}
            />
        </div>
    );
    const dayField = (key: 'leaseStart' | 'leaseEnd'): React.ReactElement => (
        <div>
            <label htmlFor={`${id}-${key}`} className={labelClass}>{t(`realEstate.tenancy.${key}`)}</label>
            <input id={`${id}-${key}`} type="date" value={tenancy[key] ?? ''} onChange={event => setTenancy({ [key]: event.target.value || undefined })} className={fieldClass} />
        </div>
    );

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t('realEstate.legend')}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                    <label htmlFor={`${id}-nature`} className={labelClass}>{t('realEstate.nature')}</label>
                    <select id={`${id}-nature`} value={nature} onChange={event => set({ nature: event.target.value as PropertyNature })} className={fieldClass}>
                        {(nature === 'dwelling' ? [nature, ...PROPERTY_NATURES] : PROPERTY_NATURES).map(kind => <option key={kind} value={kind}>{t(`realEstate.natures.${kind}`)}</option>)}
                    </select>
                </div>
                {nature !== 'scpi' && (
                    <div>
                        <label htmlFor={`${id}-use`} className={labelClass}>{t('realEstate.use')}</label>
                        <select id={`${id}-use`} value={use ?? ''} onChange={event => set({ use: (event.target.value || undefined) as PropertyUse | undefined, letting: undefined })} className={fieldClass}>
                            <option value="">{t('realEstate.useAny')}</option>
                            {PROPERTY_USES.map(kind => <option key={kind} value={kind}>{t(`realEstate.uses.${kind}`)}</option>)}
                        </select>
                    </div>
                )}
            </div>

            {nature === 'scpi' && (
                <>
                    <div>
                        <label htmlFor={`${id}-company`} className={labelClass}>{t('realEstate.scpi.managementCompany')}</label>
                        <input id={`${id}-company`} type="text" maxLength={80} value={scpi.managementCompany ?? ''} onChange={event => setScpi({ managementCompany: event.target.value })} className={fieldClass} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        {(['subscriptionPrice', 'withdrawalPrice', 'distributionRatePercent', 'foreignSharePercent', 'entitlementMonths'] as const)
                            .map(key => <React.Fragment key={key}>{numberField(key, t(`realEstate.scpi.${key}`, { currency }), scpi[key], next => setScpi({ [key]: next }))}</React.Fragment>)}
                        <div>
                            <label htmlFor={`${id}-holding`} className={labelClass}>{t('realEstate.scpi.holding')}</label>
                            <select id={`${id}-holding`} value={scpi.holding ?? ''} onChange={event => setScpi({ holding: (event.target.value || undefined) as ScpiHolding | undefined })} className={fieldClass}>
                                <option value="">{t('realEstate.scpi.holdingAny')}</option>
                                {SCPI_HOLDINGS.map(kind => <option key={kind} value={kind}>{t(`realEstate.scpi.holdings.${kind}`)}</option>)}
                            </select>
                        </div>
                    </div>
                    {scpi.holding && <p className="text-xs text-tertiary">{t(`realEstate.scpi.holdingHints.${scpi.holding}`)}</p>}
                </>
            )}

            {nature !== 'scpi' && isLet({ use }) && (
                <fieldset className="space-y-3">
                    <legend className={labelClass}>{t('realEstate.tenancy.legend')}</legend>
                    {use === 'short_let' ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                            {numberField('nightlyRate', t('realEstate.tenancy.nightlyRate', { currency }), tenancy.nightlyRate, nightlyRate => setTenancy({ nightlyRate }))}
                            {numberField('occupancyPercent', t('realEstate.tenancy.occupancyPercent'), tenancy.occupancyPercent, occupancyPercent => setTenancy({ occupancyPercent }), 100)}
                        </div>
                    ) : (
                        <>
                            <div>
                                <label htmlFor={`${id}-letting`} className={labelClass}>{t('realEstate.letting')}</label>
                                <select id={`${id}-letting`} value={value.letting ?? ''} onChange={event => set({ letting: (event.target.value || undefined) as PropertyLetting | undefined })} className={fieldClass}>
                                    <option value="">{t('realEstate.lettingAny')}</option>
                                    {PROPERTY_LETTINGS.filter(kind => kind !== 'tourist').map(kind => <option key={kind} value={kind}>{t(`realEstate.lettings.${kind}`)}</option>)}
                                </select>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                                {numberField('monthlyRent', t('realEstate.tenancy.monthlyRent', { currency }), tenancy.monthlyRent, monthlyRent => setTenancy({ monthlyRent }))}
                                {numberField('monthlyCharges', t('realEstate.tenancy.monthlyCharges', { currency }), tenancy.monthlyCharges, monthlyCharges => setTenancy({ monthlyCharges }))}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                                {numberField('dueDay', t('realEstate.tenancy.dueDay'), tenancy.dueDay, dueDay => setTenancy({ dueDay }), 31)}
                                {dayField('leaseStart')}
                                {dayField('leaseEnd')}
                            </div>
                        </>
                    )}
                    <div>
                        <label htmlFor={`${id}-bank`} className={labelClass}>{t('realEstate.tenancy.bankLabel')}</label>
                        <input id={`${id}-bank`} type="text" maxLength={80} value={tenancy.bankLabel ?? ''} onChange={event => setTenancy({ bankLabel: event.target.value })} aria-describedby={`${id}-bank-hint`} className={fieldClass} />
                        <p id={`${id}-bank-hint`} className="text-xs text-tertiary mt-1">{t('realEstate.tenancy.bankLabelHint')}</p>
                    </div>
                    <p className="text-xs text-tertiary">{t('realEstate.tenancy.wholeHint')}</p>
                </fieldset>
            )}

            {nature !== 'scpi' && (
                <>
                    <div className="grid grid-cols-3 gap-3 items-end">
                        <div className="col-span-2">
                            <label htmlFor={`${id}-commune`} className={labelClass}>{t('realEstate.commune')}</label>
                            <input id={`${id}-commune`} type="text" maxLength={80} autoComplete="address-level2" value={value.commune ?? ''} onChange={event => set({ commune: event.target.value, inseeCode: undefined })} className={fieldClass} />
                        </div>
                        <div>
                            <label htmlFor={`${id}-postal`} className={labelClass}>{t('realEstate.postalCode')}</label>
                            <input id={`${id}-postal`} type="text" maxLength={8} autoComplete="postal-code" value={value.postalCode ?? ''} onChange={event => set({ postalCode: event.target.value, inseeCode: undefined })} className={`${fieldClass} font-mono`} />
                        </div>
                    </div>
                    {numberField('surfaceM2', t(nature === 'land' ? 'realEstate.landArea' : 'realEstate.surface'), value.surfaceM2, surfaceM2 => set({ surfaceM2 }))}
                    {showCosts && (
                        <div className="grid grid-cols-2 gap-3 items-end">
                            {numberField('notaryFees', t('realEstate.notaryFees', { currency }), value.notaryFees, notaryFees => set({ notaryFees }))}
                            {numberField('worksCost', t('realEstate.worksCost', { currency }), value.worksCost, worksCost => set({ worksCost }))}
                        </div>
                    )}
                </>
            )}
            {built.ok === false && <p className="text-xs text-error" aria-live="polite">{t(`realEstate.errors.${built.error}`)}</p>}
        </fieldset>
    );
};

/** Form values of a property from stored details, or a flat lived in by default. */
export const realEstateInputFrom = (details: RealEstateDetails | null | undefined): RealEstateInput => {
    if (!details) return { nature: 'apartment', use: 'main_residence' };
    const { kind: _kind, ...facts } = details;
    return facts;
};

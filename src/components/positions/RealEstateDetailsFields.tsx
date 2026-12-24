/**
 * Fields of a property (TGLA-278): kind, commune, postal code, area, and (when the purchase is entered) the
 * notary fees and works paid for the whole property. A SCPI part has none of these but its kind.
 */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { DwellingType, PropertyLetting, PropertyType, RealEstateDetails } from '../../types';
import { DWELLING_TYPES, PROPERTY_LETTINGS, PROPERTY_TYPES, buildRealEstateDetails, isDwelling, type RealEstateInput } from '../../services/portfolio/realEstate';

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
    const scpi = value.propertyType === 'scpi';
    const built = buildRealEstateDetails(value);

    const numberField = (key: 'surfaceM2' | 'notaryFees' | 'worksCost', label: string): React.ReactElement => (
        <div>
            <label htmlFor={`${id}-${key}`} className={labelClass}>{label}</label>
            <input
                id={`${id}-${key}`}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={numberText(value[key])}
                onChange={event => set({ [key]: parseNumber(event.target.value) })}
                className={`${fieldClass} font-mono`}
            />
        </div>
    );

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t('realEstate.legend')}</legend>
            <div>
                <label htmlFor={`${id}-kind`} className={labelClass}>{t('realEstate.propertyType')}</label>
                <select id={`${id}-kind`} value={value.propertyType} onChange={event => set({ propertyType: event.target.value as PropertyType })} className={fieldClass}>
                    {PROPERTY_TYPES.map(kind => <option key={kind} value={kind}>{t(`realEstate.propertyTypes.${kind}`)}</option>)}
                </select>
            </div>
            {isDwelling(value.propertyType) && (
                <div>
                    <label htmlFor={`${id}-dwelling`} className={labelClass}>{t('realEstate.dwelling')}</label>
                    <select
                        id={`${id}-dwelling`}
                        value={value.dwelling ?? ''}
                        onChange={event => set({ dwelling: (event.target.value || undefined) as DwellingType | undefined })}
                        className={fieldClass}
                    >
                        <option value="">{t('realEstate.dwellingAny')}</option>
                        {DWELLING_TYPES.map(kind => <option key={kind} value={kind}>{t(`realEstate.dwellings.${kind}`)}</option>)}
                    </select>
                </div>
            )}
            {value.propertyType === 'rental' && (
                <div>
                    <label htmlFor={`${id}-letting`} className={labelClass}>{t('realEstate.letting')}</label>
                    <select
                        id={`${id}-letting`}
                        value={value.letting ?? ''}
                        onChange={event => set({ letting: (event.target.value || undefined) as PropertyLetting | undefined })}
                        className={fieldClass}
                    >
                        <option value="">{t('realEstate.lettingAny')}</option>
                        {PROPERTY_LETTINGS.map(kind => <option key={kind} value={kind}>{t(`realEstate.lettings.${kind}`)}</option>)}
                    </select>
                </div>
            )}
            {!scpi && (
                <>
                    <div className="grid grid-cols-3 gap-3">
                        <div className="col-span-2">
                            <label htmlFor={`${id}-commune`} className={labelClass}>{t('realEstate.commune')}</label>
                            <input id={`${id}-commune`} type="text" maxLength={80} autoComplete="address-level2" value={value.commune ?? ''} onChange={event => set({ commune: event.target.value, inseeCode: undefined })} className={fieldClass} />
                        </div>
                        <div>
                            <label htmlFor={`${id}-postal`} className={labelClass}>{t('realEstate.postalCode')}</label>
                            <input id={`${id}-postal`} type="text" inputMode="numeric" maxLength={5} autoComplete="postal-code" value={value.postalCode ?? ''} onChange={event => set({ postalCode: event.target.value, inseeCode: undefined })} className={`${fieldClass} font-mono`} />
                        </div>
                    </div>
                    {numberField('surfaceM2', t(value.propertyType === 'land' ? 'realEstate.landArea' : 'realEstate.surface'))}
                    {showCosts && (
                        <div className="grid grid-cols-2 gap-3">
                            {numberField('notaryFees', t('realEstate.notaryFees', { currency }))}
                            {numberField('worksCost', t('realEstate.worksCost', { currency }))}
                        </div>
                    )}
                </>
            )}
            {built.ok === false && <p className="text-xs text-error" aria-live="polite">{t(`realEstate.errors.${built.error}`)}</p>}
        </fieldset>
    );
};

/** Form values of a property from stored details, or a main residence by default. */
export const realEstateInputFrom = (details: RealEstateDetails | null | undefined): RealEstateInput =>
    details
        ? {
            propertyType: details.propertyType,
            dwelling: details.dwelling,
            letting: details.letting,
            commune: details.commune,
            postalCode: details.postalCode,
            inseeCode: details.inseeCode,
            surfaceM2: details.surfaceM2,
            notaryFees: details.notaryFees,
            worksCost: details.worksCost,
        }
        : { propertyType: 'main_residence' };

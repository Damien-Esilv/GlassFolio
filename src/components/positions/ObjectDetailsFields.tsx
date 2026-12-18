/**
 * Fields of an object held for its value and of a vehicle (TGLA-280). An object has a category, a brand, a model,
 * a year and a certificate; a vehicle has its make, model, year of first registration, mileage, and the
 * depreciation curve it is estimated by.
 */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { CollectibleCategory, CollectibleDetails, VehicleDetails } from '../../types';
import { COLLECTIBLE_CATEGORIES, buildCollectibleDetails, type CollectibleInput } from '../../services/portfolio/collectibles';
import { DEFAULT_DEPRECIATION, buildVehicleDetails, type VehicleInput } from '../../services/portfolio/vehicleValuation';
import { GemstonesEditor } from './GemstonesEditor';
import type { PrivateEquityDetails, PrivateValuationBasis, PrivateVehicle } from '../../types';
import {
    PRIVATE_VALUATION_BASES, PRIVATE_VEHICLES, buildPrivateEquityDetails, defaultValuationBasis, isLentAmount, type PrivateEquityInput,
} from '../../services/portfolio/privateAssets';

interface FieldsProps<T> {
    value: T;
    onChange: (value: T) => void;
    fieldClass: string;
    labelClass: string;
}

const numberText = (value: number | undefined): string => (value === undefined ? '' : String(value));
const parseNumber = (text: string): number | undefined => {
    const value = parseFloat(text.replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
};
const parseYear = (text: string): number | undefined => {
    const value = parseInt(text, 10);
    return Number.isFinite(value) ? value : undefined;
};

interface TextFieldProps {
    id: string;
    label: string;
    value: string;
    onChange: (value: string) => void;
    className: string;
    labelClass: string;
    numeric?: 'year' | 'decimal';
}

const TextField: React.FC<TextFieldProps> = ({ id, label, value, onChange, className, labelClass, numeric }) => (
    <div>
        <label htmlFor={id} className={labelClass}>{label}</label>
        <input
            id={id}
            type={numeric ? 'number' : 'text'}
            inputMode={numeric === 'year' ? 'numeric' : numeric}
            min={numeric ? 0 : undefined}
            step={numeric === 'year' ? 1 : numeric ? 'any' : undefined}
            maxLength={numeric ? undefined : 80}
            value={value}
            onChange={event => onChange(event.target.value)}
            className={`${className}${numeric ? ' font-mono' : ''}`}
        />
    </div>
);

export const CollectibleDetailsFields: React.FC<FieldsProps<CollectibleInput> & { currency: string }> = ({ value, onChange, fieldClass, labelClass, currency }) => {
    const { t } = useTranslation('portfolio');
    const id = useId();
    const set = (patch: Partial<CollectibleInput>): void => onChange({ ...value, ...patch });
    const built = buildCollectibleDetails(value);
    const yearLabel = value.category === 'wine' ? 'objects.vintage' : 'objects.year';

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t('objects.legend')}</legend>
            <div>
                <label htmlFor={`${id}-category`} className={labelClass}>{t('objects.category')}</label>
                <select id={`${id}-category`} value={value.category} onChange={event => set({ category: event.target.value as CollectibleCategory })} className={fieldClass}>
                    {COLLECTIBLE_CATEGORIES.map(category => <option key={category} value={category}>{t(`objects.categories.${category}`)}</option>)}
                </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <TextField id={`${id}-brand`} label={t(value.category === 'art' ? 'objects.artist' : 'objects.brand')} value={value.brand ?? ''} onChange={brand => set({ brand })} className={fieldClass} labelClass={labelClass} />
                <TextField id={`${id}-model`} label={t(value.category === 'art' ? 'objects.title' : 'objects.model')} value={value.model ?? ''} onChange={model => set({ model })} className={fieldClass} labelClass={labelClass} />
            </div>
            <div className="grid grid-cols-2 gap-3 items-end">
                <TextField id={`${id}-year`} label={t(yearLabel)} value={numberText(value.year)} onChange={year => set({ year: parseYear(year) })} className={fieldClass} labelClass={labelClass} numeric="year" />
                <label className="flex items-center gap-2 text-sm text-primary pb-2.5">
                    <input type="checkbox" checked={value.hasCertificate ?? false} onChange={event => set({ hasCertificate: event.target.checked })} className="rounded-sm border-subtle" />
                    {t('objects.certificate')}
                </label>
            </div>
            {/* A loose stone, or the stones of a piece of jewellery valued as a whole (TGLA-294) */}
            {(value.category === 'gemstone' || value.category === 'jewellery') && (
                <GemstonesEditor
                    stones={value.stones ?? []}
                    onChange={stones => set({ stones })}
                    fieldClass={fieldClass}
                    labelClass={labelClass}
                    withValue={false}
                    single={value.category === 'gemstone'}
                    currency={currency}
                />
            )}
            {built.ok === false && <p className="text-xs text-error" aria-live="polite">{t(`objects.errors.${built.error}`)}</p>}
        </fieldset>
    );
};

export const VehicleDetailsFields: React.FC<FieldsProps<VehicleInput>> = ({ value, onChange, fieldClass, labelClass }) => {
    const { t } = useTranslation('portfolio');
    const id = useId();
    const set = (patch: Partial<VehicleInput>): void => onChange({ ...value, ...patch });
    const built = buildVehicleDetails(value);

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t('vehicles.legend')}</legend>
            <div className="grid grid-cols-2 gap-3">
                <TextField id={`${id}-make`} label={t('vehicles.make')} value={value.make ?? ''} onChange={make => set({ make })} className={fieldClass} labelClass={labelClass} />
                <TextField id={`${id}-model`} label={t('vehicles.model')} value={value.model ?? ''} onChange={model => set({ model })} className={fieldClass} labelClass={labelClass} />
            </div>
            <div className="grid grid-cols-2 gap-3">
                <TextField id={`${id}-year`} label={t('vehicles.year')} value={numberText(value.year)} onChange={year => set({ year: parseYear(year) })} className={fieldClass} labelClass={labelClass} numeric="year" />
                <TextField id={`${id}-mileage`} label={t('vehicles.mileage')} value={numberText(value.mileageKm)} onChange={mileage => set({ mileageKm: parseNumber(mileage) })} className={fieldClass} labelClass={labelClass} numeric="decimal" />
            </div>
            <div className="grid grid-cols-2 gap-3">
                <TextField id={`${id}-first`} label={t('vehicles.firstYear')} value={numberText(value.firstYearPercent ?? DEFAULT_DEPRECIATION.firstYearPercent)} onChange={first => set({ firstYearPercent: parseNumber(first) })} className={fieldClass} labelClass={labelClass} numeric="decimal" />
                <TextField id={`${id}-yearly`} label={t('vehicles.yearly')} value={numberText(value.yearlyPercent ?? DEFAULT_DEPRECIATION.yearlyPercent)} onChange={yearly => set({ yearlyPercent: parseNumber(yearly) })} className={fieldClass} labelClass={labelClass} numeric="decimal" />
            </div>
            <p className="text-[11px] text-tertiary">{t('vehicles.curveHint')}</p>
            {built.ok === false && <p className="text-xs text-error" aria-live="polite">{t(`vehicles.errors.${built.error}`)}</p>}
        </fieldset>
    );
};

export const PrivateEquityDetailsFields: React.FC<FieldsProps<PrivateEquityInput>> = ({ value, onChange, fieldClass, labelClass }) => {
    const { t } = useTranslation('portfolio');
    const id = useId();
    const set = (patch: Partial<PrivateEquityInput>): void => onChange({ ...value, ...patch });
    const built = buildPrivateEquityDetails(value);
    const lent = isLentAmount(value.vehicle);
    const basis = value.valuationBasis ?? defaultValuationBasis(value.vehicle);

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t('unlisted.legend')}</legend>
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label htmlFor={`${id}-vehicle`} className={labelClass}>{t('unlisted.vehicle')}</label>
                    <select id={`${id}-vehicle`} value={value.vehicle} onChange={event => set({ vehicle: event.target.value as PrivateVehicle, valuationBasis: undefined })} className={fieldClass}>
                        {PRIVATE_VEHICLES.map(vehicle => <option key={vehicle} value={vehicle}>{t(`unlisted.vehicles.${vehicle}`)}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor={`${id}-basis`} className={labelClass}>{t('unlisted.basis')}</label>
                    <select id={`${id}-basis`} value={basis} onChange={event => set({ valuationBasis: event.target.value as PrivateValuationBasis })} className={fieldClass}>
                        {PRIVATE_VALUATION_BASES.map(item => <option key={item} value={item}>{t(`unlisted.bases.${item}`)}</option>)}
                    </select>
                </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <TextField id={`${id}-company`} label={t(lent ? 'unlisted.project' : 'unlisted.company')} value={value.company ?? ''} onChange={company => set({ company })} className={fieldClass} labelClass={labelClass} />
                <TextField id={`${id}-platform`} label={t('unlisted.platform')} value={value.platform ?? ''} onChange={platform => set({ platform })} className={fieldClass} labelClass={labelClass} />
            </div>
            {lent && (
                <div className="grid grid-cols-2 gap-3">
                    <TextField id={`${id}-rate`} label={t('unlisted.rate')} value={numberText(value.annualRatePercent)} onChange={rate => set({ annualRatePercent: parseNumber(rate) })} className={fieldClass} labelClass={labelClass} numeric="decimal" />
                    <div>
                        <label htmlFor={`${id}-maturity`} className={labelClass}>{t('unlisted.maturity')}</label>
                        <input id={`${id}-maturity`} type="date" value={value.maturityDate ?? ''} onChange={event => set({ maturityDate: event.target.value || undefined })} className={fieldClass} />
                    </div>
                </div>
            )}
            <p className="text-[11px] text-tertiary">{t(lent ? 'unlisted.lentHint' : 'unlisted.sharesHint')}</p>
            {built.ok === false && <p className="text-xs text-error" aria-live="polite">{t(`unlisted.errors.${built.error}`)}</p>}
        </fieldset>
    );
};

/** Form values of an unlisted holding from stored details, or start-up shares by default. */
export const privateEquityInputFrom = (details: PrivateEquityDetails | null | undefined): PrivateEquityInput =>
    details
        ? {
            vehicle: details.vehicle, company: details.company, platform: details.platform, valuationBasis: details.valuationBasis,
            annualRatePercent: details.annualRatePercent, maturityDate: details.maturityDate,
        }
        : { vehicle: 'startup' };

/** Form values of an object from stored details, or a watch by default. */
export const collectibleInputFrom = (details: CollectibleDetails | null | undefined): CollectibleInput =>
    details
        ? { category: details.category, brand: details.brand, model: details.model, year: details.year, hasCertificate: details.hasCertificate, stones: details.stones }
        : { category: 'watch' };

/** Form values of a vehicle from stored details. */
export const vehicleInputFrom = (details: VehicleDetails | null | undefined): VehicleInput =>
    details
        ? {
            make: details.make,
            model: details.model,
            year: details.year,
            mileageKm: details.mileageKm,
            firstYearPercent: details.depreciation?.firstYearPercent,
            yearlyPercent: details.depreciation?.yearlyPercent,
        }
        : {};

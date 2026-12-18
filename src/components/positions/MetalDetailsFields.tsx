/**
 * Fields of a precious metal (TGLA-277): metal, form, catalog coin or bar (or a free weight and fineness),
 * premium and invoice. Shows the fine metal one unit holds, which the metal's price applies to.
 */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { MetalForm, PreciousMetal, PreciousMetalDetails } from '../../types';
import { JEWELLERY_FINENESS, METAL_FORMS, METAL_PRODUCTS, PRECIOUS_METALS } from '../../constants/metalCatalog';
import { buildMetalDetails, type MetalDetailsInput } from '../../services/portfolio/metalValuation';
import { GemstonesEditor } from './GemstonesEditor';
import type { Gemstone } from '../../types';

interface MetalDetailsFieldsProps {
    value: MetalDetailsInput;
    onChange: (value: MetalDetailsInput) => void;
    fieldClass: string;
    labelClass: string;
    /** Currency of the making and stone values of a piece of jewellery */
    currency: string;
}

/** Text of a number field: empty when absent. */
const numberText = (value: number | undefined): string => (value === undefined ? '' : String(value));
const parseNumber = (text: string): number | undefined => {
    const value = parseFloat(text.replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
};

export const MetalDetailsFields: React.FC<MetalDetailsFieldsProps> = ({ value, onChange, fieldClass, labelClass, currency }) => {
    const { t, i18n } = useTranslation('portfolio');
    const id = useId();
    const products = METAL_PRODUCTS.filter(product => product.metal === value.metal && product.form === value.form);
    const isJewellery = value.form === 'jewellery';
    const freeWeight = isJewellery || !value.productId;
    const built = buildMetalDetails(value);

    const set = (patch: Partial<MetalDetailsInput>): void => onChange({ ...value, ...patch });
    const setMetalOrForm = (metal: PreciousMetal, form: MetalForm): void => {
        // A product of another metal or form no longer applies; jewellery starts at its usual hallmark
        const product = METAL_PRODUCTS.find(item => item.metal === metal && item.form === form);
        onChange({
            ...value,
            metal,
            form,
            productId: form === 'jewellery' ? undefined : product?.id,
            fineness: form === 'jewellery' ? JEWELLERY_FINENESS[metal][0] : value.fineness,
            premiumPercent: form === 'jewellery' ? undefined : value.premiumPercent,
            // Stones and making belong to jewellery only
            ...(form === 'jewellery' ? {} : { stones: undefined, makingValue: undefined }),
        });
    };

    return (
        <fieldset className="space-y-3">
            <legend className={labelClass}>{t('metals.legend')}</legend>
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label htmlFor={`${id}-metal`} className={labelClass}>{t('metals.metal')}</label>
                    <select id={`${id}-metal`} value={value.metal} onChange={event => setMetalOrForm(event.target.value as PreciousMetal, value.form)} className={fieldClass}>
                        {PRECIOUS_METALS.map(metal => <option key={metal} value={metal}>{t(`metals.metals.${metal}`)}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor={`${id}-form`} className={labelClass}>{t('metals.form')}</label>
                    <select id={`${id}-form`} value={value.form} onChange={event => setMetalOrForm(value.metal, event.target.value as MetalForm)} className={fieldClass}>
                        {METAL_FORMS.map(form => <option key={form} value={form}>{t(`metals.forms.${form}`)}</option>)}
                    </select>
                </div>
            </div>

            {!isJewellery && (
                <div>
                    <label htmlFor={`${id}-product`} className={labelClass}>{t('metals.product')}</label>
                    <select id={`${id}-product`} value={value.productId ?? ''} onChange={event => set({ productId: event.target.value || undefined })} className={fieldClass}>
                        {products.map(product => <option key={product.id} value={product.id}>{t(`metals.products.${product.id}`)}</option>)}
                        <option value="">{t('metals.otherWeight')}</option>
                    </select>
                </div>
            )}

            {freeWeight && (
                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label htmlFor={`${id}-weight`} className={labelClass}>{t('metals.grossWeight')}</label>
                        <input
                            id={`${id}-weight`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={numberText(value.grossWeightGrams)}
                            onChange={event => set({ grossWeightGrams: parseNumber(event.target.value) })}
                            className={`${fieldClass} font-mono`}
                        />
                    </div>
                    <div>
                        <label htmlFor={`${id}-fineness`} className={labelClass}>{t('metals.fineness')}</label>
                        {isJewellery ? (
                            <select id={`${id}-fineness`} value={String(value.fineness ?? '')} onChange={event => set({ fineness: parseNumber(event.target.value) })} className={fieldClass}>
                                {JEWELLERY_FINENESS[value.metal].map(fineness => (
                                    <option key={fineness} value={fineness}>{t(`metals.hallmarks.${value.metal}.${fineness}`, { defaultValue: t('metals.thousandths', { value: fineness }) })}</option>
                                ))}
                            </select>
                        ) : (
                            <input
                                id={`${id}-fineness`}
                                type="number"
                                inputMode="decimal"
                                min="0"
                                max="1000"
                                step="any"
                                placeholder="999.9"
                                value={numberText(value.fineness)}
                                onChange={event => set({ fineness: parseNumber(event.target.value) })}
                                className={`${fieldClass} font-mono`}
                            />
                        )}
                    </div>
                </div>
            )}

            {!isJewellery && (
                <div className="grid grid-cols-2 gap-3 items-end">
                    <div>
                        <label htmlFor={`${id}-premium`} className={labelClass}>{t('metals.premium')}</label>
                        <input
                            id={`${id}-premium`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            placeholder="0"
                            value={numberText(value.premiumPercent)}
                            onChange={event => set({ premiumPercent: parseNumber(event.target.value) })}
                            aria-describedby={`${id}-premium-hint`}
                            className={`${fieldClass} font-mono`}
                        />
                    </div>
                    <label className="flex items-center gap-2 text-sm text-primary pb-2.5">
                        <input type="checkbox" checked={value.hasInvoice ?? false} onChange={event => set({ hasInvoice: event.target.checked })} className="rounded-sm border-subtle" />
                        {t('metals.invoice')}
                    </label>
                </div>
            )}
            {!isJewellery && <p id={`${id}-premium-hint`} className="text-[11px] text-tertiary">{t('metals.premiumHint')}</p>}

            {isJewellery && (
                <>
                    <div>
                        <label htmlFor={`${id}-making`} className={labelClass}>{t('gemstones.makingValue', { currency })}</label>
                        <input
                            id={`${id}-making`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={numberText(value.makingValue)}
                            onChange={event => set({ makingValue: parseNumber(event.target.value) })}
                            aria-describedby={`${id}-making-hint`}
                            className={`${fieldClass} font-mono`}
                        />
                        <p id={`${id}-making-hint`} className="text-[11px] text-tertiary mt-1">{t('gemstones.makingHint')}</p>
                    </div>
                    <GemstonesEditor stones={value.stones ?? []} onChange={(stones: Gemstone[]) => set({ stones })} fieldClass={fieldClass} labelClass={labelClass} withValue currency={currency} />
                </>
            )}

            <p className="text-xs text-secondary" aria-live="polite">
                {built.ok === false
                    ? t(`metals.errors.${built.error}`)
                    : t(isJewellery ? 'metals.fineWeightFloor' : 'metals.fineWeight', { grams: built.details.fineWeightGrams.toLocaleString(i18n.language, { maximumFractionDigits: 3 }) })}
            </p>
        </fieldset>
    );
};

/** Form values of a precious metal from stored details, or a Napoléon by default. */
export const metalInputFrom = (details: PreciousMetalDetails | undefined): MetalDetailsInput =>
    details
        ? {
            metal: details.metal, form: details.form, productId: details.productId, grossWeightGrams: details.grossWeightGrams,
            fineness: details.fineness, premiumPercent: details.premiumPercent, hasInvoice: details.hasInvoice,
            stones: details.stones, makingValue: details.makingValue,
        }
        : { metal: 'gold', form: 'coin', productId: 'napoleon_20f' };

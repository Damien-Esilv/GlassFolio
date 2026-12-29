/**
 * Tax on the sale of precious metals and precious objects in France (TGLA-284).
 *
 * - Gold, silver or platinum coins and bars: taxe forfaitaire on the sale price, whatever the gain (form 2091).
 * - Jewellery (loose stones included), art, collection items, antiques: exempt when sold for at most the threshold
 *   (5 000 € per object), else taxe forfaitaire on the price.
 * - Instead of the taxe forfaitaire, the seller may choose the gains regime when they can prove the date and price
 *   of acquisition (invoice, certificate): income tax and social levies on the gain, less an abatement for each
 *   full year held beyond the second, so no tax after 22 years (form 2092).
 * - Other movables (wine, other objects): gains regime only, exempt up to the threshold.
 *
 * Rates come from the year's rules (taxRules.ts); nothing here is hard-coded.
 * Sources: BOI-RPPM-PVBMC-20-10, BOI-RPPM-PVBMC-20-20, articles 150 UA, 150 VI, 150 VJ, 150 VL du CGI.
 */
import type { AssetDetails } from '../../types';
import { DEFAULT_FISCAL_YEAR, TAX_FORMS } from '../../constants/fiscalConstants';
import { getFiscalRulesOrThrow } from './taxRules';

/** Which regime a good falls under at sale. */
export type PreciousGoodsCategory = 'metal' | 'object' | 'movable';

/** Regime the seller would pick: the lower tax, or none when the sale is exempt. */
export type PreciousSaleRegime = 'flat' | 'gains' | 'exempt';

export interface PreciousSaleInput {
    category: PreciousGoodsCategory;
    /** Sale price, in euros */
    salePrice: number;
    /** Price paid, in euros, fees included */
    acquisitionPrice?: number;
    /** Day of acquisition (YYYY-MM-DD) */
    acquisitionDate?: string;
    /** Day of sale (YYYY-MM-DD) */
    saleDate: string;
    /** An invoice or a certificate proves the date and price of acquisition */
    hasProof: boolean;
    /** Fiscal year whose rates apply; defaults to the year of the sale */
    fiscalYear?: string;
}

export interface FlatTaxResult {
    /** Taxe forfaitaire rate for the category */
    rate: number;
    crdsRate: number;
    tax: number;
}

/** Why the gains regime cannot be computed. */
export type GainsUnavailableReason = 'no_proof' | 'no_acquisition';

export interface GainsTaxResult {
    available: boolean;
    reason?: GainsUnavailableReason;
    gain: number;
    yearsHeld: number;
    abatementRate: number;
    taxableGain: number;
    incomeTaxRate: number;
    socialRate: number;
    incomeTax: number;
    socialTax: number;
    tax: number;
}

export interface PreciousSaleSimulation {
    category: PreciousGoodsCategory;
    salePrice: number;
    fiscalYear: string;
    /** The sale is exempt (an object or a movable sold for at most the threshold) */
    exempt: boolean;
    exemptionThreshold: number;
    /** Taxe forfaitaire; null for a movable outside article 150 VI */
    flat: FlatTaxResult | null;
    gains: GainsTaxResult;
    best: PreciousSaleRegime;
    /** Tax of the best regime */
    tax: number;
    /** What the seller keeps */
    netProceeds: number;
    /** Form to file within the month of the sale, when tax is due */
    form: string | null;
    legalReference: string;
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** Full years between two days (YYYY-MM-DD): an anniversary not yet reached does not count. */
export function fullYearsHeld(fromDay: string, toDay: string): number {
    const [fy, fm, fd] = fromDay.slice(0, 10).split('-').map(Number);
    const [ty, tm, td] = toDay.slice(0, 10).split('-').map(Number);
    let years = ty - fy;
    if (tm < fm || (tm === fm && td < fd)) years -= 1;
    return Math.max(0, years);
}

/** The regime an asset falls under at sale, from its details; null when it is none of these goods. */
export function preciousGoodsCategoryOf(details: AssetDetails | undefined): PreciousGoodsCategory | null {
    if (!details) return null;
    if (details.kind === 'precious_metal') {
        // A piece of jewellery is taxed as jewellery, whatever its metal
        return details.form === 'jewellery' ? 'object' : 'metal';
    }
    if (details.kind === 'collectible') {
        return details.category === 'wine' || details.category === 'other' ? 'movable' : 'object';
    }
    return null;
}

/** An invoice or a certificate is recorded on the asset. */
export function hasAcquisitionProof(details: AssetDetails | undefined): boolean {
    if (details?.kind === 'precious_metal') return details.hasInvoice === true;
    if (details?.kind === 'collectible') return details.hasCertificate === true;
    return false;
}

/** Tax due under each regime for one sale, and the lower one. */
export function simulatePreciousSale(input: PreciousSaleInput): PreciousSaleSimulation {
    const fiscalYear = input.fiscalYear ?? (input.saleDate.slice(0, 4) || DEFAULT_FISCAL_YEAR);
    const rules = getFiscalRulesOrThrow(fiscalYear).preciousGoods;
    const salePrice = Math.max(0, input.salePrice);
    // Metals have no exemption; the exemption of objects and movables is per object
    const exempt = input.category !== 'metal' && salePrice <= rules.exemptionThreshold;

    const flat: FlatTaxResult | null = input.category === 'movable'
        ? null
        : (() => {
            const rate = input.category === 'metal' ? rules.metalsRate : rules.objectsRate;
            return { rate, crdsRate: rules.crdsRate, tax: exempt ? 0 : round(salePrice * (rate + rules.crdsRate)) };
        })();

    // A movable is always under the gains regime; metals and objects only with proof of acquisition
    const needsProof = input.category !== 'movable';
    const known = input.acquisitionPrice !== undefined && input.acquisitionPrice >= 0 && Boolean(input.acquisitionDate);
    const reason: GainsUnavailableReason | undefined = needsProof && !input.hasProof ? 'no_proof' : !known ? 'no_acquisition' : undefined;
    const yearsHeld = input.acquisitionDate ? fullYearsHeld(input.acquisitionDate, input.saleDate) : 0;
    const gain = known ? round(salePrice - (input.acquisitionPrice ?? 0)) : 0;
    const abatementRate = Math.min(1, Math.max(0, (yearsHeld - rules.abatementAfterYears) * rules.abatementPerYear));
    // A loss is not deducted anywhere
    const taxableGain = exempt ? 0 : round(Math.max(0, gain) * (1 - abatementRate));
    const incomeTax = round(taxableGain * rules.gainsIncomeTaxRate);
    const socialTax = round(taxableGain * rules.gainsSocialRate);
    const gains: GainsTaxResult = {
        available: reason === undefined,
        ...(reason ? { reason } : {}),
        gain,
        yearsHeld,
        abatementRate: round(abatementRate),
        taxableGain,
        incomeTaxRate: rules.gainsIncomeTaxRate,
        socialRate: rules.gainsSocialRate,
        incomeTax,
        socialTax,
        tax: round(incomeTax + socialTax),
    };

    let best: PreciousSaleRegime;
    if (exempt) best = 'exempt';
    else if (!flat) best = 'gains';
    else if (gains.available && gains.tax < flat.tax) best = 'gains';
    else best = 'flat';
    // An unknown acquisition leaves the tax of a movable unknown: none is counted
    const tax = best === 'flat' ? flat?.tax ?? 0 : best === 'gains' && gains.available ? gains.tax : 0;
    const form = tax <= 0 ? null : best === 'flat' ? TAX_FORMS.FORM_2091 : TAX_FORMS.FORM_2092;

    return {
        category: input.category,
        salePrice,
        fiscalYear,
        exempt,
        exemptionThreshold: rules.exemptionThreshold,
        flat,
        gains,
        best,
        tax,
        netProceeds: round(salePrice - tax),
        form,
        legalReference: rules.legalReference,
    };
}

export interface PreciousPositionInput {
    category: PreciousGoodsCategory;
    /** Units held: coins, bars or objects */
    quantity: number;
    /** Value of all the units, in euros */
    value: number;
    /** Price paid for all the units, in euros; unknown when absent */
    costBasis?: number;
    acquisitionDate?: string;
    saleDate: string;
    hasProof: boolean;
    fiscalYear?: string;
}

const scaleGains = (gains: GainsTaxResult, factor: number): GainsTaxResult => ({
    ...gains,
    gain: round(gains.gain * factor),
    taxableGain: round(gains.taxableGain * factor),
    incomeTax: round(gains.incomeTax * factor),
    socialTax: round(gains.socialTax * factor),
    tax: round(gains.tax * factor),
});

/**
 * Selling every unit of a position: the exemption of objects applies object by object, so one unit is simulated
 * and the amounts are scaled to the units held. A fractional quantity (a share) is taken as one object.
 */
export function simulatePreciousPosition(input: PreciousPositionInput): PreciousSaleSimulation {
    const units = Number.isInteger(input.quantity) && input.quantity > 1 ? input.quantity : 1;
    const unit = simulatePreciousSale({
        category: input.category,
        salePrice: input.value / units,
        ...(input.costBasis !== undefined ? { acquisitionPrice: input.costBasis / units } : {}),
        ...(input.acquisitionDate ? { acquisitionDate: input.acquisitionDate } : {}),
        saleDate: input.saleDate,
        hasProof: input.hasProof,
        ...(input.fiscalYear ? { fiscalYear: input.fiscalYear } : {}),
    });
    if (units === 1) return unit;
    return {
        ...unit,
        salePrice: round(unit.salePrice * units),
        flat: unit.flat ? { ...unit.flat, tax: round(unit.flat.tax * units) } : null,
        gains: scaleGains(unit.gains, units),
        tax: round(unit.tax * units),
        netProceeds: round(unit.netProceeds * units),
    };
}

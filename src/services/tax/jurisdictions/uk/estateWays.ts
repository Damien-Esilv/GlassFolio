/**
 * What the law of the United Kingdom allows to leave more and pay less (Epic E60 — TGLA-437), from what anyone does
 * alone to what takes a structure. Every figure comes from the registry.
 */
import { taxYearContaining } from '../../core/taxYear';
import type { EstateAssetKind, EstateWay } from '../../estate/estate';
import { wayIn } from '../../estate/estateWays';
import { registryRules } from '../../registry/loadRegistry';

/** What can be given at once, without a deed */
const MOVED = ['savings', 'investments', 'crypto'] as const;

/** What gives some tax back when it is sold for less soon after a death: shares, in an ISA or not, and what stands on land */
export const SHARES: readonly EstateAssetKind[] = ['investments', 'tax_free'];
export const BUILDINGS: readonly EstateAssetKind[] = ['home', 'property'];

export function ukEstateWays(day: string): EstateWay[] {
    const entry = registryRules('UK', taxYearContaining('UK', day));
    const { gifts, estates, afterDeath, isa, property } = entry.params;
    const way = wayIn(entry);
    return [
        way('annual', 'gifts', 'alone', 'for_good', 'govuk-gifts', { params: { yearly: estates.annualExemption.value, small: estates.smallGift.value, wedding: estates.weddingChild.value, weddingGrandchild: estates.weddingGrandchild.value }, kinds: [...MOVED, 'tax_free'] }),
        way('incomeGifts', 'gifts', 'alone', 'for_good', 'govuk-gifts', { kinds: ['savings'] }),
        way('sevenYears', 'gifts', 'alone', 'for_good', 'govuk-gifts', { params: { years: gifts.forgottenAfter.value }, kinds: [...MOVED, 'tax_free'] }),
        way('keepGains', 'investments', 'alone', 'nothing', 'hmrc-gains-at-death', { kinds: ['investments', 'crypto', 'property'] }),
        way('isaSpouse', 'investments', 'alone', 'nothing', 'govuk-isa', { params: { years: isa.keptAfterDeath.value }, kinds: ['tax_free'] }),
        way('juniorIsa', 'investments', 'alone', 'for_good', 'govuk-junior-isa', { params: { limit: isa.juniorAllowance.value }, kinds: ['savings', 'tax_free'] }),
        way('coinKeys', 'investments', 'alone', 'nothing', 'hmrc-crypto-estate', { kinds: ['crypto'] }),
        way('ukUnion', 'partner', 'alone', 'nothing', 'govuk-inheritance-tax'),
        ...(day < estates.pensionsCount.start ? [way('pensions', 'contracts', 'alone', 'nothing', 'govuk-inherited-pensions', { params: { date: estates.pensionsCount.start }, kinds: ['pension'] })] : []),
        way('ukInsurance', 'contracts', 'alone', 'nothing', 'moneyhelper-inheritance-tax', { kinds: ['life_insurance'] }),
        way('tenants', 'property', 'alone', 'nothing', 'govuk-joint-property', { kinds: ['home', 'property'] }),

        way('letGift', 'property', 'professional', 'for_good', 'govuk-gifts', { params: { years: gifts.forgottenAfter.value, days: property.residentialReportingDays.value, instalmentYears: property.giftInstalments.value }, kinds: ['property'] }),
        way('home', 'property', 'professional', 'nothing', 'govuk-residence-band', { params: { band: estates.residenceBand.value }, kinds: ['home'] }),
        way('downsizing', 'property', 'professional', 'nothing', 'govuk-downsizing', { params: { band: estates.residenceBand.value, date: estates.downsizedSince.start, years: estates.bandClaimWithin.value }, afterDeath: true, kinds: ['home'] }),
        ...(estates.fullReliefCap && estates.reliefAboveCap ? [way('ukBusiness', 'business', 'professional', 'nothing', 'govuk-business-relief', { kinds: ['business', 'farmland', 'market_shares'], params: {
            cap: estates.fullReliefCap.value, aboveRate: estates.reliefAboveCap.value, years: estates.reliefHeldFor.value, landYears: estates.letLandHeldFor.value,
        } })] : []),
        way('lossRelief', 'investments', 'professional', 'nothing', 'govuk-shares-loss', { params: { months: afterDeath.sharesLossWithin.value, years: afterDeath.landLossWithin.value }, afterDeath: true, kinds: [...SHARES, ...BUILDINGS] }),
        way('ukWill', 'partner', 'professional', 'nothing', 'govuk-no-will'),
        way('charity', 'charity', 'professional', 'nothing', 'govuk-inheritance-tax', { params: { shareRate: estates.charityShare.value, rate: estates.charityRate.value } }),
        way('variation', 'family', 'professional', 'nothing', 'govuk-variation', { params: { years: afterDeath.variationWithin.value, months: afterDeath.variationToldWithin.value }, afterDeath: true }),

        way('trust', 'family', 'structure', 'for_good', 'govuk-trusts'),
        way('familyCompany', 'property', 'structure', 'keep_use', 'govuk-sdlt-transfers', { kinds: ['property'] }),
    ];
}

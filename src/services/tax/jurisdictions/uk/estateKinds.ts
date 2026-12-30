/** What becomes of each kind of thing at a death in the United Kingdom (Epic E60 — TGLA-441). Every figure comes from the registry. */
import { taxYearContaining } from '../../core/taxYear';
import type { EstateSpec } from '../../estate/estate';
import { legalSource, registryRules } from '../../registry/loadRegistry';

export function ukEstateKinds(day: string): ReturnType<EstateSpec['kinds']> {
    const entry = registryRules('UK', taxYearContaining('UK', day));
    const { estates, gifts, isa } = entry.params;
    const years = estates.reliefHeldFor.value;
    const gains = legalSource(entry, 'hmrc-gains-at-death');
    const worth = legalSource(entry, 'govuk-valuing-estate');
    return {
        home: { params: { band: estates.residenceBand.value }, ...legalSource(entry, 'govuk-residence-band') },
        property: gains,
        savings: { params: { years: gifts.forgottenAfter.value }, ...worth },
        investments: gains,
        tax_free: { params: { years: isa.keptAfterDeath.value }, ...legalSource(entry, 'govuk-isa') },
        crypto: legalSource(entry, 'hmrc-crypto-estate'),
        ...(estates.fullReliefCap && estates.reliefAboveCap ? {
            business: { params: { years, cap: estates.fullReliefCap.value, aboveRate: estates.reliefAboveCap.value }, ...legalSource(entry, 'govuk-business-relief') },
            farmland: { params: { years, landYears: estates.letLandHeldFor.value, cap: estates.fullReliefCap.value }, ...legalSource(entry, 'govuk-agricultural-relief') },
        } : {}),
        woodland: legalSource(entry, 'hmrc-woodlands'),
        market_shares: { params: { years, rate: estates.marketSharesRelief.value }, ...legalSource(entry, 'govuk-business-relief') },
        movables: worth,
        other: worth,
        pension: { params: { date: estates.pensionsCount.start }, ...legalSource(entry, 'govuk-inherited-pensions') },
        life_insurance: legalSource(entry, 'moneyhelper-inheritance-tax'),
    };
}

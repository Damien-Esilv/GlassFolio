/** What becomes of each kind of thing at a death in France (Epic E60 — TGLA-441). Every figure comes from the registry. */
import type { EstateSpec } from '../../estate/estate';
import { legalSource, registryRules } from '../../registry/loadRegistry';
import { ratioOf } from '../../registry/schema';

export function frEstateKinds(day: string): ReturnType<EstateSpec['kinds']> {
    const entry = registryRules('FR', day.slice(0, 4));
    const { estates, lifeInsurance, reliefs } = entry.params;
    const insured = { free: lifeInsurance.deathAllowancePerBeneficiary.value, age: lifeInsurance.premiumsBeforeAge.value };
    const estate = legalSource(entry, 'calcul-succession');
    const plan = legalSource(entry, 'per-deces');
    return {
        home: { params: { rate: estates.mainResidenceReduction.value }, ...estate },
        property: estate,
        savings: estate,
        investments: legalSource(entry, 'titres-recus'),
        tax_free: legalSource(entry, 'pea-deces'),
        crypto: legalSource(entry, 'crypto-recus'),
        ...(reliefs ? {
            business: { params: { rate: reliefs.business.value, months: reliefs.businessSignedWithin.value, keptYears: reliefs.businessKept.value }, ...legalSource(entry, 'pacte-dutreil') },
            farmland: {
                params: { rate: reliefs.farmland.value, limit: reliefs.farmlandLimit.value, aboveRate: reliefs.farmlandAbove.value, leaseYears: reliefs.farmlandLease.value, years: reliefs.farmlandKept.value },
                ...legalSource(entry, 'terres-louees'),
            },
            woodland: { params: { rate: ratioOf(reliefs.woodland), years: reliefs.woodlandManaged.value }, ...legalSource(entry, 'bois-forets') },
        } : {}),
        movables: { params: { rate: estates.movablesFlatRate.value }, ...estate },
        other: estate,
        life_insurance: { params: insured, ...legalSource(entry, 'assurance-vie-deces') },
        pension: { params: { ...insured, late: estates.lateContributionsAllowance.value }, ...plan },
        pension_account: plan,
    };
}

/**
 * Letting a property in France (Epic E55 — TGLA-364): which regime costs least, from the year's figures.
 *
 * - Unfurnished (revenus fonciers): micro-foncier (flat allowance, up to its threshold) or the real regime, where a
 *   deficit other than loan interest lowers the household's total income up to the cap (doubled for energy
 *   renovation that lifts the home to class A–D), the rest being carried forward on rental income.
 * - Furnished by a non-professional (LMNP): micro-BIC (allowance by kind of letting) or the real regime, where the
 *   building (never the land) and each piece of furniture are depreciated; equipment under the small-equipment
 *   threshold is expensed at once. Depreciation never creates a loss: what is left is carried forward without limit.
 *
 * Every rate and threshold comes from the registry. The income tax is the household's marginal effect (barème,
 * family quotient), without the décote: an estimate to choose a regime, not the final tax.
 */
import { calculateIRPerShare } from '../../../fiscal/taxRules';
import { round2, type CalcStep } from '../../engine/report';
import { resolveRegistryEntry } from '../../registry/loadRegistry';

export type LettingKind = 'unfurnished' | 'longTerm' | 'touristClassified' | 'touristUnclassified';

export interface FurnitureItem {
    label: string;
    /** Price paid, excluding VAT when the user can recover it */
    cost: number;
    /** Useful life in years; the registry's usual one when absent */
    years?: number;
    /** An invoice is kept: without one the expense cannot be justified */
    hasInvoice: boolean;
}

export interface RentalInput {
    kind: LettingKind;
    /** Rents received in the year */
    rents: number;
    /** Running costs other than loan interest: management, insurance, property tax, non-recoverable charges */
    charges: number;
    loanInterest: number;
    /** Repair and maintenance works */
    works: number;
    /** Unfurnished only: energy-renovation works paid in the year that lift the home from E–G to A–D */
    energyWorks?: number;
    /** Furnished, real regime: price of the property (notary fees included) */
    propertyPrice?: number;
    /** Share of that price that is land (not depreciable); the registry's usual share when absent */
    landShare?: number;
    furniture?: readonly FurnitureItem[];
    /** Household's other taxable income and number of shares, for the marginal income tax */
    otherIncome: number;
    shares: number;
    /** Deficits or depreciation carried forward from earlier years, usable on this letting's income */
    carriedForward?: number;
}

export interface RegimeOutcome {
    regime: 'micro' | 'real';
    /** False when the receipts exceed the micro threshold */
    available: boolean;
    taxableIncome: number;
    /** Part of a deficit set against the household's total income (unfurnished only) */
    globalDeficit: number;
    /** What is carried forward to later years (deficit or unused depreciation) */
    carriedForward: number;
    /** Depreciation of the year: building, furniture; and the small equipment expensed */
    depreciation?: { building: number; furniture: number; smallEquipment: number; used: number };
    incomeTax: number;
    socialContributions: number;
    total: number;
    steps: CalcStep[];
}

export interface RentalComparison {
    taxYear: string;
    kind: LettingKind;
    micro: RegimeOutcome;
    real: RegimeOutcome;
    best: 'micro' | 'real';
    /** What the best regime saves over the other (0 when only one is open) */
    saving: number;
    /** Receipts above the professional threshold: the letting may be LMP, with other rules */
    mayBeProfessional: boolean;
    /** Furniture bought without an invoice: kept out of the real regime */
    itemsWithoutInvoice: number;
    /** Usual useful life of furniture, used for a piece whose own period is not given */
    furnitureYears: number;
}

const marginalTax = (otherIncome: number, extra: number, shares: number, year: string): number => {
    const base = Math.max(0, otherIncome);
    const after = Math.max(0, base + extra);
    return calculateIRPerShare(after / shares, year, 'FR') * shares - calculateIRPerShare(base / shares, year, 'FR') * shares;
};

export function compareRentalRegimes(input: RentalInput, taxYear: string): RentalComparison {
    const resolved = resolveRegistryEntry('FR', taxYear);
    if (!resolved || resolved.entry.countryCode !== 'FR') throw new Error(`No French rules for ${taxYear}`);
    const year = resolved.entry.taxYear;
    const params = resolved.entry.params;
    const social = params.socialContributions;
    const shares = input.shares > 0 ? input.shares : 1;
    const rents = Math.max(0, input.rents);
    const furnished = input.kind !== 'unfurnished';
    // Unfurnished rents keep the reduced CSG; furnished receipts are investment income at the full rate
    const socialRate = (furnished ? social.csgCapitalGains.value : social.csgReducedCategories.value) + social.crds.value + social.solidarityLevy.value;
    const carried = Math.max(0, input.carriedForward ?? 0);

    const finish = (outcome: Omit<RegimeOutcome, 'incomeTax' | 'socialContributions' | 'total'>): RegimeOutcome => {
        const incomeTax = marginalTax(input.otherIncome, outcome.taxableIncome - outcome.globalDeficit, shares, year);
        const socialContributions = outcome.taxableIncome * socialRate;
        return {
            ...outcome,
            taxableIncome: round2(outcome.taxableIncome),
            globalDeficit: round2(outcome.globalDeficit),
            carriedForward: round2(outcome.carriedForward),
            incomeTax: round2(incomeTax),
            socialContributions: round2(socialContributions),
            total: round2(incomeTax + socialContributions),
            steps: [...outcome.steps, { key: 'frRentalTax', params: { incomeTax: round2(incomeTax), social: round2(socialContributions), socialRate } }],
        };
    };

    // ---- Micro ----
    const micro = (() => {
        const scheme = furnished
            ? input.kind === 'longTerm'
                ? { threshold: params.furnishedLetting.longTermThreshold.value, allowance: params.furnishedLetting.longTermAllowance.value }
                : input.kind === 'touristClassified'
                    ? { threshold: params.furnishedLetting.touristClassifiedThreshold.value, allowance: params.furnishedLetting.touristClassifiedAllowance.value }
                    : { threshold: params.furnishedLetting.touristUnclassifiedThreshold.value, allowance: params.furnishedLetting.touristUnclassifiedAllowance.value }
            : { threshold: params.rentalIncome.microThreshold.value, allowance: params.rentalIncome.microAllowance.value };
        const available = rents <= scheme.threshold;
        const taxable = rents * (1 - scheme.allowance);
        return finish({
            regime: 'micro', available, taxableIncome: taxable, globalDeficit: 0, carriedForward: carried,
            steps: [{ key: furnished ? 'frRentalMicroBic' : 'frRentalMicroFoncier', params: { rents: round2(rents), allowanceRate: scheme.allowance, threshold: scheme.threshold, taxable: round2(taxable) } }],
        });
    })();

    // ---- Real ----
    const real = furnished ? realFurnished(input, rents, carried, params.furnishedLetting, finish) : realUnfurnished(input, rents, carried, params.rentalIncome, finish);

    const both = micro.available;
    const best = !both || real.total <= micro.total ? 'real' : 'micro';
    return {
        taxYear,
        kind: input.kind,
        micro,
        real,
        best,
        saving: both ? round2(Math.abs(micro.total - real.total)) : 0,
        mayBeProfessional: furnished && rents > params.furnishedLetting.professionalThreshold.value,
        itemsWithoutInvoice: (input.furniture ?? []).filter(item => !item.hasInvoice).length,
        furnitureYears: params.furnishedLetting.furnitureUsefulLife.value,
    };
}

type FinishFn = (outcome: Omit<RegimeOutcome, 'incomeTax' | 'socialContributions' | 'total'>) => RegimeOutcome;
type FrRentalParams = { deficitCap: { value: number }; deficitEnergyCap: { value: number } };

function realUnfurnished(input: RentalInput, rents: number, carried: number, params: FrRentalParams, finish: FinishFn): RegimeOutcome {
    const interest = Math.max(0, input.loanInterest);
    const energy = Math.max(0, input.energyWorks ?? 0);
    const otherCosts = Math.max(0, input.charges) + Math.max(0, input.works) + energy;
    const result = rents - interest - otherCosts;
    const steps: CalcStep[] = [{ key: 'frRentalReal', params: { rents: round2(rents), charges: round2(otherCosts), interest: round2(interest), result: round2(result) } }];
    if (result >= 0) {
        const used = Math.min(carried, result);
        if (used > 0) steps.push({ key: 'frRentalCarriedUsed', params: { used: round2(used) } });
        return finish({ regime: 'real', available: true, taxableIncome: result - used, globalDeficit: 0, carriedForward: carried - used, steps });
    }
    // Interest is set against rents first; only the deficit from other costs reaches the total income, up to the cap
    const fromOtherCosts = Math.max(0, otherCosts - Math.max(0, rents - interest));
    const cap = params.deficitCap.value + Math.min(energy, params.deficitEnergyCap.value - params.deficitCap.value);
    const globalDeficit = Math.min(cap, fromOtherCosts);
    const carriedForward = carried + (-result - globalDeficit);
    steps.push({ key: 'frRentalDeficit', params: { deficit: round2(-result), global: round2(globalDeficit), cap, carried: round2(-result - globalDeficit) } });
    return finish({ regime: 'real', available: true, taxableIncome: 0, globalDeficit, carriedForward, steps });
}

type FrFurnishedParams = {
    smallEquipmentThreshold: { value: number };
    furnitureUsefulLife: { value: number };
    buildingUsefulLife: { value: number };
    landShare: { value: number };
};

function realFurnished(input: RentalInput, rents: number, carried: number, params: FrFurnishedParams, finish: FinishFn): RegimeOutcome {
    const items = (input.furniture ?? []).filter(item => item.hasInvoice && item.cost > 0);
    const small = items.filter(item => item.cost <= params.smallEquipmentThreshold.value);
    const depreciable = items.filter(item => item.cost > params.smallEquipmentThreshold.value);
    const smallEquipment = small.reduce((sum, item) => sum + item.cost, 0);
    const furniture = depreciable.reduce((sum, item) => sum + item.cost / Math.max(1, item.years ?? params.furnitureUsefulLife.value), 0);
    const landShare = input.landShare ?? params.landShare.value;
    const building = Math.max(0, input.propertyPrice ?? 0) * (1 - landShare) / params.buildingUsefulLife.value;

    const costs = Math.max(0, input.charges) + Math.max(0, input.loanInterest) + Math.max(0, input.works) + smallEquipment;
    const beforeDepreciation = rents - costs;
    const steps: CalcStep[] = [{ key: 'frLmnpReal', params: { rents: round2(rents), charges: round2(costs), smallEquipment: round2(smallEquipment), result: round2(beforeDepreciation) } }];
    if (beforeDepreciation < 0) {
        // A loss before depreciation is a BIC deficit, set only against furnished-letting income of the next years
        steps.push({ key: 'frLmnpDeficit', params: { deficit: round2(-beforeDepreciation) } });
        return finish({
            regime: 'real', available: true, taxableIncome: 0, globalDeficit: 0,
            carriedForward: carried - beforeDepreciation + building + furniture,
            depreciation: { building: round2(building), furniture: round2(furniture), smallEquipment: round2(smallEquipment), used: 0 },
            steps,
        });
    }
    const available = building + furniture + carried;
    const used = Math.min(available, beforeDepreciation);
    steps.push({ key: 'frLmnpDepreciation', params: { building: round2(building), furniture: round2(furniture), carried: round2(carried), used: round2(used), landShare } });
    return finish({
        regime: 'real', available: true, taxableIncome: beforeDepreciation - used, globalDeficit: 0, carriedForward: available - used,
        depreciation: { building: round2(building), furniture: round2(furniture), smallEquipment: round2(smallEquipment), used: round2(used) },
        steps,
    });
}

/**
 * Rents of the year in the boxes of the French return (Epic E58 — TGLA-381). Unfurnished lettings go together: box 4BE
 * under micro-foncier, or the result of the 2044 (4BA to 4BD). Furnished ones go by kind and by owner on the
 * 2042-C-PRO: receipts under micro-BIC, a profit or a loss under the actual regime. Pure; limits from the registry.
 */
import { isPartnerId, jointPartnerOf } from '../../household/household';
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { FrParams } from '../../registry/schema';
import { sumOf, type RentalYear } from '../../rental/rentalYear';
import { compareRentalRegimes, type LettingKind } from './rental';

export type RentalRegime = 'micro' | 'real';
export interface FrRentalRegimes {
    unfurnished: RentalRegime;
    furnished: RentalRegime;
}

export interface FrRentalAmounts {
    /** Boxes of the 2042 and 2042-C-PRO, by concept */
    amounts: Record<string, number>;
    /** Lines of the 2044, one sheet per property (actual regime) */
    sheets: Array<{ rentalId: string; name: string; lines: Record<string, number> }>;
    /** Whether the receipts leave the choice of the micro regime */
    microAvailable: { unfurnished: boolean; furnished: boolean };
    present: { unfurnished: boolean; furnished: boolean };
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const COSTS = ['management', 'insurance', 'repairs', 'energyWorks', 'propertyTax', 'condominium', 'otherCosts'] as const;
const isFurnished = (rental: RentalYear): boolean => rental.kind !== 'unfurnished';

const FURNISHED_CONCEPTS: Readonly<Record<string, string>> = {
    longTerm: 'furnished_long_term_receipts',
    touristClassified: 'furnished_tourist_classified_receipts',
    touristUnclassified: 'furnished_tourist_unclassified_receipts',
};

function thresholdOf(kind: string, params: FrParams['furnishedLetting']): number {
    if (kind === 'longTerm') return params.longTermThreshold.value;
    return kind === 'touristClassified' ? params.touristClassifiedThreshold.value : params.touristUnclassifiedThreshold.value;
}

/** `couple`: a return with two columns; a person alone has every letting in the first one. */
export function frRentalAmounts(rentals: readonly RentalYear[], taxYear: string, wanted: FrRentalRegimes, couple = true): FrRentalAmounts {
    const entry = resolveRegistryEntry('FR', taxYear)?.entry;
    if (!entry) throw new Error(`No French rules for ${taxYear}`);
    const params = entry.params;
    const bare = rentals.filter(rental => !isFurnished(rental));
    const furnished = rentals.filter(isFurnished);
    const amounts: Record<string, number> = {};
    const add = (concept: string, amount: number): void => {
        if (amount > 0) amounts[concept] = round2((amounts[concept] ?? 0) + amount);
    };

    const bareRents = bare.reduce((sum, rental) => sum + sumOf(rental.amounts, ['rents']), 0);
    const receiptsByKind = new Map<string, number>();
    for (const rental of furnished) receiptsByKind.set(rental.kind, (receiptsByKind.get(rental.kind) ?? 0) + sumOf(rental.amounts, ['rents']));
    const microAvailable = {
        unfurnished: bareRents <= params.rentalIncome.microThreshold.value,
        furnished: [...receiptsByKind].every(([kind, receipts]) => receipts <= thresholdOf(kind, params.furnishedLetting)),
    };

    const sheets: FrRentalAmounts['sheets'] = [];
    if (bare.length > 0 && wanted.unfurnished === 'micro' && microAvailable.unfurnished) add('micro_property_income', bareRents);
    else if (bare.length > 0) {
        const rules = params.rentalIncome;
        let interest = 0;
        let costs = 0;
        for (const { id, name, amounts: figures } of bare) {
            const loan = sumOf(figures, ['loanInterest', 'loanInsurance']);
            const other = sumOf(figures, COSTS) + rules.managementFlat.value;
            const rents = sumOf(figures, ['rents']);
            interest += loan;
            costs += other;
            const lines: Record<string, number> = {
                gross_rents: rents,
                management_costs: sumOf(figures, ['management']),
                other_management_costs: rules.managementFlat.value,
                insurance_premiums: sumOf(figures, ['insurance']),
                repair_costs: sumOf(figures, ['repairs', 'energyWorks', 'otherCosts']),
                property_taxes: sumOf(figures, ['propertyTax']),
                condominium_provisions: sumOf(figures, ['condominium']),
                total_costs: round2(other),
                loan_interest: loan,
                property_result: round2(rents - other - loan),
            };
            sheets.push({ rentalId: id, name, lines: Object.fromEntries(Object.entries(lines).filter(([, amount]) => amount !== 0)) });
        }
        const result = bareRents - interest - costs;
        if (result >= 0) add('property_income', result);
        else {
            // Interest is set against rents first: only what the other costs exceed reaches the total income, up to the cap
            const energy = bare.reduce((sum, rental) => sum + sumOf(rental.amounts, ['energyWorks']), 0);
            const cap = rules.deficitCap.value + Math.min(energy, rules.deficitEnergyCap.value - rules.deficitCap.value);
            const onTotal = Math.min(cap, Math.max(0, costs - Math.max(0, bareRents - interest)));
            add('property_deficit_on_total_income', onTotal);
            add('property_deficit_on_property_income', -result - onTotal);
        }
    }
    add('earlier_property_deficits', bare.reduce((sum, rental) => sum + sumOf(rental.amounts, ['earlierLosses']), 0));

    for (const rental of furnished) {
        const figures = rental.amounts;
        const values: Array<[string, number]> = [];
        if (wanted.furnished === 'micro' && microAvailable.furnished) values.push([FURNISHED_CONCEPTS[rental.kind], sumOf(figures, ['rents'])]);
        else {
            const charges = sumOf(figures, ['management', 'insurance', 'propertyTax', 'condominium', 'otherCosts']);
            const works = sumOf(figures, ['repairs', 'energyWorks']);
            const loan = sumOf(figures, ['loanInterest', 'loanInsurance']);
            const loss = charges + works + loan - sumOf(figures, ['rents']);
            if (loss > 0) values.push(['furnished_real_deficit', loss]);
            else {
                const { real } = compareRentalRegimes({
                    kind: rental.kind as LettingKind, rents: sumOf(figures, ['rents']), charges, works, loanInterest: loan,
                    propertyPrice: figures.propertyPrice, carriedForward: figures.earlierLosses, otherIncome: 0, shares: 1,
                }, taxYear);
                values.push(['furnished_real_profit', real.taxableIncome]);
            }
        }
        for (const [concept, amount] of values) {
            if (couple && jointPartnerOf(rental.holderId) !== null) {
                add(concept, amount / 2);
                add(`${concept}_spouse`, amount / 2);
            } else add(couple && rental.holderId !== undefined && isPartnerId(rental.holderId) ? `${concept}_spouse` : concept, amount);
        }
    }
    return { amounts, sheets, microAvailable, present: { unfurnished: bare.length > 0, furnished: furnished.length > 0 } };
}

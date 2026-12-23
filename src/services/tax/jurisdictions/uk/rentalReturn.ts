/**
 * Rents of the year in the boxes of the SA105 (Epic E58 — TGLA-381): one property business, with actual expenses or
 * the property allowance instead of every cost; a room let in the home has its own relief. Finance costs are not an
 * expense: they lower the tax at the basic rate. Pure; limits from the registry.
 */
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import { sumOf, type RentalYear } from '../../rental/rentalYear';

export type UkRentalMethod = 'actual' | 'allowance';

export interface UkRentalReturn {
    /** Taxable profit of the property business */
    profit: number;
    /** Finance costs that give the basic rate reduction */
    financeCosts: number;
    /** Boxes of the SA105, by concept */
    amounts: Record<string, number>;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function ukRentalReturn(rentals: readonly RentalYear[], taxYear: string, method: UkRentalMethod): UkRentalReturn {
    const entry = resolveRegistryEntry('UK', taxYear)?.entry;
    if (!entry) throw new Error(`No UK rules for ${taxYear}`);
    const { propertyAllowance, rentARoomRelief } = entry.params.property;
    const lets = rentals.filter(rental => rental.kind !== 'lodger');
    const rooms = rentals.filter(rental => rental.kind === 'lodger');
    const amounts: Record<string, number> = {};
    const add = (concept: string, amount: number): void => {
        if (amount > 0) amounts[concept] = round2((amounts[concept] ?? 0) + amount);
    };
    const total = (list: readonly RentalYear[], fields: Parameters<typeof sumOf>[1]): number => round2(list.reduce((sum, rental) => sum + sumOf(rental.amounts, fields), 0));

    const roomRents = total(rooms, ['rents']);
    const letRents = total(lets, ['rents']);
    // A room under the relief's limit is tax-free: nothing to declare
    const roomTaxed = Math.max(0, roomRents - rentARoomRelief.value);
    if (roomTaxed > 0) {
        add('property_income', roomRents);
        add('rent_a_room_exempt', rentARoomRelief.value);
    }
    if (lets.length > 0) add('properties_let', lets.length);
    add('property_income', letRents);

    let result = roomTaxed;
    let financeCosts = 0;
    if (method === 'allowance') {
        const allowance = Math.min(letRents, propertyAllowance.value);
        add('property_allowance_used', allowance);
        result += letRents - allowance;
    } else {
        add('property_rent_rates_insurance', total(lets, ['insurance', 'propertyTax', 'condominium']));
        add('property_repairs', total(lets, ['repairs', 'energyWorks']));
        add('property_professional_fees', total(lets, ['management']));
        add('property_other_expenses', total(lets, ['otherCosts']));
        result += letRents - total(lets, ['insurance', 'propertyTax', 'condominium', 'repairs', 'energyWorks', 'management', 'otherCosts']);
        financeCosts = total(lets, ['loanInterest']);
        add('residential_finance_costs', financeCosts);
    }
    const earlier = total(rentals, ['earlierLosses']);
    const used = Math.min(Math.max(0, result), earlier);
    add('property_adjusted_profit', result);
    add('property_losses_used', used);
    const profit = round2(Math.max(0, result) - used);
    add('property_taxable_profit', profit);
    add('property_loss', -result);
    add('property_loss_carried_forward', Math.max(0, -result) + earlier - used);
    return { profit, financeCosts, amounts };
}

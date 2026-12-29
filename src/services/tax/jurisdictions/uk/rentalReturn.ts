/**
 * Rents of the year in the boxes of the SA105 (Epic E58 — TGLA-381): one property business, with actual expenses or
 * the property allowance instead of every cost; a room let in the home has its own relief. Finance costs are not an
 * expense: they lower the tax at the basic rate. Pure; limits from the registry.
 */
import { resolveRegistryEntry } from '../../registry/loadRegistry';
import type { RentalField, RentalYear } from '../../rental/rentalYear';
import { sumOf } from '../../yearAmounts';
import { poundsDown, poundsUp } from './taxBands';

export type UkRentalMethod = 'actual' | 'allowance';

export interface UkRentalReturn {
    /** Taxable profit of the property business */
    profit: number;
    /** Finance costs that give the basic rate reduction */
    financeCosts: number;
    /** Boxes of the SA105, by concept */
    amounts: Record<string, number>;
}

export function ukRentalReturn(rentals: readonly RentalYear[], taxYear: string, method: UkRentalMethod): UkRentalReturn {
    const entry = resolveRegistryEntry('UK', taxYear)?.entry;
    if (!entry) throw new Error(`No UK rules for ${taxYear}`);
    const { propertyAllowance, rentARoomRelief } = entry.params.property;
    const lets = rentals.filter(rental => rental.kind !== 'lodger');
    const rooms = rentals.filter(rental => rental.kind === 'lodger');
    const amounts: Record<string, number> = {};
    const add = (concept: string, amount: number): void => {
        if (amount > 0) amounts[concept] = (amounts[concept] ?? 0) + amount;
    };
    // On the return, rents go down to the pound, costs and losses up
    const total = (list: readonly RentalYear[], fields: readonly RentalField[]): number => list.reduce((sum, rental) => sum + sumOf(rental.amounts, fields), 0);
    const costs = (...fields: RentalField[]): number => poundsUp(total(lets, fields));

    const roomRents = poundsDown(total(rooms, ['rents']));
    const letRents = poundsDown(total(lets, ['rents']));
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
        const expenses = {
            property_rent_rates_insurance: costs('insurance', 'propertyTax', 'condominium'),
            property_repairs: costs('repairs', 'energyWorks'),
            property_professional_fees: costs('management'),
            property_other_expenses: costs('otherCosts'),
        };
        for (const [concept, amount] of Object.entries(expenses)) add(concept, amount);
        result += letRents - Object.values(expenses).reduce((sum, amount) => sum + amount, 0);
        financeCosts = costs('loanInterest');
        add('residential_finance_costs', financeCosts);
    }
    const earlier = poundsUp(total(rentals, ['earlierLosses']));
    const used = Math.min(Math.max(0, result), earlier);
    add('property_adjusted_profit', result);
    add('property_losses_used', used);
    const profit = Math.max(0, result) - used;
    add('property_taxable_profit', profit);
    add('property_loss', -result);
    add('property_loss_carried_forward', Math.max(0, -result) + earlier - used);
    return { profit, financeCosts, amounts };
}

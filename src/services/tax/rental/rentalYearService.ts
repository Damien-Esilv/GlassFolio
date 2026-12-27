/**
 * Let properties year by year (Epic E58 — TGLA-381), kept encrypted in `glassfolio_rental_income`: one record per
 * property and tax year, whose figures come from a statement, the bank, the loan or the user.
 */
import { delay } from '../../db';
import { buildDemoRentals } from '../../mockData.rentals';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { cleanAmounts, yearStore } from '../yearStore';
import { RENTAL_FIELDS, RENTAL_KINDS, type RentalAmounts, type RentalYear } from './rentalYear';

export const RENTAL_YEARS_STORAGE_KEY = 'glassfolio_rental_income';

export type RentalYearInput = Omit<RentalYear, 'id' | 'updatedAt'> & { id?: string };
export type RentalYearError = 'invalid_name' | 'invalid_kind' | 'invalid_year' | 'invalid_amount';
export type RentalYearResult = { success: true; rental: RentalYear } | { success: false; error: RentalYearError };

const MAX_NAME = 80;
const store = yearStore<RentalYear>(RENTAL_YEARS_STORAGE_KEY, item => RENTAL_KINDS.includes(item.kind) && typeof item.amounts === 'object' && item.amounts !== null, buildDemoRentals);

export const rentalYearService = {
    ofYear: (jurisdiction: JurisdictionId, taxYear: string): RentalYear[] => store.ofYear(jurisdiction, taxYear),

    /** The last year recorded for a property of the portfolio, in any country. */
    latestOf: (instrumentId: string): RentalYear | undefined =>
        store.read().filter(rental => rental.instrumentId === instrumentId).sort((a, b) => b.taxYear.localeCompare(a.taxYear))[0],

    async list(jurisdiction: JurisdictionId, taxYear: string): Promise<RentalYear[]> {
        await delay(100);
        return store.ofYear(jurisdiction, taxYear);
    },

    async save(input: RentalYearInput): Promise<RentalYearResult> {
        await delay(150);
        const name = input.name.trim().slice(0, MAX_NAME);
        if (!name) return { success: false, error: 'invalid_name' };
        const module = getJurisdiction(input.jurisdiction);
        if (!module.rentalKinds.includes(input.kind)) return { success: false, error: 'invalid_kind' };
        if (!module.taxYear.window(input.taxYear)) return { success: false, error: 'invalid_year' };
        const amounts = cleanAmounts(input.amounts);
        if (!amounts || Object.keys(amounts).some(field => !(RENTAL_FIELDS as readonly string[]).includes(field))) return { success: false, error: 'invalid_amount' };
        const rental: RentalYear = { ...input, id: input.id ?? crypto.randomUUID(), name, amounts: amounts as RentalAmounts, updatedAt: new Date().toISOString() };
        store.put(rental);
        return { success: true, rental };
    },

    async remove(id: string): Promise<boolean> {
        await delay(100);
        return store.remove(id);
    },
};

/**
 * Let properties year by year (Epic E58 — TGLA-381), kept encrypted in `glassfolio_rental_income`: one record per
 * property and tax year, whose figures come from a statement, the bank, the loan or the user.
 */
import { demoData } from '../../demoData';
import { yearRecordService, type YearRecordInput } from '../yearRecordService';
import { RENTAL_FIELDS, RENTAL_KINDS, type RentalYear } from './rentalYear';

export const RENTAL_YEARS_STORAGE_KEY = 'glassfolio_rental_income';

export type RentalYearInput = YearRecordInput<RentalYear>;

const records = yearRecordService<RentalYear>({
    key: RENTAL_YEARS_STORAGE_KEY,
    kinds: RENTAL_KINDS,
    kindsOf: module => module.rentalKinds,
    fieldsOf: () => RENTAL_FIELDS,
    demo: () => demoData()?.buildDemoRentals(),
});

export const rentalYearService = {
    ...records,

    /** The last year recorded for a property of the portfolio, in any country. */
    latestOf: (instrumentId: string): RentalYear | undefined =>
        records.read().filter(rental => rental.instrumentId === instrumentId).sort((a, b) => b.taxYear.localeCompare(a.taxYear))[0],
};

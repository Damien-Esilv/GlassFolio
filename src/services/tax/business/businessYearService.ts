/**
 * Businesses year by year (Epic E63 — TGLA-413), kept encrypted in `glassfolio_business_income`: one record per
 * business and tax year.
 */
import { buildDemoBusinesses } from '../../mockData.business';
import { yearRecordService, type YearRecordInput } from '../yearRecordService';
import { BUSINESS_KINDS, type BusinessYear } from './businessYear';

export const BUSINESS_YEARS_STORAGE_KEY = 'glassfolio_business_income';

export type BusinessYearInput = YearRecordInput<BusinessYear>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const businessYearService = yearRecordService<BusinessYear, 'invalid_flag' | 'invalid_date'>({
    key: BUSINESS_YEARS_STORAGE_KEY,
    kinds: BUSINESS_KINDS,
    demo: buildDemoBusinesses,
    kindsOf: ({ business }) => business.kinds,
    fieldsOf: ({ business }, kind) => business.fields(kind),
    check: ({ kind, flags = [], startDate, endDate }, { business }, { start, end }) => {
        if (flags.some(flag => !business.flags(kind).includes(flag))) return 'invalid_flag';
        const days = [startDate, endDate].filter(day => day !== undefined);
        if (days.some(day => !DAY.test(day) || Number.isNaN(Date.parse(day)) || day < start || day > end)) return 'invalid_date';
        return startDate && endDate && endDate < startDate ? 'invalid_date' : null;
    },
});

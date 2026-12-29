/** What a French business needs for the 2042-C-PRO (Epic E63 — TGLA-414): receipts alone for a micro-business, accounts otherwise. */
import type { BusinessField, BusinessFlag, BusinessKind, BusinessSpec } from '../../business/businessYear';
import { frBusinessProfit } from './businessReturn';
import { ACCOUNT_COSTS } from './businessCosts';

const FIELDS: Partial<Record<BusinessKind, readonly BusinessField[]>> = {
    micro: ['sales', 'services', 'liberal'],
    // Sales and services have a limit and an allowance each: needed to compare with the micro regime
    commercial: ['sales', 'services', 'otherIncome', ...ACCOUNT_COSTS, 'earlierLosses'],
    microFarm: ['receipts', 'receiptsLastYear', 'receiptsTwoYearsAgo', 'timber'],
};
const FLAGS: Partial<Record<BusinessKind, readonly BusinessFlag[]>> = {
    micro: ['flatTax', 'occasional', 'noContributions'],
    commercial: ['occasional', 'noContributions'],
    liberal: ['occasional', 'noContributions'],
};

export const frBusiness: BusinessSpec = {
    kinds: ['micro', 'commercial', 'liberal', 'microFarm', 'farm'],
    fields: kind => FIELDS[kind] ?? ['turnover', 'otherIncome', ...ACCOUNT_COSTS, 'earlierLosses'],
    flags: kind => FLAGS[kind] ?? [],
    profit: frBusinessProfit,
};

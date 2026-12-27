/** What a British business needs for its page of the return (Epic E63 — TGLA-413): SA103 for a trade, SA104 for a partner. */
import type { BusinessField, BusinessSpec } from '../../business/businessYear';
import { ukBusinessProfit } from './businessReturn';

const TRADE: readonly BusinessField[] = [
    'turnover', 'otherIncome', 'goods', 'subcontractors', 'staff', 'vehicle', 'premises', 'repairs', 'office', 'advertising', 'fees', 'interest', 'bankCharges',
    'badDebts', 'otherCosts', 'equipment', 'zeroEmissionCars', 'mainPool', 'specialPool', 'equipmentSold', 'ownUse', 'earlierLosses', 'taxWithheld',
];
const PARTNER: readonly BusinessField[] = ['share', 'shareLoss', 'partnershipInterest', 'earlierLosses', 'taxWithheld', 'otherTaxWithheld'];

export const ukBusiness: BusinessSpec = {
    kinds: ['trade', 'partnership'],
    fields: kind => (kind === 'partnership' ? PARTNER : TRADE),
    flags: kind => (kind === 'partnership' ? ['voluntaryClass2', 'class4Exempt'] : ['accruals', 'voluntaryClass2', 'class4Exempt']),
    profit: ukBusinessProfit,
};

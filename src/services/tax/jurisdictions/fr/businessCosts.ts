import type { BusinessField } from '../../business/businessYear';

/** Costs of a business with accounts */
export const ACCOUNT_COSTS = [
    'goods', 'subcontractors', 'staff', 'vehicle', 'premises', 'repairs', 'office', 'advertising', 'fees', 'interest', 'bankCharges', 'contributions', 'taxes', 'otherCosts', 'depreciation',
] as const satisfies readonly BusinessField[];

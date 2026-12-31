/**
 * AI / MCP tools for let properties, SCPI parts and the loan that paid for them (Epic E57): read what they bring in,
 * change a lease, answer about a rent that did not come, link a loan to an asset. Writes require confirmation.
 */
import type { PropertyLetting, PropertyTenancy, PropertyUse, ScpiFacts } from '../../../types';
import { db } from '../../db';
import { instrumentService } from '../../instrumentService';
import { liabilityService } from '../../liabilities/liabilityService';
import { buildRealEstateDetails, isLet, PROPERTY_LETTINGS, PROPERTY_USES, realEstateDetailsOf } from '../../portfolio/realEstate';
import { rentService, type RentedAsset } from '../../portfolio/rentService';
import { RENT_DECISIONS, type RentDecision, type RentMonth } from '../../portfolio/rentTracking';
import type { AIToolDefinition } from '../types';
import { declarationPreview } from './declarationPreview';
import { TAX_TEXTS } from './fiscalTools';

type ToolResult = { success: boolean; message: string };

interface PropertyIncomeView extends Omit<RentedAsset, 'months' | 'income' | 'balance'> {
  monthlyIncome: number | null;
  incomeOrigin: 'bank' | 'estimate' | null;
  loanPayment: number;
  monthlyCosts: number;
  /** What the user adds each month; negative: what is left to them */
  monthlyEffort: number;
  selfFinancingPercent: number | null;
  months: Array<Omit<RentMonth, 'operationIds'>>;
}

const viewOf = ({ months, income, balance, ...asset }: RentedAsset): PropertyIncomeView => ({
  ...asset,
  monthlyIncome: income?.monthly ?? null,
  incomeOrigin: income?.origin ?? null,
  loanPayment: balance.loanPayment,
  monthlyCosts: balance.costs,
  monthlyEffort: balance.effort,
  selfFinancingPercent: balance.selfFinancing,
  months: months.map(({ operationIds: _ids, ...month }) => month),
});

export const getPropertyIncomeTool: AIToolDefinition<{ instrumentId?: string }, { properties: PropertyIncomeView[] }> = {
  name: 'get_property_income',
  texts: TAX_TEXTS,
  description:
    'List the let properties and SCPI parts held with what they bring in: average monthly income and whether it was seen on the bank account ("bank") or is only expected from the lease or the distribution rate ("estimate"), each month of rent (received, partial, expected, missing, late, tenant_left, ignored), the monthly payment of the linked loans, the recurring costs of the last recorded year, the monthly effort (negative = money left) and the share of the loan the rent pays. '
    + 'paidOut is false when the income does not reach the user (life insurance, bare ownership). Amounts are the user\'s share, in the asset currency. Read-only.',
  parameters: {
    type: 'object',
    properties: { instrumentId: { type: 'string', description: 'Only this property (id from list_manual_assets)' } },
  },
  execute: async ({ instrumentId }) => ({
    properties: (await rentService.list()).filter(asset => !instrumentId || asset.instrumentId === instrumentId).map(viewOf),
  }),
};

interface PropertyRentalParams extends PropertyTenancy {
  instrumentId: string;
  use?: PropertyUse;
  letting?: PropertyLetting;
  scpi?: ScpiFacts;
  missedMonth?: string;
  answer?: RentDecision['decision'] | 'none';
}

const NUMBERS = ['monthlyRent', 'monthlyCharges', 'dueDay', 'nightlyRate', 'occupancyPercent'] as const;
const WORDS = ['leaseStart', 'leaseEnd', 'bankLabel'] as const;

function tenancyFrom(params: PropertyRentalParams): PropertyTenancy {
  const tenancy: PropertyTenancy = {};
  for (const field of NUMBERS) if (params[field] !== undefined) tenancy[field] = Number(params[field]);
  for (const field of WORDS) if (params[field] !== undefined) tenancy[field] = String(params[field]);
  return tenancy;
}

export const setPropertyRentalTool: AIToolDefinition<PropertyRentalParams, ToolResult> = {
  name: 'set_property_rental',
  texts: TAX_TEXTS,
  description:
    'Say how a property held is used and let: its use, unfurnished, furnished or by the night, the rent, the charges, the day it is due, the lease, the words of the bank statement that name the tenant or the agent. For SCPI parts, give scpi. Only what is given changes. '
    + 'Also records the answer about a rent that did not come (missedMonth with answer). Set use to vacant only when the user says nobody rents the property any more. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the property or SCPI (from list_manual_assets)' },
      use: { type: 'string', enum: [...PROPERTY_USES], description: 'What the property is used for' },
      letting: { type: 'string', enum: [...PROPERTY_LETTINGS], description: 'How it is let' },
      monthlyRent: { type: 'number', description: 'Rent of a month for the whole property, without the charges' },
      monthlyCharges: { type: 'number', description: 'Charges the tenant pays with the rent' },
      dueDay: { type: 'number', description: 'Day of the month the rent is due, 1 to 31' },
      leaseStart: { type: 'string', description: 'First day of the lease, YYYY-MM-DD' },
      leaseEnd: { type: 'string', description: 'Last day of the lease, YYYY-MM-DD' },
      bankLabel: { type: 'string', description: 'Words of the bank statement that name the tenant or the agent' },
      nightlyRate: { type: 'number', description: 'By the night: average price of a night' },
      occupancyPercent: { type: 'number', description: 'By the night: share of the nights booked, 0 to 100' },
      scpi: {
        type: 'object',
        description: 'SCPI parts only: {managementCompany?, subscriptionPrice?, withdrawalPrice?, distributionRatePercent?, foreignSharePercent?, entitlementMonths?, holding?: direct|life_insurance|bare_ownership}; prices for one part',
        additionalProperties: true,
      },
      missedMonth: { type: 'string', description: 'Month whose rent did not come, YYYY-MM (with answer)' },
      answer: { type: 'string', enum: [...RENT_DECISIONS, 'none'], description: 'What the user says about missedMonth: late, tenant_left, ignored, or none to take the answer back' },
    },
    required: ['instrumentId'],
  },
  preview: declarationPreview,
  execute: async params => {
    const instrument = db.getInstruments().find(({ id }) => id === params.instrumentId);
    const current = realEstateDetailsOf(instrument);
    if (!instrument || !current) return { success: false, message: 'No property has this id: give one from list_manual_assets.' };

    const tenancy = tenancyFrom(params);
    const hasLease = Object.keys(tenancy).length > 0;
    const changes = hasLease || params.use !== undefined || params.letting !== undefined || params.scpi !== undefined;
    const answers = params.missedMonth !== undefined || params.answer !== undefined;
    if (!changes && !answers) return { success: false, message: 'Nothing to change: give a use, a lease, SCPI facts, or a missed month with its answer.' };
    if (answers && !(params.missedMonth && params.answer)) return { success: false, message: 'Give both missedMonth and answer.' };

    if (changes) {
      const isScpi = current.nature === 'scpi';
      if (isScpi && (hasLease || params.use !== undefined || params.letting !== undefined)) return { success: false, message: 'SCPI parts have no lease: give scpi.' };
      if (!isScpi && params.scpi !== undefined) return { success: false, message: 'Only SCPI parts take scpi.' };
      if ((hasLease || params.letting !== undefined) && !isLet({ use: params.use ?? current.use })) return { success: false, message: 'This property is not let: give use long_let or short_let too.' };
      const built = buildRealEstateDetails({
        ...current,
        ...(params.use !== undefined ? { use: params.use } : {}),
        ...(params.letting !== undefined ? { letting: params.letting } : {}),
        ...(hasLease ? { tenancy: { ...current.tenancy, ...tenancy } } : {}),
        ...(params.scpi !== undefined ? { scpi: { ...current.scpi, ...params.scpi } } : {}),
      });
      if (built.ok === false) return { success: false, message: `Not saved: ${built.error}.` };
      await instrumentService.updateInstrument(instrument.id, { details: built.details });
    }
    if (params.missedMonth && params.answer && !(await rentService.decide(instrument.id, params.missedMonth, params.answer === 'none' ? null : params.answer))) {
      return { success: false, message: `${changes ? 'The lease is saved, but the' : 'The'} answer was refused: give a month as YYYY-MM for a property that is let.` };
    }
    return { success: true, message: `${instrument.name} updated.` };
  },
};

export const linkLiabilityToAssetTool: AIToolDefinition<{ liabilityId: string; instrumentId?: string }, ToolResult> = {
  name: 'link_liability_to_asset',
  texts: TAX_TEXTS,
  description:
    'Say which asset a loan paid for (a property, SCPI parts, a car), or take the link back when instrumentId is absent. The rents page then compares the rent with the loan payment, and the tax pages count its interest for that property. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      liabilityId: { type: 'string', description: 'Loan id (from list_liabilities)' },
      instrumentId: { type: 'string', description: 'Asset id (from list_manual_assets); leave out to unlink' },
    },
    required: ['liabilityId'],
  },
  preview: declarationPreview,
  execute: async ({ liabilityId, instrumentId }) => {
    if (instrumentId && !db.getInstruments().some(({ id }) => id === instrumentId)) return { success: false, message: 'No asset has this id: give one from list_manual_assets.' };
    const result = await liabilityService.linkToAsset(liabilityId, instrumentId || null);
    if (result.success === false) return { success: false, message: result.error === 'not_found' ? 'No loan has this id.' : `Not linked: ${result.error}.` };
    return { success: true, message: instrumentId ? `${result.value.name} is linked to the asset.` : `${result.value.name} is no longer linked to an asset.` };
  },
};

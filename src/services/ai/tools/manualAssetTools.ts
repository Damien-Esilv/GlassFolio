/**
 * AI / MCP tools for assets held outside the market (Epic E34, TGLA-285): add one (a coin, a flat, a watch, a car,
 * shares of a start-up…), list them with their value and reminders, set how often they ask for a fresh value,
 * and keep the current value. Dated values themselves go through list_valuation_history / record_valuation.
 */
import i18n from 'i18next';
import { AIToolDefinition } from '../types';
import type { AssetDetails, Instrument, PropertyEstimate, ValuationMode, WatchPrice } from '../../../types';
import { PropertyEstimateFailure, refreshPropertyEstimate } from '../../portfolio/propertyEstimate';
import { WatchPriceFailure, refreshWatchPrice } from '../../portfolio/watchPrice';
import { db } from '../../db';
import { METAL_PRODUCTS, metalProductById } from '../../../constants/metalCatalog';
import { instrumentService } from '../../instrumentService';
import { portfolioService } from '../../portfolioService';
import { MANUAL_ASSET_TYPES, type ManualAssetType } from '../../../constants/instrumentTypes';
import { createManualAsset, ensureHoldingAccount } from '../../portfolio/manualAssetService';
import { getValuationPoints, latestValuation, localDay } from '../../portfolio/valuationHistory';
import {
  hasAcquisitionProof, preciousGoodsCategoryOf, simulatePreciousPosition, simulatePreciousSale,
  type PreciousGoodsCategory, type PreciousSaleSimulation,
} from '../../fiscal/preciousGoodsTax';
import { VALUATION_MODES, valuationModeOf } from '../../portfolio/valuationMode';
import {
  MAX_INTERVAL_MONTHS,
  MIN_INTERVAL_MONTHS,
  firstPurchaseDays,
  isValidInterval,
  keepCurrentValue,
  reminderStatus,
  remindersApply,
  setRevaluationReminder,
  type ReminderStatus,
} from '../../portfolio/revaluationReminders';

const STONES_HELP =
  'stones?: [{type: diamond|ruby|sapphire|emerald|pearl|other, name? (for other), count, caratWeight?, color?, clarity?, lab?, certificateNumber?, value? (all these stones, in the asset currency), valuedAt?}]';

/** What the "details" of an asset hold, for the tools that create or edit one. */
export const DETAILS_HELP =
  'Details by type (the "kind" must match the type): '
  + `precious_metal {kind:"precious_metal", metal: gold|silver|platinum|palladium, form: coin|bar|jewellery, productId? (catalog: ${METAL_PRODUCTS.map(product => product.id).join(', ')}; it fills metal, form, fineness and weights), fineness (thousandths: 900 for a Napoléon, 750 for 18 carats), fineWeightGrams, grossWeightGrams?, premiumPercent?, hasInvoice?, makingValue? (jewellery), ${STONES_HELP}}; `
  + 'real_estate {kind:"real_estate", nature: apartment|house|land|parking|scpi, use? (not for land or SCPI unless let): main_residence|secondary|long_let|short_let|vacant (vacant only when the user says so), letting? (let property only): unfurnished|furnished|tourist, tenancy? (let property only): {monthlyRent?, monthlyCharges?, dueDay? (1-31), leaseStart?, leaseEnd?, bankLabel? (words of the bank statement that name the tenant), nightlyRate?, occupancyPercent?}, scpi? (SCPI parts only): {managementCompany?, subscriptionPrice?, withdrawalPrice?, distributionRatePercent?, foreignSharePercent?, entitlementMonths?, holding?: direct|life_insurance|bare_ownership}, commune?, postalCode? (French or British), inseeCode?, surfaceM2?, notaryFees?, worksCost?}; '
  + `collectible {kind:"collectible", category: watch|jewellery|gemstone|art|wine|collection|other (gemstone for a loose stone), brand?, model?, year?, hasCertificate?, ${STONES_HELP}}; `
  + 'vehicle {kind:"vehicle", make?, model?, year?, mileageKm?, depreciation?: {firstYearPercent, yearlyPercent}}; '
  + 'private_equity {kind:"private_equity", vehicle: startup|fcpr|fcpi|fip|crowdfunding_equity|crowdfunding_real_estate|crowdfunding_loan|other, company?, platform?, valuationBasis?: last_round|nav|estimate, annualRatePercent?, maturityDate?}.';

/** Fills a catalog coin or bar from its productId: metal, form, fineness and weights the caller left out. */
export function withCatalogProduct(details: AssetDetails | undefined): AssetDetails | undefined {
  if (details?.kind !== 'precious_metal' || !details.productId) return details;
  const product = metalProductById(details.productId);
  if (!product) return details;
  return {
    ...details,
    metal: details.metal ?? product.metal,
    form: details.form ?? product.form,
    fineness: details.fineness ?? product.fineness,
    fineWeightGrams: details.fineWeightGrams ?? product.fineWeightGrams,
    grossWeightGrams: details.grossWeightGrams ?? product.grossWeightGrams,
  };
}

interface CreateManualAssetParams {
  type: ManualAssetType;
  name: string;
  purchaseDate: string;
  quantity?: number;
  unitPrice: number;
  fees?: number;
  currency?: string;
  accountId?: string;
  valuationMode?: ValuationMode;
  details?: AssetDetails;
  currentValue?: number;
  currentValueDate?: string;
  note?: string;
}

export const createManualAssetTool: AIToolDefinition<
  CreateManualAssetParams,
  { success: true; instrumentId: string; symbol: string; transactionId: string; batchId: string; addedToExisting: boolean; message: string }
  | { success: false; error: string; message: string }
> = {
  name: 'create_manual_asset',
  description:
    'Add an asset held outside the market: physical gold or silver, a property or SCPI parts, a watch, a painting, wine, a car, shares of a start-up, a crowdfunding investment… '
    + 'It creates the asset with its class and details and records its purchase as one undoable entry. Quantity is the number of coins, bars or parts; for a property it is the share held (0.5 for half, at most 1). '
    + 'A metal with its weight follows the metal price; a vehicle loses value along its depreciation curve; the others are valued by the values entered (currentValue now, then record_valuation). '
    + 'Without accountId the asset goes to the "physical assets" account, created when missing. ' + DETAILS_HELP
    + ' Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: [...MANUAL_ASSET_TYPES], description: 'Class of the asset' },
      name: { type: 'string', description: 'Name shown in the portfolio (at most 120 characters)' },
      purchaseDate: { type: 'string', description: 'Day of purchase (YYYY-MM-DD), not in the future' },
      quantity: { type: 'number', description: 'Units bought, or the share of a property held; 1 when absent' },
      unitPrice: { type: 'number', description: 'Price paid for one unit (the whole property for real estate)' },
      fees: { type: 'number', description: 'Fees paid on the purchase' },
      currency: { type: 'string', description: 'ISO 4217 code; the account currency when absent' },
      accountId: { type: 'string', description: 'Account holding the asset (see list_institutions); the physical assets account when absent' },
      valuationMode: { type: 'string', enum: [...VALUATION_MODES], description: 'How the asset is valued; the class default when absent' },
      details: { type: 'object', description: DETAILS_HELP, additionalProperties: true },
      currentValue: { type: 'number', description: 'Value of one unit today (or at currentValueDate), when it differs from the price paid' },
      currentValueDate: { type: 'string', description: 'Day of currentValue (YYYY-MM-DD)' },
      note: { type: 'string', description: 'Note kept on the purchase' },
    },
    required: ['type', 'name', 'purchaseDate', 'unitPrice'],
  },
  execute: async (params, context) => {
    let accountId = params.accountId;
    if (!accountId) {
      const lng = context?.language ?? i18n.language;
      const account = db.getAccounts()[0];
      accountId = await ensureHoldingAccount({
        institute: i18n.t('portfolio:positions.addAsset.defaultInstitute', { lng }),
        account: i18n.t('portfolio:positions.addAsset.defaultAccount', { lng }),
      }, params.currency || account?.defaultCurrency || context?.currency || 'EUR');
    }
    const result = await createManualAsset({
      type: params.type,
      name: params.name,
      accountId,
      purchaseDate: params.purchaseDate,
      quantity: params.quantity === undefined ? 1 : Number(params.quantity),
      unitPrice: Number(params.unitPrice),
      ...(params.fees !== undefined ? { fees: Number(params.fees) } : {}),
      ...(params.currency ? { currency: params.currency } : {}),
      ...(params.valuationMode ? { valuationMode: params.valuationMode } : {}),
      ...(params.details ? { details: withCatalogProduct(params.details) } : {}),
      ...(params.currentValue !== undefined ? { currentValue: Number(params.currentValue) } : {}),
      ...(params.currentValueDate ? { currentValueDate: params.currentValueDate } : {}),
      ...(params.note ? { note: params.note } : {}),
    });
    if (result.success === false) {
      return { success: false, error: result.error, message: `Not added: ${result.error}.` };
    }
    const symbol = result.instrument.marketIdentifier.symbol;
    return {
      success: true,
      instrumentId: result.instrument.id,
      symbol,
      transactionId: result.transactionId,
      batchId: result.batchId,
      addedToExisting: result.reused,
      message: result.reused
        ? `Added to the ${result.instrument.name} already held (${symbol}).`
        : `${result.instrument.name} added (${symbol}).`,
    };
  },
};

interface ManualAssetView {
  instrumentId: string;
  name: string;
  symbol: string;
  type: string;
  valuationMode: ValuationMode;
  currency: string;
  quantity: number;
  /** Value of the holding, in the asset's currency */
  value: number;
  costBasis: number;
  /** Day the value dates from (its last dated value), when it is not a live price */
  valuedAt?: string;
  latestValue?: { date: string; value: number; origin: string };
  details?: AssetDetails;
  reminder: ReminderStatus;
}

/** True for an asset held outside the market: its class, or a value not taken from a market price. */
const isManualAsset = (instrument: Instrument): boolean =>
  (MANUAL_ASSET_TYPES as readonly string[]).includes(instrument.type) || valuationModeOf(instrument) !== 'market';

export const listManualAssetsTool: AIToolDefinition<{ type?: string; includeSold?: boolean }, { assets: ManualAssetView[] }> = {
  name: 'list_manual_assets',
  description:
    'List the assets held outside the market (precious metals, real estate, collectibles, vehicles, private equity, anything valued by hand) with their quantity, value, cost, the day their value dates from, their details and their revaluation reminder (interval in months, off, last value day, next reminder day). Sold assets are left out unless includeSold is true.',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: [...MANUAL_ASSET_TYPES], description: 'Only this class' },
      includeSold: { type: 'boolean', description: 'Also list the assets no longer held' },
    },
  },
  execute: async ({ type, includeSold }) => {
    const instruments = (await instrumentService.getInstruments()).filter(isManualAsset).filter(item => !type || item.type === type);
    const positions = await portfolioService.getPositions();
    const firstBuy = firstPurchaseDays();
    const assets: ManualAssetView[] = [];
    for (const instrument of instruments) {
      const held = positions.filter(position => position.instrumentId === instrument.id);
      const quantity = held.reduce((sum, position) => sum + position.quantity, 0);
      if (quantity <= 0 && !includeSold) continue;
      const latest = latestValuation(getValuationPoints(instrument.id));
      const valuedAt = held.map(position => position.valuedAt).filter((day): day is string => Boolean(day)).sort().at(-1);
      assets.push({
        instrumentId: instrument.id,
        name: instrument.name,
        symbol: instrument.marketIdentifier.symbol,
        type: instrument.type,
        valuationMode: valuationModeOf(instrument),
        currency: held[0]?.currency || instrument.denominationCurrency || 'EUR',
        quantity,
        value: held.reduce((sum, position) => sum + (position.marketValue || 0), 0),
        costBasis: held.reduce((sum, position) => sum + position.quantity * position.avgCost, 0),
        ...(valuedAt ? { valuedAt } : {}),
        ...(latest ? { latestValue: { date: latest.date, value: latest.value, origin: latest.origin } } : {}),
        ...(instrument.details ? { details: instrument.details } : {}),
        reminder: reminderStatus(instrument, firstBuy.get(instrument.id)),
      });
    }
    return { assets };
  },
};

export const setRevaluationReminderTool: AIToolDefinition<
  { instrumentId: string; intervalMonths?: number; off?: boolean },
  { success: boolean; message: string }
> = {
  name: 'set_revaluation_reminder',
  description:
    `Set how often an asset valued by hand or estimated asks for a fresh value: every intervalMonths months (${MIN_INTERVAL_MONTHS} to ${MAX_INTERVAL_MONTHS}; 6 by default for private equity, 12 for the rest), or off:true to stop its reminders (off:false switches them back on). Assets priced by the market or by a metal price have no reminders. Requires explicit human confirmation before execution.`,
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the asset (from list_manual_assets)' },
      intervalMonths: { type: 'number', description: `Months between two reminders, ${MIN_INTERVAL_MONTHS} to ${MAX_INTERVAL_MONTHS}` },
      off: { type: 'boolean', description: 'true to stop the reminders of this asset, false to switch them back on' },
    },
    required: ['instrumentId'],
  },
  execute: async ({ instrumentId, intervalMonths, off }) => {
    const instrument = await instrumentService.getInstrumentById(instrumentId);
    if (!instrument) return { success: false, message: 'Asset not found: give an id from list_manual_assets.' };
    if (!remindersApply(instrument)) return { success: false, message: 'This asset follows a market or metal price: it has no reminders.' };
    if (intervalMonths === undefined && off === undefined) return { success: false, message: 'Give intervalMonths or off.' };
    if (intervalMonths !== undefined && !isValidInterval(Number(intervalMonths))) {
      return { success: false, message: `The interval must be a whole number of months from ${MIN_INTERVAL_MONTHS} to ${MAX_INTERVAL_MONTHS}.` };
    }
    const result = await setRevaluationReminder(instrumentId, {
      ...(intervalMonths !== undefined ? { intervalMonths: Number(intervalMonths) } : {}),
      ...(off !== undefined ? { off } : {}),
    });
    if (result.success === false) return { success: false, message: `Not saved: ${result.error}.` };
    const status = reminderStatus((await instrumentService.getInstrumentById(instrumentId)) ?? instrument, firstPurchaseDays().get(instrumentId));
    return {
      success: true,
      message: status.off
        ? `Reminders of ${instrument.name} are off.`
        : `${instrument.name} asks for a new value every ${status.intervalMonths} months${status.nextDueDay ? `, next on ${status.nextDueDay}` : ''}.`,
    };
  },
};

export const confirmAssetValueTool: AIToolDefinition<{ instrumentId: string }, { success: boolean; message: string }> = {
  name: 'confirm_asset_value',
  description:
    'Keep the current value of an asset valued by hand: it is confirmed as of today, so its value no longer shows as old and its next reminder comes one interval later. An asset never valued since its purchase keeps its purchase price. Requires explicit human confirmation before execution.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the asset (from list_manual_assets)' },
    },
    required: ['instrumentId'],
  },
  execute: async ({ instrumentId }) => {
    const result = await keepCurrentValue(instrumentId);
    if (result.success === false) {
      return { success: false, message: result.error === 'instrument_not_found' ? 'Asset not found.' : 'This asset has no value to keep: record one with record_valuation.' };
    }
    return { success: true, message: 'Value confirmed as of today.' };
  },
};

export const estimatePropertyValueTool: AIToolDefinition<
  { instrumentId: string },
  { success: true; currency: 'EUR'; estimate: PropertyEstimate; note: string } | { success: false; error: string; message: string }
> = {
  name: 'estimate_property_value',
  description:
    'Estimate a flat or a house held (real_estate asset, main residence, rental or secondary home) from French public data: the local median price per m² of the sales of the last five years (DVF, data.gouv.fr; arrondissement, commune, or department when too few sold) times its area, and the price paid moved along the Notaires-Insee index of older dwellings since the purchase quarter. Values are in euros for the whole property (the position counts the share held). Nothing is recorded: to keep one, use record_valuation. Only the postal code and the commune code leave the device.',
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the property (from list_manual_assets)' },
    },
    required: ['instrumentId'],
  },
  execute: async ({ instrumentId }) => {
    try {
      const estimate = await refreshPropertyEstimate(instrumentId);
      return { success: true, currency: 'EUR', estimate, note: 'An estimate from public data, not an appraisal.' };
    } catch (err: unknown) {
      const code = err instanceof PropertyEstimateFailure ? err.code : 'network';
      return { success: false, error: code, message: `No estimate: ${code}.` };
    }
  },
};

type PreciousSaleParams = {
  instrumentId?: string;
  category?: PreciousGoodsCategory;
  salePrice?: number;
  acquisitionPrice?: number;
  acquisitionDate?: string;
  hasProof?: boolean;
  saleDate?: string;
};

export const simulatePreciousSaleTool: AIToolDefinition<
  PreciousSaleParams,
  { success: true; simulation: PreciousSaleSimulation } | { success: false; error: string }
> = {
  name: 'simulate_precious_sale',
  description:
    'French tax on selling precious metals (coins, bars) or precious objects (jewellery, loose stones, watches, art, collection items, antiques) or other movables (wine): the flat tax on the sale price (metals 11 % + 0.5 % CRDS on any sale; objects 6 % + 0.5 % above 5 000 € per object, exempt at or below) against the capital gains regime (income tax 19 % + social levies on the gain, 5 % abatement per full year held beyond the 2nd, nothing after 22 years), which metals and objects may choose only with an invoice or certificate. Returns both, the cheaper one (best), the tax, what the seller keeps and the form (2091 or 2092, within the month). Give instrumentId (from list_manual_assets) to sell a whole position held at its current value, or category and salePrice for a hypothetical sale. Read-only.',
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Asset held (from list_manual_assets): its value, cost, purchase day and invoice are used' },
      category: { type: 'string', enum: ['metal', 'object', 'movable'], description: 'Without instrumentId: metal = gold/silver/platinum coins or bars; object = jewellery, stones, watches, art, collection, antiques; movable = wine and other goods' },
      salePrice: { type: 'number', description: 'Sale price in EUR (without instrumentId, or to override the current value)' },
      acquisitionPrice: { type: 'number', description: 'Price paid in EUR, fees included' },
      acquisitionDate: { type: 'string', description: 'Purchase day, YYYY-MM-DD' },
      hasProof: { type: 'boolean', description: 'An invoice or certificate proves the purchase date and price' },
      saleDate: { type: 'string', description: 'Sale day, YYYY-MM-DD; today by default. Its year picks the rates' },
    },
  },
  execute: async params => {
    const saleDate = params.saleDate ?? localDay();
    if (params.instrumentId) {
      const instrument = await instrumentService.getInstrumentById(params.instrumentId);
      if (!instrument) return { success: false, error: 'instrument_not_found' };
      const category = preciousGoodsCategoryOf(instrument.details);
      if (!category) return { success: false, error: 'not_a_precious_good' };
      const held = (await portfolioService.getPositions()).filter(position => position.instrumentId === instrument.id);
      const quantity = held.reduce((sum, position) => sum + position.quantity, 0);
      if (quantity <= 0) return { success: false, error: 'not_held' };
      const currency = held[0]?.currency || instrument.denominationCurrency || 'EUR';
      if (currency !== 'EUR') return { success: false, error: 'euro_only' };
      const costBasis = held.reduce((sum, position) => sum + position.quantity * position.avgCost, 0);
      const acquisitionDate = params.acquisitionDate ?? firstPurchaseDays().get(instrument.id);
      const simulation = simulatePreciousPosition({
        category,
        quantity,
        value: params.salePrice ?? held.reduce((sum, position) => sum + (position.marketValue || 0), 0),
        costBasis: params.acquisitionPrice ?? costBasis,
        ...(acquisitionDate ? { acquisitionDate } : {}),
        saleDate,
        hasProof: params.hasProof ?? hasAcquisitionProof(instrument.details),
      });
      return { success: true, simulation };
    }
    if (!params.category || params.salePrice === undefined || !(params.salePrice >= 0)) {
      return { success: false, error: 'category_and_sale_price_required' };
    }
    return {
      success: true,
      simulation: simulatePreciousSale({
        category: params.category,
        salePrice: params.salePrice,
        ...(params.acquisitionPrice !== undefined ? { acquisitionPrice: params.acquisitionPrice } : {}),
        ...(params.acquisitionDate ? { acquisitionDate: params.acquisitionDate } : {}),
        saleDate,
        hasProof: params.hasProof === true,
      }),
    };
  },
};

export const getWatchMarketPriceTool: AIToolDefinition<
  { instrumentId: string },
  { success: true; price: WatchPrice; note: string } | { success: false; error: string }
> = {
  name: 'get_watch_market_price',
  description:
    "Read the current market price of a watch held (collectible of category watch, brand and reference in its model field) from WatchCharts, with the user's own WatchCharts API key stored in the vault (provider watchcharts, paid plan). Returns the market (private party) price of a used watch with box and papers, the dealer price when given, the currency and the day; it is kept on the asset but not recorded as a value (use record_valuation for that). Each call spends the user's WatchCharts credits, so it requires explicit human confirmation. Errors: no_key, missing_reference, not_found, no_price, unauthorized, rate_limited, network, not_a_watch.",
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      instrumentId: { type: 'string', description: 'Id of the watch (from list_manual_assets)' },
    },
    required: ['instrumentId'],
  },
  execute: async ({ instrumentId }) => {
    try {
      const price = await refreshWatchPrice(instrumentId);
      return { success: true, price, note: 'WatchCharts market price; not recorded as a value until record_valuation is called.' };
    } catch (error: unknown) {
      return { success: false, error: error instanceof WatchPriceFailure ? error.code : 'network' };
    }
  },
};

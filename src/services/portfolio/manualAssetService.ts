/**
 * Assets held outside the market (Epic E34): a coin, a bar, a property, a car… is an instrument with its class,
 * its valuation mode and its details, bought through the manual entry path (one undoable batch, E35), then
 * valued by its reference price or by dated values. Positions, gains, allocation and exports work unchanged.
 */
import type { AssetDetails, Instrument, ValuationMode } from '../../types';
import { MANUAL_ASSET_TYPES, manualEntryConfig, type ManualAssetType } from '../../constants/instrumentTypes';
import { db, delay } from '../db';
import { recordManualEntry, type ManualEntryError } from '../import/manualEntryService';
import { detailsFitType } from '../instrumentService';
import { accountService, instituteService } from '../instituteService';
import { isValuationModeAllowed, valuationModeOf } from './valuationMode';
import { recordValuation, toDay, localDay, ValuationError } from './valuationHistory';
import { metalDetailsOf } from './metalValuation';
import { isSharedProperty, realEstateDetailsOf } from './realEstate';
import { collectibleDetailsOf } from './collectibles';
import { buildVehicleDetails, vehicleDetailsOf } from './vehicleValuation';
import { buildPrivateEquityDetails, privateEquityDetailsOf } from './privateAssets';

export interface ManualAssetInput {
    type: ManualAssetType;
    name: string;
    accountId: string;
    /** Day of purchase (YYYY-MM-DD or ISO 8601) */
    purchaseDate: string;
    /** Units bought: coins, bars, SCPI parts, or the share of a property held (0.5 for half, at most 1) */
    quantity: number;
    /** Price paid for one unit, in `currency` */
    unitPrice: number;
    fees?: number;
    /** ISO 4217; the account's currency when absent */
    currency?: string;
    valuationMode?: ValuationMode;
    details?: AssetDetails;
    /** Value of one unit today (or at `currentValueDate`), for an asset valued by hand */
    currentValue?: number;
    currentValueDate?: string;
    note?: string;
}

export type ManualAssetError =
    | ManualEntryError
    | 'invalid_type'
    | 'invalid_name'
    | 'invalid_mode'
    | 'invalid_details'
    | 'invalid_share'
    | 'invalid_value';

export type ManualAssetResult =
    | { success: true; instrument: Instrument; transactionId: string; batchId: string; reused: boolean }
    | { success: false; error: ManualAssetError };

const MAX_NAME = 120;

/** Start of a metal's symbol: its ISO 4217 code. */
const METAL_CODES = { gold: 'XAU', silver: 'XAG', platinum: 'XPT', palladium: 'XPD' } as const;

const shortId = (): string =>
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).slice(2))
        .replace(/-/g, '').slice(0, 6).toUpperCase();

/**
 * The symbol of a new asset. A catalog coin or bar, or a free weight of metal, is a fungible asset: every lot
 * of it shares one symbol (and one asset). Anything else is unique.
 */
export function manualAssetSymbol(type: ManualAssetType, details: AssetDetails | undefined): string {
    if (type === 'precious_metal' && details?.kind === 'precious_metal' && details.form !== 'jewellery') {
        const code = METAL_CODES[details.metal];
        if (details.productId) return `${code}-${details.productId.toUpperCase().replace(/_/g, '-')}`;
        return `${code}-${details.form.toUpperCase()}-${details.grossWeightGrams ?? details.fineWeightGrams}G-${details.fineness}`;
    }
    const prefix = type === 'precious_metal' && details?.kind === 'precious_metal'
        ? `${METAL_CODES[details.metal]}-JEWEL`
        : type === 'real_estate' && details?.kind === 'real_estate' && realEstateDetailsOf({ details })?.nature === 'scpi' ? 'SCPI' : manualEntryConfig(type).symbolPrefix;
    return `${prefix}-${shortId()}`;
}

const sameDetails = (a: AssetDetails | undefined, b: AssetDetails | undefined): boolean =>
    JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The mode an asset gets: the one asked for, else reference for a metal with its weight, else the type's default. */
function modeFor(input: ManualAssetInput): ValuationMode | undefined {
    if (input.valuationMode) return input.valuationMode;
    if (input.type === 'precious_metal' && input.details?.kind === 'precious_metal') return 'reference';
    return undefined;
}

/** The check of each kind of details: a new kind without one fails the type check. */
const DETAILS_CHECKS: { [K in AssetDetails['kind']]: (details: Extract<AssetDetails, { kind: K }>, quantity: number) => ManualAssetError | null } = {
    precious_metal: details => (metalDetailsOf({ details }) ? null : 'invalid_details'),
    real_estate: (details, quantity) => {
        const property = realEstateDetailsOf({ details });
        if (!property) return 'invalid_details';
        // One unit is the whole property: no one holds more than all of it
        return isSharedProperty(property) && Number.isFinite(quantity) && quantity > 1 ? 'invalid_share' : null;
    },
    collectible: details => (collectibleDetailsOf({ details }) ? null : 'invalid_details'),
    vehicle: details => {
        const vehicle = vehicleDetailsOf({ details });
        return vehicle && buildVehicleDetails({ ...vehicle, ...vehicle.depreciation }).ok ? null : 'invalid_details';
    },
    private_equity: details => {
        const holding = privateEquityDetailsOf({ details });
        return holding && buildPrivateEquityDetails(holding).ok ? null : 'invalid_details';
    },
};

const checkDetails = <K extends AssetDetails['kind']>(details: Extract<AssetDetails, { kind: K }>, quantity: number): ManualAssetError | null =>
    DETAILS_CHECKS[details.kind as K](details, quantity);

/** Checks an input without saving anything; null when it can be created. */
export function checkManualAsset(input: ManualAssetInput): ManualAssetError | null {
    if (!MANUAL_ASSET_TYPES.includes(input.type)) return 'invalid_type';
    const name = input.name?.trim() ?? '';
    if (!name || name.length > MAX_NAME) return 'invalid_name';
    if (!db.getAccountById(input.accountId)) return 'account_not_found';
    const mode = modeFor(input);
    if (mode && !isValuationModeAllowed(input.type, mode)) return 'invalid_mode';
    if (input.details && !detailsFitType(input.type, input.details)) return 'invalid_details';
    const detailsError = input.details ? checkDetails(input.details, input.quantity) : null;
    if (detailsError) return detailsError;
    if (mode === 'reference' && !metalDetailsOf({ details: input.details })) return 'invalid_details';
    if (input.currentValue !== undefined && (!Number.isFinite(input.currentValue) || input.currentValue <= 0)) return 'invalid_value';
    if (input.currentValueDate !== undefined) {
        const day = toDay(input.currentValueDate);
        if (!day) return 'invalid_date';
        if (day > localDay()) return 'future_date';
    }
    return null;
}

/**
 * Creates the asset (or reuses the same coin or bar already held), records its purchase through the manual
 * entry path, then its current value when one is given. Nothing is kept when the purchase is refused.
 */
export async function createManualAsset(asked: ManualAssetInput, options: { allowDuplicate?: boolean } = {}): Promise<ManualAssetResult> {
    const invalid = checkManualAsset(asked);
    if (invalid) return { success: false, error: invalid };
    // A property described with the former words is stored with its nature and its use
    const input = asked.details?.kind === 'real_estate' ? { ...asked, details: realEstateDetailsOf(asked) ?? asked.details } : asked;

    const account = db.getAccountById(input.accountId);
    const currency = (input.currency || account?.defaultCurrency || 'EUR').trim().toUpperCase();
    const mode = modeFor(input);
    let symbol = manualAssetSymbol(input.type, input.details);

    // The same coin or bar already held is the same asset: buy more of it
    const existing = db.getInstruments().find(instrument => instrument.marketIdentifier.symbol.toUpperCase() === symbol);
    const reused = Boolean(existing && existing.type === input.type && sameDetails(existing.details, input.details));
    if (existing && !reused) symbol = `${symbol}-${shortId()}`;

    let instrument: Instrument;
    if (reused && existing) {
        instrument = existing;
    } else {
        const now = new Date().toISOString();
        instrument = {
            id: `instr-${Date.now()}-${shortId().toLowerCase()}`,
            ownerId: account?.ownerId ?? 'default-user',
            name: input.name.trim(),
            type: input.type,
            ...(mode && mode !== valuationModeOf({ type: input.type }) ? { valuationMode: mode } : {}),
            ...(input.details ? { details: input.details } : {}),
            marketIdentifier: { symbol },
            // Valued by a reference price or by dated values: no market data to look up
            isMarketReady: true,
            denominationCurrency: currency,
            createdAt: now,
            updatedAt: now,
        };
        db.saveInstruments([...db.getInstruments(), instrument]);
    }

    const entry = await recordManualEntry({
        accountId: input.accountId,
        kind: 'buy',
        date: input.purchaseDate,
        symbol,
        name: instrument.name,
        quantity: input.quantity,
        price: input.unitPrice,
        ...(input.fees ? { fees: input.fees } : {}),
        currency,
        ...(input.note?.trim() ? { label: input.note.trim() } : {}),
    }, { allowDuplicate: options.allowDuplicate });

    if (entry.success === false) {
        if (!reused) db.saveInstruments(db.getInstruments().filter(item => item.id !== instrument.id));
        return { success: false, error: entry.error };
    }

    if (input.currentValue !== undefined) {
        try {
            recordValuation({ instrumentId: instrument.id, value: input.currentValue, currency, date: input.currentValueDate, origin: 'entry' });
        } catch (error) {
            // The purchase is kept: the value can be entered again from the asset's history
            if (!(error instanceof ValuationError)) throw error;
        }
    }

    return { success: true, instrument: db.getInstrumentById(instrument.id) ?? instrument, transactionId: entry.transactionId, batchId: entry.batchId, reused };
}

export const manualAssetService = {
    check: async (input: ManualAssetInput): Promise<ManualAssetError | null> => {
        await delay(20);
        return checkManualAsset(input);
    },
    create: createManualAsset,
};

/**
 * An account to hold assets kept outside any bank (coins at home, a house): the one already made under this
 * institute name, else a new institute and account of type "other". Names come from the user's language.
 */
export async function ensureHoldingAccount(names: { institute: string; account: string }, currency: string): Promise<string> {
    const instituteName = names.institute.trim();
    const accountName = names.account.trim();
    const institute = db.getInstitutes().find(item => item.type === 'other' && item.name === instituteName)
        ?? await instituteService.createInstitute({ name: instituteName, type: 'other' });
    const account = db.getAccounts().find(item => item.instituteId === institute.id && item.name === accountName)
        ?? await accountService.createAccount({ instituteId: institute.id, name: accountName, type: 'other', defaultCurrency: currency.toUpperCase() });
    return account.id;
}

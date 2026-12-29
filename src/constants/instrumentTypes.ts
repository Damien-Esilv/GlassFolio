import type { ValuationMode } from '../types/types.backend';

/**
 * Identifiers a type needs before market data can be looked up:
 *   security    → ISIN or (symbol + exchange)
 *   crypto      → symbol + (exchange, network or contract address)
 *   cash        → ISO 4217 currency code
 *   best_effort → nothing mandatory, an ISIN or an exchange is recommended
 *   none        → not looked up (valued by hand, by a reference price or by an estimate)
 */
export type IdentifierRule = 'security' | 'crypto' | 'cash' | 'best_effort' | 'none';

/** Texts of the "Add an asset" form that change with the type: keys under portfolio:positions.addAsset. */
interface ManualEntryConfig {
    /** Start of the symbol given to a new asset of this type */
    symbolPrefix: string;
    quantityKey: 'quantity' | 'units' | 'parts' | 'shares';
    priceKey: 'unitPrice' | 'partPrice' | 'subscriptionPrice';
    valueHintKey: 'currentValueHint' | 'vehicleValueHint';
}

interface InstrumentTypeConfig {
    id: string;
    /** Class carried by positions and transactions; its label, icon and colour are in ASSET_CLASSES_CONFIG */
    positionType: string;
    identifiers: IdentifierRule;
    /** Valuation modes that make sense for the type, the default first */
    valuationModes: readonly [ValuationMode, ...ValuationMode[]];
    /** Months between two reminders to update a value, when it is not the general default */
    reminderMonths?: number;
    /** Present for a type held outside the market, offered by "Add an asset" */
    manual?: ManualEntryConfig;
}

/**
 * Every instrument type, in the order of the lists shown to the user. To add one, add its entry here and its label in
 * locales/{en,fr}/portfolio.json (positions.editAsset.types); a new `positionType` also needs its class in
 * ASSET_CLASSES_CONFIG (tests/unit/constants/instrumentTypes.test.ts checks both).
 */
const INSTRUMENT_TYPE_LIST = [
    { id: 'stock', positionType: 'Equity', identifiers: 'security', valuationModes: ['market', 'manual'] },
    { id: 'etf', positionType: 'ETF', identifiers: 'security', valuationModes: ['market', 'manual'] },
    { id: 'fund', positionType: 'ETF', identifiers: 'security', valuationModes: ['market', 'manual'] },
    { id: 'crypto', positionType: 'Crypto', identifiers: 'crypto', valuationModes: ['market', 'manual'] },
    { id: 'cash', positionType: 'Cash', identifiers: 'cash', valuationModes: ['market'] },
    { id: 'bond', positionType: 'Bond', identifiers: 'best_effort', valuationModes: ['manual', 'market'] },
    {
        id: 'precious_metal', positionType: 'PreciousMetal', identifiers: 'none', valuationModes: ['manual', 'reference'],
        manual: { symbolPrefix: 'METAL', quantityKey: 'units', priceKey: 'unitPrice', valueHintKey: 'currentValueHint' },
    },
    {
        // The local price estimate of a property is recorded as a dated value (TGLA-279), not a mode
        id: 'real_estate', positionType: 'RealEstate', identifiers: 'none', valuationModes: ['manual'],
        manual: { symbolPrefix: 'PROPERTY', quantityKey: 'parts', priceKey: 'partPrice', valueHintKey: 'currentValueHint' },
    },
    {
        id: 'collectible', positionType: 'Collectible', identifiers: 'none', valuationModes: ['manual'],
        manual: { symbolPrefix: 'COLLECTIBLE', quantityKey: 'quantity', priceKey: 'unitPrice', valueHintKey: 'currentValueHint' },
    },
    {
        // A vehicle follows its depreciation curve unless the user prefers values entered by hand
        id: 'vehicle', positionType: 'Vehicle', identifiers: 'none', valuationModes: ['estimate', 'manual'],
        manual: { symbolPrefix: 'VEHICLE', quantityKey: 'quantity', priceKey: 'unitPrice', valueHintKey: 'vehicleValueHint' },
    },
    {
        // Unlisted holdings move with each funding round: revalued twice a year
        id: 'private_equity', positionType: 'PrivateEquity', identifiers: 'none', valuationModes: ['manual'], reminderMonths: 6,
        manual: { symbolPrefix: 'UNLISTED', quantityKey: 'shares', priceKey: 'subscriptionPrice', valueHintKey: 'currentValueHint' },
    },
    {
        id: 'other', positionType: 'Other', identifiers: 'best_effort', valuationModes: ['manual'],
        manual: { symbolPrefix: 'ASSET', quantityKey: 'quantity', priceKey: 'unitPrice', valueHintKey: 'currentValueHint' },
    },
] as const satisfies readonly InstrumentTypeConfig[];

type InstrumentTypeEntry = typeof INSTRUMENT_TYPE_LIST[number];

/** What an asset is. See INSTRUMENT_TYPE_LIST for what each type implies. */
export type InstrumentType = InstrumentTypeEntry['id'];

/** Asset class shown for a position and carried by a transaction. */
export type PositionAssetType = InstrumentTypeEntry['positionType'];

/** Types held outside the market, added by hand with their purchase. */
export type ManualAssetType = Extract<InstrumentTypeEntry, { manual: ManualEntryConfig }>['id'];

type TypedConfig = InstrumentTypeConfig & { id: InstrumentType; positionType: PositionAssetType };
type ManualTypedConfig = TypedConfig & { id: ManualAssetType; manual: ManualEntryConfig };

const CONFIGS: readonly TypedConfig[] = INSTRUMENT_TYPE_LIST;
const isManualConfig = (config: TypedConfig): config is ManualTypedConfig => config.manual !== undefined;

export const INSTRUMENT_TYPES: readonly InstrumentType[] = CONFIGS.map(config => config.id);
export const MANUAL_ASSET_TYPES: readonly ManualAssetType[] = CONFIGS.filter(isManualConfig).map(config => config.id);

/** The entry of a type; undefined without a type, or for a stored value that is not a known type. */
export const instrumentTypeConfig = (type: InstrumentType | undefined): TypedConfig | undefined =>
    CONFIGS.find(config => config.id === type);

/** What "Add an asset" needs to know about a type held outside the market. */
export function manualEntryConfig(type: ManualAssetType): ManualEntryConfig {
    const config = CONFIGS.filter(isManualConfig).find(item => item.id === type);
    if (!config) throw new Error(`Not a type held outside the market: ${type}`);
    return config.manual;
}

/** Translation key of a type's name. */
export const instrumentTypeLabelKey = (type: InstrumentType): string => `portfolio:positions.editAsset.types.${type}`;

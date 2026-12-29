/**
 * Backend Types for GlassFolio Multi-Asset Portfolio Management
 * 
 * Production-grade types implementing the "Super-Schema" approach for unified transaction handling.
 * Compliant with French financial regulations and ACID transaction requirements.
 * 
 * Note: Decimal values are stored as strings to preserve precision.
 * Use a library like decimal.js or bignumber.js for arithmetic operations.
 */

import type { InstrumentType } from '../constants/instrumentTypes';
import type { AssetDetails, PropertyEstimate, WatchPrice } from './assetDetails';

// ============================================================================
// ENUMS & CONSTANTS
// ============================================================================

/**
 * Unified transaction type enum covering all possible transaction types
 * across traditional banks, brokers, and crypto exchanges.
 */
export type TransactionType =
    | 'BUY'
    | 'SELL'
    | 'DEPOSIT'
    | 'WITHDRAW'
    | 'INCOME'              // Dividends, Interest, Staking rewards
    | 'EXPENSE'             // Fees, Commissions
    | 'TRANSFER'
    | 'SWAP'                // Crypto: ETH -> BTC
    | 'ADJUSTMENT'          // Legacy manual adjustments
    | 'BALANCE_ADJUSTMENT'  // Synthetic: reconcile balance differences
    | 'SNAPSHOT_ADJUSTMENT';// Synthetic: from snapshot import reconciliation

/**
 * Transaction sub-type for more granular classification (especially crypto)
 * Aligns with CoinStats import taxonomy.
 */
export const TRANSACTION_SUB_TYPES = [
    'DIVIDEND',
    'INTEREST',
    'STAKING_REWARD',
    'AIRDROP',
    'MINING_REWARD',
    'CASHBACK',
    'TRANSFER_IN',
    'TRANSFER_OUT',
    'DUST_CONVERSION',      // Small assets exchange
    'FIAT_DEPOSIT',
    'FIAT_WITHDRAWAL',
    'CRYPTO_PURCHASE',
    'CRYPTO_SALE',
    'NETWORK_FEE',          // Blockchain fee paid in the coin itself (EXPENSE): the coin leaves the position
    'SPLIT',                // Shares divided or grouped (BALANCE_ADJUSTMENT): their number changes, what they cost does not
    'WITHHOLDING_TAX',      // Tax withheld on a dividend or an interest (EXPENSE), when the broker writes it on its own line
    'OTHER',
] as const;

export type TransactionSubType = typeof TRANSACTION_SUB_TYPES[number];

/**
 * Origin of the transaction data
 */
export type SourceOrigin =
    | 'FILE'      // Imported from CSV/file
    | 'API'       // Future: direct API integration
    | 'MANUAL'    // User manually entered
    | 'SYNTHETIC';// System-generated (reconciliation, adjustments)

/**
 * Import mode - how the data was ingested
 */
export type ImportMode = 'history' | 'snapshot';

/**
 * Fiscal wrapper type for accounts.
 * Determines the applicable tax regime.
 */
export type WrapperType =
    | 'CTO'             // Compte-Titres Ordinaire
    | 'PEA'             // Plan d'Épargne en Actions
    | 'PEA_PME'         // PEA-PME (small/mid cap)
    | 'ASSURANCE_VIE'   // Life insurance contract
    | 'PER'             // Plan d'Épargne Retraite
    | 'LIVRET'          // Regulated savings (Livret A, LDDS, etc.)
    | 'GIA'             // United Kingdom: General Investment Account (taxable)
    | 'ISA'             // United Kingdom: Individual Savings Account (exempt)
    | 'LISA'            // United Kingdom: Lifetime ISA (exempt)
    | 'SIPP'            // United Kingdom: Self-Invested Personal Pension (exempt until drawn)
    | 'OTHER';          // Unclassified

/**
 * Type of financial institution
 */
export type InstituteType = 'bank' | 'exchange' | 'wallet' | 'broker' | 'other';

/** What an asset is: derived from the registry of instrument types (src/constants/instrumentTypes.ts). */
export type { InstrumentType };

/**
 * How an instrument gets its value (E34, TGLA-275), independent of what it is:
 *   market    → quoted price from a market data provider (Yahoo Finance, CoinGecko)
 *   reference → quantity × a reference price (e.g. fine weight × gold price), TGLA-277
 *   estimate  → automatic estimate the user can correct (property index, vehicle depreciation), TGLA-279/280
 *   manual    → a value entered by hand at a date
 */
export type ValuationMode = 'market' | 'reference' | 'estimate' | 'manual';

/** The reminder to update a value (E34, TGLA-282): every N months from the last value, or never. */
export interface RevaluationReminder {
    /** 1 to 60; absent: the default of the asset class */
    intervalMonths?: number;
    /** "Don't remind me again": switched back on from the asset's form */
    off?: boolean;
}

/**
 * Market identifier structure for price resolution.
 * Contains all the information needed to join an instrument to a market data provider.
 */
export interface MarketIdentifier {
    /** Ticker symbol (e.g. AAPL, BTC, ETH). Always required. */
    symbol: string;

    /** ISIN code for stocks/ETFs/funds (e.g. US0378331005) */
    isin?: string;

    /** Stock exchange MIC code (e.g. XNAS, XPAR) or crypto exchange name (e.g. Binance) */
    exchange?: string;

    /** Blockchain network for crypto (e.g. ethereum, solana, bitcoin) */
    network?: string;

    /** Smart contract address for ERC-20 / SPL tokens */
    contractAddress?: string;

    /** ISO 4217 currency code for cash instruments (e.g. EUR, USD) */
    currencyCode?: string;

    /** CoinGecko coin id (e.g. bitcoin, ethereum) — lets crypto prices skip the symbol guess */
    coingeckoId?: string;
}

/**
 * Type of account within an institution
 */
export type AccountType =
    | 'checking'
    | 'savings'
    | 'investment'    // PEA, CTO, etc.
    | 'crypto_spot'
    | 'crypto_earn'
    | 'crypto_futures'
    | 'other';

/**
 * Status of an import batch
 */
export type ImportBatchStatus = 'pending' | 'completed' | 'partial' | 'rolled_back' | 'failed';

// ============================================================================
// CORE ENTITIES
// ============================================================================

/**
 * Institute - The entity holding assets
 * Examples: "BoursoBank", "Binance", "Ledger Nano X", "Société Générale"
 */
export interface Institute {
    /** UUID - Internal Primary Key */
    id: string;

    /** Owner ID for RLS (Row Level Security) */
    ownerId: string;

    /** Display name of the institution */
    name: string;

    /** Category of the institution */
    type: InstituteType;

    /** Whether this was created by the user (vs. predefined) */
    isCustom: boolean;

    /** Optional logo URL for display */
    logoUrl?: string;

    /**
     * ISO 3166-1 alpha-2 country code where the institution is domiciled.
     * Used for foreign account detection (3916/3916-bis obligations).
     * Examples: 'FR', 'DE', 'MT', 'US', 'NL'
     */
    country?: string;

    /** Registered name of the company, as its contract writes it; forms ask for it when the account is abroad */
    legalName?: string;

    /** Postal address of the company, without the country */
    address?: string;

    /** Its website (https://…): asked for a crypto platform abroad */
    website?: string;

    /** ISO DateTime - when created */
    createdAt: string;

    /** ISO DateTime - last update */
    updatedAt: string;
}

/**
 * Instrument — First-class asset entity.
 *
 * Sits between Account and Transaction in the data model.
 * Every UnifiedTransaction and AssetPosition references an instrumentId.
 *
 * An instrument is "market-ready" when it has sufficient identifiers
 * to join to a market data provider for live/historical prices.
 */
export interface Instrument {
    /** UUID - Internal Primary Key */
    id: string;

    /** Owner ID for RLS */
    ownerId: string;

    /** Human-readable display name (e.g. "Apple Inc.", "Bitcoin", "Euro") */
    name: string;

    /** Instrument classification — drives validation rules */
    type: InstrumentType;

    /**
     * How the instrument is valued, when the user chose it. Absent: the default of its type
     * (`valuationModeOf` in src/services/portfolio/valuationMode.ts), so stored instruments need no migration.
     */
    valuationMode?: ValuationMode;

    /** Facts the value is worked out from (metal weight, property, vehicle…), by asset class (E34) */
    details?: AssetDetails;

    /** When to remind the user to update a value entered by hand or estimated (E34, TGLA-282); absent: the class default */
    revaluationReminder?: RevaluationReminder;
    /** Last automatic estimate of a property (E34, TGLA-279), shown again without network */
    propertyEstimate?: PropertyEstimate;
    /** Last WatchCharts price of a watch, read with the user's key (TGLA-287) */
    watchPrice?: WatchPrice;

    /** Market identifiers for price resolution */
    marketIdentifier: MarketIdentifier;

    /**
     * Whether this instrument has sufficient identifiers for market data lookup.
     * Computed from type-specific rules:
     *   stock/etf/fund  → true if isin OR (symbol + exchange)
     *   crypto          → true if symbol + (exchange OR network OR contractAddress)
     *   cash            → true if currencyCode is valid ISO 4217
     */
    isMarketReady: boolean;

    /** ISO 4217 currency the instrument is denominated/quoted in */
    denominationCurrency: string;

    /** ISO DateTime - when created */
    createdAt: string;

    /** ISO DateTime - last update */
    updatedAt: string;
}

/**
 * Account - Sub-container within an Institute
 * Examples: "Main Checking", "PEA", "Spot Wallet", "Earn Wallet", "Livret A"
 * 
 * An account can hold multiple asset types (e.g., a Crypto wallet holds BTC, ETH, USDT)
 */
export interface Account {
    /** UUID - Internal Primary Key */
    id: string;

    /** Owner ID for RLS */
    ownerId: string;

    /** FK to Institute */
    instituteId: string;

    /** Display name of the account */
    name: string;

    /** Type of account */
    type: AccountType;

    /** Default currency for this account (EUR, USD, etc.) */
    defaultCurrency: string;

    /** Whether the account is currently active */
    isActive: boolean;

    /** Import mode preference for this account */
    preferredImportMode?: ImportMode;

    /**
     * Fiscal wrapper type — determines the applicable French tax regime.
     * Critical for PEA age calculation, tax-exempt status, etc.
     */
    wrapperType?: WrapperType;

    /**
     * ISO 8601 date when this account/envelope was opened.
     * For PEA: determines the 5-year threshold for tax exemption.
     */
    openedAt?: string;

    /** Day it was closed (YYYY-MM-DD): a closed account abroad is still declared for that year */
    closedAt?: string;

    /** Last characters of its number, to recognise it on a form; the whole number is never kept */
    numberEnding?: string;

    /** Household member it belongs to, or `joint` (Epic E58); the user when absent */
    holderId?: string;

    /**
     * Cost basis method used to value positions and realized P&L.
     * WAC = weighted average cost (French PRU, default) · FIFO = first in, first out lots.
     */
    costBasisMethod?: CostBasisMethod;

    /** ISO DateTime - when created */
    createdAt: string;

    /** ISO DateTime - last update */
    updatedAt: string;
}

/** Cost basis valuation method for an account */
export type CostBasisMethod = 'WAC' | 'FIFO';

/**
 * ImportBatch - Tracks each file import for rollback capability
 * 
 * Each import generates a unique batch_id that links all transactions
 * from that import, enabling clean rollback operations.
 */
export interface ImportBatch {
    /** UUID - the batch_id used by transactions */
    id: string;

    /** Owner ID for RLS */
    ownerId: string;

    /** FK to Account - which account received the import */
    accountId: string;

    /** Mode A (history) or Mode B (snapshot) */
    importMode: ImportMode;

    /** Reference to saved mapping template if used */
    mappingTemplateId?: string;

    /** Original filename for reference */
    fileName: string;

    /** SHA-256 hash of the original file content for idempotence */
    fileHash: string;

    /** Number of transactions created by this import */
    transactionCount: number;

    /** Number of rows skipped (duplicates, errors) */
    skippedCount: number;

    /** ISO DateTime - when import was performed */
    importedAt: string;

    /** User ID who performed the import */
    importedBy: string;

    /** Current status of the batch */
    status: ImportBatchStatus;

    /** Engine version for reproducibility */
    engineVersion: string;

    /** Additional import metadata */
    metadata?: {
        /** Total rows in source file */
        totalRows?: number;
        /** Preset/template used */
        presetName?: string;
        /** Detected delimiter */
        delimiter?: string;
        /** Column mappings used */
        columnMappings?: Record<string, string | number>;
        /** Errors encountered */
        errors?: string[];
        /** Reference date for snapshot imports */
        referenceDate?: string;
        /** Automatic sync source that produced this batch (TGLA-221) */
        sourceId?: string;
        /** Connection that produced this batch (TGLA-221) */
        connectionId?: string;
    };
}

/**
 * UnifiedTransaction - The "Super-Schema" for all transaction types
 * 
 * This unified model stores data from traditional banks (Bourso, Fortuneo)
 * and Crypto Exchanges (Binance, Bitget) in a single structure.
 * 
 * CRITICAL: All financial transactions flow through this schema.
 */
export interface UnifiedTransaction {
    // === Core Identifiers ===

    /** UUID - Internal Primary Key */
    id: string;

    /** Owner ID for RLS */
    ownerId: string;

    /** UUID - Direct link to Account */
    accountId: string;

    /** UUID - FK to Instrument — the asset this transaction operates on */
    instrumentId: string;

    /** UUID - Links to ImportBatch for rollback capability */
    batchId: string;

    /** 
     * SHA-256 hash of immutable fields for deduplication
     * Computed from: accountId + instrumentId + date + quantity + grossAmount + type
     */
    rowHash: string;

    /** Source's ID (TXID, UUID) - Used for de-duplication */
    externalId?: string;

    // === Origin & Flags ===

    /** How this transaction was created */
    sourceOrigin: SourceOrigin;

    /** 
     * Whether this is a synthetic/derived transaction
     * TRUE for: BALANCE_ADJUSTMENT, SNAPSHOT_ADJUSTMENT, reconciliation entries
     */
    isSynthetic: boolean;

    /**
     * Whether this transaction should be included in fiscal calculations
     * FALSE for: synthetic adjustments, internal transfers
     * TRUE for: real buy/sell transactions
     */
    isFiscal: boolean;

    /** Import mode that created this transaction */
    sourceMode: ImportMode;

    // === Temporal Data ===

    /** 
     * ISO DateTime UTC - Primary date of the transaction
     * If source has no time, default to 00:00:00
     */
    transactionDate: string;

    /** 
     * ISO DateTime - Value date for traditional banks
     * Crucial for interest calculation
     */
    valueDate?: string;

    // === Transaction Classification ===

    /** Normalized transaction type */
    type: TransactionType;

    /**
     * Granular sub-type for richer classification.
     * Especially useful for crypto (STAKING_REWARD, AIRDROP, etc.)
     */
    subType?: TransactionSubType;

    /** 
     * Original string from CSV for audit
     * Examples: "Small Assets Exchange", "Saveback", "Virement reçu"
     */
    rawType: string;

    // === Description ===

    /** Cleaned/normalized description */
    label?: string;

    /** Original CSV description - preserved for audit */
    rawLabel: string;

    // === Primary Amount ===

    /** 
     * Main impact on account balance (Signed)
     * Stored as string to preserve decimal precision
     */
    amountPrimary: string;

    /** 
     * Asset symbol: EUR, USD, BTC, AAPL
     * For cash, this is the currency code
     * For stocks, this is the ticker
     * For crypto, this is the coin symbol
     */
    assetSymbol: string;

    /** 
     * ISIN code for equities
     * Example: US0378331005 (Apple Inc.)
     */
    assetIsin?: string;

    // === Trade Details ===

    /** Execution price per unit (Decimal as string) */
    priceUnit?: string;

    /** 
     * Quantity traded
     * MUST support up to 10 decimals for Crypto/Fractional Shares
     * Example: "0.0000000001" for small crypto amounts
     */
    quantity?: string;

    // === Fees & Taxes ===

    /** Explicit fees paid (Decimal as string) */
    feeAmount?: string;

    /** 
     * Currency of the fee
     * Can differ from main asset (e.g., BNB burn for ETH purchase)
     */
    feeAsset?: string;

    /** 
     * Withholding tax
     * Examples: Flat Tax, Dividend tax
     */
    taxAmount?: string;

    // === FX Data ===

    /** Original currency if different from account currency */
    originalCurrency?: string;

    /** Exchange rate used for conversion */
    fxRate?: string;

    // === Integrity ===

    /** 
     * Balance snapshot provided by bank after transaction
     * Used for integrity/reconciliation checks
     */
    balanceAfter?: string;

    // === Audit ===

    /** ISO DateTime - when this record was created in our system */
    createdAt: string;

    /** ISO DateTime - last update (should be rare for append-only) */
    updatedAt: string;

    /** Version number for optimistic locking */
    version: number;

    // === Raw Data ===

    /** 
     * Bank-specific raw row data
     * Stores the complete original CSV row for audit/debugging
     */
    metadata?: Record<string, unknown>;
}

// ============================================================================
// MAPPING TEMPLATES (for Import UX)
// ============================================================================

/**
 * Saved mapping template for file imports
 * Allows users to save column mappings for reuse (e.g., "My Binance Export")
 */
/** Import wizard a mapping profile applies to */
export type MappingTemplateMode = 'history' | 'snapshot' | 'cash';

export interface MappingTemplate {
    /** UUID */
    id: string;

    /** Owner ID for RLS */
    ownerId: string;

    /** User-friendly name: "Binance Export", "Bourso CSV" */
    name: string;

    /** Which institute this template is for (optional) */
    instituteId?: string;

    /** Column mappings: fieldName -> CSV column name/index */
    mappings: Record<string, string | number>;

    /** Date format string if custom: "YYYY-MM-DD", "DD/MM/YYYY" */
    dateFormat?: string;

    /** CSV delimiter if non-standard */
    delimiter?: string;

    /** Wizard the profile belongs to (absent = 'history' for pre-E28 profiles) */
    mode?: MappingTemplateMode;

    /** Normalized header signature of the file the profile was saved from */
    headerSignature?: string;

    /** Whether this is a system preset */
    isPreset: boolean;

    /** ISO DateTime - when created */
    createdAt: string;

    /** ISO DateTime - last update */
    updatedAt: string;
}

// ============================================================================
// ASSET POSITION (Derived/Cached)
// ============================================================================

/**
 * AssetPosition - Cached position derived from transactions
 * This is a DERIVED entity, recalculated from the transaction journal.
 */
export interface AssetPosition {
    /** UUID */
    id: string;

    /** Owner ID for RLS */
    ownerId: string;

    /** Account holding this position */
    accountId: string;

    /** FK to Instrument — the asset this position represents */
    instrumentId: string;

    /** Asset identifier (symbol or ISIN) — derived from instrument for quick access */
    assetKey: string;

    /** Asset symbol */
    assetSymbol?: string;

    /** Asset ISIN */
    assetIsin?: string;

    /** Display name */
    displayName: string;

    /** Current quantity held */
    quantity: string;

    /** 
     * Average cost per unit (PRU/PMP)
     * Includes fees as per French regulation
     */
    avgCost: string;

    /** Total cost basis */
    totalCost: string;

    /** Total fees paid for this position */
    totalFees: string;

    /** Last known market price */
    lastPrice: string;

    /** Current market value */
    marketValue: string;

    /** Unrealized P&L */
    unrealizedPL: string;

    /** Unrealized P&L percentage */
    unrealizedPLPercent: string;

    /** Currency of the position */
    currency: string;

    /** Asset type */
    assetType: 'equity' | 'etf' | 'crypto' | 'cash' | 'bond' | 'other';

    /** 
     * How this position was primarily established
     * 'history' = from transaction imports
     * 'snapshot' = from snapshot import
     * 'mixed' = combination of both (requires careful handling)
     */
    sourceMode: ImportMode | 'mixed';

    /** ISO DateTime - when position was first opened */
    firstTransactionDate: string;

    /** ISO DateTime - last transaction affecting this position */
    lastTransactionDate: string;

    /** ISO DateTime - when this cache was last updated */
    lastCalculatedAt: string;
}

// ============================================================================
// VALIDATION TYPES
// ============================================================================

/**
 * Field validation error
 */
export interface FieldError {
    field: string;
    message: string;
    severity: 'error' | 'warning';
    code?: string;
    /** Interpolation values for the i18n message `common:errors.importValidation.<code>` */
    params?: Record<string, string>;
}

/**
 * Validation result for a single row
 */
export interface RowValidationResult {
    isValid: boolean;
    errors: FieldError[];
    warnings: FieldError[];
}

// ============================================================================
// ENGINE CONSTANTS
// ============================================================================

/** Current engine version for audit trail */
export const ENGINE_VERSION = '3.1.0';

/** Valid ISO 4217 fiat currency codes */
export const VALID_FIAT_CURRENCIES = [
    'EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'CNY', 'HKD', 'SGD',
    'SEK', 'NOK', 'DKK', 'NZD', 'KRW', 'INR', 'BRL', 'MXN', 'ZAR', 'PLN'
] as const;

/** Well-known crypto ticker symbols */
export const VALID_CRYPTO_SYMBOLS = [
    'BTC', 'ETH', 'USDT', 'USDC', 'BNB', 'XRP', 'ADA', 'SOL', 'DOT', 'DOGE',
    'AVAX', 'MATIC', 'LINK', 'UNI', 'ATOM', 'LTC', 'FIL', 'APT', 'ARB', 'OP'
] as const;

/** Combined currency + crypto list (backward compat) */
export const VALID_CURRENCIES = [
    ...VALID_FIAT_CURRENCIES,
    ...VALID_CRYPTO_SYMBOLS
] as const;

/** ISIN validation regex (2 country letters + 9 alphanumeric + 1 check digit) */
export const ISIN_REGEX = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;

// ============================================================================
// FISCAL MODULE TYPES
// ============================================================================

/**
 * Confidence level for a fiscal calculation result.
 * Determines how the UI presents the value to the user.
 */
export type FiscalConfidence =
    | 'determined'         // All data present, deterministic rule
    | 'estimated'          // One or more assumptions made
    | 'insufficient_data'  // Critical data missing, cannot compute
    | 'complex';           // Requires human/professional review

/**
 * A single taxable event computed from transactions.
 */
export interface TaxableEvent {
    /** Transaction ID(s) that generated this event */
    transactionIds: string[];
    /** Fiscal year this event belongs to (e.g. '2024') */
    fiscalYear: string;
    /** Type of taxable event */
    eventType: 'capital_gain' | 'capital_loss' | 'dividend' | 'interest' | 'coupon'
        | 'crypto_gain' | 'crypto_loss' | 'staking_reward' | 'other_income' | 'pea_withdrawal';
    /** Instrument symbol */
    symbol: string;
    /** Instrument display name */
    instrumentName: string;
    /** Account ID */
    accountId: string;
    /** Wrapper type of the account (CTO, PEA, etc.) */
    wrapperType?: WrapperType;
    /** Gross amount (before taxes) */
    grossAmount: number;
    /** Acquisition cost / cost basis */
    acquisitionCost: number;
    /** Net taxable amount */
    taxableAmount: number;
    /** Fees deducted */
    fees: number;
    /** Currency */
    currency: string;
    /** Date of the event (ISO 8601) */
    eventDate: string;
    /** Calculation confidence level */
    confidence: FiscalConfidence;
    /** Explanation of the calculation (English, for logs and the assistant) */
    explanation: string;
    /** The same explanation for the UI: key under `tax:declaration.explanations`, with its figures */
    explanationKey?: string;
    explanationParams?: Record<string, number>;
    /** Legal reference (CGI article, BOFiP) */
    legalReference?: string;
    /** Missing data items that affect reliability */
    missingData?: string[];
    /** Income: tax withheld at source (foreign withholding tax) */
    withholdingTax?: number;
    /** PEA withdrawal: income tax and social contributions due on its gain */
    incomeTax?: number;
    socialContributions?: number;
    /** PEA withdrawal: plan age in whole years, and whether the withdrawal closes the plan */
    planAgeYears?: number;
    closesPlan?: boolean;
}

/**
 * Aggregated tax summary for a fiscal year.
 */
export interface TaxSummaryResult {
    fiscalYear: string;
    /** CTO capital gains/losses */
    cto: {
        totalGains: number;
        totalLosses: number;
        netResult: number;
        /** Losses carried forward from previous years */
        lossCarryforward: number;
        /** Losses used this year from carryforward */
        lossesApplied: number;
        /** Remaining losses to carry forward */
        remainingCarryforward: number;
        events: TaxableEvent[];
    };
    /** Dividend and interest income */
    income: {
        totalDividends: number;
        totalInterest: number;
        totalCoupons: number;
        withholdingTaxPaid: number;
        events: TaxableEvent[];
    };
    /** Crypto-specific results (Art. 150 VH bis) */
    crypto: {
        totalCessions: number;
        totalGains: number;
        totalLosses: number;
        netResult: number;
        /** Whether total annual cessions exceed the 305€ threshold */
        exceedsThreshold: boolean;
        thresholdAmount: number;
        events: TaxableEvent[];
        /** The rows behind each doubt of the cessions, by `missingData` key */
        causes: Record<string, string[]>;
        /** Prices no source gave on a day where the calculation needed one */
        missingPrices: Array<{ symbol: string; day: string }>;
    };
    /** PEA events */
    pea: {
        withdrawals: TaxableEvent[];
        taxableGain: number;
        incomeTax: number;
        socialContributions: number;
    };
    /** Form/case mappings */
    formMappings: FormCaseMapping[];
    /** Data quality indicators */
    dataQuality: {
        totalEvents: number;
        determinedCount: number;
        estimatedCount: number;
        insufficientCount: number;
        complexCount: number;
        missingDataSummary: string[];
    };
}

/**
 * Mapping of a computed value to an official tax form case.
 */
export interface FormCaseMapping {
    /** Form number (e.g. '2042', '2042-C', '2086', '3916') */
    form: string;
    /** Case identifier (e.g. '3VG', '2DC', '3AN') */
    caseId: string;
    /** Description of the case */
    caseDescription: string;
    /** Computed value to report */
    value: number;
    /** Confidence level */
    confidence: FiscalConfidence;
    /** Fiscal year / millésime this mapping applies to */
    fiscalYear: string;
    /** Legal reference */
    legalReference?: string;
}

/**
 * User fiscal profile — stored in user preferences.
 * Required for accurate PFU vs Barème comparison.
 */
export interface FiscalProfile {
    /**
     * ISO 3166-1 alpha-2 country codes where the user is tax-resident.
     * Defaults to ['FR']. In the future, a user may be tax-resident in
     * multiple countries (e.g., cross-border workers, dual residents).
     * The fiscal engine will apply the rules of each country independently.
     */
    taxResidenceCountries?: string[];

    /** Number of fiscal shares (parts) in the household (e.g., 1, 1.5, 2, 2.5, 3) */
    fiscalShares?: number;
    /** Estimated marginal tax rate bracket (for quick estimations) */
    estimatedTMI?: number;
    /** Marital/family status */
    familyStatus?: 'single' | 'married' | 'pacs' | 'divorced' | 'widowed';
    /** Total household taxable income (hors revenus capitaux) for PFU vs Barème comparison */
    otherTaxableIncome?: number;
    /** Whether the user has already opted for Barème (2OP) */
    hasOpted2OP?: boolean;
    /** Capital loss carryforward from previous years, by year */
    lossCarryforwards?: Record<string, number>;
    /** Income year of the tax notice the carried losses come from */
    lossCarryforwardsAsOf?: string;

    /**
     * French department of residence (e.g. '75', '13', '69', '2A', or 'non_resident')
     * Determines the specific online declaration deadline (Zone 1, 2, or 3).
     */
    department?: string;

    /**
     * Resolved French tax zone based on department
     */
    taxZone?: 'zone_1' | 'zone_2' | 'zone_3' | 'non_resident';

    /**
     * Jurisdiction whose rules apply (Epic E55 — TGLA-352). Supersedes `taxResidenceCountries[0]`; the flat French
     * fields above are still written alongside, for the pages that read them until the new engine replaces them.
     */
    jurisdiction?: TaxJurisdictionId;
    /** Department (France) or nation (United Kingdom) */
    subdivisionId?: string;
    /** Answers of each jurisdiction's profile, kept when the user switches */
    byJurisdiction?: { FR?: FrTaxProfile; UK?: UkTaxProfile };
}

/** Jurisdictions the tax module knows (Epic E55). */
export type TaxJurisdictionId = 'FR' | 'UK';

/** French household, for the barème and the PFU / barème comparison. */
export interface FrTaxProfile {
    familyStatus?: 'single' | 'married' | 'pacs' | 'divorced' | 'widowed';
    fiscalShares: number;
    /** Household taxable income other than investment income */
    otherTaxableIncome: number;
    /** Option for the barème (box 2OP) */
    hasOpted2OP: boolean;
    /** Net securities losses of earlier years still to use, by the year they arose (usable for 10 years) */
    lossCarryforwards?: Record<string, number>;
    /** Income year of the tax notice these amounts come from; later years are read from the journal */
    lossCarryforwardsAsOf?: string;
}

/** Where the user lived for tax, when it was not in the country all year: away, arrived or left on a day. */
export interface ResidenceYear {
    status?: 'abroad' | 'arrived' | 'left';
    /** First day of residence after an arrival, last one before a departure */
    date?: string;
    /** Lives abroad and keeps the personal allowances */
    allowances?: boolean;
    /** In the first years after a long time abroad: a country may leave their foreign income alone */
    newcomer?: boolean;
}

/** UK taxpayer, for the income tax band that sets the CGT, dividend and savings rates. */
export interface UkTaxProfile {
    /** Taxable income other than savings, dividends and gains (salary, pension, rent), before the personal allowance */
    otherTaxableIncome: number;
    /** Capital losses of earlier years still to use */
    capitalLossesBroughtForward: number;
    /** From the household of the year, never stored here */
    residence?: ResidenceYear;
}

/**
 * Fiscal calendar dates and sync metadata
 */
export interface FiscalCalendarData {
    year: string;
    declarationYear: string;
    ifuReceptionStart: string;
    ifuReceptionEnd: string;
    declarationOpening: string;
    paperDeclarationDeadline: string;
    declarationDeadline: string;
    zoneDeadlines: {
        zone1: string; // 01 to 19 & non-residents
        zone2: string; // 20 to 54
        zone3: string; // 55 to 976 (incl. Paris, DOM)
    };
    taxNoticeDate: string;
    /** Last day to correct the return online once the notice is there */
    correctionEnd: string;
    yearEndDeadline: string;
    source: 'online' | 'computed';
    lastUpdated: string;
}


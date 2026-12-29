import { Transaction } from '../types';
import { UnifiedTransaction, Account, Institute, Instrument, TransactionType } from '../types';
import { db } from './db';
import { resolveQuantity } from './portfolio/positionLedger';
import { instrumentPositionType } from './portfolio/assetTypeMapping';

/**
 * Helper to lookup entity by ID from either Map<string, T> or T[]
 */
function lookupEntity<T extends { id: string }>(
    container: T[] | Map<string, T> | undefined,
    id: string | undefined
): T | undefined {
    if (!id || !container) return undefined;
    if (container instanceof Map) return container.get(id);
    return container.find(x => x.id === id);
}

const SHOWN_TYPE: Record<Exclude<TransactionType, 'SWAP'>, Transaction['type']> = {
    BUY: 'Buy',
    SELL: 'Sell',
    DEPOSIT: 'Deposit',
    WITHDRAW: 'Withdrawal',
    INCOME: 'Income',
    EXPENSE: 'Fee',
    TRANSFER: 'Transfer',
    ADJUSTMENT: 'Adjustment',
    BALANCE_ADJUSTMENT: 'Adjustment',
    SNAPSHOT_ADJUSTMENT: 'Adjustment',
};

/** An exchange is two rows: the asset given reads as a sale, the one received as a purchase. */
const shownType = (row: UnifiedTransaction): Transaction['type'] =>
    row.type === 'SWAP' ? (parseFloat(row.quantity || '0') < 0 ? 'Sell' : 'Buy') : SHOWN_TYPE[row.type] ?? 'Adjustment';

/**
 * Convert UnifiedTransaction to legacy Transaction format.
 * Uses the Instrument entity for asset classification and symbol resolution.
 * Supports pre-built Map lookups or arrays for O(1) performance during batch conversions.
 */
export function convertToLegacyTransaction(
    unified: UnifiedTransaction,
    accounts: Account[] | Map<string, Account>,
    institutes: Institute[] | Map<string, Institute>,
    instruments?: Instrument[] | Map<string, Instrument>
): Transaction {
    // Find account and institute for source info using O(1) Map lookup when available
    let account = lookupEntity(accounts, unified.accountId);
    if (!account) {
        account = lookupEntity(accounts, unified.batchId);
    }
    const institute = account ? lookupEntity(institutes, account.instituteId) : null;

    // Resolve instrument for asset classification
    let instrument: Instrument | undefined;
    if (unified.instrumentId) {
        instrument = instruments
            ? lookupEntity(instruments, unified.instrumentId)
            : db.getInstrumentById(unified.instrumentId);
    }

    // Asset class from instrument type; a metal-backed ETC is counted with precious metals
    const assetClass = instrumentPositionType(instrument);

    const symbol = instrument?.marketIdentifier.symbol || unified.assetSymbol || '';

    const qty = resolveQuantity(unified);
    const price = parseFloat(unified.priceUnit || '0');
    const amount = Math.abs(parseFloat(unified.amountPrimary || '0'));
    const fee = parseFloat(unified.feeAmount || '0');
    const unpriced = !unified.priceUnit && amount === 0 && qty > 0;

    return {
        id: unified.id,
        date: unified.transactionDate.split('T')[0],
        source: institute?.name || 'Import',
        type: shownType(unified),
        instrument: instrument?.name || unified.label || symbol || 'Unknown',
        symbol,
        amount: qty,
        price: price || (qty > 0 ? amount / qty : 0),
        total: amount || qty * price,
        ...(unpriced ? { unpriced } : {}),
        fees: Math.abs(fee),
        // A row's amounts are in its own currency, else in its account's (as the tax engine reads them)
        currency: (unified.originalCurrency || account?.defaultCurrency || instrument?.denominationCurrency || unified.feeAsset || 'USD').toUpperCase(),
        assetClass,
        status: 'Completed',
        bankName: institute?.name,
        accountName: account?.name
    };
}

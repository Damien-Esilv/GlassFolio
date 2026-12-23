/**
 * What a trade on a crypto exchange moves (Epic E55 — TGLA-360). Paid in a currency, it is a purchase or a sale. Paid in
 * another coin, it is an exchange: the line of the file names the coin traded and says what was paid or received for it,
 * so it writes both coins. A fee paid in coins takes them out of the account: it is an operation of its own. Pure functions.
 */
import { VALID_CRYPTO_SYMBOLS, VALID_FIAT_CURRENCIES } from '../../types/types.backend';
import type { UnifiedTransaction } from '../../types/types.backend';
import { decimalText } from '../../utils/decimal';
import { STABLECOINS } from '../portfolio/positionLedger';

export type RowDraft = Partial<UnifiedTransaction>;

/** Currencies the exchanges quote that GlassFolio does not convert: they are not coins either. */
const OTHER_CURRENCIES: ReadonlySet<string> = new Set([
    'AED', 'ARS', 'BGN', 'CLP', 'COP', 'CZK', 'HUF', 'IDR', 'ILS', 'ISK', 'KES', 'KZT', 'MAD', 'MYR', 'NGN', 'PEN', 'PHP',
    'PKR', 'RON', 'RUB', 'SAR', 'THB', 'TRY', 'TWD', 'UAH', 'VND',
]);
const EURO_STABLECOINS: ReadonlySet<string> = new Set(['EURC', 'EURT']);
/** Coins that pay for the others: a unit or a column that names one of them says what a trade was paid in. */
const PAYMENT_COINS: readonly string[] = [...STABLECOINS, 'BTC', 'ETH', 'BNB'];
const KNOWN_COINS: ReadonlySet<string> = new Set([...VALID_CRYPTO_SYMBOLS, ...PAYMENT_COINS]);

export const isCurrency = (symbol: string): boolean => (VALID_FIAT_CURRENCIES as readonly string[]).includes(symbol) || OTHER_CURRENCIES.has(symbol);
const isCoin = (symbol: string): boolean => /^[A-Z0-9]{1,15}$/.test(symbol) && !isCurrency(symbol);

/** The currency a stablecoin follows, one for one; undefined for any other asset. */
export const pegOf = (symbol: string): string | undefined => {
    if (!STABLECOINS.has(symbol)) return undefined;
    return EURO_STABLECOINS.has(symbol) ? 'EUR' : 'USD';
};

/** The coin a header or a cell names as its unit: "Total_USDT", "Amount (USDC)", "USDT". */
export function paymentCoinIn(text: string | undefined): string | undefined {
    const words = text?.toUpperCase().split(/[^A-Z0-9]+/) ?? [];
    return PAYMENT_COINS.find(coin => words.includes(coin));
}

export interface Trade {
    /** The row as the file gives it */
    parsed: RowDraft;
    side: 'BUY' | 'SELL';
    /** The coin or the currency the trade is paid in, when the file names it */
    payment?: string;
    /** What the file says was paid or received; null when it says nothing */
    amount: number | null;
    /** The account is held at an exchange or in a wallet: what is not a currency there is a coin */
    cryptoAccount: boolean;
    accountCurrency?: string;
}

export interface TradeRows {
    parsed: RowDraft;
    /** What the same line also moves: the other coin of an exchange, the coins of a fee. Empty when the file does not say. */
    also: RowDraft[];
}

const magnitude = (value: string | undefined): number => Math.abs(parseFloat(value ?? '')) || 0;

/**
 * How much of the other coin a trade moved: the amount of the file, unless it includes the fee (or is in another unit).
 * The quantity times the price then says it.
 */
function quantityPaid(quantity: number, price: number, amount: number, fee: number): number {
    const priced = quantity * price;
    if (amount > 0 && (priced === 0 || Math.abs(amount - priced) <= (fee > 0 ? fee / 2 : priced / 100))) return amount;
    return priced;
}

/** One unit of an asset, in a currency */
export interface UnitValue {
    price: number;
    currency?: string;
}

/** Amounts in the currency of the account do not repeat it. */
const ownCurrency = (currency: string | undefined, accountCurrency: string | undefined): string | undefined => (currency === accountCurrency ? undefined : currency);

/** A value for a quantity of coins: none when nothing says what one is worth. */
export const valued = (count: number, unit: UnitValue | undefined, accountCurrency: string | undefined): RowDraft => (unit
    ? { amountPrimary: decimalText(count * unit.price), priceUnit: decimalText(unit.price), originalCurrency: ownCurrency(unit.currency, accountCurrency) }
    : { amountPrimary: '0', priceUnit: undefined, originalCurrency: undefined });

/** What every row of a line of the file has in common. */
export const sharedFields = (parsed: RowDraft): RowDraft => ({
    transactionDate: parsed.transactionDate,
    valueDate: parsed.valueDate,
    rawType: parsed.rawType,
    rawLabel: parsed.rawLabel,
    sourceOrigin: parsed.sourceOrigin,
    isSynthetic: false,
    isFiscal: true,
    sourceMode: parsed.sourceMode,
});

/** Coins spent on a fee: they leave the account. A stablecoin is worth its currency when the trade does not price it. */
export function feeRow(shared: RowDraft, symbol: string, quantity: number, unit: UnitValue | undefined, accountCurrency: string | undefined): RowDraft {
    const peg = pegOf(symbol);
    return {
        ...shared, type: 'EXPENSE', subType: 'NETWORK_FEE', assetSymbol: symbol, quantity: decimalText(quantity),
        ...valued(quantity, unit ?? (peg ? { price: 1, currency: peg } : undefined), accountCurrency),
    };
}

/** What each coin of an exchange was worth, when one of the two follows a currency: both sides have the same value. */
export function exchangeValues(asset: { symbol: string; quantity: number }, other: { symbol: string; quantity: number }): Record<string, UnitValue | undefined> {
    const reference = pegOf(other.symbol) ? other : asset;
    const currency = pegOf(reference.symbol);
    if (!currency) return {};
    return { [asset.symbol]: { price: reference.quantity / asset.quantity, currency }, [other.symbol]: { price: reference.quantity / other.quantity, currency } };
}

/** "Converted 0.001 BTC to 0.0256 ETH": Coinbase only names the coin received in its notes. */
const CONVERSION_NOTE = /^converted\s+[\d.,]+\s+\w+\s+to\s+([\d.,]+)\s+(\w+)\s*$/i;

/**
 * A conversion of Coinbase: its line is the coin given. What was kept on the way lies between the two values: the coin
 * given fetched the subtotal, the coin received was paid for with the total.
 */
export function conversionRows(parsed: RowDraft, accountCurrency: string | undefined): TradeRows {
    const given = magnitude(parsed.quantity);
    const fetched = magnitude(parsed.amountPrimary);
    const currency = parsed.originalCurrency ?? accountCurrency;
    const unit = (value: number, quantity: number): UnitValue | undefined => (value > 0 && quantity > 0 ? { price: value / quantity, currency } : undefined);
    const main: RowDraft = {
        ...parsed, type: 'SWAP', quantity: decimalText(-given), ...valued(given, unit(fetched, given), accountCurrency), feeAmount: undefined, feeAsset: undefined,
    };
    const [, count, symbol] = CONVERSION_NOTE.exec(parsed.rawLabel?.trim() ?? '') ?? [];
    const received = parseFloat((count ?? '').replace(/,/g, ''));
    if (!symbol || !(received > 0)) return { parsed: main, also: [] };
    return {
        parsed: main,
        also: [{
            ...sharedFields(parsed), type: 'SWAP', assetSymbol: symbol.toUpperCase(), quantity: decimalText(received),
            ...valued(received, unit(fetched + (fetched > 0 ? magnitude(parsed.feeAmount) : 0), received), accountCurrency),
        }],
    };
}

export function tradeRows({ parsed, side, payment, amount, cryptoAccount, accountCurrency }: Trade): TradeRows {
    const asset = parsed.assetSymbol ?? '';
    const quantity = magnitude(parsed.quantity);
    if (asset === '' || quantity === 0) return { parsed, also: [] };

    const coin = payment && payment !== asset && isCoin(payment) ? payment : undefined;
    // A file that gives no unit to its fee counts it in what pays for the trade
    const feeAsset = parsed.feeAsset ?? coin;
    const feeInCoins = feeAsset !== undefined && isCoin(feeAsset) && (cryptoAccount || coin !== undefined || KNOWN_COINS.has(feeAsset));
    const fee = magnitude(parsed.feeAmount);
    const paid = coin ? quantityPaid(quantity, magnitude(parsed.priceUnit), Math.abs(amount ?? 0), feeAsset === coin ? fee : 0) : 0;

    const shared = sharedFields(parsed);
    let main: RowDraft = parsed;
    const also: RowDraft[] = [];
    let units: Record<string, UnitValue | undefined> = {};
    if (coin && paid > 0 && isCurrency(asset)) {
        // The pair starts with a currency: selling euros for a stablecoin is buying the stablecoin
        units = { [coin]: { price: quantity / paid, currency: asset } };
        main = { ...parsed, type: side === 'SELL' ? 'BUY' : 'SELL', assetSymbol: coin, quantity: decimalText(paid), ...valued(paid, units[coin], accountCurrency) };
    } else if (coin && paid > 0) {
        units = exchangeValues({ symbol: asset, quantity }, { symbol: coin, quantity: paid });
        const sign = side === 'BUY' ? 1 : -1;
        main = { ...parsed, type: 'SWAP', quantity: decimalText(sign * quantity), ...valued(quantity, units[asset], accountCurrency) };
        also.push({ ...shared, type: 'SWAP', assetSymbol: coin, quantity: decimalText(-sign * paid), ...valued(paid, units[coin], accountCurrency) });
    } else if (magnitude(parsed.priceUnit) > 0) {
        units = { [asset]: { price: magnitude(parsed.priceUnit), currency: parsed.originalCurrency ?? accountCurrency } };
    }

    if (!feeInCoins) return { parsed: main, also };
    if (fee > 0) also.push(feeRow(shared, feeAsset, fee, units[feeAsset], accountCurrency));
    return { parsed: { ...main, feeAmount: undefined, feeAsset: undefined }, also };
}

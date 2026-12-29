/**
 * Statements of crypto exchanges (Epic E55 — TGLA-360): Binance transaction history, Kraken ledgers. They write one line
 * per coin moved, with its sign: a purchase is a line for the coin received, one for what paid for it, one for the fee.
 * The lines of one operation are read together and make one line of the import. Moves inside the exchange change
 * nothing, and what the exchange pays in coins is an income that joins the position. Pure functions.
 */
import type { TransactionSubType } from '../../types/types.backend';
import { decimalText } from '../../utils/decimal';
import { STABLECOINS } from '../portfolio/positionLedger';
import { exchangeValues, feeRow, isCurrency, sharedFields, valued, type RowDraft, type UnitValue } from './exchangeTrades';
import { COST_UNKNOWN, normalizeRow, type CoinStatement, type NormalizedRow, type RowContext } from './rowNormalizer';

/** What an exchange pays in coins (or in a currency), and the income it is. */
const INCOMES = {
    interest: 'INTEREST',
    staking: 'STAKING_REWARD',
    airdrop: 'AIRDROP',
    mining: 'MINING_REWARD',
    cashback: 'CASHBACK',
    bonus: 'OTHER',
} as const satisfies Record<string, TransactionSubType>;

type Meaning =
    /** A coin bought or sold */
    | 'trade'
    /** What pays for a trade, or a conversion: only the sign tells the direction */
    | 'exchange'
    | 'fee'
    /** Between the wallets of the exchange, or in and out of its savings products */
    | 'internal'
    /** In or out of the exchange */
    | 'move'
    /** Paid with the card of the exchange */
    | 'spending'
    /** Borrowed on margin, or paid back */
    | 'loan'
    /** Gain or loss of a contract */
    | 'result'
    /** Coins handed out, or taken back (a project that changes its coin does both at once) */
    | 'grant'
    | keyof typeof INCOMES;

/** The words of the Binance statement, as its exports write them. */
const BINANCE_LABELS: Record<string, Meaning> = Object.fromEntries((Object.entries({
    trade: ['Buy', 'Sell', 'Transaction Buy', 'Transaction Sold'],
    exchange: [
        'Transaction Related', 'Transaction Spend', 'Transaction Revenue', 'Binance Convert', 'Large OTC trading', 'Buy Crypto With Card',
        'Asset Conversion Transfer', 'Futures Convert', 'Small Assets Exchange', 'Small Assets Exchange BNB', 'ETH 2.0 Staking', 'Leverage Token Redemption',
        'Stablecoins Auto-Conversion', 'Swap Farming Transaction', 'Liquid Swap Buy', 'Liquid Swap Sell', 'Auto-Invest Transaction',
        'Token Swap - Distribution', 'Token Swap - Redenomination/Rebranding',
    ],
    fee: ['Fee', 'Transaction Fee', 'BNB Fee Deduction'],
    internal: [
        'transfer_in', 'transfer_out', 'Savings purchase', 'Savings Principal redemption', 'POS savings purchase', 'POS savings redemption',
        'Staking Purchase', 'Staking Redemption', 'Launchpad Subscribe', 'Liquid Swap Add', 'Liquid Swap Add/Sell', 'Liquidity Farming Remove',
    ],
    move: ['Deposit', 'Fiat Deposit', 'Fiat OCBS - Add Fiat and Fees', 'Buy Crypto', 'Withdraw', 'Fiat Withdraw', 'Fiat Withdrawal', 'Send', 'Receive', 'Crypto Box'],
    spending: ['Binance Card Spending'],
    result: [
        'Realize profit and loss', 'Realized Profit and Loss', 'Funding Fee', 'Insurance Fund Compensation', 'Insurance Fund Refund',
        'Asset Recovery', 'Leveraged Coin Consolidation',
    ],
    grant: ['Distribution', 'Asset - Transfer'],
    interest: ['Savings Interest', 'Pool Distribution', 'Savings Distribution', 'Launchpool Interest'],
    staking: ['POS savings interest', 'Liquid Swap rewards', 'DOT Slot Auction Rewards', 'Launchpool Earnings Withdrawal', 'BNB Vault Rewards', 'Swap Farming Rewards'],
    airdrop: ['Cash Voucher distribution', 'Campaign Related Reward', 'HODLer Airdrops Distribution', 'Megadrop Rewards', 'Mission Reward Distribution'],
    mining: ['Super BNB Mining'],
    bonus: ['Commission History', 'Referrer rebates', 'Commission Rebate', 'Commission Fee Shared With You', 'Referral Kickback', 'Referral Commission'],
    cashback: ['Binance Card Cashback'],
} satisfies Partial<Record<Meaning, string[]>>) as [Meaning, string[]][]).flatMap(([meaning, labels]) => labels.map(label => [label.toLowerCase(), meaning])));

/** Exchanges add products all the time: the words that say what a line is when its label is not listed, the most telling first. */
const TELLING_WORDS: readonly (readonly [RegExp, Meaning])[] = [
    [/\btransfer between\b|\baccount transfer\b/, 'internal'],
    [/\bairdrops?\b/, 'airdrop'],
    [/\b(?:loan|repayment)\b/, 'loan'],
    [/\b(?:subscription|redemption|subscribe)\b/, 'internal'],
    [/\binterest\b/, 'interest'],
    [/\b(?:staking|earn)\b.*\brewards?\b/, 'staking'],
    [/\bcashback\b/, 'cashback'],
    [/\b(?:rewards?|bonus|rebates?|kickback)\b/, 'bonus'],
    [/\b(?:convert|conversion)\b/, 'exchange'],
];

/** The ledger of Kraken says it in two columns, `type` and `subtype`. */
const KRAKEN_TYPES: Record<string, Meaning> = {
    trade: 'exchange', settled: 'exchange', sale: 'exchange', spend: 'exchange', receive: 'exchange', conversion: 'exchange', nfttrade: 'exchange',
    deposit: 'move', withdrawal: 'move', staking: 'staking', reward: 'bonus', dividend: 'bonus', 'invite bonus': 'bonus', nftrebate: 'bonus',
    margin: 'result', rollover: 'result', adjustment: 'grant', credit: 'grant', custodytransfer: 'internal',
};

function krakenMeaning(type: string, subtype: string): Meaning | undefined {
    if (type === 'earn') return subtype === 'reward' ? 'interest' : 'internal';
    if (type === 'transfer') return subtype.includes('airdrop') ? 'airdrop' : /staking|spot|futures/.test(subtype) ? 'internal' : 'grant';
    return KRAKEN_TYPES[type];
}

/** What the words of a line mean; undefined when only the general reading of a file can say something of it. */
function meaningOf(label: string, subtype: string, read: NormalizedRow, kraken: boolean): Meaning | undefined {
    const text = label.trim().replace(/\s+/g, ' ').toLowerCase();
    const known = kraken ? krakenMeaning(text, subtype.trim().toLowerCase()) : BINANCE_LABELS[text] ?? TELLING_WORDS.find(([words]) => words.test(text))?.[1];
    if (known || read.issues.some(issue => issue.code === 'TYPE_UNRECOGNIZED')) return known;
    const { type } = read.parsed;
    if (type === 'BUY' || type === 'SELL') return 'trade';
    return type === 'SWAP' ? 'exchange' : type === 'EXPENSE' ? 'fee' : undefined;
}

/** One line of the import: a row of the file, with what the rows read with it add. */
export interface ReadLine {
    row: string[];
    rowIndex: number;
    normalized: NormalizedRow;
}

/** A line of a statement that moves something */
interface Line extends ReadLine {
    meaning?: Meaning;
    symbol: string;
    /** Units moved: negative when they leave */
    change: number;
    /** Units the exchange took on top, in the same asset (Kraken) */
    fee: number;
    /** What the lines of one operation share */
    operation?: string;
    /** Else the second of the line, and the kind of lines it can be read with */
    second?: { at: number; kind: string };
}

/** What an exchange moves of one asset: its lines added up, named by the largest (equal seconds have no fixed order) */
interface Leg {
    symbol: string;
    change: number;
    line: Line;
}

/** The legs of one exchange, those received first */
type Exchange = Leg[];

/** Units paid as fees, by asset */
type Fees = Map<string, number>;

const addFee = (fees: Fees, symbol: string, quantity: number): Fees => (quantity > 0 ? fees.set(symbol, (fees.get(symbol) ?? 0) + quantity) : fees);

/** Reads a line of a statement, or null when it moves nothing. Kraken also lists operations that are not final: they have no id. */
function readLine(line: ReadLine, statement: CoinStatement): Line | null {
    const { parsed, hashParts, rawDate } = line.normalized;
    const cell = (index: number | undefined): string => (index === undefined ? '' : (line.row[index] ?? '').trim());
    if (statement.kraken && cell(statement.id) === '') return null;

    const change = parseFloat(hashParts.amount) || 0;
    const fee = statement.kraken ? Math.abs(parseFloat(parsed.feeAmount ?? '')) || 0 : 0;
    const isReadable = parsed.quantity !== undefined && parsed.assetSymbol !== undefined && parsed.transactionDate !== undefined;
    if (isReadable && change === 0 && fee === 0) return null;

    const meaning = isReadable ? meaningOf(parsed.rawType ?? '', cell(statement.subtype), line.normalized, statement.kraken) : undefined;
    const saysTheSecond = /\d{1,2}:\d{2}:\d{2}|^\d{10,13}/.test(rawDate.trim());
    return {
        ...line,
        meaning,
        symbol: parsed.assetSymbol ?? '',
        change,
        fee,
        operation: cell(statement.operation) || undefined,
        // A fee of futures is not the fee of a purchase made in the same second, nor are coins handed out a part of it
        ...(saysTheSecond && isReadable
            ? { second: { at: Math.floor(Date.parse(parsed.transactionDate ?? '') / 1000), kind: meaning === 'grant' ? 'grant' : /futures/i.test(cell(statement.wallet)) ? 'futures' : 'spot' } }
            : {}),
    };
}

const isFee = (line: Line): boolean => line.meaning === 'fee';
const isLeg = (line: Line): boolean => line.meaning === 'trade' || line.meaning === 'exchange' || line.meaning === 'grant';

/** The lines of each operation: those that share a reference, else a second (or two in a row, when each has one half of it). */
function groupsOf(lines: Line[]): Line[][] {
    const groups = new Map<string, Line[]>();
    const keyOf = ({ kind, at }: { kind: string; at: number }): string => `${kind}:${at}`;
    for (const line of [...lines].sort((a, b) => (a.second?.at ?? 0) - (b.second?.at ?? 0))) {
        const key = line.operation ? `ref:${line.operation}` : line.second ? keyOf(line.second) : `row:${line.rowIndex}`;
        groups.set(key, [...(groups.get(key) ?? []), line]);
    }
    const isHalf = (group: Line[], sign: number): boolean => {
        const legs = group.filter(isLeg);
        return legs.length > 0 && legs.every(line => Math.sign(line.change) === sign);
    };
    for (const [key, group] of groups) {
        const { operation, second } = group[0];
        if (operation || !second) continue;
        const nextKey = keyOf({ ...second, at: second.at + 1 });
        const next = groups.get(nextKey);
        if (!next || ![1, -1].some(sign => isHalf(group, sign) && isHalf(next, -sign))) continue;
        groups.set(key, [...group, ...next]);
        groups.delete(nextKey);
    }
    return [...groups.values()];
}

function legsOf(lines: Line[]): Leg[] {
    const legs = new Map<string, Leg>();
    for (const line of lines) {
        const leg = legs.get(line.symbol);
        const isLargest = !leg || Math.abs(line.change) > Math.abs(leg.line.change);
        legs.set(line.symbol, { symbol: line.symbol, change: (leg?.change ?? 0) + line.change, line: isLargest ? line : leg.line });
    }
    return [...legs.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/**
 * The exchanges a group of lines makes: usually one. An asset that is on both sides tells two trades of the same second
 * apart. Undefined when nothing does.
 */
function exchangesOf(lines: Line[]): Exchange[] | undefined {
    const received = legsOf(lines.filter(line => line.change > 0));
    const given = legsOf(lines.filter(line => line.change < 0));
    const shared = new Set(received.filter(leg => given.some(other => other.symbol === leg.symbol)).map(leg => leg.symbol));
    const only = (legs: Leg[]): Leg[] => legs.filter(leg => !shared.has(leg.symbol));
    const both = (legs: Leg[]): Leg[] => legs.filter(leg => shared.has(leg.symbol));

    let exchanges: Exchange[] = [];
    if (shared.size === 0) {
        exchanges = [[...received, ...given]];
    } else if (shared.size === 1 && only(received).length > 0 && only(given).length > 0) {
        exchanges = [[...both(received), ...only(given)], [...only(received), ...both(given)]];
    } else if (shared.size === 1) {
        // A part of it came back: only the difference moved
        const [back] = both(received);
        const [out] = both(given);
        exchanges = [[...only(received), ...only(given), { ...(back.change > -out.change ? back : out), change: back.change + out.change }]];
    } else if (shared.size === 2 && received.length === 2 && given.length === 2) {
        // The same pair bought and sold: both sides have the same two assets, in the same order
        exchanges = [[received[0], given[1]], [received[1], given[0]]];
    }
    // What a currency pays for has to be a single asset, or nothing says what each one cost
    const isTold = (legs: Exchange): boolean =>
        legs.some(leg => leg.change > 0) && legs.some(leg => leg.change < 0) && (legs.length === 2 || !legs.some(leg => isCurrency(leg.symbol)));
    return exchanges.length > 0 && exchanges.every(isTold) ? exchanges : undefined;
}

/** The asset an exchange is about: a coin rather than what pays for it, received rather than given. */
const tradedLeg = (legs: Exchange): Leg =>
    legs.find(leg => !isCurrency(leg.symbol) && !STABLECOINS.has(leg.symbol)) ?? legs.find(leg => !isCurrency(leg.symbol)) ?? legs[0];

/** What a quantity is when nothing says what it is worth: a currency is worth itself. */
const moved = (symbol: string, change: number, accountCurrency?: string): RowDraft => (isCurrency(symbol)
    ? { quantity: decimalText(Math.abs(change)), amountPrimary: decimalText(change), priceUnit: '1', originalCurrency: symbol === accountCurrency ? undefined : symbol }
    : { quantity: decimalText(Math.abs(change)), ...valued(0, undefined, accountCurrency) });

/** The row of a line, once its meaning is known. */
function rowOf(line: Line, fields: RowDraft): RowDraft {
    const { costBasisUnknown: _costBasisUnknown, ...metadata } = line.normalized.parsed.metadata ?? {};
    return { ...line.normalized.parsed, subType: undefined, feeAmount: undefined, feeAsset: undefined, ...fields, metadata: { ...metadata, ...fields.metadata } };
}

const feeRows = (shared: RowDraft, fees: Fees, units: Record<string, UnitValue | undefined>, accountCurrency?: string): RowDraft[] =>
    [...fees].map(([symbol, quantity]) => (isCurrency(symbol)
        ? { ...shared, type: 'EXPENSE', subType: 'OTHER', assetSymbol: symbol, ...moved(symbol, -quantity, accountCurrency), metadata: { inKind: true } }
        : feeRow(shared, symbol, quantity, units[symbol], accountCurrency)));

/** What a line that is an operation by itself does; undefined when its words say no more than those of any other file. */
function operationOf({ meaning, normalized, symbol }: Line, change: number, isSigned: boolean): RowDraft | undefined {
    const isIn = change > 0;
    const isMoney = isCurrency(symbol);
    const move: RowDraft = { type: isIn ? 'DEPOSIT' : 'WITHDRAW' };
    const paid = (subType: TransactionSubType): RowDraft => ({ type: isIn ? 'INCOME' : 'EXPENSE', subType: isIn ? subType : 'OTHER', metadata: { inKind: true } });

    switch (meaning) {
        case undefined:
            return undefined;
        case 'trade':
        case 'exchange': {
            if (!isSigned) return undefined;
            if (isMoney) return move;
            const { type, subType } = normalized.parsed;
            if (meaning === 'trade' && type === (isIn ? 'BUY' : 'SELL')) return { type };
            return { type: 'SWAP', quantity: decimalText(change), subType: subType === 'DUST_CONVERSION' ? subType : undefined };
        }
        case 'fee':
            return isIn || isMoney ? paid('OTHER') : { type: 'EXPENSE', subType: 'NETWORK_FEE' };
        case 'internal':
            return { type: 'TRANSFER', subType: isIn ? 'TRANSFER_IN' : 'TRANSFER_OUT' };
        case 'move':
            return isSigned ? move : undefined;
        case 'spending':
            return isIn || isMoney ? move : { type: 'SELL' };
        case 'loan':
            // Borrowed coins are there without having been bought
            return { type: 'BALANCE_ADJUSTMENT', isFiscal: false, metadata: { reconciliationType: isIn ? 'increase' : 'decrease' } };
        case 'grant':
            return isIn ? paid('AIRDROP') : move;
        case 'result':
            return paid('OTHER');
        default:
            return paid(INCOMES[meaning]);
    }
}

function readAlone(line: Line, fees: Fees, isSigned: boolean, accountCurrency?: string): ReadLine {
    const { meaning, normalized, symbol } = line;
    const isMoney = isCurrency(symbol);
    // What is taken on top is a part of an amount of money, or of an income; elsewhere it is a row of its own
    const isIncluded = isMoney || (meaning !== undefined && meaning in INCOMES);
    if (!isIncluded) addFee(fees, symbol, line.fee);
    // A file without signs writes what leaves as a positive number: these words say that it does
    const change = (!isSigned && (meaning === 'fee' || meaning === 'spending') ? -1 : 1) * line.change - (isIncluded ? line.fee : 0);
    const operation = operationOf(line, change, isSigned);
    if (!operation) return line;

    const also = feeRows(sharedFields(normalized.parsed), fees, {}, accountCurrency);
    const isUnpriced = !isMoney && (operation.type === 'BUY' || operation.type === 'SELL' || operation.type === 'DEPOSIT');
    const parsed = rowOf(line, { ...moved(symbol, change, accountCurrency), ...operation, ...(isUnpriced ? { metadata: { costBasisUnknown: true } } : {}) });
    // A line that only took a fee is that fee
    if (change === 0 && also.length > 0) return { ...line, normalized: { ...normalized, parsed: rowOf(line, also[0]), issues: [] } };
    return {
        ...line,
        normalized: {
            ...normalized,
            parsed,
            // Even without its other half, an exchange has a direction: what comes with it is an empty list
            ...(also.length > 0 || operation.type === 'SWAP' ? { also } : {}),
            issues: isUnpriced ? [{ ...COST_UNKNOWN }] : [],
        },
    };
}

function readExchange(legs: Exchange, fees: Fees, accountCurrency?: string): ReadLine {
    const main = tradedLeg(legs);
    const others = legs.filter(leg => leg !== main);
    const size = (leg: Leg): { symbol: string; quantity: number } => ({ symbol: leg.symbol, quantity: Math.abs(leg.change) });
    const money = isCurrency(main.symbol) ? undefined : others.find(leg => isCurrency(leg.symbol));
    const units: Record<string, UnitValue | undefined> = money
        ? { [main.symbol]: { price: Math.abs(money.change / main.change), currency: money.symbol } }
        : others.length === 1 ? exchangeValues(size(main), size(others[0])) : {};
    // One moment for the whole exchange, even when its halves are a second apart
    const [transactionDate] = legs.flatMap(leg => leg.line.normalized.parsed.transactionDate ?? []).sort();
    const { parsed } = main.line.normalized;
    const isDust = parsed.subType === 'DUST_CONVERSION';

    const fieldsOf = (leg: Leg): RowDraft => {
        // A fee in money is a part of the money that moved
        if (isCurrency(leg.symbol)) {
            const change = leg.change - (fees.get(leg.symbol) ?? 0);
            return { type: change > 0 ? 'DEPOSIT' : 'WITHDRAW', ...moved(leg.symbol, change, accountCurrency), transactionDate };
        }
        const value = { ...valued(Math.abs(leg.change), units[leg.symbol], accountCurrency), transactionDate };
        if (!money) return { type: 'SWAP', quantity: decimalText(leg.change), ...value };
        const fee = fees.get(money.symbol);
        return { type: leg.change > 0 ? 'BUY' : 'SELL', quantity: decimalText(Math.abs(leg.change)), ...value, ...(fee ? { feeAmount: decimalText(fee), feeAsset: money.symbol } : {}) };
    };
    const coinFees = new Map([...fees].filter(([symbol]) => !legs.some(leg => leg.symbol === symbol && isCurrency(symbol))));
    return {
        ...main.line,
        normalized: {
            ...main.line.normalized,
            parsed: rowOf(main.line, { ...fieldsOf(main), ...(isDust ? { subType: 'DUST_CONVERSION' } : {}) }),
            also: [
                ...others.map(leg => ({ ...sharedFields(leg.line.normalized.parsed), assetSymbol: leg.symbol, ...fieldsOf(leg) })),
                ...feeRows({ ...sharedFields(parsed), transactionDate }, coinFees, units, accountCurrency),
            ],
            issues: [],
            currencyCode: money?.symbol,
            isCoin: !isCurrency(main.symbol),
        },
    };
}

/** Reads the lines of a statement, those of one operation together. */
function readStatement(rows: ReadLine[], statement: CoinStatement, accountCurrency?: string): ReadLine[] {
    const lines = rows.flatMap(row => readLine(row, statement) ?? []);
    // Without a negative line the file does not tell directions: its words do, as in any other file
    const isSigned = lines.some(line => line.change < 0);
    const alone = (line: Line, fees: Fees = new Map()): ReadLine => readAlone(line, fees, isSigned, accountCurrency);
    if (!isSigned) return lines.map(line => alone(line));

    const readGroup = (group: Line[]): ReadLine[] => {
        const legs = group.filter(isLeg);
        const exchanges = exchangesOf(legs);
        // The fee of a line without its other half is still its fee
        const owners = exchanges ?? (legs.length === 1 ? [legsOf(legs)] : []);
        if (owners.length === 0) return group.map(line => alone(line));

        // A fee is taken from what a trade brings; paid in another coin, it goes with the first one
        const fees = owners.map((): Fees => new Map());
        const paid = group.filter(line => isFee(line) && line.change < 0);
        for (const line of paid) addFee(fees[Math.max(0, owners.findIndex(owner => owner.some(leg => leg.symbol === line.symbol && leg.change > 0)))], line.symbol, -line.change);
        if (!exchanges) return [...legs.map(line => alone(line, fees[0])), ...group.filter(line => !isLeg(line) && !paid.includes(line)).map(line => alone(line))];
        for (const line of legs) addFee(fees[Math.max(0, owners.findIndex(owner => owner.some(leg => leg.symbol === line.symbol && leg.change * line.change > 0)))], line.symbol, line.fee);
        return [...exchanges.map((exchange, index) => readExchange(exchange, fees[index], accountCurrency)), ...group.filter(line => !isLeg(line) && !paid.includes(line)).map(line => alone(line))];
    };
    return [
        ...lines.filter(line => !isLeg(line) && !isFee(line)).map(line => alone(line)),
        ...groupsOf(lines.filter(line => isLeg(line) || isFee(line))).flatMap(readGroup),
    ].sort((a, b) => a.rowIndex - b.rowIndex);
}

/** Reads the rows of a file. Those of a statement of a crypto exchange are read together, one operation at a time. */
export function readLines(rows: string[][], ctx: RowContext): ReadLine[] {
    const lines = rows.map((row, rowIndex) => ({ row, rowIndex, normalized: normalizeRow(row, ctx) }));
    return ctx.statement ? readStatement(lines, ctx.statement, ctx.accountCurrency) : lines;
}

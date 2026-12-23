/**
 * Operations of a securities account or a PEA read by the bank worker (TGLA-360), as journal activities.
 *
 * What an operation was is only written in its label, and each bank fills the rest its own way: a gross or a net amount,
 * a security with or without its ISIN, no number of shares at all. This file reads them together, knowing the lines the
 * account holds. What cannot be read for sure is not guessed: the money it moved is given, without an activity, and the
 * positions of the bank (the source of truth) settle the rest.
 */
import type { NormalizedActivity } from '../../../types/connections';
import { decimalText } from '../../../utils/decimal';
import { normalizeText } from '../../cashflow/text';
import type { MarketOperation } from '../types';
import type { WoobMovedSecurity, WoobOperation } from '../woobClient';

/** A line the account holds, to name what an operation only half names. */
export interface KnownSecurity {
    isin?: string;
    symbol?: string;
    name?: string;
}

interface ReadContext {
    externalAccountId: string;
    currency: string;
    known: readonly KnownSecurity[];
}

/**
 * Words a bank puts in the name of an exchange-traded fund ("ISHARES MSCI WORLD SWAP PEA UCITS ETF"). Woob gives
 * no asset class: without this, an ETF waits for a market lookup and becomes a stock when it fails (TGLA-242).
 */
const ETF_NAME = /\b(ETF|UCITS|ETN|ETC|TRACKER)\b/i;

export const isEtfName = (name: string): boolean => ETF_NAME.test(name);

type OperationKind = 'buy' | 'sell' | 'dividend' | 'interest' | 'withheld' | 'fee' | 'split' | 'shares' | 'money';

/** The first of these words in the label says what the operation was (labels are read upper case, without accents). */
const KINDS: ReadonlyArray<readonly [OperationKind, RegExp]> = [
    ['shares', /\b(?:TRANSFERT|VIREMENT|LIVRAISON|RECEPTION|ENTREE|SORTIE|DEPOT|RETRAIT)\b.*\bTITRES?\b/],
    ['split', /\b(?:DIVISION|SPLIT|REGROUPEMENT|ATTRIBUTION (?:GRATUITE|D ACTIONS?))\b/],
    ['withheld', /\b(?:RETENUES? A LA SOURCE|WITHHOLDING|IMPOTS? SUR (?:LES )?DIVIDENDES?|TAXE SUR (?:LES )?DIVIDENDES?)\b/],
    ['fee', /\b(?:FRAIS|COMMISSIONS?|COURTAGES?|DROITS? DE GARDE|TAXES?|TTF|TVA|ABONNEMENT|COTISATIONS?|PRELEVEMENTS? SOCIAUX|CSG|CRDS|IMPOTS?)\b/],
    ['dividend', /\b(?:DIVIDENDES?|DIVIDENDS?|COUPONS?|CPN|DISTRIBUTION)\b/],
    ['interest', /\bINTERETS?\b/],
    ['buy', /\b(?:ACHATS?|ACH|SOUSCRIPTIONS?|BUY)\b/],
    ['sell', /\b(?:VENTES?|VTE|RACHATS?|CESSIONS?|SELL)\b/],
];
/** A bond or a fund paid back; without a security, it is only money. */
const PAID_BACK = /\bREMBOURSEMENTS?\b/;
const MONEY = /\b(?:VIREMENTS?|VIR|VERSEMENTS?|RETRAITS?|DEPOTS?|ALIMENTATION|APPORTS?|TRANSFERTS?|CHEQUES?)\b/;
/** Rights to subscribe are securities, not a subscription. */
const RIGHTS = /\bDROITS? (?:PREFERENTIELS? )?(?:DE SOUSCRIPTION|D ATTRIBUTION)\b/g;
const CANCELLED = /\b(?:ANNULATIONS?|ANNULEE?|CONTREPASSATIONS?|EXTOURNES?)\b/;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CENT = 0.005;
/** What a broker may take on an order: beyond, the price is not in the currency of the amount. */
const FEE_SHARE = 0.05;
const FEE_FLOOR = 20;
/** Shortest name two labels may share the start of (banks cut long names). */
const NAME_START = 8;

function figure(value: string | null | undefined): number | undefined {
    const number = value === null || value === undefined || value === '' ? Number.NaN : Number(value);
    return Number.isFinite(number) && number !== 0 ? number : undefined;
}

/** Sums of prices and fees carry the noise of binary arithmetic: money has cents, a price may have more. */
const money = (value: number): string => decimalText(Math.round(value * 1e6) / 1e6);

function kindOf(text: string, hasSecurity: boolean): OperationKind | undefined {
    const words = text.replace(RIGHTS, ' ');
    let first: { kind: OperationKind; at: number } | undefined;
    for (const [kind, pattern] of hasSecurity ? [...KINDS, ['sell', PAID_BACK] as const] : KINDS) {
        const at = words.search(pattern);
        if (at >= 0 && (!first || at < first.at)) first = { kind, at };
    }
    return first?.kind ?? (MONEY.test(words) ? 'money' : undefined);
}

/** The line of the account a security is, by its ISIN, its code, then its name (cut short or not). */
function knownLine(security: WoobMovedSecurity, name: string | undefined, known: readonly KnownSecurity[]): KnownSecurity | undefined {
    const isin = security.isin?.toUpperCase();
    if (isin) return known.find(line => line.isin?.toUpperCase() === isin);
    const code = security.code?.toUpperCase();
    const byCode = code ? known.find(line => line.symbol?.toUpperCase() === code) : undefined;
    const wanted = normalizeText(name);
    if (byCode || !wanted) return byCode;
    const exact = known.find(line => normalizeText(line.name) === wanted);
    if (exact || wanted.length < NAME_START) return exact;
    const close = known.filter(line => {
        const other = normalizeText(line.name);
        return other.length >= NAME_START && (other.startsWith(wanted) || wanted.startsWith(other));
    });
    return close.length === 1 ? close[0] : undefined;
}

const symbolFromName = (name: string): string => normalizeText(name).replace(/ /g, '-').slice(0, 24).replace(/-$/, '');

type SecurityFields = Pick<NormalizedActivity, 'isin' | 'symbol' | 'name' | 'instrumentType'>;

interface NamedSecurity {
    /** Undefined when nothing identifies it. */
    fields?: SecurityFields;
    /** Words of the label that name the security, not the operation. */
    words: string[];
}

function nameSecurity(security: WoobMovedSecurity, label: string, known: readonly KnownSecurity[]): NamedSecurity {
    const given = normalizeText(security.name);
    // Some modules give the label of the operation as the name of the security; others, a label that is only that name
    const isOperation = given !== '' && given === label && KINDS.some(([, pattern]) => label.search(pattern) === 0);
    const line = knownLine(security, isOperation ? undefined : security.name ?? undefined, known);
    const name = line?.name ?? (isOperation ? undefined : security.name ?? undefined);
    const isin = security.isin ?? line?.isin;
    const symbol = line?.symbol ?? (isin ? undefined : security.code ?? (name ? symbolFromName(name) || undefined : undefined));
    return {
        fields: isin || symbol ? { isin, symbol, name, instrumentType: name && isEtfName(name) ? 'etf' : undefined } : undefined,
        words: [isOperation ? '' : given, normalizeText(line?.name)].filter(Boolean),
    };
}

/** What was paid for one line, from what the bank gives of it. */
interface Trade {
    price: number;
    fee: number;
    /** Money paid or received, fees included. */
    net: number;
}

function priceTrade(buying: boolean, quantity: number, amount: number | undefined, unitValue: number | undefined, commission: number | undefined): Trade | undefined {
    const side = buying ? 1 : -1;
    const gross = unitValue === undefined ? undefined : quantity * unitValue;
    if (amount === undefined) {
        if (gross === undefined) return undefined;
        const fee = commission ?? 0;
        return { price: unitValue as number, fee, net: gross + side * fee };
    }
    if (gross !== undefined) {
        // The amount is before the fee, or it holds it
        if (commission !== undefined && Math.abs(amount - gross) <= CENT * 2) return { price: unitValue as number, fee: commission, net: gross + side * commission };
        const held = side * (amount - gross);
        if (held >= -CENT && held <= Math.max(FEE_FLOOR, gross * FEE_SHARE)) return { price: unitValue as number, fee: held > CENT ? held : 0, net: amount };
    }
    const fee = commission !== undefined && commission < amount ? commission : 0;
    return { price: (amount - side * fee) / quantity, fee, net: amount };
}

/** An operation and what its cancellation is matched on. */
interface Reading {
    operations: MarketOperation[];
    cancels: boolean;
    about: string;
}

function readOperation(operation: WoobOperation, ctx: ReadContext): Reading | undefined {
    if (!operation.id || !ISO_DAY.test(operation.date)) return undefined;
    const raw = (operation.raw || operation.label || '').trim();
    const label = normalizeText(raw);
    const stated = figure(operation.amount);
    const original = stated === undefined ? figure(operation.originalAmount) : undefined;
    const amount = stated ?? original;
    const currency = original !== undefined && operation.originalCurrency ? operation.originalCurrency : ctx.currency;

    const securities = operation.securities ?? [];
    const named = securities.map(security => nameSecurity(security, label, ctx.known));
    const text = named.flatMap(item => item.words).reduce((left, words) => left.replace(words, ' '), label);
    const kind = kindOf(text, securities.length > 0);
    if (amount === undefined && !securities.some(security => figure(security.quantity))) return undefined;

    const base = { day: operation.date, currency };
    const activityOf = (externalId: string, fields: Pick<NormalizedActivity, 'type' | 'amount'> & Partial<NormalizedActivity>): NormalizedActivity => ({
        externalAccountId: ctx.externalAccountId,
        externalId,
        date: `${operation.date}T00:00:00.000Z`,
        rawType: raw,
        label: (operation.label || raw).trim() || undefined,
        rawLabel: raw || undefined,
        currency,
        ...fields,
    });
    const about = named.map(item => item.fields?.isin ?? item.fields?.symbol ?? '').join('|');
    const only = (activity?: Pick<NormalizedActivity, 'type' | 'amount'> & Partial<NormalizedActivity>): Reading => ({
        operations: [{ externalId: operation.id, ...base, cash: amount ?? 0, ...(activity ? { activity: activityOf(operation.id, activity) } : {}) }],
        cancels: CANCELLED.test(text),
        about,
    });

    const security = named[0]?.fields;
    const paid = amount === undefined ? '0' : money(amount);
    const size = amount === undefined ? 0 : Math.abs(amount);
    const plain = { amount: paid, quantity: money(size), price: '1' };
    switch (CANCELLED.test(text) ? undefined : kind) {
        case 'shares':
            return only();
        case 'split': {
            const quantity = figure(securities[0]?.quantity);
            return only(security && quantity ? {
                type: 'BALANCE_ADJUSTMENT', subType: 'SPLIT', ...security, amount: '0',
                quantity: decimalText(Math.abs(quantity)), adjusts: quantity < 0 ? 'decrease' : 'increase',
            } : undefined);
        }
        case 'dividend':
            return only(size > 0 && (amount as number) > 0
                ? { type: 'INCOME', subType: 'DIVIDEND', ...(security ?? {}), amount: paid, ...(security ? dividendShares(securities[0]) : { quantity: plain.quantity, price: '1' }) }
                : undefined);
        case 'interest':
            if (size === 0) return only();
            return only((amount as number) > 0 ? { type: 'INCOME', subType: 'INTEREST', ...plain } : { type: 'EXPENSE', ...plain });
        case 'withheld':
            return only(size > 0 && (amount as number) < 0
                ? { type: 'EXPENSE', subType: 'WITHHOLDING_TAX', ...(security ?? {}), amount: paid, ...(security ? {} : { quantity: plain.quantity, price: '1' }) }
                : undefined);
        case 'fee':
            // A fee given back is money the bank's balance already counts, not an income
            return only(size > 0 && (amount as number) < 0 ? { type: 'EXPENSE', ...plain } : undefined);
        case 'money':
            if (size === 0 || securities.some(item => figure(item.quantity))) return only();
            return only((amount as number) > 0 ? { type: 'DEPOSIT', subType: 'FIAT_DEPOSIT', ...plain } : { type: 'WITHDRAW', subType: 'FIAT_WITHDRAWAL', ...plain });
        case undefined:
            // No word says what it was: shares against money is a trade, its direction is the sign of the money
            if (CANCELLED.test(text) || securities.length !== 1 || amount === undefined || !figure(securities[0].quantity)) return only();
            break;
        default:
    }

    const buying = kind === undefined ? (amount as number) < 0 : kind === 'buy';
    const direction = buying ? -1 : 1;
    if (securities.length === 0 || !named.every((item, index) => item.fields && figure(securities[index].quantity))) {
        return { operations: [{ externalId: operation.id, ...base, cash: amount ?? 0, incomplete: true }], cancels: false, about };
    }
    const values = securities.map(item => Math.abs(figure(item.marketValue) ?? (figure(item.quantity) as number) * (figure(item.unitValue) ?? 0)));
    const worth = values.reduce((total, value) => total + value, 0);
    const commission = figure(operation.commission);
    const trades = securities.map((item, index) => {
        const share = securities.length === 1 ? 1 : worth > 0 ? values[index] / worth : undefined;
        const part = (value: number | undefined): number | undefined => (value === undefined || share === undefined ? undefined : Math.abs(value) * share);
        return priceTrade(buying, Math.abs(figure(item.quantity) as number), part(amount), Math.abs(figure(item.unitValue) ?? 0) || undefined, part(commission));
    });
    if (trades.some(trade => !trade || !(trade.price > 0))) {
        return { operations: [{ externalId: operation.id, ...base, cash: amount ?? 0, incomplete: true }], cancels: false, about };
    }
    const cash = direction * trades.reduce((total, trade) => total + (trade as Trade).net, 0);
    return {
        operations: trades.map((trade, index) => {
            const { price, fee, net } = trade as Trade;
            const externalId = index === 0 ? operation.id : `${operation.id}:${index}`;
            return {
                externalId,
                ...base,
                cash: index === 0 ? Math.round(cash * 1e6) / 1e6 : 0,
                activity: activityOf(externalId, {
                    type: buying ? 'BUY' : 'SELL',
                    ...(named[index].fields as SecurityFields),
                    quantity: decimalText(Math.abs(figure(securities[index].quantity) as number)),
                    price: money(price),
                    amount: money(direction * net),
                    fee: fee > 0 ? money(fee) : undefined,
                }),
            };
        }),
        cancels: false,
        about,
    };
}

function dividendShares(security: WoobMovedSecurity | undefined): Pick<NormalizedActivity, 'quantity'> {
    const quantity = figure(security?.quantity);
    return quantity ? { quantity: decimalText(Math.abs(quantity)) } : {};
}

/** Operations of one securities account, in the order the bank gives them. */
export function readMarketOperations(operations: readonly WoobOperation[], ctx: ReadContext): MarketOperation[] {
    const readings = operations.map(operation => readOperation(operation, ctx)).filter((reading): reading is Reading => reading !== undefined);
    // An operation and its cancellation leave nothing to record; what replaced it is another operation
    const undone = new Set<Reading>();
    for (const cancellation of readings) {
        if (!cancellation.cancels) continue;
        const [{ cash, currency }] = cancellation.operations;
        const original = readings.find(reading => !reading.cancels && !undone.has(reading) && reading.about === cancellation.about
            && reading.operations[0].currency === currency && Math.abs(reading.operations[0].cash + cash) < CENT);
        if (original) undone.add(original);
    }
    return readings.flatMap(reading => (undone.has(reading)
        ? reading.operations.map(({ externalId, day, currency, cash }) => ({ externalId, day, currency, cash }))
        : reading.operations));
}

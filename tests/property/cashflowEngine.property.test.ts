/**
 * The cash flow engine reads tens of thousands of operations (TGLA-449): what it finds quickly is what the rules say when
 * they are followed one by one, each movement against every other and each keyword in turn.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { detectTransfers, matchKeywords, type RawCashflowOperation, type TransferKind, type TransferScope } from '../../src/services/cashflow/categorizer';
import { containsWords, normalizeText } from '../../src/services/cashflow/text';
import { BANK_CATEGORY_MAP, CASHFLOW_KEYWORDS, type CashflowKeywordEntry } from '../../src/constants/cashflowKeywords';
import type { CashflowDirection } from '../../src/types/cashflow';

const NUM_RUNS = Number(process.env.FAST_CHECK_RUNS || 300);
const DAY_MS = 86_400_000;

const scope: TransferScope = {
  includedAccountIds: new Set(['checking', 'savings', 'app']),
  ownAccountIds: new Set(['checking', 'savings', 'app', 'broker', 'coins']),
  institutionOf: new Map([['checking', 'HELLO BANK'], ['savings', 'HELLO BANK'], ['app', 'REVOLUT'], ['broker', 'TRADE REPUBLIC'], ['coins', 'OK']]),
};

const movement = (id: string, accountId: string, amount: number, date: string, label: string, more: Partial<RawCashflowOperation> = {}): RawCashflowOperation => ({
  id, accountId, date, amount, currency: 'EUR', direction: amount > 0 ? 'in' : 'out', rawLabel: label, normalizedLabel: normalizeText(label), merchantKey: '', type: 'TRANSFER', hints: {}, ...more,
});

const anyMovement = fc.record({
  accountId: fc.constantFrom('checking', 'savings', 'app', 'broker', 'coins', 'someone-else'),
  // Amounts close to one another, and some with more than two decimals
  amount: fc.constantFrom(100, 100.004, 100.005, 100.006, 99.995, 250.1, 250.10, 0.5, 1200).chain(size => fc.constantFrom(size, -size)),
  hours: fc.integer({ min: 0, max: 24 * 20 }),
  withTime: fc.boolean(),
  label: fc.constantFrom('CARTE CARREFOUR', 'VIR SEPA', 'VIREMENT REVOLUT', 'Top-up by *1234', 'RECHARGE HELLO BANK', 'TRADE REPUBLIC', 'VIR TRADE REPUBLIC OK', 'DEPOT', 'REVOLUT*SHOP', ''),
  type: fc.constantFrom<RawCashflowOperation['type']>('TRANSFER', 'DEPOSIT', 'WITHDRAW', 'INCOME', 'EXPENSE', 'BUY'),
  txType: fc.constantFrom(undefined, 'transfer', 'TOP_UP', 'card'),
});

const movements = fc.array(anyMovement, { maxLength: 40 }).map(items => items.map(({ accountId, amount, hours, withTime, label, type, txType }, index) => {
  const date = new Date(Date.UTC(2026, 2, 1) + hours * 3_600_000).toISOString();
  return movement(`m${index}`, accountId, amount, withTime ? date : date.slice(0, 10), label, { type, hints: txType ? { txType } : {} });
}));

/** The rules of a transfer as they are written, each outgoing movement against every incoming one. */
const pairedOneByOne = (operations: readonly RawCashflowOperation[]): Map<string, TransferKind> => {
  const names = scope.institutionOf ?? new Map<string, string>();
  const says = (op: RawCashflowOperation, words: string[], types: string[]): boolean =>
    words.some(word => containsWords(op.normalizedLabel, word)) || types.includes((op.hints.txType ?? '').toLowerCase());
  const TOP_UP = ['TOP UP', 'TOPUP', 'RECHARGE', 'RECHARGEMENT', 'APPROVISIONNEMENT'];
  const isTopUp = (op: RawCashflowOperation): boolean => says(op, TOP_UP, ['topup', 'top_up']);
  const isTransfer = (op: RawCashflowOperation): boolean => says(op, [...TOP_UP, 'VIR', 'VIREMENT', 'VIRT', 'TRANSFER', 'TRANSFERT'], ['transfer', 'topup', 'top_up']);
  const named = (op: RawCashflowOperation): string[] =>
    [...names].filter(([id, name]) => id !== op.accountId && name.length >= 3 && containsWords(op.normalizedLabel, name)).map(([id]) => id);

  const found = new Map<string, TransferKind>();
  const classify = (out: RawCashflowOperation | undefined, into: RawCashflowOperation | undefined, from: string, to: string): void => {
    const [fromCounted, toCounted] = [scope.includedAccountIds.has(from), scope.includedAccountIds.has(to)];
    if (out && fromCounted) found.set(out.id, toCounted ? 'internal_transfer' : 'savings_invested');
    if (into && toCounted) found.set(into.id, 'internal_transfer');
  };
  const own = operations.filter(op => scope.ownAccountIds.has(op.accountId) && !['INCOME', 'BUY', 'SELL'].includes(op.type));
  const incoming = own.filter(op => op.amount > 0).sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  const taken = new Set<string>();
  const alone: RawCashflowOperation[] = [];
  for (const out of own.filter(op => op.amount < 0).sort((a, b) => a.date.localeCompare(b.date))) {
    const distanceTo = (into: RawCashflowOperation): number => Math.abs(Date.parse(into.date) - Date.parse(out.date));
    const [closest] = incoming
      .filter(into => !taken.has(into.id) && into.accountId !== out.accountId && Math.abs(into.amount + out.amount) <= 0.005)
      .filter(into => distanceTo(into) <= (isTransfer(out) || isTransfer(into) || named(out).includes(into.accountId) || named(into).includes(out.accountId) ? 7 : 3) * DAY_MS)
      .sort((a, b) => distanceTo(a) - distanceTo(b));
    if (!closest) { alone.push(out); continue; }
    taken.add(closest.id);
    classify(out, closest, out.accountId, closest.accountId);
  }
  for (const out of alone.filter(isTransfer)) {
    const [first, ...others] = named(out);
    if (first) classify(out, undefined, out.accountId, [first, ...others].find(id => scope.includedAccountIds.has(id)) ?? first);
  }
  for (const into of incoming) {
    if (taken.has(into.id) || found.has(into.id) || !scope.includedAccountIds.has(into.accountId)) continue;
    const [first] = isTransfer(into) ? named(into) : [];
    if (first) classify(undefined, into, first, into.accountId);
    else if (isTopUp(into)) found.set(into.id, 'internal_transfer');
  }
  return found;
};

describe('cash flow engine, against its rules followed one by one (TGLA-449)', () => {
  it('pairs the same transfers', async () => {
    await fc.assert(fc.property(movements, operations => {
      const byId = (found: Map<string, TransferKind>): [string, TransferKind][] => [...found].sort(([a], [b]) => a.localeCompare(b));
      expect(byId(detectTransfers(operations, scope))).toEqual(byId(pairedOneByOne(operations)));
    }), { numRuns: NUM_RUNS });
  });

  it('finds the same keyword: the first of the list, as whole words, in its direction', async () => {
    const firstOf = (text: string, direction: CashflowDirection, entries: readonly CashflowKeywordEntry[]): CashflowKeywordEntry | undefined =>
      entries.find(entry => (!entry.direction || entry.direction === direction) && entry.patterns.some(pattern => containsWords(text, normalizeText(pattern))));
    const words = [...new Set([...CASHFLOW_KEYWORDS, ...BANK_CATEGORY_MAP].flatMap(entry => entry.patterns.flatMap(pattern => normalizeText(pattern).split(' ')))), 'PEAGES', 'PARIS', '75011', 'X'];
    const phrases = [...CASHFLOW_KEYWORDS, ...BANK_CATEGORY_MAP].flatMap(entry => entry.patterns).map(normalizeText);
    const label = fc.array(fc.oneof(fc.constantFrom(...words), fc.constantFrom(...phrases)), { maxLength: 6 }).map(parts => parts.join(' '));
    await fc.assert(fc.property(label, fc.constantFrom<CashflowDirection>('in', 'out'), (text, direction) => {
      for (const entries of [CASHFLOW_KEYWORDS, BANK_CATEGORY_MAP]) expect(matchKeywords(text, direction, entries)).toBe(firstOf(text, direction, entries));
    }), { numRuns: NUM_RUNS * 4 });
  });
});

describe('cash flow engine, with many operations (TGLA-449)', () => {
  it('looks at a few movements to pair one, not at all of them', () => {
    let read = 0;
    const many = Array.from({ length: 4000 }, (_, index) => {
      const size = 10 + (index % 1999) / 7;
      const op = movement(`m${index}`, index % 2 ? 'checking' : 'savings', index % 4 < 2 ? size : -size, new Date(Date.UTC(2020, 0, 1) + index * 9 * 3_600_000).toISOString(), 'CARTE CARREFOUR');
      return Object.defineProperty({ ...op }, 'amount', { get: () => { read++; return op.amount; } });
    });
    detectTransfers(many, scope);
    expect(read / many.length).toBeLessThan(40);
  });

  it('pairs nothing with an operation whose date cannot be read', () => {
    const found = detectTransfers([movement('out', 'checking', -40, 'someday', 'CARTE'), movement('in', 'savings', 40, '2026-03-02', 'DEPOT')], scope);
    expect([...found]).toEqual([]);
  });
});

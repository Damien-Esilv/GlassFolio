/**
 * Tests — transactionManager.ts
 * Covers: computeHash, computeFileHash, computeRowHash
 * Note: commitBatch / rollbackBatch depend on db (localStorage) — tested via integration tests.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  computeHash,
  computeFileHash,
  computeRowHash,
  transactionManager,
} from '../../../../src/services/core/transactionManager';
import { db } from '../../../../src/services/db';
import type { ImportBatch, UnifiedTransaction } from '../../../../src/types/types.backend';

// ══════════════════════════════════════════════════════════════════════════════
// computeHash
// ══════════════════════════════════════════════════════════════════════════════
describe('computeHash', () => {
  it('returns a 64-character hex string', async () => {
    const hash = await computeHash('hello world');
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]+$/);
  });

  it('is deterministic — same input gives same hash', async () => {
    const h1 = await computeHash('test-input');
    const h2 = await computeHash('test-input');
    expect(h1).toBe(h2);
  });

  it('different inputs produce different hashes', async () => {
    const h1 = await computeHash('input-a');
    const h2 = await computeHash('input-b');
    expect(h1).not.toBe(h2);
  });

  it('handles empty string', async () => {
    const hash = await computeHash('');
    expect(hash).toHaveLength(64);
  });

  it('handles unicode characters', async () => {
    const hash = await computeHash('€ Achèt 日本語');
    expect(hash).toHaveLength(64);
  });

  it('is case-sensitive', async () => {
    const h1 = await computeHash('Hello');
    const h2 = await computeHash('hello');
    expect(h1).not.toBe(h2);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// computeFileHash
// ══════════════════════════════════════════════════════════════════════════════
describe('computeFileHash', () => {
  it('returns a valid 64-char hex hash', async () => {
    const hash = await computeFileHash('date,amount\n2024-01-01,100');
    expect(hash).toHaveLength(64);
  });

  it('normalizes BOM — files with and without BOM produce same hash', async () => {
    const withBOM = '\uFEFFdate,amount\n2024-01-01,100';
    const withoutBOM = 'date,amount\n2024-01-01,100';
    expect(await computeFileHash(withBOM)).toBe(await computeFileHash(withoutBOM));
  });

  it('normalizes CRLF — Windows and Unix line endings produce same hash', async () => {
    const crlf = 'date,amount\r\n2024-01-01,100';
    const lf   = 'date,amount\n2024-01-01,100';
    expect(await computeFileHash(crlf)).toBe(await computeFileHash(lf));
  });

  it('normalizes surrounding whitespace', async () => {
    const trimmed  = 'date,amount\n2024-01-01,100';
    const padded   = '  date,amount\n2024-01-01,100  ';
    expect(await computeFileHash(trimmed)).toBe(await computeFileHash(padded));
  });

  it('handles empty file', async () => {
    const hash = await computeFileHash('');
    expect(hash).toHaveLength(64);
  });

  it('produces different hash for different content', async () => {
    const h1 = await computeFileHash('content-a');
    const h2 = await computeFileHash('content-b');
    expect(h1).not.toBe(h2);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// computeRowHash
// ══════════════════════════════════════════════════════════════════════════════
describe('computeRowHash', () => {
  const base = {
    date: '2024-01-15T00:00:00Z',
    amount: '1000',
    symbol: 'AAPL',
    type: 'BUY',
    fees: '5',
  };

  it('returns a 64-char hex hash', async () => {
    const hash = await computeRowHash(base.date, base.amount, base.symbol, base.type, base.fees);
    expect(hash).toHaveLength(64);
  });

  it('is deterministic', async () => {
    const h1 = await computeRowHash(base.date, base.amount, base.symbol, base.type, base.fees);
    const h2 = await computeRowHash(base.date, base.amount, base.symbol, base.type, base.fees);
    expect(h1).toBe(h2);
  });

  it('normalizes date to YYYY-MM-DD — same day with/without time produces same hash', async () => {
    const withTime    = await computeRowHash('2024-01-15T10:30:00Z', base.amount, base.symbol, base.type);
    const withoutTime = await computeRowHash('2024-01-15', base.amount, base.symbol, base.type);
    expect(withTime).toBe(withoutTime);
  });

  it('normalizes symbol to uppercase', async () => {
    const h1 = await computeRowHash(base.date, base.amount, 'AAPL', base.type);
    const h2 = await computeRowHash(base.date, base.amount, 'aapl', base.type);
    expect(h1).toBe(h2);
  });

  it('handles missing fees gracefully (defaults to 0)', async () => {
    const withNoFee   = await computeRowHash(base.date, base.amount, base.symbol, base.type, undefined);
    const withZeroFee = await computeRowHash(base.date, base.amount, base.symbol, base.type, '0');
    expect(withNoFee).toBe(withZeroFee);
  });

  it('different types produce different hashes', async () => {
    const buyHash  = await computeRowHash(base.date, base.amount, base.symbol, 'BUY');
    const sellHash = await computeRowHash(base.date, base.amount, base.symbol, 'SELL');
    expect(buyHash).not.toBe(sellHash);
  });

  it('different amounts produce different hashes', async () => {
    const h1 = await computeRowHash(base.date, '1000', base.symbol, base.type);
    const h2 = await computeRowHash(base.date, '2000', base.symbol, base.type);
    expect(h1).not.toBe(h2);
  });

  it('different dates produce different hashes', async () => {
    const h1 = await computeRowHash('2024-01-15', base.amount, base.symbol, base.type);
    const h2 = await computeRowHash('2024-01-16', base.amount, base.symbol, base.type);
    expect(h1).not.toBe(h2);
  });

  it('normalizes amount to 8 decimal places — trailing zeros match', async () => {
    const h1 = await computeRowHash(base.date, '1000', base.symbol, base.type);
    const h2 = await computeRowHash(base.date, '1000.00000000', base.symbol, base.type);
    expect(h1).toBe(h2);
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// commit
// ══════════════════════════════════════════════════════════════════════════════
describe('commit', () => {
  const row = (id: string, batchId: string): UnifiedTransaction => ({ id, batchId, accountId: 'acc', transactionDate: '2026-01-01T00:00:00.000Z', type: 'DEPOSIT' } as UnifiedTransaction);
  const batch = (id: string, transactionCount: number): ImportBatch => ({ id, accountId: 'acc', status: 'completed', transactionCount } as ImportBatch);

  beforeEach(() => {
    localStorage.clear();
    db.saveUnifiedTransactions([row('a', 'one'), row('b', 'two')]);
    db.saveImportBatches([batch('one', 1), batch('two', 1)]);
  });

  it('removes the batches that have no row left', () => {
    transactionManager.begin();
    transactionManager.deleteTransactions(['a']);
    transactionManager.deleteBatches(['one']);
    expect(transactionManager.commit().success).toBe(true);
    expect(db.getUnifiedTransactions().map(item => item.id)).toEqual(['b']);
    expect(db.getImportBatches().map(item => item.id)).toEqual(['two']);
  });

  it('counts the rows of every batch deleted', () => {
    db.saveUnifiedTransactions([row('a', 'one'), row('b', 'two'), row('c', 'two')]);
    transactionManager.begin();
    transactionManager.deleteTransactionsByBatch('two');
    transactionManager.deleteTransactionsByBatch('one');
    expect(transactionManager.commit()).toMatchObject({ success: true, transactionCount: 3 });
  });

  it('writes several rows again where they were', () => {
    db.saveUnifiedTransactions([row('a', 'one'), row('b', 'two'), row('c', 'two')]);
    transactionManager.begin();
    transactionManager.replaceTransactions([{ ...row('c', 'two'), quantity: '3' }, { ...row('b', 'two'), quantity: '2' }]);
    expect(transactionManager.commit()).toMatchObject({ success: true, transactionCount: 2 });
    expect(db.getUnifiedTransactions().map(item => [item.id, item.quantity])).toEqual([['a', undefined], ['b', '2'], ['c', '3']]);
  });

  it('refuses to write again a row that is gone', () => {
    transactionManager.begin();
    transactionManager.replaceTransactions([{ ...row('gone', 'one'), quantity: '3' }]);
    expect(transactionManager.commit().success).toBe(false);
    expect(db.getUnifiedTransactions()).toHaveLength(2);
  });

  it('gives the error of a write that failed, and leaves everything as it was', () => {
    const full = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const save = vi.spyOn(db, 'saveUnifiedTransactions').mockImplementationOnce(() => { throw full; });
    transactionManager.begin();
    transactionManager.deleteTransactions(['a']);
    const result = transactionManager.commit();
    save.mockRestore();
    expect(result).toMatchObject({ success: false, cause: full });
    expect(db.getUnifiedTransactions().map(item => item.id).sort()).toEqual(['a', 'b']);
  });
});

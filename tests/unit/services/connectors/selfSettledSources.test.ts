/**
 * A source that reads the operations of a securities account writes the money they moved itself (`marketHistory.ts`): it
 * must be declared, or the same money would be taken out twice (TGLA-375).
 */
import { describe, it, expect } from 'vitest';
import '../../../../src/services/connectors';
import { sourceRegistry } from '../../../../src/services/connectors/sourceRegistry';
import { SELF_SETTLED_SOURCES } from '../../../../src/services/portfolio/cashSettlement';

describe('sources that settle their own operations', () => {
  it('are the ones that read the operations of a securities account', () => {
    const readers = sourceRegistry.list().filter(adapter => adapter.fetchMarketOperations).map(adapter => adapter.id);
    expect(readers.length).toBeGreaterThan(0);
    expect([...SELF_SETTLED_SOURCES].sort()).toEqual([...readers].sort());
  });
});

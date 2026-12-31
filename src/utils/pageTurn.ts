/**
 * Long work done in turns with the page (TGLA-449): a calculation over years of operations is cut into parts, and the
 * page answers the clicks and draws between two of them.
 */

/** A part that lasted longer than this is felt */
const FELT_MS = 8;

/** Chrome comes back to the work before the other tasks that wait; elsewhere it goes after them */
const pageTurn = (): Promise<void> => (typeof window.scheduler?.yield === 'function'
    ? window.scheduler.yield()
    : new Promise(resolve => { window.setTimeout(resolve, 0); }));

/** Does `work`, then gives the page its turn if it lasted. */
export async function inTurn<T>(work: () => T): Promise<T> {
    const started = performance.now();
    const result = work();
    if (performance.now() - started > FELT_MS) await pageTurn();
    return result;
}

/** Does each part in order, and gives the page its turn after each one that lasted. */
export async function inTurns(parts: readonly (() => unknown)[]): Promise<void> {
    for (const part of parts) await inTurn(part);
}

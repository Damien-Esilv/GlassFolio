import { afterEach, describe, expect, it, vi } from 'vitest';
import { inTurn, inTurns } from '../../../src/utils/pageTurn';

const lasting = (name: string, ms: number, done: string[]) => (): void => {
    const until = performance.now() + ms;
    while (performance.now() < until);
    done.push(name);
};

describe('long work cut into parts (TGLA-449)', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('lets the page answer after a part that lasted, before the next one starts', async () => {
        const done: string[] = [];
        window.setTimeout(() => done.push('the page answers'), 0);
        await inTurns([lasting('first', 20, done), lasting('second', 20, done)]);
        expect(done).toEqual(['first', 'the page answers', 'second']);
    });

    it('does not pause for parts that take no time', async () => {
        const done: string[] = [];
        window.setTimeout(() => done.push('the page answers'), 0);
        await inTurns([lasting('first', 0, done), lasting('second', 0, done)]);
        expect(done).toEqual(['first', 'second']);
    });

    it('gives what a part worked out, once the page had its turn', async () => {
        const done: string[] = [];
        window.setTimeout(() => done.push('the page answers'), 0);
        expect(await inTurn(() => { lasting('part', 20, done)(); return 42; })).toBe(42);
        expect(done).toEqual(['part', 'the page answers']);
    });

    it('asks the browser to come back first, where it knows how', async () => {
        const yieldToPage = vi.fn(async () => undefined);
        vi.stubGlobal('scheduler', { yield: yieldToPage });
        await inTurns([lasting('first', 20, [])]);
        expect(yieldToPage).toHaveBeenCalledTimes(1);
    });
});

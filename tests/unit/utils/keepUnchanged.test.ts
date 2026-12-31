import { describe, expect, it } from 'vitest';
import { keepUnchanged } from '../../../src/utils/keepUnchanged';

describe('keepUnchanged (TGLA-448)', () => {
    it('gives back what is shown while the content is equal', () => {
        const shown = { chartData: [{ name: 'Jan', value: 1 }] };
        expect(keepUnchanged(shown, { chartData: [{ name: 'Jan', value: 1 }] })).toBe(shown);
        expect(keepUnchanged(shown, shown)).toBe(shown);
    });

    it('gives the new value when the content changes, and the first one', () => {
        const next = { chartData: [{ name: 'Jan', value: 2 }] };
        expect(keepUnchanged({ chartData: [{ name: 'Jan', value: 1 }] }, next)).toBe(next);
        expect(keepUnchanged<typeof next | null>(null, next)).toBe(next);
    });
});

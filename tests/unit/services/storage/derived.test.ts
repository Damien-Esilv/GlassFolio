import { beforeEach, describe, expect, it, vi } from 'vitest';
import { derived, forgetDerived, observe } from '../../../../src/services/storage/derived';

/**
 * What is worked out from the stored records is kept until a record it read changes (TGLA-448).
 */
const records = new Map<string, string>();
const read = (key: string): string | undefined => observe(key, () => records.get(key));

describe('results kept until what they read changes', () => {
    beforeEach(() => {
        records.clear();
        forgetDerived();
    });

    it('works a result out once, and gives the very same one back', () => {
        records.set('journal', 'a,b');
        const work = vi.fn(() => read('journal')?.split(','));
        const rows = derived(work);

        const first = rows();
        expect(first).toEqual(['a', 'b']);
        expect(rows()).toBe(first);
        expect(work).toHaveBeenCalledTimes(1);
    });

    it('works it out again after a record it read is written, or removed', () => {
        records.set('journal', 'a');
        const rows = derived(() => read('journal')?.split(',') ?? []);

        expect(rows()).toEqual(['a']);
        records.set('journal', 'a,b');
        expect(rows()).toEqual(['a', 'b']);
        records.delete('journal');
        expect(rows()).toEqual([]);
    });

    it('keeps it when another record is written', () => {
        records.set('journal', 'a');
        const work = vi.fn(() => read('journal')?.length);
        const size = derived(work);

        size();
        records.set('alerts', 'new');
        size();
        expect(work).toHaveBeenCalledTimes(1);
    });

    it('notes a record that was missing: writing it changes the result', () => {
        const count = derived(() => read('journal')?.length ?? 0);

        expect(count()).toBe(0);
        records.set('journal', 'abc');
        expect(count()).toBe(3);
    });

    it('follows what an observation says, not all it went through to say it', () => {
        records.set('2025', 'a');
        const keys = (): string => observe('keys', () => [...records.keys()].join());
        const work = vi.fn(() => observe('years', () => keys().split(',').filter(key => /^\d{4}$/.test(key)).join()));
        const years = derived(work);

        years();
        records.set('alerts', 'new');
        expect(years()).toBe('2025');
        expect(work).toHaveBeenCalledTimes(1);
        records.set('2026', 'b');
        expect(years()).toBe('2025,2026');
    });

    it('follows the records of the results it is made of', () => {
        records.set('journal', 'a,b');
        const rows = derived(() => read('journal')?.split(',') ?? []);
        const count = derived(() => rows().length);

        expect(count()).toBe(2);
        records.set('journal', 'a,b,c');
        expect(count()).toBe(3);

        // Also when the inner result was already there before the outer one was asked for
        const initials = derived(() => rows().join(''));
        expect(initials()).toBe('abc');
        records.set('journal', 'z');
        expect(initials()).toBe('z');
    });

    it('keeps one result per argument', () => {
        records.set('rate', '2');
        const work = vi.fn((amount: number, currency: string) => `${amount * Number(read('rate'))} ${currency}`);
        const converted = derived(work);

        expect(converted(10, 'EUR')).toBe('20 EUR');
        expect(converted(10, 'USD')).toBe('20 USD');
        expect(converted(10, 'EUR')).toBe('20 EUR');
        expect(work).toHaveBeenCalledTimes(2);
        records.set('rate', '3');
        expect(converted(10, 'EUR')).toBe('30 EUR');
        expect(converted(10, 'USD')).toBe('30 USD');
    });

    it('holds a few results at once, not one per argument ever asked for', () => {
        records.set('journal', 'a');
        const work = vi.fn((account: number) => `${read('journal')}${account}`);
        const ofAccount = derived(work);

        [1, 2, 3, 4, 5].forEach(account => ofAccount(account));
        ofAccount(5);
        expect(work).toHaveBeenCalledTimes(5);
        ofAccount(1);
        expect(work).toHaveBeenCalledTimes(6);
    });

    it('keeps nothing after a failure, and nothing when no record was read', () => {
        records.set('journal', 'a');
        let broken = true;
        const fragile = derived(() => {
            if (read('journal') && broken) throw new Error('unreadable');
            return 'fine';
        });
        expect(() => fragile()).toThrow('unreadable');
        broken = false;
        expect(fragile()).toBe('fine');

        const work = vi.fn(() => ({ at: 'now' }));
        const unknown = derived(work);
        unknown();
        unknown();
        expect(work).toHaveBeenCalledTimes(2);
    });

    it('follows what a part that failed had read', () => {
        records.set('journal', 'broken');
        const part = derived(() => {
            if (read('journal') === 'broken') throw new Error('unreadable');
            return 'fine';
        });
        const whole = derived(() => {
            try {
                return part();
            } catch {
                return 'none';
            }
        });

        expect(whole()).toBe('none');
        records.set('journal', 'repaired');
        expect(whole()).toBe('fine');
    });

    it('forgets everything when it is told to: the vault is locked', () => {
        records.set('journal', 'a');
        const work = vi.fn(() => read('journal'));
        const row = derived(work);

        row();
        forgetDerived();
        row();
        expect(work).toHaveBeenCalledTimes(2);
    });

    it('refuses a result that comes later: what it reads after a pause would be missed', () => {
        const later = derived(() => Promise.resolve(read('journal')));

        expect(() => later()).toThrow(TypeError);
    });

    it('refuses that a reader changes what the others read too', () => {
        records.set('journal', 'a');
        const rows = derived(() => [{ id: read('journal'), metadata: { chain: 'btc' }, tags: ['x'] }]);
        const byId = derived(() => new Map([[read('journal'), { count: 1 }]]));

        expect(() => rows().push({ id: 'b', metadata: { chain: 'eth' }, tags: [] })).toThrow(TypeError);
        expect(() => { rows()[0].id = 'b'; }).toThrow(TypeError);
        expect(() => { rows()[0].metadata.chain = 'eth'; }).toThrow(TypeError);
        expect(() => rows()[0].tags.push('y')).toThrow(TypeError);
        expect(() => { (byId().get('a') ?? { count: 0 }).count = 2; }).toThrow(TypeError);
    });
});

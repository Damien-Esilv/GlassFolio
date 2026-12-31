import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screenWaitsFor, startPagePreloading, whenScreenIsDrawn } from '../../../src/services/pagePreloading';

const link = (attributes: Record<string, string>): HTMLAnchorElement => {
    const anchor = document.createElement('a');
    for (const [name, value] of Object.entries(attributes)) anchor.setAttribute(name, value);
    anchor.innerHTML = '<span>text</span>';
    document.body.append(anchor);
    return anchor;
};
const over = (element: Element, type = 'pointerover'): void => { element.dispatchEvent(new Event(type, { bubbles: true })); };
const connection = (value: { saveData?: boolean; effectiveType?: string } | undefined): void => { Object.defineProperty(navigator, 'connection', { configurable: true, value }); };

describe('pages loaded ahead of the click (TGLA-443)', () => {
    const preload = vi.fn<(path: string) => Promise<void>>();
    let stop: () => void = () => undefined;
    const start = (...menu: string[]): void => { stop = startPagePreloading(preload, menu); };

    beforeEach(() => {
        vi.useFakeTimers();
        preload.mockReset().mockResolvedValue(undefined);
        connection(undefined);
    });
    afterEach(() => {
        stop();
        document.body.innerHTML = '';
        vi.useRealTimers();
    });

    it.each(['pointerover', 'focusin', 'touchstart'])('loads the page of a link on %s', type => {
        start();
        over(link({ href: '/tax/estate?tab=gifts#top' }).firstElementChild!, type);
        expect(preload.mock.calls).toEqual([['/tax/estate']]);
    });

    it.each([
        ['another site', { href: 'https://example.com/tax' }],
        ['a new tab', { href: '/tax', target: '_blank' }],
        ['a file', { href: '/export.csv', download: '' }],
        ['a mail', { href: 'mailto:someone@example.com' }],
    ])('leaves a link to %s alone', (_case, attributes) => {
        start();
        over(link(attributes));
        expect(preload).not.toHaveBeenCalled();
    });

    it('loads the menu one page after the other once the page is quiet', async () => {
        const loaded: string[] = [];
        let finishFirst: () => void = () => undefined;
        preload.mockImplementation(async path => {
            loaded.push(path);
            if (path === '/positions') await new Promise<void>(resolve => { finishFirst = resolve; });
        });
        start('/positions', '/transactions');
        expect(loaded).toEqual([]);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(loaded).toEqual(['/positions']);
        finishFirst();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(loaded).toEqual(['/positions', '/transactions']);
    });

    it('goes on with the next page when one cannot be loaded', async () => {
        preload.mockRejectedValueOnce(new Error('offline'));
        start('/positions', '/transactions');
        await vi.advanceTimersByTimeAsync(60_000);
        expect(preload.mock.calls).toEqual([['/positions'], ['/transactions']]);
    });

    it.each([{ saveData: true }, { effectiveType: '3g' }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }])('spends no data on its own with %o, only on the link under the finger', async slow => {
        connection(slow);
        start('/positions');
        await vi.advanceTimersByTimeAsync(60_000);
        expect(preload).not.toHaveBeenCalled();
        over(link({ href: '/positions' }), 'touchstart');
        expect(preload).toHaveBeenCalledWith('/positions');
    });

    describe('while the screen waits for a page', () => {
        const page = (): { arrives: () => void; fails: () => void } => {
            let arrives: () => void = () => undefined;
            let fails: () => void = () => undefined;
            screenWaitsFor(new Promise<void>((resolve, reject) => { arrives = resolve; fails = () => reject(new Error('offline')); })).catch(() => undefined);
            return { arrives, fails };
        };

        it('leaves the network to it, and to what this page asks for in turn', async () => {
            const drawn = vi.fn();
            const dashboard = page();
            void whenScreenIsDrawn().then(drawn);
            start('/positions');
            await vi.advanceTimersByTimeAsync(60_000);
            const chart = page();
            dashboard.arrives();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(drawn).not.toHaveBeenCalled();
            expect(preload).not.toHaveBeenCalled();
            chart.arrives();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(drawn).toHaveBeenCalledTimes(1);
            expect(preload.mock.calls).toEqual([['/positions']]);
        });

        it('stops loading the menu for the page that was just opened', async () => {
            start('/positions', '/transactions');
            await vi.advanceTimersByTimeAsync(2_010);
            expect(preload.mock.calls).toEqual([['/positions']]);
            const opened = page();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(preload.mock.calls).toEqual([['/positions']]);
            opened.arrives();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(preload.mock.calls).toEqual([['/positions'], ['/transactions']]);
        });

        it('goes on when it cannot be downloaded', async () => {
            const drawn = vi.fn();
            const dashboard = page();
            void whenScreenIsDrawn().then(drawn);
            dashboard.fails();
            await vi.advanceTimersByTimeAsync(60_000);
            expect(drawn).toHaveBeenCalledTimes(1);
        });
    });

    it('stops altogether', async () => {
        start('/positions', '/transactions');
        stop();
        over(link({ href: '/tax' }));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(preload).not.toHaveBeenCalled();
    });
});

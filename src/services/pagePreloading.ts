/**
 * Pages ahead of the click (TGLA-443): a page is downloaded when its link is under the pointer, the finger or the
 * keyboard focus, and the pages of the menu one after the other once the app is quiet. They open at once, and the screen
 * waits for none of them: what can wait starts after `whenScreenIsDrawn`.
 */
import { loadAhead } from './storage/chunkReload';

/** Leaves the network and the processor to what the user does first */
const FIRST_DELAY_MS = 2_000;
const NEXT_DELAY_MS = 200;
/** React holds a page that has arrived back for up to 300 ms, so that its outline does not just flicker */
const DRAWING_MS = 350;
const SLOW_NETWORKS = ['slow-2g', '2g', '3g'];

/** Not in the TypeScript DOM library: Chrome and Android only, unknown elsewhere */
interface NetworkInformation {
    saveData?: boolean;
    effectiveType?: string;
}

const sparesData = (): boolean => {
    const { connection } = navigator as Navigator & { connection?: NetworkInformation };
    return Boolean(connection?.saveData) || SLOW_NETWORKS.includes(connection?.effectiveType ?? '');
};

/** A failure is not the user's business yet: opening the page tries again, and says so if it must. */
const quietly = (load: () => Promise<void>): Promise<void> => loadAhead(load).catch(() => undefined);

/** The downloads that the screen waits for */
const awaited = new Set<Promise<unknown>>();

/** Something on the screen waits for this download: whatever uses `whenScreenIsDrawn` lets it go first. */
export function screenWaitsFor<T>(download: Promise<T>): Promise<T> {
    const done = (): void => void awaited.delete(download);
    awaited.add(download);
    download.then(done, done);
    return download;
}

/** Safari has no requestIdleCallback */
const idle = (): Promise<void> => new Promise(resolve => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve());
    else window.setTimeout(resolve, 0);
});

/** Once the page that the screen waits for has arrived: the cards that it asks for in turn hold nothing back. */
export async function whenPageHasArrived(): Promise<void> {
    await Promise.allSettled(awaited);
}

/** Once the screen waits for nothing more: a page that arrives may ask for parts of its own. */
export async function whenScreenIsDrawn(): Promise<void> {
    do {
        if (awaited.size > 0) {
            await whenPageHasArrived();
            await new Promise(resolve => { window.setTimeout(resolve, DRAWING_MS); });
        }
        await idle();
    } while (awaited.size > 0);
}

/** Loads these one after the other once the app is quiet, unless the network is slow or metered; returns what stops it. */
export function loadWhenQuiet(loads: readonly (() => Promise<void>)[]): () => void {
    let stopped = false;
    let timer: number | undefined;
    const load = async (index: number): Promise<void> => {
        await whenScreenIsDrawn();
        if (stopped || sparesData()) return;
        await quietly(loads[index]);
        next(index + 1, NEXT_DELAY_MS);
    };
    const next = (index: number, delay: number): void => {
        if (!stopped && index < loads.length) timer = window.setTimeout(() => void load(index), delay);
    };
    void whenScreenIsDrawn().then(() => next(0, FIRST_DELAY_MS));
    return () => {
        stopped = true;
        window.clearTimeout(timer);
    };
}

/** The page of this app that the element under the pointer leads to. */
const pageUnder = (target: EventTarget | null): string | undefined => {
    const link = target instanceof Element ? target.closest('a') : null;
    if (!link?.href || link.target === '_blank' || link.hasAttribute('download') || link.origin !== window.location.origin) return undefined;
    return link.pathname;
};

/** Starts loading ahead; returns what stops it. `preload` loads the page of an address, and nothing for an unknown one. */
export function startPagePreloading(preload: (path: string) => Promise<void>, menu: readonly string[]): () => void {
    const onPoint = (event: Event): void => {
        const path = pageUnder(event.target);
        if (path) void quietly(() => preload(path));
    };
    const events = ['pointerover', 'focusin', 'touchstart'] as const;
    events.forEach(type => document.addEventListener(type, onPoint, { passive: true }));
    const stopMenu = loadWhenQuiet(menu.map(path => () => preload(path)));
    return () => {
        stopMenu();
        events.forEach(type => document.removeEventListener(type, onPoint));
    };
}

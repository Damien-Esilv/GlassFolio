import { useEffect, useState } from 'react';
import { loadAhead } from '../services/storage/chunkReload';
import type { LazyPage } from '../utils/lazyPage';

/**
 * A part of the app that shows nothing by itself, downloaded once it is needed and kept from then on (TGLA-443).
 * Nobody waits for it on the screen: a failed download stays silent, and is tried again when the network is back.
 * @returns whether it can be mounted
 */
export function useBackgroundPart(part: Pick<LazyPage, 'preload'>, needed: boolean): boolean {
    const [ready, setReady] = useState(false);
    useEffect(() => {
        if (!needed || ready) return undefined;
        let left = false;
        const bring = (): void => void loadAhead(part.preload).then(() => { if (!left) setReady(true); }, () => undefined);
        bring();
        window.addEventListener('online', bring);
        return () => {
            left = true;
            window.removeEventListener('online', bring);
        };
    }, [part, needed, ready]);
    return ready;
}

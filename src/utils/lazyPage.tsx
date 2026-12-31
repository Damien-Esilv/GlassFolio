import React, { useState } from 'react';
import type { TextGroup } from '../config/textGroups';
import { loadTexts } from '../i18n';
import { screenWaitsFor } from '../services/pagePreloading';
import { orReload } from '../services/storage/chunkReload';

export type LazyPage<Props extends object = object> = React.FC<Props> & {
    /** Brings its code and its texts ahead of the first display; rejects when they cannot be downloaded. */
    preload: () => Promise<void>;
};

/** A page could not be downloaded. React.lazy keeps a failure for ever: `forget` lets the next opening try again. */
export class PageLoadError extends Error {
    constructor(cause: unknown, readonly forget: () => void) {
        super('A page could not be downloaded', { cause });
        this.name = 'PageLoadError';
    }
}

/**
 * A page, or a part of one, downloaded when it is first shown, with the texts it needs (TGLA-443). Preloaded, it shows
 * at once: hydration of the public site and pages opened from the menu never go through the waiting screen.
 */
export function lazyPage<Props extends object = object>(load: () => Promise<{ default: React.ComponentType<Props> }>, texts: readonly TextGroup[] = []): LazyPage<Props> {
    type PageModule = { default: React.ComponentType<Props> };
    let Loaded: React.ComponentType<Props> | null = null;
    let loading: Promise<PageModule> | null = null;
    const start = (): Promise<PageModule> => {
        loading ??= Promise.all([load().then(orReload), loadTexts(texts)]).then(([page]) => {
            Loaded = page.default;
            return page;
        }).catch((error: unknown) => {
            loading = null;
            throw error;
        });
        return loading;
    };
    const open = (): React.LazyExoticComponent<React.ComponentType<Props>> => React.lazy(() =>
        // Opened while it was being loaded ahead: if that fails, one more try, for the user this time
        screenWaitsFor((loading ? loading.catch(start) : start()).catch((error: unknown) => {
            throw new PageLoadError(error, () => { Lazy = open(); });
        })));
    let Lazy = open();
    function Page(props: Props): React.ReactElement {
        // Chosen once: going from one to the other on a later render would mount the page again and lose its state
        const [Shown] = useState<React.ComponentType<Props>>(() => Loaded ?? Lazy);
        return <Shown {...props} />;
    }
    Page.preload = async (): Promise<void> => { await start(); };
    return Page;
}

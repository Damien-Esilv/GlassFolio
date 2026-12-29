/**
 * Is a newer GlassFolio available, and how does this installation get it? (Epic E44 — TGLA-324)
 *   - cloud: never; every release is live at the next page load, nothing to do;
 *   - desktop app: the shell checks the signed manifest of the latest GitHub release and installs it (desktopService);
 *   - Docker / `npm run dev` (local mode in a browser): the latest GitHub release, compared to APP_VERSION.
 * Only public data goes to GitHub: no account, no token, no user data.
 */
import { APP_VERSION, GITHUB_LATEST_RELEASE_API, UPDATE_CHECK_INTERVAL_MS } from '../../config/appVersion';
import { getDeploymentMode } from '../../config/deployment';
import { GITHUB_REPO_URL } from '../../config/project';
import { appStorage } from '../storage/appStorage';
import { UPDATE_CHECK_STORAGE_KEY } from '../storage/storageKeys';
import { isDesktopApp } from '../desktop/desktopService';

export type UpdateChannel = 'cloud' | 'desktop' | 'self_hosted';

export interface LatestRelease {
    version: string;
    url: string;
}

interface CachedCheck extends LatestRelease {
    checkedAt: number;
}

const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

/** -1, 0 or 1 as `a` is older, equal or newer than `b`; unreadable versions count as equal (never nag). */
export function compareVersions(a: string, b: string): number {
    const left = VERSION_PATTERN.exec(a.trim());
    const right = VERSION_PATTERN.exec(b.trim());
    if (!left || !right) return 0;
    for (let index = 1; index <= 3; index += 1) {
        const difference = Number(left[index]) - Number(right[index]);
        if (difference !== 0) return difference > 0 ? 1 : -1;
    }
    return 0;
}

/** The version and page of a GitHub "latest release" answer, or null when it is not one of this repository's. */
export function parseLatestRelease(raw: unknown): LatestRelease | null {
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown };
    if (record.draft === true || record.prerelease === true) return null;
    if (typeof record.tag_name !== 'string' || !VERSION_PATTERN.test(record.tag_name)) return null;
    const url = typeof record.html_url === 'string' && record.html_url.startsWith(`${GITHUB_REPO_URL}/releases/`)
        ? record.html_url
        : `${GITHUB_REPO_URL}/releases/latest`;
    return { version: record.tag_name.replace(/^v/, ''), url };
}

export function getUpdateChannel(): UpdateChannel {
    if (isDesktopApp()) return 'desktop';
    return getDeploymentMode() === 'cloud' ? 'cloud' : 'self_hosted';
}

function readCache(): CachedCheck | null {
    try {
        const raw = appStorage.getItem(UPDATE_CHECK_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<CachedCheck>;
        const release = parseLatestRelease({ tag_name: parsed.version, html_url: parsed.url });
        return release && typeof parsed.checkedAt === 'number' ? { ...release, checkedAt: parsed.checkedAt } : null;
    } catch {
        return null;
    }
}

/**
 * The newer release for a self-hosted installation, or null when it is up to date, on another channel, or GitHub
 * cannot be reached (an offline server must never show an error for this).
 */
export async function checkSelfHostedUpdate(options: { force?: boolean; now?: number; fetcher?: typeof fetch } = {}): Promise<LatestRelease | null> {
    if (getUpdateChannel() !== 'self_hosted') return null;
    const now = options.now ?? Date.now();
    let release: LatestRelease | null = null;
    const cached = readCache();
    if (!options.force && cached && now - cached.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
        release = { version: cached.version, url: cached.url };
    } else {
        try {
            const response = await (options.fetcher ?? fetch)(GITHUB_LATEST_RELEASE_API, {
                headers: { Accept: 'application/vnd.github+json' },
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
            });
            if (!response.ok) return null;
            release = parseLatestRelease(await response.json());
            if (release) appStorage.setItem(UPDATE_CHECK_STORAGE_KEY, JSON.stringify({ ...release, checkedAt: now }));
        } catch {
            return null;
        }
    }
    return release && compareVersions(release.version, APP_VERSION) > 0 ? release : null;
}

/** How a Docker installation updates: the two commands of the README, run next to its compose file. */
export const SELF_HOSTED_UPDATE_COMMAND = 'docker compose pull && docker compose up -d';

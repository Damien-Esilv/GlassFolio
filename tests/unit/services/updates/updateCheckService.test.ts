import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    checkSelfHostedUpdate,
    compareVersions,
    getUpdateChannel,
    parseLatestRelease,
} from '../../../../src/services/updates/updateCheckService';
import { APP_VERSION, GITHUB_LATEST_RELEASE_API, UPDATE_CHECK_INTERVAL_MS } from '../../../../src/config/appVersion';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { UPDATE_CHECK_STORAGE_KEY, isSensitiveKey } from '../../../../src/services/storage/storageKeys';
import { CSP_PROFILES } from '../../../../server/securityHeaders.mjs';

const release = (tag: string, extra: Record<string, unknown> = {}) => ({ tag_name: tag, html_url: `https://github.com/Damien-Esilv/GlassFolio/releases/tag/${tag}`, ...extra });
const answer = (body: unknown, ok = true) => vi.fn().mockResolvedValue({ ok, json: async () => body } as Response);

describe('update check (E44, TGLA-324)', () => {
    beforeEach(() => appStorage.removeItem(UPDATE_CHECK_STORAGE_KEY));
    afterEach(() => vi.unstubAllEnvs());

    it('keeps APP_VERSION equal to package.json', () => {
        const pkg = JSON.parse(readFileSync(join(__dirname, '../../../../package.json'), 'utf8')) as { version: string };
        expect(APP_VERSION).toBe(pkg.version);
    });

    it('compares versions and reads only this repository\'s published releases', () => {
        expect(compareVersions('1.2.0', '1.1.9')).toBe(1);
        expect(compareVersions('v1.10.0', '1.9.0')).toBe(1);
        expect(compareVersions('1.1.0', '1.1.0')).toBe(0);
        expect(compareVersions('1.0.1', '1.1.0')).toBe(-1);
        expect(compareVersions('nightly', '1.1.0')).toBe(0);
        expect(parseLatestRelease(release('v1.2.0'))).toEqual({ version: '1.2.0', url: 'https://github.com/Damien-Esilv/GlassFolio/releases/tag/v1.2.0' });
        expect(parseLatestRelease(release('v1.2.0', { html_url: 'https://evil.example/x' }))?.url).toBe('https://github.com/Damien-Esilv/GlassFolio/releases/latest');
        expect(parseLatestRelease(release('v1.2.0', { prerelease: true }))).toBeNull();
        expect(parseLatestRelease(release('v1.2.0-beta'))).toBeNull();
        expect(parseLatestRelease(null)).toBeNull();
    });

    it('asks GitHub on a self-hosted install, without credentials, and caches the answer on the device', async () => {
        expect(getUpdateChannel()).toBe('self_hosted');
        const fetcher = answer(release('v99.0.0'));
        await expect(checkSelfHostedUpdate({ fetcher, now: 1_000 })).resolves.toMatchObject({ version: '99.0.0' });
        expect(fetcher).toHaveBeenCalledWith(GITHUB_LATEST_RELEASE_API, expect.objectContaining({ credentials: 'omit' }));
        expect(isSensitiveKey(UPDATE_CHECK_STORAGE_KEY)).toBe(false);

        const again = answer(release('v99.0.0'));
        await checkSelfHostedUpdate({ fetcher: again, now: 1_000 + UPDATE_CHECK_INTERVAL_MS - 1 });
        expect(again).not.toHaveBeenCalled();
        await checkSelfHostedUpdate({ fetcher: again, now: 1_000 + UPDATE_CHECK_INTERVAL_MS });
        expect(again).toHaveBeenCalledTimes(1);
    });

    it('shows nothing when up to date, offline, or on the hosted app', async () => {
        await expect(checkSelfHostedUpdate({ fetcher: answer(release(`v${APP_VERSION}`)), force: true })).resolves.toBeNull();
        await expect(checkSelfHostedUpdate({ fetcher: vi.fn().mockRejectedValue(new Error('offline')), force: true })).resolves.toBeNull();
        await expect(checkSelfHostedUpdate({ fetcher: answer({}, false), force: true })).resolves.toBeNull();
        vi.stubEnv('VITE_DEPLOYMENT_MODE', 'cloud');
        const fetcher = answer(release('v99.0.0'));
        expect(getUpdateChannel()).toBe('cloud');
        await expect(checkSelfHostedUpdate({ fetcher, force: true })).resolves.toBeNull();
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('lets only the self-hosted profile reach api.github.com', () => {
        expect(CSP_PROFILES.local.connectSrc).toContain('https://api.github.com');
        expect(CSP_PROFILES.cloud.connectSrc).not.toContain('https://api.github.com');
    });
});

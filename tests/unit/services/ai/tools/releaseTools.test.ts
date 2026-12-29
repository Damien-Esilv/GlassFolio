import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkForUpdateTool, getReleaseNotesTool } from '../../../../../src/services/ai/tools/releaseTools';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';
import { CHANGELOG } from '../../../../../src/constants/changelog';
import { APP_VERSION } from '../../../../../src/config/appVersion';
import { appStorage } from '../../../../../src/services/storage/appStorage';
import { UPDATE_CHECK_STORAGE_KEY } from '../../../../../src/services/storage/storageKeys';

describe('release AI tools (E44, TGLA-328)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        appStorage.removeItem(UPDATE_CHECK_STORAGE_KEY);
    });

    it('are registered and read-only', () => {
        registerAllStandardTools();
        expect(aiToolRegistry.getTool('get_release_notes')?.requiresConfirmation).toBe(false);
        expect(aiToolRegistry.getTool('check_for_update')?.requiresConfirmation).toBe(false);
        expect(aiToolRegistry.getTool('set_release_email_subscription')).toBeUndefined();
    });

    it('reads the newest versions with their translated texts', async () => {
        const result = await getReleaseNotesTool.execute({ limit: 1 }, { language: 'fr' });
        expect(result.releases).toHaveLength(1);
        expect(result.releases[0].version).toBe(CHANGELOG[0].version);
        expect(result.releases[0].title).not.toContain('entries.');
        expect(result.releases[0].highlights).toHaveLength(CHANGELOG[0].highlights.length);
    });

    it('tells a Docker install which version is out and the command to run', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tag_name: 'v99.0.0', html_url: 'https://github.com/Damien-Esilv/GlassFolio/releases/tag/v99.0.0' }) } as Response));
        const result = await checkForUpdateTool.execute({});
        expect(result).toMatchObject({ channel: 'self_hosted', currentVersion: APP_VERSION, updateAvailable: true, latestVersion: '99.0.0' });
        expect(result.howToUpdate).toContain('docker compose pull');
    });

    it('says the hosted app is always up to date', async () => {
        vi.stubEnv('VITE_DEPLOYMENT_MODE', 'cloud');
        await expect(checkForUpdateTool.execute({})).resolves.toMatchObject({ channel: 'cloud', updateAvailable: false });
    });
});

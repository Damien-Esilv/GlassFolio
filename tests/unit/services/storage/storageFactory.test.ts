import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The storage of each build: the public site has no account, so it comes without the vault server and the cloud (TGLA-443). */
describe('the storage of', () => {
    beforeEach(() => vi.resetModules());
    afterEach(() => vi.unstubAllEnvs());

    const storageOf = async (target: 'app' | 'showcase', mode: 'local' | 'cloud'): Promise<{ kind: string; synced: boolean; server: boolean }> => {
        vi.stubEnv('VITE_APP_TARGET', target);
        vi.stubEnv('VITE_DEPLOYMENT_MODE', mode);
        const { appStorage } = await import('../../../../src/services/storage/appStorage');
        const { getLocalVaultProvider, getSyncedStorageProvider } = await import('../../../../src/services/storage/storageFactory');
        return { kind: appStorage.getBacking().constructor.name, synced: getSyncedStorageProvider() !== null, server: getLocalVaultProvider() !== null };
    };

    it('the public site is the browser alone', async () => {
        expect(await storageOf('showcase', 'cloud')).toEqual({ kind: 'LocalStorageProvider', synced: false, server: false });
    });

    it('the app online is copied to the account', async () => {
        expect(await storageOf('app', 'cloud')).toEqual({ kind: 'SyncedBackingStorageProvider', synced: true, server: false });
    });

    it('an installation is the vault server', async () => {
        expect(await storageOf('app', 'local')).toEqual({ kind: 'SyncedBackingStorageProvider', synced: true, server: true });
    });
});

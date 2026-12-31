/**
 * What the first screen does without (TGLA-443, TGLA-446): each of these comes with the page, or the account, that needs
 * it. The weight itself is measured on the built files (scripts/check-startup-weight.mjs).
 */
import { describe, expect, it } from 'vitest';
import { FIRST_SCREENS } from '../../../src/config/firstScreens';
import { importChain, modulesOf } from './importGraph';

const APP = [...FIRST_SCREENS.app.shell, FIRST_SCREENS.app.page];
const SITE = [...FIRST_SCREENS.showcase.shell, FIRST_SCREENS.showcase.page];
const STARTUP = modulesOf(APP, { later: false });

/** Small pieces of these areas that the app does use at once */
const LIGHT = new Set([
    'src/services/ai/assistantRequests.ts',
    'src/services/connectors/relayClient.ts',
    'src/services/connectors/sources/walletAssets.ts',
    'src/services/connectors/storedConnections.ts',
    'src/services/connectors/types.ts',
    'src/services/import/assetPairNormalizer.ts',
    'src/services/tax/fiscalProfileEvent.ts',
]);

describe('the first screen comes without', () => {
    it.each([
        ['the tax rules', /^src\/services\/(tax|fiscal)\//],
        ['the assistant and its tools', /^src\/services\/ai\//],
        ['the imports', /^src\/services\/import\//],
        ['the bank and wallet connections', /^src\/services\/connectors\//],
        ['the data of the demo account', /^src\/services\/mockData/],
    ])('%s', (_name, area) => {
        const found = [...STARTUP].filter(module => area.test(module) && !LIGHT.has(module));
        // The way in, to know which import to put off
        expect(found.slice(0, 1).map(module => importChain(APP, module).join(' → '))).toEqual([]);
        expect(found).toEqual([]);
    });

    it('has no light piece that is no longer there', () => {
        expect([...LIGHT].filter(module => !STARTUP.has(module))).toEqual([]);
    });
});

/** Imported by storageFactory.ts, which the build of the site knows it never uses: they are not in its files */
const LEFT_OUT_BY_THE_BUILD = new Set(['src/services/storage/LocalVaultStorageProvider.ts', 'src/services/storage/SyncedBackingStorageProvider.ts']);

describe('the public site comes without', () => {
    it.each([
        ['the sign-in and the vault', /^src\/services\/security\/(authService|authErrorMapper|vaultService|passkeyService|totpService|crypto)\.ts$/],
        ['the data of the app', /^src\/services\/(db|demoData)\.ts$|^src\/services\/repositories\//],
        ['the account online', /^src\/services\/(supabase|contracts)\//],
        ['the library that checks data', /^src\/config\/zodRuntime\.ts$/],
    ])('%s', (_name, area) => {
        const found = [...modulesOf(SITE, { later: false, except: LEFT_OUT_BY_THE_BUILD })].filter(module => area.test(module));
        expect(found.slice(0, 1).map(module => importChain(SITE, module).join(' → '))).toEqual([]);
        expect(found).toEqual([]);
    });
});

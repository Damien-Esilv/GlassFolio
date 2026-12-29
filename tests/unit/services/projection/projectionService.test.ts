import { describe, it, expect, beforeEach } from 'vitest';
import { defaultProjectionSettings, parseProjectionSettings, projectionService } from '../../../../src/services/projection/projectionService';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { isServerPersistedKey, isVaultScopedKey } from '../../../../src/services/storage/storageKeys';

describe('projection settings (E43, TGLA-320)', () => {
    beforeEach(() => appStorage.clear());

    it('keeps the assumptions in the vault and on the local server', async () => {
        expect(await projectionService.getSettings()).toBeNull();
        const settings = { ...defaultProjectionSettings(12_345), years: 25, overrides: { profile_dynamic: { annualFeesPct: 0.1 } } };
        await projectionService.saveSettings(settings);
        expect(await projectionService.getSettings()).toEqual(settings);
        expect(isVaultScopedKey('glassfolio_projection_settings')).toBe(true);
        expect(isServerPersistedKey('glassfolio_projection_settings')).toBe(true);
    });

    it('drops unknown scenarios and clamps numbers read back', () => {
        const parsed = parseProjectionSettings({
            initial: -5, monthlyContribution: 'x', years: 99, inflationPct: 3, wrapperAgeYears: 2.4,
            scenarioIds: ['profile_dynamic', 'crypto_moon'], overrides: { crypto_moon: { grossReturnPct: 90 }, profile_balanced: { grossReturnPct: 400 } },
        });
        expect(parsed).toMatchObject({ initial: 0, monthlyContribution: 200, years: 30, inflationPct: 3, wrapperAgeYears: 2, scenarioIds: ['profile_dynamic'] });
        expect(parsed?.overrides).toEqual({ profile_balanced: { grossReturnPct: 50 } });
        expect(parseProjectionSettings('nope')).toBeNull();
        expect(parseProjectionSettings({ scenarioIds: ['unknown'] })?.scenarioIds).toEqual(defaultProjectionSettings().scenarioIds);
    });
});

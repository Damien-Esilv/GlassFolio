import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    deviceRecognitionService,
    describeDevice,
    getDeviceId,
    hashDevice,
} from '../../../../src/services/security/deviceRecognitionService';
import { auditLogService } from '../../../../src/services/security/auditLogService';
import { supabaseClient } from '../../../../src/services/supabase/supabaseClient';
import { appStorage } from '../../../../src/services/storage/appStorage';
import { DEVICE_ID_STORAGE_KEY, isServerPersistedKey, isVaultScopedKey } from '../../../../src/services/storage/storageKeys';

describe('device recognition (E36, TGLA-312, TGLA-315)', () => {
    beforeEach(async () => {
        appStorage.clear();
        await auditLogService.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('keeps one random 128-bit id per browser, outside the vault and the local server', () => {
        const id = getDeviceId();
        expect(id).toMatch(/^[0-9a-f]{32}$/);
        expect(getDeviceId()).toBe(id);
        expect(appStorage.getItem(DEVICE_ID_STORAGE_KEY)).toBe(id);
        expect(isVaultScopedKey(DEVICE_ID_STORAGE_KEY)).toBe(false);
        expect(isServerPersistedKey(DEVICE_ID_STORAGE_KEY)).toBe(false);
    });

    it('sends a per-account SHA-256 hash, so one browser is not linked across accounts', async () => {
        const deviceId = '0123456789abcdef0123456789abcdef';
        const a = await hashDevice('user-a', deviceId);
        expect(a).toMatch(/^[0-9a-f]{64}$/);
        expect(await hashDevice('user-a', deviceId)).toBe(a);
        expect(await hashDevice('user-b', deviceId)).not.toBe(a);
        expect(a).not.toContain(deviceId);
    });

    it('labels a device by browser and system only', () => {
        expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15')).toBe('Safari · macOS');
        expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('Edge · Windows');
        expect(describeDevice('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox · Linux');
        expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari · iOS');
        expect(describeDevice('')).toBe('Unknown device');
    });

    it('logs a new device (which notifies), but not the account\'s first one nor a known one', async () => {
        const register = vi.spyOn(supabaseClient, 'registerDeviceSignIn');

        register.mockResolvedValueOnce({ isNew: true, knownBefore: 0, emailed: false });
        await deviceRecognitionService.checkSignIn('token', 'user-a', 'fr');
        register.mockResolvedValueOnce({ isNew: false, knownBefore: 2, emailed: false });
        await deviceRecognitionService.checkSignIn('token', 'user-a', 'fr');
        expect(await auditLogService.getEntries(10, 'new_device_sign_in')).toHaveLength(0);

        register.mockResolvedValueOnce({ isNew: true, knownBefore: 2, emailed: true });
        await deviceRecognitionService.checkSignIn('token', 'user-a', 'fr');
        expect(await auditLogService.getEntries(10, 'new_device_sign_in')).toHaveLength(1);
        expect(register).toHaveBeenLastCalledWith('token', await hashDevice('user-a'), expect.any(String), 'fr');
    });

    it('never fails a sign-in: a network error gives null', async () => {
        vi.spyOn(supabaseClient, 'registerDeviceSignIn').mockRejectedValue(new Error('offline'));
        await expect(deviceRecognitionService.checkSignIn('token', 'user-a')).resolves.toBeNull();
    });

    it('marks the current device in the known devices list', async () => {
        const current = await hashDevice('user-a');
        vi.spyOn(supabaseClient, 'listKnownDevices').mockResolvedValue([
            { device_hash: current, label: 'Firefox · macOS', first_seen: '2026-12-01T10:00:00Z', last_seen: '2026-12-18T10:00:00Z' },
            { device_hash: 'b'.repeat(64), label: 'Safari · iOS', first_seen: '2026-11-01T10:00:00Z', last_seen: '2026-12-10T10:00:00Z' },
        ]);
        const devices = await deviceRecognitionService.listKnownDevices('token', 'user-a');
        expect(devices.map(device => device.isCurrent)).toEqual([true, false]);
        expect(devices[1]).toMatchObject({ hash: 'b'.repeat(64), label: 'Safari · iOS', lastSeen: '2026-12-10T10:00:00Z' });
    });

    it('forgets a known device through Supabase', async () => {
        const forget = vi.spyOn(supabaseClient, 'forgetKnownDevice').mockResolvedValue(undefined);
        await deviceRecognitionService.forgetKnownDevice('token', 'b'.repeat(64));
        expect(forget).toHaveBeenCalledWith('token', 'b'.repeat(64));
    });

    it('still returns the result when the audit log cannot be written', async () => {
        vi.spyOn(supabaseClient, 'registerDeviceSignIn').mockResolvedValue({ isNew: true, knownBefore: 2, emailed: true });
        vi.spyOn(auditLogService, 'record').mockRejectedValue(new Error('vault locked'));
        await expect(deviceRecognitionService.checkSignIn('token', 'user-a')).resolves.toMatchObject({ isNew: true });
    });
});

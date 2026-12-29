/**
 * Device recognition of cloud accounts (Epic E36, TGLA-312, TGLA-315).
 *
 * Each browser keeps a random 128-bit id (`gf_device_id`, a device preference that stays in the
 * browser). At every cloud sign-in the server receives SHA-256(user id ‖ device id) and a coarse
 * label ("Firefox · macOS"): never the id itself, an IP address or a location. When the server has
 * not seen the device before (and it is not the account's first one), it emails the account and the
 * app records `new_device_sign_in`, which becomes a security notification (E27).
 *
 * A device check never blocks or fails a sign-in.
 */

import { appStorage } from '../storage/appStorage';
import { DEVICE_ID_STORAGE_KEY } from '../storage/storageKeys';
import { supabaseClient, type DeviceSignInResult, type KnownDeviceRow } from '../supabase/supabaseClient';
import { auditLogService } from './auditLogService';

const DEVICE_ID_PATTERN = /^[0-9a-f]{32}$/;

const toHex = (bytes: Uint8Array): string => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');

/** This browser's random id, created on first use. */
export function getDeviceId(): string {
    const stored = appStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (stored && DEVICE_ID_PATTERN.test(stored)) return stored;
    const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    try {
        appStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    } catch {
        // storage refused: the id lives for this page only, the device will look new next time
    }
    return id;
}

/** What the server stores: a per-account hash, so two accounts on one browser are not linked. */
export async function hashDevice(userId: string, deviceId: string = getDeviceId()): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}:${deviceId}`));
    return toHex(new Uint8Array(digest));
}

const BROWSERS: ReadonlyArray<[RegExp, string]> = [
    [/Edg\//, 'Edge'],
    [/OPR\/|Opera/, 'Opera'],
    [/Firefox\//, 'Firefox'],
    [/Electron\//, 'GlassFolio Desktop'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
];

const SYSTEMS: ReadonlyArray<[RegExp, string]> = [
    [/iPhone|iPad|iPod/, 'iOS'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X|Macintosh/, 'macOS'],
    [/CrOS/, 'ChromeOS'],
    [/Linux/, 'Linux'],
];

/** Coarse, human label of a user agent: browser and system only, no version. */
export function describeDevice(userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
    const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
    const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
    return [browser, system].filter(Boolean).join(' · ') || 'Unknown device';
}

export interface KnownDevice {
    hash: string;
    label: string;
    firstSeen: string;
    lastSeen: string;
    isCurrent: boolean;
}

export const deviceRecognitionService = {
    /**
     * Reports this sign-in's device. Returns null when the check could not run (no network, no
     * Supabase): the sign-in goes on either way.
     */
    async checkSignIn(accessToken: string, userId: string, locale?: string): Promise<DeviceSignInResult | null> {
        try {
            const deviceLabel = describeDevice();
            const result = await supabaseClient.registerDeviceSignIn(accessToken, await hashDevice(userId), deviceLabel, locale);
            if (result?.isNew && result.knownBefore > 0) {
                await auditLogService.record('new_device_sign_in', deviceLabel, 'warning').catch(() => undefined);
            }
            return result;
        } catch {
            return null;
        }
    },

    async listKnownDevices(accessToken: string, userId: string): Promise<KnownDevice[]> {
        const [rows, currentHash] = await Promise.all([supabaseClient.listKnownDevices(accessToken), hashDevice(userId)]);
        return rows.map((row: KnownDeviceRow) => ({
            hash: row.device_hash,
            label: row.label,
            firstSeen: row.first_seen,
            lastSeen: row.last_seen,
            isCurrent: row.device_hash === currentHash,
        }));
    },

    async forgetKnownDevice(accessToken: string, deviceHash: string): Promise<void> {
        await supabaseClient.forgetKnownDevice(accessToken, deviceHash);
    },
};

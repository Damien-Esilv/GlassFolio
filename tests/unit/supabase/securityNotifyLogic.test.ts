import { NOT_ME_ACTION_PATH } from '../../../src/services/security/securityAlerts';
import { describe, it, expect } from 'vitest';
import {
    RATE_LIMIT_MS,
    buildEmailHtml,
    fillTemplate,
    formatSignInDate,
    notMeUrl,
    parseRequest,
    resolveLocale,
    shouldSendDeviceEmail,
    takeRateLimitSlot,
} from '../../../supabase/functions/security-notify/logic';
import en from '../../../supabase/functions/security-notify/locales/en.json';
import fr from '../../../supabase/functions/security-notify/locales/fr.json';

const HASH = 'a'.repeat(64);

describe('security-notify logic (E36, TGLA-314)', () => {
    it('accepts a device sign-in with a SHA-256 hash and a cleaned label, and refuses anything else', () => {
        expect(parseRequest({ action: 'device_sign_in', deviceHash: HASH, deviceLabel: ' Firefox · macOS<script> ' })).toEqual({
            ok: true,
            value: { action: 'device_sign_in', deviceHash: HASH, deviceLabel: 'Firefox · macOSscript', locale: undefined },
        });
        expect(parseRequest({ action: 'device_sign_in', deviceHash: 'not-a-hash' })).toEqual({ ok: false, error: 'Invalid device hash' });
        expect(parseRequest({ action: 'delete_everything' })).toEqual({ ok: false, error: 'Unknown action' });
        expect(parseRequest(null)).toEqual({ ok: false, error: 'Invalid request body' });
        expect(parseRequest({ action: 'passkey_added', passkeyName: 'x'.repeat(300) })).toMatchObject({ ok: true, value: { passkeyName: 'x'.repeat(100) } });
    });

    it('emails a new device, never the account\'s first one, never a known one', () => {
        expect(shouldSendDeviceEmail({ is_new: true, known_before: 1 })).toBe(true);
        expect(shouldSendDeviceEmail({ is_new: true, known_before: 0 })).toBe(false);
        expect(shouldSendDeviceEmail({ is_new: false, known_before: 3 })).toBe(false);
    });

    it('rate limits each action on its own, so a passkey email never swallows a new-device alert', () => {
        const sent = new Map<string, number>();
        expect(takeRateLimitSlot(sent, 'u1', 'passkey_added', 1_000)).toBe(true);
        expect(takeRateLimitSlot(sent, 'u1', 'device_sign_in', 1_001)).toBe(true);
        expect(takeRateLimitSlot(sent, 'u1', 'device_sign_in', 1_002)).toBe(false);
        expect(takeRateLimitSlot(sent, 'u2', 'device_sign_in', 1_002)).toBe(true);
        expect(takeRateLimitSlot(sent, 'u1', 'device_sign_in', 1_001 + RATE_LIMIT_MS)).toBe(true);
    });

    it('escapes every value put in the email and points the button at the app', () => {
        expect(fillTemplate('<strong>{{device}}</strong> {{missing}}', { device: '<img src=x>' })).toBe('<strong>&lt;img src=x&gt;</strong> {{missing}}');
        expect(notMeUrl(undefined)).toBe(`https://app.glassfolio.dev${NOT_ME_ACTION_PATH}`);
        expect(notMeUrl(undefined)).toBe('https://app.glassfolio.dev/settings?tab=security&notMe=1');
        expect(notMeUrl('https://dev-app.glassfolio.dev/')).toBe('https://dev-app.glassfolio.dev/settings?tab=security&notMe=1');
        const html = buildEmailHtml({
            locale: 'fr', heading: 'Titre', bodyHtml: 'Corps', alertNote: 'Note "x"', footerText: 'Pied',
            accent: 'warning', cta: { label: 'Ce n’était pas moi', url: 'https://app.glassfolio.dev/settings?tab=security&notMe=1' },
        });
        expect(html).toContain('<html lang="fr">');
        expect(html).toMatch(/href="https:\/\/app\.glassfolio\.dev\/settings\?tab=security&(amp;)?notMe=1"/);
        expect(html).toContain('Note &quot;x&quot;');
    });

    it('picks French for any fr locale and English otherwise, and dates the sign-in in UTC', () => {
        expect(resolveLocale(undefined, 'fr-CA')).toBe('fr');
        expect(resolveLocale('de', 'fr')).toBe('en');
        expect(resolveLocale()).toBe('en');
        const date = new Date('2026-12-18T09:05:00Z');
        expect(formatSignInDate(date, 'en')).toMatch(/18 December 2026.*09:05 UTC/);
        expect(formatSignInDate(date, 'fr')).toMatch(/18 décembre 2026.*09:05 UTC/);
    });

    it('has the new-device email in English and French with the same placeholders', () => {
        for (const locale of [en, fr]) {
            const strings = locale.device_sign_in;
            expect(strings.subject && strings.heading && strings.cta && strings.alertNote).toBeTruthy();
            expect(strings.body).toContain('{{device}}');
            expect(strings.body).toContain('{{date}}');
            expect(strings.body).toContain('{{email}}');
        }
    });
});

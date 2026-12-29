// Pure logic of the security-notify Edge Function (no Deno API): request checks, rate limits and the
// email template. Tested by Vitest (tests/unit/supabase/securityNotifyLogic.test.ts).

export type SecurityAction = 'passkey_added' | 'passkey_removed' | 'device_sign_in';
export const SECURITY_ACTIONS: readonly SecurityAction[] = ['passkey_added', 'passkey_removed', 'device_sign_in'];

export type SecurityNotificationRequest =
    | { action: 'passkey_added' | 'passkey_removed'; passkeyName: string; locale?: string }
    | { action: 'device_sign_in'; deviceHash: string; deviceLabel: string; locale?: string };

export type ParseResult = { ok: true; value: SecurityNotificationRequest } | { ok: false; error: string };

export const DEVICE_HASH_PATTERN = /^[0-9a-f]{64}$/;
const MAX_NAME_LENGTH = 100;
const MAX_LABEL_LENGTH = 80;

const cleanText = (value: unknown, max: number): string =>
    typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max) : '';

export function parseRequest(body: unknown): ParseResult {
    if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request body' };
    const raw = body as Record<string, unknown>;
    const action = raw.action;
    if (typeof action !== 'string' || !(SECURITY_ACTIONS as readonly string[]).includes(action)) {
        return { ok: false, error: 'Unknown action' };
    }
    const locale = typeof raw.locale === 'string' ? raw.locale.slice(0, 16) : undefined;
    if (action === 'device_sign_in') {
        const deviceHash = typeof raw.deviceHash === 'string' ? raw.deviceHash : '';
        if (!DEVICE_HASH_PATTERN.test(deviceHash)) return { ok: false, error: 'Invalid device hash' };
        return { ok: true, value: { action, deviceHash, deviceLabel: cleanText(raw.deviceLabel, MAX_LABEL_LENGTH), locale } };
    }
    return {
        ok: true,
        value: { action: action as 'passkey_added' | 'passkey_removed', passkeyName: cleanText(raw.passkeyName, MAX_NAME_LENGTH) || 'Passkey', locale },
    };
}

/** At most one email per user and per action every 30 s: one kind of alert never swallows another. */
export const RATE_LIMIT_MS = 30_000;

export function takeRateLimitSlot(lastSent: Map<string, number>, userId: string, action: SecurityAction, now: number): boolean {
    const key = `${userId}:${action}`;
    const last = lastSent.get(key);
    if (last !== undefined && now - last < RATE_LIMIT_MS) return false;
    lastSent.set(key, now);
    return true;
}

export interface DeviceRegistration {
    is_new: boolean;
    known_before: number;
}

/** A new device is reported unless it is the account's very first one (the sign-up device). */
export function shouldSendDeviceEmail(registration: DeviceRegistration): boolean {
    return registration.is_new === true && registration.known_before > 0;
}

export type EmailLocale = 'en' | 'fr';

export function resolveLocale(...candidates: Array<string | undefined>): EmailLocale {
    const raw = candidates.find((candidate) => typeof candidate === 'string' && candidate.length > 0) ?? 'en';
    return raw.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

export const escapeHtml = (text: string): string =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

/** Fills {{name}} placeholders with escaped values (the template itself is trusted markup). */
export function fillTemplate(template: string, values: Record<string, string>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in values ? escapeHtml(values[key]) : match));
}

export function formatSignInDate(date: Date, locale: EmailLocale): string {
    const formatted = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
        dateStyle: 'long',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(date);
    return `${formatted} UTC`;
}

/**
 * "It wasn't me?" in the app: Settings > Security with the dialog that signs the other devices out and leads to a
 * password change (same path as NOT_ME_ACTION_PATH of src/services/security/securityAlerts.ts, checked by a test).
 */
export function notMeUrl(appUrl: string | undefined): string {
    const base = (appUrl || 'https://app.glassfolio.dev').replace(/\/+$/, '');
    return `${base}/settings?tab=security&notMe=1`;
}

export interface EmailParts {
    locale: EmailLocale;
    heading: string;
    bodyHtml: string;
    alertNote: string;
    footerText: string;
    accent: 'positive' | 'warning';
    cta?: { label: string; url: string };
}

const ACCENTS = { positive: '#10b981', warning: '#f59e0b' } as const;

export function buildEmailHtml(parts: EmailParts): string {
    const cta = parts.cta
        ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px auto 4px auto;"><tr><td style="border-radius:10px;background-color:#2563eb;">
<a href="${escapeHtml(parts.cta.url)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(parts.cta.label)}</a>
</td></tr></table>`
        : '';
    return `<!DOCTYPE html>
<html lang="${parts.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(parts.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#0b1220;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0b1220;padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background-color:#111a2e;border:1px solid #223052;border-radius:16px;">
<tr><td align="center" style="padding:32px 32px 8px 32px;">
<img src="https://glassfolio.dev/logo120.png" width="56" height="56" alt="GlassFolio" style="display:block;border:0;">
<p style="margin:12px 0 0 0;font-size:16px;font-weight:700;letter-spacing:0.5px;color:#e6edf7;">GlassFolio</p>
</td></tr>
<tr><td style="padding:16px 32px 8px 32px;">
<h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;color:#ffffff;text-align:center;">${escapeHtml(parts.heading)}</h1>
<p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;color:#b8c4d9;">${parts.bodyHtml}</p>
${cta}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#1a233a;border-left:4px solid ${ACCENTS[parts.accent]};border-radius:8px;padding:12px 16px;margin:20px 0;">
<tr><td>
<p style="margin:0;font-size:13px;line-height:1.5;color:#e6edf7;">${escapeHtml(parts.alertNote)}</p>
</td></tr>
</table>
</td></tr>
<tr><td style="padding:16px 32px 32px 32px;border-top:1px solid #223052;">
<p style="margin:0;font-size:12px;line-height:1.6;color:#7f8ca6;text-align:center;">${escapeHtml(parts.footerText)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

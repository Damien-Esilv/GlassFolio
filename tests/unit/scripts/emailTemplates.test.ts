import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildAuthConfigPayload,
    assertLocalesComplete,
    loadLocales,
    EMAIL_EVENTS,
    apiFieldNames,
    renderHtml,
} from '../../../scripts/lib/emailTemplates.mjs';

const TEMPLATES_DIR = join(process.cwd(), 'supabase', 'templates');

describe('Email template builder (Epic E25 — TGLA-084)', () => {
    const payload = buildAuthConfigPayload(TEMPLATES_DIR) as Record<string, string | number | boolean>;

    it('produces subject + content for every event and enables notifications', () => {
        for (const event of Object.keys(EMAIL_EVENTS)) {
            const fields = apiFieldNames(event) as { subject: string; content: string; enabled: string | null };
            expect(typeof payload[fields.subject]).toBe('string');
            expect(typeof payload[fields.content]).toBe('string');
            if (fields.enabled) expect(payload[fields.enabled]).toBe(true);
        }
        expect(payload.mailer_otp_length).toBe(6);
        expect(payload.mailer_secure_email_change_enabled).toBe(true);
        expect(payload.passkey_enabled).toBe(true);
        expect(payload.site_url).toBe('https://app.glassfolio.dev');
        expect(payload.webauthn_rp_id).toBe('glassfolio.dev'); // existing passkeys are bound to this RP ID
        // The name Supabase reads back: any other one looks changed at every run, so the script never says « up to date ».
        expect(payload.webauthn_rp_display_name).toBe('GlassFolio');
        expect(payload).not.toHaveProperty('webauthn_rp_name');
        expect(String(payload.uri_allow_list)).not.toContain('localhost');
        expect(payload.mfa_totp_enroll_enabled).toBe(true);
    });

    it('branches on .Data.locale for every language with English as fallback', () => {
        const html = payload.mailer_templates_confirmation_content as string;
        expect(html).toContain('{{ if eq $loc "fr" }}');
        expect(html).toContain('{{ else }}');
        expect(html).toContain('Confirmez votre adresse email');
        expect(html).toContain('Confirm your email address');
        expect(payload.mailer_subjects_confirmation).toContain('est votre code de vérification Glassfolio');
    });

    it('confirmation email carries both the OTP code and the confirmation link', () => {
        const html = payload.mailer_templates_confirmation_content as string;
        expect(html).toContain('{{ .Token }}');
        expect(html).toContain('{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup');
    });

    it('recovery and email_change templates route to auth/confirm with token_hash', () => {
        const recoveryHtml = payload.mailer_templates_recovery_content as string;
        expect(recoveryHtml).toContain('{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery');

        const emailChangeHtml = payload.mailer_templates_email_change_content as string;
        expect(emailChangeHtml).toContain('{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email_change');

        const magicLinkHtml = payload.mailer_templates_magic_link_content as string;
        expect(magicLinkHtml).toContain('{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=magiclink');

        const inviteHtml = payload.mailer_templates_invite_content as string;
        expect(inviteHtml).toContain('{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite');
    });

    it('notification emails never expose a code or action link', () => {
        const html = payload.mailer_templates_password_changed_notification_content as string;
        expect(html).not.toContain('{{ .Token }}');
        expect(html).not.toContain('<a href=');
    });

    it('uses the provider and address variables of identity/email notifications', () => {
        expect(payload.mailer_templates_identity_linked_notification_content).toContain('{{ .Provider }}');
        expect(payload.mailer_templates_email_changed_notification_content).toContain('{{ .OldEmail }}');
    });

    it('leaves no unresolved [[placeholder]] in any template', () => {
        for (const value of Object.values(payload)) {
            if (typeof value === 'string') expect(value).not.toMatch(/\[\[\w+\]\]/);
        }
    });

    it('supports a new language by only adding a locale JSON file', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gf-email-'));
        cpSync(TEMPLATES_DIR, dir, { recursive: true });
        const en = JSON.parse(JSON.stringify((loadLocales(TEMPLATES_DIR) as Record<string, unknown>).en)) as {
            events: Record<string, Record<string, string>>;
        };
        en.events.confirmation.heading = 'Confirma tu correo';
        writeFileSync(join(dir, 'i18n', 'es.json'), JSON.stringify(en));

        const extended = buildAuthConfigPayload(dir) as unknown as Record<string, string>;
        expect(extended.mailer_templates_confirmation_content).toContain('{{ if eq $loc "es" }}');
        expect(extended.mailer_templates_confirmation_content).toContain('{{ else if eq $loc "fr" }}');
        expect(extended.mailer_templates_confirmation_content).toContain('Confirma tu correo');
    });

    it('fails fast when a language is missing a string', () => {
        const locales = loadLocales(TEMPLATES_DIR) as Record<string, { layout: Record<string, string>; events: Record<string, Record<string, string>> }>;
        const broken = {
            en: locales.en,
            de: { layout: locales.en.layout, events: { ...locales.en.events, confirmation: { subject: 'x' } } },
        };
        expect(() => assertLocalesComplete(broken)).toThrow(/de: events\.confirmation\.heading/);
    });

    it('requires the default locale', () => {
        const dir = mkdtempSync(join(tmpdir(), 'gf-email-nodefault-'));
        mkdirSync(join(dir, 'i18n'));
        writeFileSync(join(dir, 'i18n', 'fr.json'), '{}');
        expect(() => loadLocales(dir)).toThrow(/Default locale/);
    });

    /**
     * No mailbox publishes the rule it uses to spot a code. What they have in common (E61, TGLA-406): a short run of
     * digits in plain text, next to the words « verification code », near the top and in the notification's preview.
     */
    describe('a code that phones and mailboxes can spot', () => {
        const withCode = Object.entries(EMAIL_EVENTS).filter(([, spec]) => spec.code).map(([event]) => event);
        const locales = loadLocales(TEMPLATES_DIR) as Record<string, { events: Record<string, Record<string, string>> }>;
        const layout = readFileSync(join(TEMPLATES_DIR, 'layout.html'), 'utf8');
        const visibleText = (html: string): string => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const cases = Object.keys(locales).flatMap(lang => withCode.map(event => ({ lang, event })));
        const words = { en: /code/i, fr: /code/i } as Record<string, RegExp>;

        it.each(cases)('$event in $lang: the subject starts with the code and says what it is', ({ lang, event }) => {
            const { subject } = locales[lang].events[event];
            expect(subject.startsWith('{{ .Token }} ')).toBe(true);
            expect(subject).toMatch(words[lang]);
            expect(subject).toContain('Glassfolio');
        });

        it.each(cases)('$event in $lang: the first words of the email give the code', ({ lang, event }) => {
            const text = visibleText(renderHtml(layout, locales, lang, event).replaceAll('{{ .Token }}', '123456'));
            const start = text.slice(0, 80);
            expect(start).toContain('123456');
            expect(start).toMatch(words[lang]);
        });

        it.each(cases)('$event in $lang: the code is one piece of text, before any link, with no other number like it', ({ lang, event }) => {
            const html = renderHtml(layout, locales, lang, event).replaceAll('{{ .Token }}', '123456');
            expect(html).toMatch(/>123456<\/(p|span|strong)>/);
            const link = html.indexOf('<a href=');
            if (link !== -1) expect(html.lastIndexOf('123456')).toBeLessThan(link);
            expect(new Set(visibleText(html).match(/\d{4,8}/g))).toEqual(new Set(['123456']));
        });

        it('says how long the code lasts, and sets that same time', () => {
            expect(payload.mailer_otp_exp).toBe(3600);
            for (const { lang, event } of cases) expect(visibleText(renderHtml(layout, locales, lang, event)), `${lang} ${event}`).toContain('60 minutes');
        });

        it('cuts a long link anywhere, but never a word of the sentence before it', () => {
            const html = renderHtml(layout, locales, 'fr', 'confirmation');
            const sentence = html.slice(html.lastIndexOf('<p', html.indexOf('Copiez ce lien')), html.indexOf('Copiez ce lien'));
            expect(sentence).not.toContain('break-all');
            expect(html).toMatch(/<a [^>]*word-break:break-all/);
        });

        it('shows no code preview in the emails without a code', () => {
            for (const [event, spec] of Object.entries(EMAIL_EVENTS)) {
                if (!spec.code) expect(renderHtml(layout, locales, 'en', event), event).not.toContain('.Token }}');
            }
        });
    });
});

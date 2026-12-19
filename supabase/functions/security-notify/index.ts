// Supabase Edge Function: security emails of a cloud account.
//  - passkey_added / passkey_removed: a passkey changed on the account.
//  - device_sign_in (Epic E36): records the sign-in's device through glassfolio_register_device() (run with
//    the user's own session, no service key) and emails the account when the device is new, except for
//    the account's first device. The email links to the app's "It wasn't me" page.
// Pure logic (request checks, rate limits, template) lives in logic.ts.

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';
import enLocale from './locales/en.json' with { type: 'json' };
import frLocale from './locales/fr.json' with { type: 'json' };
import {
  buildEmailHtml,
  fillTemplate,
  formatSignInDate,
  notMeUrl,
  parseRequest,
  resolveLocale,
  shouldSendDeviceEmail,
  takeRateLimitSlot,
  type DeviceRegistration,
  type EmailLocale,
} from './logic.ts';

interface ActionStrings {
  subject: string;
  heading: string;
  body: string;
}

interface LocaleStrings {
  passkey_added: ActionStrings;
  passkey_removed: ActionStrings;
  device_sign_in: ActionStrings & { cta: string; alertNote: string };
  alertNote: string;
  footerText: string;
}

const LOCALES: Record<EmailLocale, LocaleStrings> = {
  en: enLocale as LocaleStrings,
  fr: frLocale as LocaleStrings,
};

const lastSent = new Map<string, number>();

// CORS is limited to the app origins (comma-separated ALLOWED_ORIGINS secret overrides the default).
const allowedOrigins = (Deno.env.get('ALLOWED_ORIGINS') || 'https://app.glassfolio.dev')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const resolveAllowedOrigin = (req: Request): string => {
  const origin = req.headers.get('Origin') || '';
  return allowedOrigins.includes(origin) ? origin : allowedOrigins[0];
};

const json = (req: Request, status: number, payload: unknown): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': resolveAllowedOrigin(req), 'Vary': 'Origin' },
  });

async function sendEmail(to: string, subject: string, html: string, userId: string): Promise<boolean> {
  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  const fromEmail = Deno.env.get('SECURITY_FROM_EMAIL') || 'GlassFolio <noreply@glassfolio.dev>';
  if (!resendApiKey) {
    console.log(`[security-notify] RESEND_API_KEY not set; skipped remote dispatch for user ${userId}`);
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${resendApiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: fromEmail, to: [to], subject, html }),
    });
    if (!res.ok) {
      console.error(`[security-notify] Resend delivery failed (${res.status}): ${await res.text()}`);
      return false;
    }
    return true;
  } catch (err: unknown) {
    console.error('[security-notify] Resend dispatch error:', err);
    return false;
  }
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': resolveAllowedOrigin(req),
        'Vary': 'Origin',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      },
    });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json(req, 401, { error: 'Missing Authorization header' });

    const supabase = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_ANON_KEY') || '', {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json(req, 401, { error: 'Invalid or expired session' });

    const parsed = parseRequest(await req.json().catch(() => null));
    if (!parsed.ok) return json(req, 400, { error: parsed.error });
    const request = parsed.value;

    const locale = resolveLocale(request.locale, user.user_metadata?.locale);
    const dict = LOCALES[locale];
    const safeEmail = user.email || '';

    if (request.action === 'device_sign_in') {
      // Recorded on every sign-in, even when the email is rate limited
      const { data, error } = await supabase.rpc('glassfolio_register_device', {
        p_device_hash: request.deviceHash,
        p_label: request.deviceLabel,
      });
      if (error) return json(req, 400, { error: 'Device could not be recorded' });
      const registration = data as DeviceRegistration;
      let emailed = false;
      if (shouldSendDeviceEmail(registration) && user.email && takeRateLimitSlot(lastSent, user.id, request.action, Date.now())) {
        const strings = dict.device_sign_in;
        const html = buildEmailHtml({
          locale,
          heading: strings.heading,
          bodyHtml: fillTemplate(strings.body, {
            device: request.deviceLabel || '—',
            date: formatSignInDate(new Date(), locale),
            email: safeEmail,
          }),
          alertNote: strings.alertNote,
          footerText: dict.footerText,
          accent: 'warning',
          cta: { label: strings.cta, url: notMeUrl(Deno.env.get('APP_URL')) },
        });
        emailed = await sendEmail(user.email, strings.subject, html, user.id);
      }
      return json(req, 200, { success: true, action: request.action, isNew: registration.is_new, knownBefore: registration.known_before, emailed });
    }

    if (!takeRateLimitSlot(lastSent, user.id, request.action, Date.now())) {
      return json(req, 429, { status: 'rate_limited', message: 'Notification throttled' });
    }
    const strings = dict[request.action];
    const html = buildEmailHtml({
      locale,
      heading: strings.heading,
      bodyHtml: fillTemplate(strings.body, { passkeyName: request.passkeyName, email: safeEmail }),
      alertNote: dict.alertNote,
      footerText: dict.footerText,
      accent: request.action === 'passkey_added' ? 'positive' : 'warning',
    });
    const emailed = user.email ? await sendEmail(user.email, strings.subject, html, user.id) : false;
    return json(req, 200, { success: true, action: request.action, emailed, dispatchedAt: new Date().toISOString() });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Unknown server error';
    return json(req, 500, { error: errorMsg });
  }
});

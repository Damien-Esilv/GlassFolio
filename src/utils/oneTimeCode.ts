/** Codes received by email, by text message or read in an authenticator: six digits (`mailer_otp_length`, TOTP). */
export const ONE_TIME_CODE_LENGTH = 6;

/**
 * The code held in what was typed, pasted or filled in (TGLA-407): « 123 456 », or a whole sentence copied from the
 * email. A run of exactly six digits wins over dates and order numbers; otherwise only the digits typed are kept.
 */
export function readOneTimeCode(text: string): string {
    const whole = /(?:^|\D)(\d{6})(?!\d)/.exec(text) ?? /(?:^|\D)(\d{3}[ \u00a0\u202f-]\d{3})(?!\d)/.exec(text);
    return (whole?.[1] ?? text).replace(/\D/g, '').slice(0, ONE_TIME_CODE_LENGTH);
}

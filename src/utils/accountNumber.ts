const KEPT_CHARACTERS = 4;

/**
 * Last characters of an account number: enough to recognise the account. The whole number is never kept (TGLA-360), it is
 * copied from a statement on the day a form asks for it.
 */
export function numberEndingOf(value: string | null | undefined): string | undefined {
    const clean = (value ?? '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();
    return clean.slice(-KEPT_CHARACTERS) || undefined;
}

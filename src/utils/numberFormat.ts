const made = new Map<string, Intl.NumberFormat>();

/**
 * The formatter of a language and its options, made once: it takes fifty times longer to make than to use, and a counter
 * that moves writes its number at each frame (TGLA-449). Throws a RangeError on a currency that Intl does not know.
 */
export function numberFormat(locale: string, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
    const key = `${locale} ${JSON.stringify(options)}`;
    const known = made.get(key);
    if (known) return known;
    const format = new Intl.NumberFormat(locale, options);
    made.set(key, format);
    return format;
}

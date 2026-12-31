/**
 * Text helpers of the cash flow engine: normalised words, merchant keys and readable labels from
 * raw bank labels (Epic E52 — TGLA-249). Pure functions.
 */

/** Upper case, no accents, every non-alphanumeric run turned into one space. */
export function normalizeText(value: string | undefined | null): string {
    if (!value) return '';
    return value
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, ' ')
        .trim();
}

/** True when `pattern` appears as whole words in `normalizedText` (both already normalised). */
export function containsWords(normalizedText: string, normalizedPattern: string): boolean {
    if (!normalizedPattern) return false;
    return ` ${normalizedText} `.includes(` ${normalizedPattern} `);
}

/** Phrases looked for as whole words, kept by their first word: a text is read once, however many they are. */
export type Phrases<T> = ReadonlyMap<string, readonly { phrase: string; value: T }[]>;

/** Normalised phrases ready for `phrasesIn`, each with what it stands for. */
export function indexPhrases<T>(entries: readonly (readonly [phrase: string, value: T])[]): Phrases<T> {
    const index = new Map<string, { phrase: string; value: T }[]>();
    for (const [phrase, value] of entries) {
        if (!phrase) continue;
        const [first] = phrase.split(' ', 1);
        const known = index.get(first);
        if (known) known.push({ phrase, value });
        else index.set(first, [{ phrase, value }]);
    }
    return index;
}

/** What the phrases found in `normalizedText` stand for: the same answer as `containsWords` for each of them. */
export function phrasesIn<T>(normalizedText: string, phrases: Phrases<T>): T[] {
    const found: T[] = [];
    for (let start = 0; start < normalizedText.length;) {
        const space = normalizedText.indexOf(' ', start);
        const end = space < 0 ? normalizedText.length : space;
        for (const { phrase, value } of phrases.get(normalizedText.slice(start, end)) ?? []) {
            const after = start + phrase.length;
            if (normalizedText.startsWith(phrase, start) && (after === normalizedText.length || normalizedText[after] === ' ')) found.push(value);
        }
        start = end + 1;
    }
    return found;
}

/** Operation-type words banks put in front of the label; they say nothing about the merchant. */
const NOISE_PREFIXES = indexPhrases([
    'PAIEMENT PAR CARTE', 'PAIEMENT CARTE', 'PAIEMENT CB', 'ACHAT CB', 'CARTE BANCAIRE', 'CARTE', 'CB',
    'PRLV SEPA', 'PRELEVEMENT SEPA', 'PRELEVEMENT', 'PRLV', 'ECHEANCE',
    'VIR SEPA RECU', 'VIR SEPA EMIS', 'VIR SEPA', 'VIR INST RECU', 'VIR INST', 'VIREMENT RECU', 'VIREMENT EMIS',
    'VIREMENT SEPA', 'VIREMENT PERMANENT', 'VIR PERMANENT', 'VIREMENT', 'VIR', 'PERMANENT', 'AVOIR', 'FACTURE CARTE',
    'DE', 'DU', 'PAR', 'VERS', 'POUR', 'RECU', 'EMIS',
].map(prefix => [prefix, prefix.split(' ')] as const));

const NOISE_WORDS = new Set(['SEPA', 'REF', 'MDT', 'ID', 'NUM', 'LIB', 'DATE', 'FR', 'EUR', 'X', 'XX', 'XXX', 'MOTIF']);

/** Drops dates, card masks, long numbers and references from a normalised label. */
function stripNoise(normalized: string): string[] {
    let text = ` ${normalized} `;
    // Dates: 12 03, 12 03 25, 12 03 2025, 2025 03 12 (punctuation already became spaces)
    text = text.replace(/ \d{1,2} \d{1,2}( \d{2,4})? /g, ' ');
    text = text.replace(/ \d{4} \d{2} \d{2} /g, ' ');
    // Card masks and references: X1234, CB 1234, numbers of 4+ digits, mixed tokens like 4X12AB34
    text = text.replace(/ X+\d+ /g, ' ');
    const words = text.trim().split(' ').filter(Boolean);
    const out: string[] = [];
    for (const word of words) {
        if (/^\d+$/.test(word)) continue;
        if (/\d/.test(word) && word.length >= 6) continue;
        if (NOISE_WORDS.has(word)) continue;
        out.push(word);
    }
    // Leading operation-type words (CARTE, PRLV SEPA, VIR…), as long as something follows them
    for (;;) {
        const prefix = NOISE_PREFIXES.get(out[0])?.find(({ value }) => value.every((word, index) => out[index] === word))?.value;
        if (!prefix || prefix.length === out.length) return out;
        out.splice(0, prefix.length);
    }
}

const keyOf = (kept: readonly string[], normalized: string): string => {
    const words = kept.filter(word => word.length > 1 || /\d/.test(word));
    return words.length === 0 ? normalized.slice(0, 40) : words.slice(0, 2).join(' ');
};

/**
 * Stable key of the merchant behind a raw bank label: "CARTE 12/03 NETFLIX.COM AMSTERDAM" and
 * "CB NETFLIX COM 4X1234" both give "NETFLIX COM". Used by rules, recurring detection and top merchants.
 */
export function merchantKey(rawLabel: string | undefined | null): string {
    const normalized = normalizeText(rawLabel);
    return keyOf(stripNoise(normalized), normalized);
}

const SMALL_WORDS = new Set(['DE', 'DU', 'DES', 'LA', 'LE', 'LES', 'ET', 'A', 'AU', 'AUX', 'EN', 'SUR', 'D', 'L']);

/** Names banks write in capitals that stay in capitals ("EDF", "SNCF"); every other word is title-cased. */
const ACRONYMS = new Set([
    'SA', 'SAS', 'SARL', 'SNC', 'EDF', 'GDF', 'SNCF', 'RATP', 'CPAM', 'CAF', 'DGFIP', 'URSSAF', 'UGC', 'BNP', 'LCL',
    'SFR', 'MSF', 'WWF', 'FNAC', 'KFC', 'IKEA', 'DAB', 'GAB', 'PEA', 'CTO', 'PER', 'LDDS', 'LEP', 'TVA', 'BP', 'CB',
    'USA', 'UK', 'EU', 'IBKR', 'HM', 'APL', 'RSA', 'MMA', 'AXA', 'MAIF', 'MAAF', 'MACIF',
]);

/** Words of a label shown in the lists. */
const MAX_SHOWN_WORDS = 4;

const shownAs = (kept: readonly string[], rawLabel: string): string => {
    const words = kept.slice(0, MAX_SHOWN_WORDS);
    while (words.length > 1 && SMALL_WORDS.has(words[words.length - 1])) words.pop();
    if (words.length === 0) return rawLabel.trim();
    return words
        .map((word, index) => {
            if (ACRONYMS.has(word)) return word;
            if (index > 0 && SMALL_WORDS.has(word)) return word.toLowerCase();
            return word.charAt(0) + word.slice(1).toLowerCase();
        })
        .join(' ');
};

export interface LabelReading {
    /** The normalised words of the label (see `normalizeText`) */
    words: string;
    /** See `merchantKey` */
    merchantKey: string;
    /** Readable label for the lists: "CARTE 12/03 CARREFOUR CITY PARIS 15" → "Carrefour City Paris" */
    displayLabel: string;
}

/** All the engine takes from a raw bank label. */
export function readLabel(rawLabel: string): LabelReading {
    const words = normalizeText(rawLabel);
    const kept = stripNoise(words);
    return { words, merchantKey: keyOf(kept, words), displayLabel: shownAs(kept, rawLabel) };
}

/** `readLabel` for a whole journal, where the same labels come back: each one is read once. */
export function labelReader(): typeof readLabel {
    const known = new Map<string, LabelReading>();
    return rawLabel => {
        const read = known.get(rawLabel) ?? readLabel(rawLabel);
        known.set(rawLabel, read);
        return read;
    };
}

/** Two-letter initials for the merchant badge ("Netflix Com" → "NC", "Edf" → "ED"). */
export function merchantInitials(label: string): string {
    const words = normalizeText(label).split(' ').filter(Boolean);
    if (words.length === 0) return '?';
    if (words.length === 1) return words[0].slice(0, 2);
    return `${words[0][0]}${words[1][0]}`;
}

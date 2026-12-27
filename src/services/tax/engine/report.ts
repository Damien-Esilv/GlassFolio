/**
 * The tax report every jurisdiction produces (Epic E55 — TGLA-354). The tax pages, the exports and the AI tools read
 * only this shape: they never branch on the country. A report is the result of pure functions, so the same data, the
 * same registry revision and the same engine version always give the same report.
 *
 * Every amount is in the jurisdiction's currency (EUR for France, GBP for the United Kingdom), converted at the rate
 * of each operation's day. Text is never stored here: labels are i18n keys under `tax:report.*` with their
 * parameters, so the report reads the same in English and French.
 */
import type { FiscalConfidence } from '../../../types/types.backend';
import type { JurisdictionId } from '../jurisdictions/types';
import type { RegistryInfo } from '../registry/loadRegistry';

/** Bumped whenever a rule changes a figure: a cached report of an older engine is computed again. */
export const TAX_ENGINE_VERSION = 5;

/** The kinds of asset or income a report groups its lines by, in the order the pages show them. */
export const TAX_SECTION_IDS = [
    'securities',
    'crypto',
    'income',
    'wrappers',
    'movables',
    'chattels',
    'realEstate',
] as const;
export type TaxSectionId = typeof TAX_SECTION_IDS[number];

/** One step of a calculation, shown under a line: `tax:report.steps.<key>` with its parameters. */
export interface CalcStep {
    key: string;
    params?: Record<string, string | number>;
}

/** The rule that matched an acquisition to a disposal (UK share identification). */
export type MatchingRule = 'sameDay' | 'bedAndBreakfast' | 'section104' | 'unmatched';

export interface MatchedPart {
    rule: MatchingRule;
    quantity: number;
    cost: number;
    /** Day of the acquisition matched (same day and 30-day rules) */
    acquiredOn?: string;
}

/** One taxable event: a disposal, an income, a withdrawal from a wrapper. */
export interface TaxLine {
    id: string;
    transactionIds: string[];
    /** YYYY-MM-DD */
    date: string;
    symbol: string;
    name: string;
    accountId?: string;
    kind: 'disposal' | 'income' | 'withdrawal' | 'exempt';
    /** Sale price or income received */
    proceeds: number;
    /** Allowable cost: price paid, share of the deposits, matched acquisitions */
    cost: number;
    fees: number;
    /** Gain (or loss, negative) or taxable income */
    result: number;
    /** Tax attributed to this line when the rule gives one (flat taxes, wrappers); totals live in the section */
    tax?: number;
    quantity?: number;
    /** Disposals this line stands for, when it gathers several (fees paid in coins); one otherwise */
    count?: number;
    matches?: MatchedPart[];
    confidence: FiscalConfidence;
    steps: CalcStep[];
    /** `tax:report.missing.<key>`: what would make the line exact */
    missing: string[];
    legalRef?: string;
    /** `tax:report.lineNotes.<key>`: e.g. why a line is exempt */
    noteKey?: string;
    /** Asset held abroad, when a country taxes its gains apart */
    foreign?: boolean;
    /** Box its result goes in, by registry concept: a bank's statement is compared with it (E58) */
    box?: string;
}

/** A labelled figure of a section: `tax:report.figures.<key>`. */
export interface TaxFigure {
    key: string;
    amount: number;
    /** How the page colours it */
    tone?: 'positive' | 'negative' | 'neutral' | 'highlight';
    params?: Record<string, string | number>;
}

export interface TaxSection {
    id: TaxSectionId;
    /** `tax:report.sections.<id>.<jurisdiction>.title|intro` */
    figures: TaxFigure[];
    lines: TaxLine[];
    legalRef?: string;
    /** `tax:report.notes.<key>` with parameters */
    notes: CalcStep[];
}

/** One box of an official form, with the amount to copy and how it was reached. */
export interface FormBox {
    boxId: string;
    /** `tax:report.boxes.<formId>.<boxId>` */
    labelKey: string;
    amount: number;
    confidence: FiscalConfidence;
    steps: CalcStep[];
    /** A count or a date rather than an amount */
    kind?: 'amount' | 'count' | 'text';
    text?: string;
    /** A text the form words itself (a box to tick, a choice): a translation key and its values */
    textKey?: string;
    textParams?: Record<string, string>;
}

/** `textKey` of a box the app cannot fill: the user writes it on the form */
export const TO_COMPLETE_KEY = 'tax:report.toComplete';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What a text box says, in the user's language; `date` writes its days in full (left as they are without it). */
export function boxText(box: Pick<FormBox, 'text' | 'textKey' | 'textParams'>, t: (key: string, params?: Record<string, unknown>) => string, date: (day: string) => string = day => day): string {
    const say = (value: string): string => (ISO_DAY.test(value) ? date(value) : value);
    if (!box.textKey) return say(box.text ?? '');
    return t(box.textKey, box.textParams && Object.fromEntries(Object.entries(box.textParams).map(([name, value]) => [name, say(value)])));
}

export interface FormSheet {
    formId: string;
    officialUrl?: string;
    boxes: FormBox[];
    /** Repeated blocks (one per disposal on the 2086, one per account on the 3916) */
    rows?: Array<{ key: string; title?: string; boxes: FormBox[] }>;
    /** `tax:report.notes.<key>`: how to use the form, or what only the user can answer */
    notes?: CalcStep[];
}

export type AnomalySeverity = 'blocking' | 'warning' | 'info';

/** Something the user can fix to make the report exact: `tax:report.anomalies.<key>`. */
export interface TaxAnomaly {
    key: string;
    severity: AnomalySeverity;
    transactionIds: string[];
    params?: Record<string, string | number>;
}

export interface TaxHeadline {
    gains: number;
    losses: number;
    net: number;
    taxableIncome: number;
    /** Tax this report estimates for the year, social contributions included */
    estimatedTax: number;
}

export interface TaxDataQuality {
    totalLines: number;
    determined: number;
    estimated: number;
    insufficient: number;
    complex: number;
}

export interface TaxReport {
    jurisdiction: JurisdictionId;
    taxYear: string;
    currency: 'EUR' | 'GBP';
    period: { start: string; end: string };
    engineVersion: number;
    registry: RegistryInfo;
    sections: TaxSection[];
    forms: FormSheet[];
    headline: TaxHeadline;
    /** How the tax of the year is reached from the sections: allowances, bands, losses */
    summary: { figures: TaxFigure[]; steps: CalcStep[] };
    anomalies: TaxAnomaly[];
    dataQuality: TaxDataQuality;
    /** Losses left to use in later years, by the year they arose */
    carryforwards: Array<{ fromYear: string; amount: number; expiresAfter?: string }>;
    /** Prices a figure of the year needs and no source gives: they can be typed by hand */
    missingPrices?: Array<{ symbol: string; day: string }>;
}

export const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/** A quantity of coins or shares keeps eight decimals: 0.005 bitcoin is not 0.01. */
export const roundQuantity = (value: number): number => Math.round(value * 1e8) / 1e8;

/** Prices to ask the user for, in the order they read them. */
export const sortMissingPrices = (prices: ReadonlyArray<{ symbol: string; day: string }>): Array<{ symbol: string; day: string }> =>
    [...prices].sort((a, b) => a.day.localeCompare(b.day) || a.symbol.localeCompare(b.symbol));

/** Counts the confidence of every line of the report. */
export function measureQuality(sections: readonly TaxSection[]): TaxDataQuality {
    const quality: TaxDataQuality = { totalLines: 0, determined: 0, estimated: 0, insufficient: 0, complex: 0 };
    for (const section of sections) {
        for (const line of section.lines) {
            quality.totalLines += 1;
            if (line.confidence === 'determined') quality.determined += 1;
            else if (line.confidence === 'estimated') quality.estimated += 1;
            else if (line.confidence === 'insufficient_data') quality.insufficient += 1;
            else quality.complex += 1;
        }
    }
    return quality;
}

/**
 * The papers to keep for a tax year (TGLA-403). A country says which paper proves which box and how long it can be
 * asked for; the list is that of the return the app prepared, so nothing is listed that the user does not declare.
 * GlassFolio keeps no paper: the user ticks the ones they have put away.
 */
import type { Declaration, DeclarationContext } from '../declaration/declaration';

/**
 * standard: the usual check period · business: books of a let property · sale: until what was bought is sold, then the
 * usual period · losses: until they are used, then the usual period. `tax:records.terms.<term>`
 */
export type RecordTerm = 'standard' | 'business' | 'sale' | 'losses';

export interface RecordFacts {
    declaration: Declaration;
    context: DeclarationContext;
    /** One of these boxes holds something; `salaries` also stands for `salaries_spouse` */
    declares(...concepts: string[]): boolean;
}

export interface RecordRule {
    /** `tax:records.items.<id>` */
    id: string;
    applies(facts: RecordFacts): boolean;
    term: RecordTerm | ((facts: RecordFacts) => RecordTerm);
    /** Banks, properties… it is asked from */
    names?(facts: RecordFacts): string[];
}

export interface RecordsSpec {
    rules: readonly RecordRule[];
    /** Last day it can be asked for; none while something is still held or left to use */
    until: Readonly<Record<'standard' | 'business', (taxYear: string) => string>>;
    officialUrl: string;
}

export interface RecordToKeep {
    id: string;
    term: RecordTerm;
    until?: string;
    names: string[];
    /** The user has put it away */
    kept: boolean;
}

export function recordsToKeep(spec: RecordsSpec, declaration: Declaration, context: DeclarationContext, kept: readonly string[]): RecordToKeep[] {
    // On the parents' return, the papers are theirs to keep
    if (declaration.duty.status === 'attached') return [];
    const filled = declaration.amounts.filter(({ amount }) => amount > 0).map(({ concept }) => concept);
    const facts: RecordFacts = {
        declaration, context,
        declares: (...concepts) => concepts.some(concept => filled.some(item => item === concept || item.startsWith(`${concept}_`))),
    };
    return spec.rules.filter(rule => rule.applies(facts)).map(({ id, term: termOf, names }) => {
        const term = typeof termOf === 'function' ? termOf(facts) : termOf;
        return {
            id, term, names: [...new Set(names?.(facts) ?? [])], kept: kept.includes(id),
            ...(term === 'standard' || term === 'business' ? { until: spec.until[term](context.taxYear) } : {}),
        };
    });
}

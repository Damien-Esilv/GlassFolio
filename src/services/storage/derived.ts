/**
 * What is worked out from the stored records is kept in memory until a record it read changes (TGLA-448): the journal
 * is decoded once for every page, and so is what comes from it. A result is shared by all those who ask for it, so
 * nobody changes what they read: it is frozen while the app is developed and tested, where a mistake then shows at once.
 */

type Argument = string | number | boolean | undefined;

interface Read {
    value: unknown;
    again: () => unknown;
}

interface Kept<Result> {
    args: readonly Argument[];
    reads: ReadonlyMap<string, Read>;
    result: Result;
}

/** Results of one function held at once: it is asked for a few currencies or accounts, not for hundreds. */
const MAX_KEPT = 4;

/** What the results being worked out have read so far, the innermost one last; nothing is noted inside an observation. */
const noting: (Map<string, Read> | null)[] = [];
const forgetters: (() => void)[] = [];

const note = (name: string, read: Read): void => {
    const reads = noting[noting.length - 1];
    if (reads && !reads.has(name)) reads.set(name, read);
};

/**
 * Reads something a result may depend on: the one being worked out is given again only while this says the same. What it
 * reads on the way does not count, so an observation can say less than the records it goes through.
 */
export function observe<T>(name: string, read: () => T): T {
    const again = (): T => {
        noting.push(null);
        try {
            return read();
        } finally {
            noting.pop();
        }
    };
    const value = again();
    note(name, { value, again });
    return value;
}

const isCurrent = (reads: ReadonlyMap<string, Read>): boolean => {
    for (const { value, again } of reads.values()) if (!Object.is(again(), value)) return false;
    return true;
};

const freeze = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const part of value instanceof Map ? value.values() : Object.values(value)) freeze(part);
};

/**
 * `work`, done once per arguments until what it read through `observe` (the stored records, the demo) changes. It
 * answers at once: what it would read after a pause could not be noted. What else it depends on is one of its arguments.
 */
export function derived<Args extends readonly Argument[], Result>(work: (...args: Args) => Result): (...args: Args) => Result {
    let kept: Kept<Result>[] = [];
    forgetters.push(() => { kept = []; });
    return (...args) => {
        const known = kept.find(one => one.args.length === args.length && one.args.every((arg, index) => Object.is(arg, args[index])));
        if (known && isCurrent(known.reads)) {
            known.reads.forEach((read, name) => note(name, read));
            return known.result;
        }
        const reads = new Map<string, Read>();
        noting.push(reads);
        try {
            const result = work(...args);
            if (result instanceof Promise) throw new TypeError('A derived result is worked out at once');
            if (import.meta.env.DEV) freeze(result);
            if (reads.size > 0) kept = [{ args, reads, result }, ...kept.filter(one => one !== known)].slice(0, MAX_KEPT);
            return result;
        } finally {
            noting.pop();
            // The result this one is a part of depends on the same records, even when this one failed
            reads.forEach((read, name) => note(name, read));
        }
    };
}

/** Drops every result: the vault is locked, or another one is opened. */
export function forgetDerived(): void {
    forgetters.forEach(forget => forget());
}

/**
 * What is saved of an estate (Epic E60 — TGLA-432): only what the user typed or corrected. What the app knows by itself
 * stays live: an account's balance follows the account, whatever else was said of it. A relative's file starts from
 * nothing, so all of it is saved. Pure functions.
 */
import { isCouple, PARTNER, type EstateAsset, type EstateFile, type EstateSpec } from './estate';

const LISTS = ['people', 'assets', 'debts', 'contracts', 'gifts'] as const;
type Lists = Pick<EstateFile, typeof LISTS[number]>;
/** Fields that changed; null where there is nothing any more */
type Patch = Readonly<Record<string, unknown>>;

export interface EstateChanges {
    /** The union, the wishes… everything that is not a list */
    facts: Patch;
    /** By line the app knows: what was corrected, or null when it was left out */
    lines: Readonly<Record<string, Patch | null>>;
    added: Partial<Lists>;
}

const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

function patchOf(before: object, after: object): Patch {
    const [from, to] = [before, after] as Array<Record<string, unknown>>;
    return Object.fromEntries([...new Set([...Object.keys(from), ...Object.keys(to)])].filter(field => !same(from[field], to[field])).map(field => [field, to[field] ?? null]));
}

const patched = <T extends object>(before: T, patch: Patch | null | undefined): T =>
    (patch ? Object.fromEntries(Object.entries({ ...before, ...patch }).filter(([, value]) => value !== null)) as T : before);

const factsOf = (file: EstateFile): object => Object.fromEntries(Object.entries(file).filter(([field]) => !(LISTS as readonly string[]).includes(field)));

export function changesOf(known: EstateFile, file: EstateFile): EstateChanges {
    const lines: Record<string, Patch | null> = {};
    const added: Partial<Record<keyof Lists, unknown[]>> = {};
    for (const list of LISTS) {
        const now = new Map(file[list].map(line => [line.id, line]));
        for (const line of known[list]) {
            const current = now.get(line.id);
            const patch = current ? patchOf(line, current) : null;
            if (!patch || Object.keys(patch).length > 0) lines[line.id] = patch;
            now.delete(line.id);
        }
        if (now.size > 0) added[list] = [...now.values()];
    }
    return { facts: patchOf(factsOf(known), factsOf(file)), lines, added: added as Partial<Lists> };
}

/** The user said something else than what the app knows of this line. */
export function isCorrected<T extends { id: string }>(known: readonly T[], line: T): boolean {
    const before = known.find(({ id }) => id === line.id);
    return before !== undefined && Object.keys(patchOf(before, line)).length > 0;
}

export function hasChanges(known: EstateFile, file: EstateFile): boolean {
    const { facts, lines, added } = changesOf(known, file);
    return [facts, lines, added].some(changes => Object.keys(changes).length > 0);
}

/** A list with this line, in the place of the former one or at the end. */
export const withLine = <T extends { id: string }>(lines: readonly T[], line: T): T[] =>
    (lines.some(({ id }) => id === line.id) ? lines.map(current => (current.id === line.id ? line : current)) : [...lines, line]);

/** A list with a line that was left out: where it was, as the app knows it. */
export function putBack<T extends { id: string }>(known: readonly T[], lines: readonly T[], id: string): T[] {
    const now = new Map(lines.map(line => [line.id, line]));
    const kept = known.flatMap(line => (line.id === id ? [line] : now.get(line.id) ?? []));
    return [...kept, ...lines.filter(line => !known.some(other => other.id === line.id))];
}

/** What the app knows today, with what the user said of it. */
export function applyChanges(known: EstateFile, { facts, lines, added }: EstateChanges): EstateFile {
    const lists = Object.fromEntries(LISTS.map(list => [
        list, [...known[list].filter(({ id }) => lines[id] !== null).map(line => patched(line, lines[line.id])), ...(added[list] ?? [])],
    ])) as unknown as Lists;
    return { ...patched(factsOf(known), facts) as EstateFile, ...lists };
}

/** Only what the country asks of a thing of this kind */
const askedOf = (questions: EstateSpec['assetQuestions'], { gain, committed, ...asset }: EstateAsset): EstateAsset =>
    ({ ...asset, ...(gain !== undefined && questions[asset.kind] === 'gain' ? { gain } : {}), ...(committed && questions[asset.kind] === 'committed' ? { committed } : {}) });

/**
 * Without what points to someone, or something, that is no longer in the file, nor what its country does not ask. A
 * couple married without a contract is under its first regime.
 */
export function consistentEstate(file: EstateFile, { regimes = [], assetQuestions }: Partial<Pick<EstateSpec, 'regimes' | 'assetQuestions'>> = {}): EstateFile {
    const { partner, regime, wishes, ...rest } = file;
    const couple = isCouple(file.union);
    const applied = file.union === 'married' ? regime ?? regimes[0] : undefined;
    const people = new Set(file.people.map(({ id }) => id));
    const assets = new Set(file.assets.map(({ id }) => id));
    const receives = (personId: string): boolean => people.has(personId) || (couple && personId === PARTNER);
    const sides = (['main', 'partner'] as const).filter(side => side === 'main' || couple).flatMap(side => {
        const { partner: choice, legacies = [] } = wishes[side] ?? {};
        const kept = legacies.filter(({ personId, assetId }) => receives(personId) && (!assetId || assets.has(assetId)));
        const said = { ...(couple && choice ? { partner: choice } : {}), ...(kept.length > 0 ? { legacies: kept } : {}) };
        return Object.keys(said).length > 0 ? [[side, said] as const] : [];
    });
    return {
        ...rest,
        ...(couple ? { partner: partner ?? {} } : {}),
        ...(applied ? { regime: applied } : {}),
        people: file.people.map(({ parentId, ...person }) => ({ ...person, ...(parentId && people.has(parentId) ? { parentId } : {}) })),
        assets: assetQuestions ? file.assets.map(asset => askedOf(assetQuestions, asset)) : file.assets,
        debts: file.debts.map(({ assetId, ...debt }) => ({ ...debt, ...(assetId && assets.has(assetId) ? { assetId } : {}) })),
        contracts: file.contracts.map(({ beneficiaries, ...contract }) => {
            const kept = beneficiaries?.filter(({ personId }) => receives(personId)) ?? [];
            return { ...contract, ...(kept.length > 0 ? { beneficiaries: kept } : {}) };
        }),
        gifts: file.gifts.filter(({ personId }) => people.has(personId)),
        wishes: Object.fromEntries(sides),
    };
}

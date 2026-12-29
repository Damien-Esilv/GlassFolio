/**
 * United Kingdom share identification rules (Epic E55 — TGLA-356), for shares, funds and cryptoassets alike
 * (TCGA 1992 s104, s105, s106A; HMRC Capital Gains Manual CG51500 onwards, Cryptoassets Manual CRYPTO22200).
 *
 * A disposal is matched, in this order:
 *  1. with acquisitions of the same asset on the same day;
 *  2. with acquisitions in the following 30 days ("bed and breakfasting"), earliest first;
 *  3. with the Section 104 holding: every other acquisition, pooled at its average cost.
 * Same-day acquisitions are matched with same-day disposals before any earlier disposal can claim them under the
 * 30-day rule, and earlier disposals claim 30-day acquisitions before later ones.
 *
 * Shares divided or grouped are the same holding, at the same cost (TCGA 1992 s127): everything is matched in the shares of
 * today, so those sold before a split are compared with those bought after it.
 *
 * A movement whose cost or quantity is not certain is `doubtful`: each disposal names those its own cost comes from.
 *
 * Pure: amounts in the tax currency, already converted at the rate of each operation's day.
 */
import { QTY_EPSILON, quantityTolerance } from '../../../portfolio/positionLedger';
import type { MatchedPart } from '../../engine/report';

interface Movement {
    id: string;
    date: string;
    quantity: number;
}

export type PoolMovement =
    /** Bought or received: `cost` is the allowable cost, fees included */
    | Movement & { kind: 'acquisition'; cost: number; doubtful?: boolean }
    /** Sold or exchanged: `proceeds` before fees, `fees` the incidental costs of disposal */
    | Movement & { kind: 'disposal'; proceeds: number; fees: number }
    /**
     * Left the tracked holdings without a disposal. A doubtful one may have no quantity: something moved that day, the
     * journal does not say how much
     */
    | Movement & { kind: 'removal'; doubtful?: boolean }
    /** Shares divided or grouped: `quantity` is how many more there are, negative when there are fewer */
    | Movement & { kind: 'split' };

type Traded = Exclude<PoolMovement, { kind: 'split' }>;

export interface MatchedDisposal {
    /** Day of the disposal (every disposal of one day is one disposal, s105) */
    date: string;
    movementIds: string[];
    quantity: number;
    proceeds: number;
    fees: number;
    cost: number;
    matches: MatchedPart[];
    /** Quantity sold beyond the recorded holdings, matched at zero cost */
    shortfall: number;
    /** The doubtful movements this cost comes from */
    doubtful: string[];
}

export interface MatchingResult {
    disposals: MatchedDisposal[];
    /** Section 104 holding left after the last movement */
    pool: { quantity: number; cost: number };
}

interface DayAcquisitions {
    quantity: number;
    cost: number;
    remaining: number;
    doubtful: string[];
}

/** A disposal being matched: `need` is what is left to match */
interface DayDisposal extends Omit<MatchedDisposal, 'doubtful'> {
    need: number;
    doubtful: Set<string>;
}

const dayOf = (date: string): string => date.slice(0, 10);

export function addDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** Take up to `need` from a day's acquisitions at their average cost. */
function take(acquisitions: DayAcquisitions, need: number): { quantity: number; cost: number } {
    const quantity = Math.min(need, acquisitions.remaining);
    if (quantity <= QTY_EPSILON) return { quantity: 0, cost: 0 };
    const cost = acquisitions.quantity > 0 ? acquisitions.cost * (quantity / acquisitions.quantity) : 0;
    acquisitions.remaining -= quantity;
    return { quantity, cost };
}

interface WithoutSplits {
    movements: readonly Traded[];
    /** How many of today's shares one share of that day has become */
    sharesToday: (day: string) => number;
}

/** Reads the splits against what was held on their day; they come before anything traded that day. */
function readSplits(movements: readonly PoolMovement[]): WithoutSplits {
    const traded = movements.filter((movement): movement is Traded => movement.kind !== 'split');
    if (traded.length === movements.length) return { movements: traded, sharesToday: () => 1 };

    const byDay = new Map<string, PoolMovement[]>();
    for (const movement of movements) {
        const day = dayOf(movement.date);
        byDay.set(day, [...(byDay.get(day) ?? []), movement]);
    }
    const ratios: Array<{ day: string; ratio: number }> = [];
    let held = 0;
    for (const day of [...byDay.keys()].sort()) {
        const ofDay = byDay.get(day) ?? [];
        const splits = ofDay.filter(movement => movement.kind === 'split');
        const more = splits.reduce((sum, split) => sum + split.quantity, 0);
        if (splits.length > 0 && held > QTY_EPSILON && held + more > QTY_EPSILON) {
            ratios.push({ day, ratio: (held + more) / held });
            held += more;
        } else if (more > 0) {
            // Shares of a holding the journal never saw: nobody knows what they had cost
            traded.push(...splits.map(({ id, date }, index): Traded => ({ kind: 'acquisition', id, date, quantity: index === 0 ? more : 0, cost: 0, doubtful: true })));
            held = more;
        }
        for (const movement of ofDay) {
            if (movement.kind !== 'split') held += movement.kind === 'acquisition' ? movement.quantity : -movement.quantity;
        }
        held = Math.max(0, held);
    }
    return { movements: traded, sharesToday: day => ratios.reduce((product, split) => (split.day > day ? product * split.ratio : product), 1) };
}

/**
 * Match every disposal of one asset. `windowDays` is the bed-and-breakfast window (30 days, from the registry).
 */
export function matchDisposals(recorded: readonly PoolMovement[], windowDays: number): MatchingResult {
    const { movements, sharesToday } = readSplits(recorded);
    const acquisitionsByDay = new Map<string, DayAcquisitions>();
    const disposalsByDay = new Map<string, DayDisposal>();
    const removalsByDay = new Map<string, { quantity: number; doubtful: string[] }>();

    for (const movement of movements) {
        const day = dayOf(movement.date);
        const quantity = movement.quantity * sharesToday(day);
        if (movement.kind === 'removal') {
            const current = removalsByDay.get(day) ?? { quantity: 0, doubtful: [] };
            current.quantity += Math.max(0, quantity);
            if (movement.doubtful) current.doubtful.push(movement.id);
            removalsByDay.set(day, current);
        } else if (quantity <= QTY_EPSILON) {
            continue;
        } else if (movement.kind === 'acquisition') {
            const current = acquisitionsByDay.get(day) ?? { quantity: 0, cost: 0, remaining: 0, doubtful: [] };
            current.quantity += quantity;
            current.remaining += quantity;
            current.cost += movement.cost;
            if (movement.doubtful) current.doubtful.push(movement.id);
            acquisitionsByDay.set(day, current);
        } else {
            const current = disposalsByDay.get(day)
                ?? { date: day, movementIds: [], quantity: 0, proceeds: 0, fees: 0, cost: 0, matches: [], shortfall: 0, need: 0, doubtful: new Set<string>() };
            current.movementIds.push(movement.id);
            current.quantity += quantity;
            current.need += quantity;
            current.proceeds += movement.proceeds;
            current.fees += movement.fees;
            disposalsByDay.set(day, current);
        }
    }

    const disposalDays = [...disposalsByDay.keys()].sort();
    const acquisitionDays = [...acquisitionsByDay.keys()].sort();

    const record = (disposal: DayDisposal, rule: MatchedPart['rule'], taken: { quantity: number; cost: number }, doubtful: Iterable<string>, acquiredOn?: string): void => {
        if (taken.quantity <= QTY_EPSILON) return;
        disposal.need -= taken.quantity;
        disposal.cost += taken.cost;
        for (const id of doubtful) disposal.doubtful.add(id);
        disposal.matches.push({ rule, quantity: taken.quantity, cost: taken.cost, ...(acquiredOn ? { acquiredOn } : {}) });
    };

    // 1. Same day
    for (const day of disposalDays) {
        const disposal = disposalsByDay.get(day);
        const acquisitions = acquisitionsByDay.get(day);
        if (disposal && acquisitions) record(disposal, 'sameDay', take(acquisitions, disposal.need), acquisitions.doubtful, day);
    }

    // 2. The following 30 days, earlier disposals first, earliest acquisitions first
    for (const day of disposalDays) {
        const disposal = disposalsByDay.get(day);
        if (!disposal || disposal.need <= QTY_EPSILON) continue;
        const last = addDays(day, windowDays);
        for (const acquiredOn of acquisitionDays) {
            if (acquiredOn <= day) continue;
            if (acquiredOn > last || disposal.need <= QTY_EPSILON) break;
            const acquisitions = acquisitionsByDay.get(acquiredOn);
            if (acquisitions) record(disposal, 'bedAndBreakfast', take(acquisitions, disposal.need), acquisitions.doubtful, acquiredOn);
        }
    }

    // 3. Section 104 holding, in date order
    const pool = { quantity: 0, cost: 0, doubtful: new Set<string>() };
    const days = [...new Set([...acquisitionDays, ...disposalDays, ...removalsByDay.keys()])].sort();
    const result: MatchedDisposal[] = [];
    for (const day of days) {
        const acquisitions = acquisitionsByDay.get(day);
        if (acquisitions && acquisitions.remaining > QTY_EPSILON) {
            const share = acquisitions.quantity > 0 ? acquisitions.remaining / acquisitions.quantity : 0;
            pool.quantity += acquisitions.remaining;
            pool.cost += acquisitions.cost * share;
            for (const id of acquisitions.doubtful) pool.doubtful.add(id);
            acquisitions.remaining = 0;
        }
        const removal = removalsByDay.get(day);
        for (const id of removal?.doubtful ?? []) pool.doubtful.add(id);
        const held = pool.quantity;
        const disposal = disposalsByDay.get(day);
        if (disposal) {
            if (disposal.need > QTY_EPSILON) {
                const quantity = Math.min(disposal.need, pool.quantity);
                if (quantity > QTY_EPSILON) {
                    const cost = pool.cost * (quantity / pool.quantity);
                    pool.quantity -= quantity;
                    pool.cost -= cost;
                    record(disposal, 'section104', { quantity, cost }, pool.doubtful);
                }
                if (disposal.need > quantityTolerance(disposal.quantity)) {
                    disposal.shortfall = disposal.need;
                    disposal.matches.push({ rule: 'unmatched', quantity: disposal.need, cost: 0 });
                    // What nobody could measure may be what is missing
                    for (const id of pool.doubtful) disposal.doubtful.add(id);
                }
            }
            const { need: _matched, doubtful, ...matched } = disposal;
            // Told in the shares of the day they were sold
            const shares = sharesToday(day);
            result.push({
                ...matched,
                quantity: matched.quantity / shares,
                shortfall: matched.shortfall / shares,
                matches: matched.matches.map(part => ({ ...part, quantity: part.quantity / shares })),
                doubtful: [...doubtful],
            });
        }
        if (removal && pool.quantity > QTY_EPSILON) {
            const quantity = Math.min(removal.quantity, pool.quantity);
            pool.cost -= pool.cost * (quantity / pool.quantity);
            pool.quantity -= quantity;
        }
        // A holding gone whole takes its doubts with it: what is acquired next starts from nothing
        if (pool.quantity <= quantityTolerance(held)) {
            pool.quantity = 0;
            pool.cost = 0;
            if (held > QTY_EPSILON) pool.doubtful.clear();
        }
    }

    return { disposals: result, pool: { quantity: pool.quantity, cost: pool.cost } };
}

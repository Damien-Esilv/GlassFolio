/** What every country's law starts from (Epic E60 — TGLA-430): what a will says, and who a contract names. */
import { round2 } from '../engine/report';
import { isUnited, PARTNER, type EstateContract, type EstateLine, type EstateView } from './estate';
import { childrenOf, sum } from './family';

/** Something a will leaves, at its real value, once reduced to what can be left */
export interface Legacy {
    personId: string;
    assetId?: string;
    share?: number;
    amount: number;
    /** Part of what the will says that is left */
    kept: number;
}

export const amountsOf = (items: ReadonlyArray<{ amount: number }>): number => sum(items.map(({ amount }) => amount));

/** Rounded, without those that say nothing. */
export const linesOf = (items: readonly EstateLine[]): EstateLine[] =>
    items.filter(({ amount }) => Math.abs(amount) >= 0.005).map(line => ({ ...line, amount: round2(line.amount) }));

/** Someone who died before receives nothing, by a will or a contract. */
function canReceive({ people, partner }: EstateView): (personId: string) => boolean {
    const living = new Set(people.filter(({ deceased }) => !deceased).map(({ id }) => id));
    return personId => (personId === PARTNER ? partner !== null : living.has(personId));
}

/** The legacies of a will on an estate of `net`; above `free`, they are all reduced in the same proportion. */
export function legaciesOf(view: EstateView, net: number, free: number, valueOf: (assetId: string) => number): Legacy[] {
    const receives = canReceive(view);
    const wanted = (view.wishes.legacies ?? []).filter(({ personId }) => receives(personId))
        .map(({ personId, assetId, share, amount = 0 }) => ({ personId, assetId, share, amount: assetId ? valueOf(assetId) : share === undefined ? amount : share * net }));
    const asked = amountsOf(wanted);
    const kept = asked > free ? free / asked : 1;
    return wanted.map(legacy => ({ ...legacy, amount: legacy.amount * kept, kept }));
}

/** Who a contract pays, and which part each has: those it names, else the spouse, else the children. */
export function receiversOf({ beneficiaries = [] }: EstateContract, view: EstateView): Array<{ personId: string; share: number }> {
    const receives = canReceive(view);
    const named = beneficiaries.filter(({ personId, share }) => share > 0 && receives(personId));
    const all = sum(named.map(({ share }) => share));
    if (all > 0) return named.map(({ personId, share }) => ({ personId, share: share / all }));
    if (view.partner && isUnited(view.union)) return [{ personId: PARTNER, share: 1 }];
    return childrenOf(view.people).map(({ personId, part }) => ({ personId, share: part }));
}

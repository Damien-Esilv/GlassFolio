/** Amounts of a yearly record, by name (Epic E58, shared since E63): let properties, businesses, documents. Pure. */
import { holderShare } from './household/household';

/** Amounts by name, positive and in cents; null when one of them is not a number. */
export function cleanAmounts(amounts: Readonly<Record<string, number>>): Record<string, number> | null {
    const clean: Record<string, number> = {};
    for (const [name, amount] of Object.entries(amounts)) {
        if (!Number.isFinite(amount) || amount < 0) return null;
        clean[name] = Math.round(amount * 100) / 100;
    }
    return clean;
}

export const sumOf = <F extends string>(amounts: Readonly<Partial<Record<F, number>>>, fields: readonly F[]): number =>
    Math.round(fields.reduce((sum, field) => sum + Math.max(0, amounts[field] ?? 0), 0) * 100) / 100;

/** Let properties and businesses of a return: those its members hold, half of what both partners own when they file apart, and the days it covers. */
export function recordsFor<T extends { holderId?: string; amounts: Partial<Record<string, number>> }>(records: readonly T[], members: readonly string[] | null, partOfYear: number): T[] {
    if (!members) return [...records];
    return records.flatMap(record => {
        const held = holderShare(record.holderId, members);
        const share = held * partOfYear;
        if (share === 0) return [];
        if (share === 1) return [record];
        const amounts = Object.fromEntries(Object.entries(record.amounts).map(([field, amount]) => [field, Math.round((amount ?? 0) * share * 100) / 100])) as T['amounts'];
        return [{ ...record, amounts, ...(held < 1 ? { holderId: members[0] } : {}) }];
    });
}

/**
 * Self-employment of the demo (Epic E63 — TGLA-413): the drawing lessons the partner gives as a micro-business, begun two
 * years ago. Years are relative to now. Demo vault only.
 */
import type { BusinessYear } from './tax/business/businessYear';

export function buildDemoBusinesses(now: Date = new Date()): BusinessYear[] {
    const year = now.getUTCFullYear();
    const record = (taxYear: number, liberal: number, startDate?: string): BusinessYear => ({
        id: `demo-business-${year - taxYear}`,
        jurisdiction: 'FR',
        taxYear: String(taxYear),
        name: 'Cours de dessin',
        kind: 'micro',
        holderId: 'partner',
        amounts: { liberal },
        ...(startDate ? { startDate } : {}),
        updatedAt: now.toISOString(),
    });
    return [record(year - 2, 1_350, `${year - 2}-09-01`), record(year - 1, 4_200)];
}

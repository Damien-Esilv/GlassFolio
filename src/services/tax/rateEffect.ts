/**
 * What a changed rate does to the user's tax (Epic E59 — TGLA-393): the year is prepared twice, with the change and
 * without it, and the rates in force stay as they are.
 */
import type { FiscalProfile } from '../../types/types.backend';
import { declarationService } from './declaration/declarationService';
import { appliedChanges, type RateChange } from './registry/rateCorrections';
import { taxReportService } from './taxReportService';

export interface RateEffect {
    /** Tax of the year, all its returns together */
    with: number;
    without: number;
}

/** Null when the change has no figure yet, or is not about the user's country. */
export async function rateEffect(change: RateChange, profile: FiscalProfile | undefined): Promise<RateEffect | null> {
    if (change.value === undefined || taxReportService.resolveProfile(profile)?.jurisdiction !== change.jurisdiction) return null;
    const others = appliedChanges().filter(({ id }) => id !== change.id);
    // Accepting an official value removes what the user had written for it
    const replaced = ({ jurisdiction, taxYear, path }: RateChange): boolean => jurisdiction === change.jurisdiction && taxYear === change.taxYear && path === change.path;
    const total = async (rates: readonly RateChange[]): Promise<number> =>
        (await declarationService.load(change.taxYear, profile, undefined, { rates })).returns.reduce((sum, item) => sum + item.total, 0);
    return {
        without: await total(change.state === 'applied' ? others : appliedChanges()),
        with: await total([...others.filter(other => !replaced(other)), { ...change, state: 'applied' }]),
    };
}

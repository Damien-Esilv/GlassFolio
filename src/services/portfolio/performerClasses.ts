/**
 * Asset classes the dashboard's best and worst performer cards look at (TGLA-297).
 * Vehicles lose value by design and estimated goods move once a year: left in, they would
 * almost always be the "worst performer". The user picks the classes in Settings.
 */
import { ASSET_CLASSES, getAssetClassConfig, getCanonicalAssetClass } from '../../constants/assetClasses';
import type { Position } from '../../types';

/** Cash never ranks: it has no performance of its own. */
export const PERFORMER_EXCLUDED_CLASSES: readonly string[] = ['Cash'];

/** Classes the user can choose from, in the order of the class list. */
export const PERFORMER_SELECTABLE_CLASSES: readonly string[] = ASSET_CLASSES.filter(
    (id) => !PERFORMER_EXCLUDED_CLASSES.includes(id),
);

/** Default: what has a market price; goods valued by estimate or by hand stay out. */
export const DEFAULT_PERFORMER_CLASSES: readonly string[] = PERFORMER_SELECTABLE_CLASSES.filter(
    (id) => !getAssetClassConfig(id).illiquid,
);

/** Keeps only known, selectable classes; falls back to the default when nothing usable is stored. */
export function resolvePerformerClasses(stored: readonly string[] | undefined): readonly string[] {
    if (!stored) return DEFAULT_PERFORMER_CLASSES;
    return stored.filter((id) => PERFORMER_SELECTABLE_CLASSES.includes(id));
}

/** Positions that may appear on the best and worst performer cards. */
export function filterPerformerPositions(positions: readonly Position[], classes: readonly string[]): Position[] {
    return positions.filter((position) => {
        const assetClass = getCanonicalAssetClass(position.type);
        return !PERFORMER_EXCLUDED_CLASSES.includes(assetClass) && classes.includes(assetClass);
    });
}

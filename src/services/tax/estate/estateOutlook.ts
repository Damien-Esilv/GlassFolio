/** What the household would leave today, for the advice of the year (Epic E60 — TGLA-435). */
import type { LeverEstate } from '../engine/levers';
import { getJurisdiction } from '../jurisdictions';
import { estimateEstate, totalTax } from './estate';
import { compareSavings } from './estateSavings';
import { estateDay, estateService, hasHappened, type EstatePlace } from './estateService';

/** The death of the user first; null once it is over: nothing can be done differently any more. */
export async function estateOutlook(place: EstatePlace): Promise<LeverEstate | null> {
    const [{ file }] = await estateService.list(place);
    if (hasHappened(file)) return null;
    const { estate } = getJurisdiction(place.jurisdiction);
    const day = estateDay(file);
    return { tax: totalTax(estimateEstate(estate, file, 'main', day)), savings: compareSavings(estate, file, 'main', day) };
}

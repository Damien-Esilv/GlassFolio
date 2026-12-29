/**
 * What one more gain would cost this year (Epic E55 — TGLA-366): each jurisdiction adds it to the user's own report, so
 * the losses to use, the allowance left and the tax band are theirs. The tax is the difference with and without it.
 */
export interface GainSimulationRequest {
    /** In the currency of the jurisdiction */
    gain: number;
    asset: 'securities' | 'crypto';
    /** Sale price, when a threshold depends on it; the gain when it is not given */
    proceeds?: number;
    /** Day of the sale, in the tax year: rates may change during it; its last day by default */
    date?: string;
}

export interface GainSimulation {
    /** Tax the gain adds to the year */
    tax: number;
    /** Part of the gain that is taxed */
    taxableGain: number;
    /** How the tax is reached: rates bands, allowances, options of the country */
    detail: Record<string, number | string | boolean>;
}

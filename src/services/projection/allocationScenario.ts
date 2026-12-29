/**
 * The user's own allocation as a projection scenario (TGLA-333): the value held in each asset class, weighted by
 * a long-run return per class (CLASS_RETURN_ASSUMPTIONS, changeable on the page), gives one yearly return to
 * project the whole portfolio. Pure functions, no storage.
 */
import {
    CLASS_RETURN_ASSUMPTIONS,
    MY_ALLOCATION_ID,
    getProjectionScenario,
    type ProjectionScenario,
    type ProjectionWrapper,
} from '../../config/projectionScenarios';

export interface AllocationSettings {
    /** Return assumed per asset class, in %, where the user changed it */
    returns: Record<string, number>;
    /** Tax wrapper the projection applies to the whole allocation */
    wrapper: ProjectionWrapper;
    /** Weighted return last computed on the page, kept for the AI tools (which do not read positions) */
    blendedReturnPct: number;
}

export interface AllocationSlice {
    classId: string;
    value: number;
    /** Share of the total, in % */
    weightPct: number;
    /** Yearly return assumed before fees, in % */
    returnPct: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Return assumed for a class: the user's value, else the default assumption, else the one for "Other". */
export function classReturn(classId: string, returns: Record<string, number> = {}): number {
    const own = returns[classId];
    if (typeof own === 'number' && Number.isFinite(own)) return own;
    return CLASS_RETURN_ASSUMPTIONS[classId] ?? CLASS_RETURN_ASSUMPTIONS.Other;
}

/** Each class held with its weight and return, largest first. Classes worth nothing are left out. */
export function allocationSlices(valueByClass: Record<string, number>, returns: Record<string, number> = {}): AllocationSlice[] {
    const held = Object.entries(valueByClass).filter(([, value]) => value > 0);
    const total = held.reduce((sum, [, value]) => sum + value, 0);
    if (total <= 0) return [];
    return held
        .map(([classId, value]) => ({ classId, value, weightPct: round2((value / total) * 100), returnPct: classReturn(classId, returns) }))
        .sort((a, b) => b.value - a.value);
}

/** Weighted yearly return of the slices, in %. */
export function blendedReturn(slices: AllocationSlice[]): number {
    const total = slices.reduce((sum, slice) => sum + slice.value, 0);
    if (total <= 0) return getProjectionScenario(MY_ALLOCATION_ID)?.grossReturnPct ?? 0;
    return round2(slices.reduce((sum, slice) => sum + slice.value * slice.returnPct, 0) / total);
}

/** The "my allocation" scenario with the weighted return and wrapper of the settings. */
export function withAllocation(scenario: ProjectionScenario, allocation: AllocationSettings | undefined): ProjectionScenario {
    if (scenario.id !== MY_ALLOCATION_ID || !allocation) return scenario;
    return { ...scenario, grossReturnPct: allocation.blendedReturnPct, wrapper: allocation.wrapper };
}

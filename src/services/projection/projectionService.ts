/**
 * Wealth projection settings (Epic E43 — TGLA-320): the last assumptions of the page, kept in the vault under
 * `glassfolio_projection_settings`. Unknown scenarios and out-of-range numbers are dropped when read back.
 */
import { db, delay } from '../db';
import {
    DEFAULT_INFLATION_PCT,
    DEFAULT_SCENARIO_IDS,
    PROJECTION_MAX_YEARS,
    PROJECTION_MIN_YEARS,
    RETIREMENT_AGE_RANGE,
    RETIREMENT_DEFAULTS,
    WITHDRAWAL_RATE_RANGE,
    getProjectionScenario,
} from '../../config/projectionScenarios';
import type { ProjectionSettings } from './projectionEngine';
import type { RetirementSettings } from './retirementEngine';
import type { AllocationSettings } from './allocationScenario';
import { CLASS_RETURN_ASSUMPTIONS, MY_ALLOCATION_ID, type ProjectionWrapper } from '../../config/projectionScenarios';

const WRAPPERS: readonly ProjectionWrapper[] = ['pea', 'cto', 'life_insurance', 'savings_account'];

export const DEFAULT_PROJECTION_YEARS = 20;
export const DEFAULT_MONTHLY_CONTRIBUTION = 200;

const finite = (value: unknown, fallback: number, min: number, max: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

export function defaultProjectionSettings(initial = 0): ProjectionSettings {
    return {
        initial: Math.max(0, Math.round(initial)),
        monthlyContribution: DEFAULT_MONTHLY_CONTRIBUTION,
        years: DEFAULT_PROJECTION_YEARS,
        inflationPct: DEFAULT_INFLATION_PCT,
        wrapperAgeYears: 0,
        scenarioIds: [...DEFAULT_SCENARIO_IDS],
        overrides: {},
        retirement: { ...RETIREMENT_DEFAULTS },
        allocation: parseAllocationSettings(undefined),
    };
}

/** Retirement inputs read back from storage, each one kept in range. */
export function parseRetirementSettings(raw: unknown): RetirementSettings {
    const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    return {
        currentAge: Math.round(finite(record.currentAge, RETIREMENT_DEFAULTS.currentAge, RETIREMENT_AGE_RANGE.min, RETIREMENT_AGE_RANGE.max)),
        monthlyIncome: finite(record.monthlyIncome, RETIREMENT_DEFAULTS.monthlyIncome, 0, 1e7),
        monthlyPension: finite(record.monthlyPension, RETIREMENT_DEFAULTS.monthlyPension, 0, 1e7),
        pensionAge: Math.round(finite(record.pensionAge, RETIREMENT_DEFAULTS.pensionAge, 50, 75)),
        withdrawalRatePct: finite(record.withdrawalRatePct, RETIREMENT_DEFAULTS.withdrawalRatePct, WITHDRAWAL_RATE_RANGE.min, WITHDRAWAL_RATE_RANGE.max),
    };
}

/** Own-allocation inputs read back from storage, each one kept in range (unknown classes dropped). */
export function parseAllocationSettings(raw: unknown): AllocationSettings {
    const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const returns: Record<string, number> = {};
    if (record.returns && typeof record.returns === 'object' && !Array.isArray(record.returns)) {
        for (const [classId, value] of Object.entries(record.returns as Record<string, unknown>)) {
            if (classId in CLASS_RETURN_ASSUMPTIONS && typeof value === 'number' && Number.isFinite(value)) returns[classId] = finite(value, 0, -50, 50);
        }
    }
    const wrapper = WRAPPERS.includes(record.wrapper as ProjectionWrapper) ? record.wrapper as ProjectionWrapper : 'cto';
    const fallback = getProjectionScenario(MY_ALLOCATION_ID)?.grossReturnPct ?? 5;
    return { returns, wrapper, blendedReturnPct: finite(record.blendedReturnPct, fallback, -50, 50) };
}

/** Settings read back from storage, or null when there are none or they are not usable. */
export function parseProjectionSettings(raw: unknown): ProjectionSettings | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const record = raw as Record<string, unknown>;
    const defaults = defaultProjectionSettings();
    const scenarioIds = Array.isArray(record.scenarioIds)
        ? record.scenarioIds.filter((id): id is string => typeof id === 'string' && Boolean(getProjectionScenario(id)))
        : defaults.scenarioIds;
    const overrides: ProjectionSettings['overrides'] = {};
    if (record.overrides && typeof record.overrides === 'object' && !Array.isArray(record.overrides)) {
        for (const [id, value] of Object.entries(record.overrides as Record<string, unknown>)) {
            if (!getProjectionScenario(id) || !value || typeof value !== 'object') continue;
            const entry = value as { grossReturnPct?: unknown; annualFeesPct?: unknown };
            overrides[id] = {
                ...(typeof entry.grossReturnPct === 'number' && Number.isFinite(entry.grossReturnPct) ? { grossReturnPct: finite(entry.grossReturnPct, 0, -50, 50) } : {}),
                ...(typeof entry.annualFeesPct === 'number' && Number.isFinite(entry.annualFeesPct) ? { annualFeesPct: finite(entry.annualFeesPct, 0, 0, 20) } : {}),
            };
        }
    }
    return {
        initial: finite(record.initial, defaults.initial, 0, 1e12),
        monthlyContribution: finite(record.monthlyContribution, defaults.monthlyContribution, 0, 1e9),
        years: Math.round(finite(record.years, defaults.years, PROJECTION_MIN_YEARS, PROJECTION_MAX_YEARS)),
        inflationPct: finite(record.inflationPct, defaults.inflationPct, -5, 20),
        wrapperAgeYears: Math.round(finite(record.wrapperAgeYears, 0, 0, 100)),
        scenarioIds: scenarioIds.length > 0 ? scenarioIds : defaults.scenarioIds,
        overrides,
        retirement: parseRetirementSettings(record.retirement),
        allocation: parseAllocationSettings(record.allocation),
    };
}

export const projectionService = {
    async getSettings(): Promise<ProjectionSettings | null> {
        await delay(60);
        return parseProjectionSettings(db.getProjectionSettingsRaw());
    },

    async saveSettings(settings: ProjectionSettings): Promise<void> {
        await delay(60);
        const clean = parseProjectionSettings(settings);
        if (clean) db.saveProjectionSettings(clean);
    },
};

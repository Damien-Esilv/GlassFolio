import { describe, it, expect, beforeEach, vi } from 'vitest';
import { compareProjectionScenariosTool, estimateRetirementAgeTool, projectPortfolioTool } from '../../../../../src/services/ai/tools/projectionTools';
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../../src/services/ai/tools';
import { portfolioService } from '../../../../../src/services/portfolioService';
import { appStorage } from '../../../../../src/services/storage/appStorage';

describe('projection AI tools (E43, TGLA-322)', () => {
    beforeEach(() => {
        appStorage.clear();
        vi.restoreAllMocks();
    });

    it('are registered and read-only', () => {
        registerAllStandardTools();
        expect(aiToolRegistry.getTool('project_portfolio')).toBeDefined();
        expect(aiToolRegistry.getTool('compare_projection_scenarios')).toBeDefined();
        expect(projectPortfolioTool.requiresConfirmation).toBe(false);
        expect(compareProjectionScenariosTool.requiresConfirmation).toBe(false);
    });

    it('projects from the portfolio value when no starting amount is given', async () => {
        vi.spyOn(portfolioService, 'getDashboardSummary').mockResolvedValue({ totalValue: 10_000 } as never);
        const result = await projectPortfolioTool.execute({ monthlyContribution: 100, years: 10, wrapper: 'cto' }) as { milestones: Array<{ year: number; contributed: number; net: number }>; wrapper: string };
        expect(result.wrapper).toBe('cto');
        expect(result.milestones.map(point => point.year)).toEqual([5, 10]);
        expect(result.milestones[1].contributed).toBe(22_000);
        expect(result.milestones[1].net).toBeGreaterThan(22_000);
    });

    it('compares scenarios with the gap to the bank offer they improve on', async () => {
        const result = await compareProjectionScenariosTool.execute({ scenarioIds: ['profile_dynamic', 'bank_dynamic', 'nope'], initial: 10_000, monthlyContribution: 200, years: 20 }) as {
            scenarios: Array<{ id: string; gapAtEnd?: number }>; unknownScenarioIds?: string[];
        };
        expect(result.scenarios.map(scenario => scenario.id)).toEqual(['profile_dynamic', 'bank_dynamic']);
        expect(result.scenarios[0].gapAtEnd).toBeGreaterThan(0);
        expect(result.unknownScenarioIds).toEqual(['nope']);
    });

    it('estimates the retirement age per scenario, read-only', async () => {
        registerAllStandardTools();
        expect(aiToolRegistry.getTool('estimate_retirement_age')?.requiresConfirmation).toBe(false);
        vi.spyOn(portfolioService, 'getDashboardSummary').mockResolvedValue({ totalValue: 50_000 } as never);
        const result = await estimateRetirementAgeTool.execute({ currentAge: 40, monthlyIncome: 1_500, monthlyContribution: 800, scenarioIds: ['livret_a', 'profile_dynamic', 'nope'] }) as {
            inputs: { currentAge: number; withdrawalRatePct: number };
            scenarios: Array<{ id: string; age: number | null; yearsToGo: number | null; capitalNeeded: number }>;
            unknownScenarioIds?: string[];
        };
        expect(result.inputs).toMatchObject({ currentAge: 40, withdrawalRatePct: 4 });
        expect(result.scenarios.map(entry => entry.id)).toEqual(['livret_a', 'profile_dynamic']);
        expect(result.scenarios[1].capitalNeeded).toBe(450_000);
        const [savings, etf] = result.scenarios;
        expect(etf.age).not.toBeNull();
        expect(savings.age === null || savings.age > (etf.age ?? 0)).toBe(true);
        expect(etf.yearsToGo).toBe((etf.age ?? 0) - 40);
        expect(result.unknownScenarioIds).toEqual(['nope']);
    });
});

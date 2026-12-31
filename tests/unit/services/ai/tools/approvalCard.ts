/** What the approval card of a tool shows, for the tools whose words are there at once. */
import { aiToolRegistry } from '../../../../../src/services/ai/aiToolRegistry';
import type { AIParameterSummary } from '../../../../../src/services/ai/types';

export const cardOf = (name: string, params: Record<string, unknown>, language: 'en' | 'fr' = 'fr'): AIParameterSummary[] =>
    aiToolRegistry.getTool(name)!.preview!(params, { language }) as AIParameterSummary[];

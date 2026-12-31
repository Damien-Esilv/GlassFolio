import { describe, it, expect, beforeEach, vi } from 'vitest';

const words = vi.hoisted(() => ({ loadTexts: vi.fn<(groups: readonly string[], language?: string) => Promise<void>>() }));
vi.mock('../../../../src/i18n', async importOriginal => ({ ...(await importOriginal<object>()), loadTexts: words.loadTexts }));

import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import { AIToolDefinition } from '../../../../src/services/ai/types';

describe('aiToolRegistry', () => {
  beforeEach(() => {
    aiToolRegistry.clear();
    words.loadTexts.mockReset().mockResolvedValue(undefined);
  });

  it('registers and retrieves a tool by name', () => {
    const dummyTool: AIToolDefinition = {
      name: 'test_tool',
      description: 'A test tool for unit tests',
      parameters: {
        type: 'object',
        properties: {
          val: { type: 'string', description: 'value' },
        },
      },
      execute: async (params) => ({ received: params }),
    };

    aiToolRegistry.registerTool(dummyTool);

    const retrieved = aiToolRegistry.getTool('test_tool');
    expect(retrieved).toBeDefined();
    expect(retrieved?.name).toBe('test_tool');
    expect(retrieved?.description).toBe('A test tool for unit tests');
  });

  it('executes a registered tool correctly', async () => {
    const calcTool: AIToolDefinition<{ a: number; b: number }, { sum: number }> = {
      name: 'add_numbers',
      description: 'Adds two numbers',
      parameters: {
        type: 'object',
        properties: {
          a: { type: 'number', description: 'first' },
          b: { type: 'number', description: 'second' },
        },
      },
      execute: async (params) => ({ sum: params.a + params.b }),
    };

    aiToolRegistry.registerTool(calcTool);

    const result = await aiToolRegistry.executeTool('add_numbers', { a: 10, b: 32 });
    expect(result).toEqual({ sum: 42 });
  });

  it('throws when executing an unknown tool', async () => {
    await expect(aiToolRegistry.executeTool('non_existent', {})).rejects.toThrow(
      "AI Tool 'non_existent' is not registered"
    );
  });

  describe('texts of the tools (TGLA-444)', () => {
    const steps: string[] = [];
    const taxTool: AIToolDefinition = {
      name: 'set_tax',
      description: 'Answers with the texts of the taxes',
      parameters: { type: 'object', properties: {} },
      texts: ['tax'],
      preview: () => {
        steps.push('preview');
        return [{ label: 'Year', values: ['2025'] }];
      },
      execute: async () => {
        steps.push('execute');
        return { success: true };
      },
    };
    beforeEach(() => {
      steps.length = 0;
      words.loadTexts.mockImplementation(async (groups, language) => {
        await Promise.resolve();
        steps.push(`texts ${groups.join(' ')} ${language}`);
      });
      aiToolRegistry.registerTool(taxTool);
    });

    it('are there before it runs, in the language of the answer', async () => {
      expect(await aiToolRegistry.executeTool('set_tax', {}, { language: 'fr' })).toEqual({ success: true });
      expect(steps).toEqual(['texts tax fr', 'execute']);
    });

    it('are there before the card that asks for approval', async () => {
      expect(await aiToolRegistry.previewTool('set_tax', {}, { language: 'en' })).toEqual([{ label: 'Year', values: ['2025'] }]);
      expect(steps).toEqual(['texts tax en', 'preview']);
    });

    it('keep it from changing anything when they cannot be downloaded', async () => {
      words.loadTexts.mockRejectedValue(new Error('offline'));
      await expect(aiToolRegistry.executeTool('set_tax', {})).rejects.toThrow('offline');
      expect(steps).toEqual([]);
    });

    it('are not asked for by a tool that has none', async () => {
      aiToolRegistry.registerTool({ name: 'plain', description: '', parameters: { type: 'object', properties: {} }, execute: async () => 'ok' });
      expect(await aiToolRegistry.executeTool('plain', {})).toBe('ok');
      expect(await aiToolRegistry.previewTool('plain', {})).toBeUndefined();
      expect(await aiToolRegistry.previewTool('unknown', {})).toBeUndefined();
      expect(words.loadTexts).not.toHaveBeenCalled();
    });
  });

  it('correctly formats tools for OpenAI and MCP schemas', () => {
    aiToolRegistry.registerTool({
      name: 'sample_tool',
      description: 'Sample description',
      parameters: {
        type: 'object',
        properties: {
          foo: { type: 'string', description: 'bar' },
        },
      },
      execute: async () => 'ok',
    });

    const openAITools = aiToolRegistry.formatToolsForOpenAI();
    expect(openAITools).toHaveLength(1);
    expect(openAITools[0].type).toBe('function');
    expect(openAITools[0].function.name).toBe('sample_tool');

    const mcpTools = aiToolRegistry.formatToolsForMCP();
    expect(mcpTools).toHaveLength(1);
    expect(mcpTools[0].name).toBe('sample_tool');
    expect(mcpTools[0].inputSchema.properties.foo).toBeDefined();
  });
});

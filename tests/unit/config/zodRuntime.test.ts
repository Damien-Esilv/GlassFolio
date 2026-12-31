import fs from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { sourceFiles } from '../standards/importGraph';

describe('zod runtime configuration (CSP: no unsafe-eval)', () => {
  it('declares jitless so zod never probes the Function constructor', async () => {
    const functionSpy = vi.spyOn(globalThis, 'Function');
    const { z } = await import('../../../src/config/zodRuntime');
    const zod = await import('zod');
    expect(zod.core.globalConfig.jitless).toBe(true);
    // zod keeps a reference to Function when it probes: with jitless it must not construct one
    z.object({ a: z.string() }).parse({ a: 'x' });
    expect(functionSpy).not.toHaveBeenCalled();
    functionSpy.mockRestore();
  });

  it('is the only module that takes zod from its package: any other one would get it before it is set up', () => {
    const direct = sourceFiles().filter(file => /^(import|export) (?!type )[^;]*from 'zod(\/[\w-]+)?';/m.test(fs.readFileSync(file, 'utf-8')));
    expect(direct).toEqual(['src/config/zodRuntime.ts']);
  });
});

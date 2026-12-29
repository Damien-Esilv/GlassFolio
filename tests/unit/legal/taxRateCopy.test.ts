import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const LANGS = ['en', 'fr'];
const read = (lang: string, file: string): string => readFileSync(join(process.cwd(), 'locales', lang, file), 'utf-8');

describe('PFU and licence wording', () => {
  it.each(LANGS)('never hard-codes the flat tax rate in %s copy', (lang) => {
    for (const file of ['tax.json', 'ai.json', 'legal.json']) {
      expect(read(lang, file), file).not.toMatch(/PFU[^"]{0,12}\b30\s?%|\b30\s?%\s*(flat|PFU)/i);
    }
    // Social rates come from the registry: the guide shows them through placeholders
    const guide = JSON.parse(read(lang, 'tax.json')).guideTopics;
    expect(guide.frPea.rules).toContain('{{socialRate}}');
  });

  it.each(LANGS)('lists the reduced social rate exceptions in %s', (lang) => {
    // The rate itself (17.2 % in 2026) comes from the registry: tests/unit/services/tax/guide.test.ts
    const guide = JSON.parse(read(lang, 'tax.json')).guideTopics;
    for (const topic of ['frSecurities', 'frDividends']) {
      expect(guide[topic].notes.socialExceptions).toContain('{{reducedSocialRate}}');
    }
  });

  it.each(LANGS)('does not call the source-available code open source in %s landing copy', (lang) => {
    expect(read(lang, 'landing.json')).not.toMatch(/open.?source|code ouvert|open codebase/i);
  });
});

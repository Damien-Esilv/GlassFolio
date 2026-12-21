import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pages laid out at once (E53, TGLA-347): the thinking orb is kept for real long work (AI, import, sign-in
 * returns, the first app load on a public host), and the opacity pulse for things that are live. Pages that wait
 * for data use the skeleton primitives of src/components/ui/skeleton instead.
 */
const ROOT = path.resolve(__dirname, '../../..');
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
const files = walk(path.join(ROOT, 'src')).map((file) => path.relative(ROOT, file));

const ORB_ALLOWED = new Set([
  'src/components/ui/AppThinkingOrb.tsx',
  'src/components/ui/LoadingScreen.tsx',
  'src/components/ui/PullToRefresh.tsx',
  'src/components/ai/AIChatPanel.tsx',
  'src/pages/ImportWizard.tsx',
  'src/pages/AuthConfirm.tsx',
  'src/pages/GoogleAuthCallback.tsx',
]);

const PULSE_ALLOWED = new Set([
  'src/components/Layout.tsx', // the live freshness dot
  'src/components/ai/AIMarkdownRenderer.tsx', // the assistant thinking and its caret
]);

const using = (pattern: RegExp): string[] =>
  files.filter((file) => pattern.test(fs.readFileSync(path.join(ROOT, file), 'utf-8')));

describe('instant pages guard (TGLA-347)', () => {
  it('uses the thinking orb only for real long work', () => {
    expect(using(/<AppThinkingOrb\b|<LoadingScreen\b/).filter((file) => !ORB_ALLOWED.has(file) && file !== 'src/App.tsx' && file !== 'src/ShowcaseApp.tsx' && file !== 'src/main.tsx')).toEqual([]);
  });

  it('pulses only what is live', () => {
    expect(using(/\banimate-pulse\b/).filter((file) => !PULSE_ALLOWED.has(file))).toEqual([]);
  });
});

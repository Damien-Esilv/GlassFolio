import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED_ICON_SIZES } from '../../../src/constants/icons';

/**
 * Guards for the E24 redesign (TGLA-345): the signs of a generated interface that were removed must not come
 * back. Each rule lists the offending lines so a failure says exactly what to change.
 */
const ROOT = path.resolve(__dirname, '../../..');

const walk = (dir: string, extensions: string[]): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full, extensions);
    return extensions.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
  });

const uiFiles = [...walk(path.join(ROOT, 'src'), ['.tsx']), path.join(ROOT, 'src/components/cashflow/formStyles.ts')];

interface Hit { file: string; line: number; text: string }

const scan = (files: string[], test: (line: string) => boolean): string[] =>
  files.flatMap((file) =>
    fs.readFileSync(file, 'utf-8').split('\n')
      .map((text, index): Hit => ({ file: path.relative(ROOT, file), line: index + 1, text: text.trim() }))
      .filter((hit) => test(hit.text) && !hit.text.startsWith('//') && !hit.text.startsWith('*'))
      .map((hit) => `${hit.file}:${hit.line} ${hit.text.slice(0, 140)}`));

describe('unslop guards: type', () => {
  it('uses weights 400–600 only (no bold, extrabold or black)', () => {
    expect(scan(uiFiles, (l) => /\bfont-(bold|extrabold|black)\b/.test(l))).toEqual([]);
  });

  it('never prints text below 12px', () => {
    expect(scan(uiFiles, (l) => /\btext-\[(9|10|11)px\]|fontSize[:=]\s*\{?\s*(9|10|11)\b/.test(l))).toEqual([]);
  });

  it('writes labels in sentence case, not uppercase with wide tracking', () => {
    expect(scan(uiFiles, (l) => /\buppercase\b/.test(l) && /\btracking-(wide|wider|widest)\b/.test(l))).toEqual([]);
  });
});

describe('unslop guards: depth', () => {
  it('has no coloured shadows', () => {
    expect(scan(uiFiles, (l) => /\bshadow-(brand|primary|positive|negative|warning|success|error|accent-[a-z]+)\//.test(l))).toEqual([]);
  });

  it('has no blurred colour blobs', () => {
    expect(scan(uiFiles, (l) => /\bblur-(2xl|3xl|\[)/.test(l))).toEqual([]);
  });
});

describe('unslop guards: motion', () => {
  it('names what it transitions instead of transition-all', () => {
    expect(scan(uiFiles, (l) => /\btransition-all\b/.test(l))).toEqual([]);
  });

  it('does not grow, lift or bounce things on hover', () => {
    expect(scan(uiFiles, (l) => /\b(group-)?hover:(scale-|-translate-y-)|\banimate-(bounce|spin-slow)\b/.test(l))).toEqual([]);
  });

  it('uses only animation classes that exist (no animate-in helpers)', () => {
    expect(scan(uiFiles, (l) => /\banimate-in\b|\bslide-in-from-|\bzoom-in\b/.test(l))).toEqual([]);
  });
});

describe('unslop guards: icons', () => {
  it('sizes lucide icons and asset marks by role only', () => {
    const offenders = uiFiles.flatMap((file) => {
      const source = fs.readFileSync(file, 'utf-8');
      const names = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)]
        .flatMap((m) => m[1].split(','))
        .map((n) => n.trim().split(/\s+as\s+/).pop() ?? '')
        .filter((n) => n && !n.startsWith('type '));
      if (names.length === 0) return [];
      const tag = new RegExp(`<(${names.join('|')})\\b[^<>]*?size=\\{(\\d+)\\}`, 'g');
      return [...source.matchAll(tag)]
        .filter((m) => !ALLOWED_ICON_SIZES.includes(Number(m[2])))
        .map((m) => `${path.relative(ROOT, file)} <${m[1]} size={${m[2]}}>`);
    });
    expect(offenders).toEqual([]);
  });
});

describe('unslop guards: copy', () => {
  const localeFiles = walk(path.join(ROOT, 'locales'), ['.json']);
  const strings = (file: string): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    const visit = (node: unknown, key: string): void => {
      if (typeof node === 'string') out.push([key, node]);
      else if (node && typeof node === 'object') Object.entries(node).forEach(([k, v]) => visit(v, key ? `${key}.${k}` : k));
    };
    visit(JSON.parse(fs.readFileSync(file, 'utf-8')), '');
    return out;
  };
  const label = (file: string, key: string): string => `${path.relative(ROOT, file)} ${key}`;

  it('has no emoji in interface text', () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{FE0F}]/u;
    expect(localeFiles.flatMap((f) => strings(f).filter(([, v]) => emoji.test(v)).map(([k]) => label(f, k)))).toEqual([]);
  });

  it('does not shout: no exclamation mark ending a sentence', () => {
    const shout = /[\p{L})\d] ?!(\s|$)/u;
    expect(localeFiles.flatMap((f) => strings(f).filter(([, v]) => shout.test(v)).map(([k]) => label(f, k)))).toEqual([]);
  });
});

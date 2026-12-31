/** One language on the screen, one file per group, loaded on demand (TGLA-444): what would bring them all back. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_TEXTS, SITE_TEXTS, TEXT_GROUPS } from '../../../src/config/textGroups';

const SRC = path.resolve(process.cwd(), 'src');
const sources = (fs.readdirSync(SRC, { recursive: true }) as string[]).filter(file => /\.tsx?$/.test(file)).map(file => file.split(path.sep).join('/'));
const using = (pattern: RegExp): string[] => sources.filter(file => pattern.test(fs.readFileSync(path.join(SRC, file), 'utf8')));

describe('texts of the interface', () => {
    it.each(['en', 'fr'])('declares every file of locales/%s', language => {
        const files = fs.readdirSync(path.resolve(process.cwd(), 'locales', language)).map(file => file.replace(/\.json$/, ''));
        expect([...TEXT_GROUPS].sort()).toEqual(files.sort());
    });

    it('starts with known groups, each once', () => {
        for (const groups of [APP_TEXTS, SITE_TEXTS]) {
            expect(new Set(groups).size).toBe(groups.length);
            expect(groups.filter(group => !(TEXT_GROUPS as readonly string[]).includes(group))).toEqual([]);
        }
    });

    it('imports no file of texts outside src/i18n.ts, which loads them on demand', () => {
        expect(using(/from\s+['"][^'"]*locales\/|import\(\s*['"][^'"]*locales\//)).toEqual(['i18n.ts']);
    });

    it('changes the language through switchLanguage, which brings the texts first', () => {
        expect(using(/\.changeLanguage\(/)).toEqual(['i18n.ts']);
    });
});

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/** A button drawn as a switch says so to screen readers: role="switch" and its state (TGLA-425). */
const SWITCH_SHAPE = /w-(?:9|10|12) h-(?:5|6) rounded-full transition-colors relative/g;

const tsxFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return tsxFiles(full);
        return entry.name.endsWith('.tsx') ? [full] : [];
    });

describe('Switches', () => {
    it('announce themselves and their state', () => {
        const silent: string[] = [];
        let seen = 0;
        for (const file of tsxFiles(path.resolve(process.cwd(), 'src'))) {
            const source = fs.readFileSync(file, 'utf8');
            for (const match of source.matchAll(SWITCH_SHAPE)) {
                seen += 1;
                const start = source.lastIndexOf('<button', match.index);
                const button = source.slice(start, source.indexOf('</button>', match.index));
                if (!button.includes('role="switch"') || !button.includes('aria-checked=')) {
                    silent.push(`${path.relative(process.cwd(), file)}:${source.slice(0, match.index).split('\n').length}`);
                }
            }
        }
        expect(seen).toBeGreaterThan(10);
        expect(silent).toEqual([]);
    });
});

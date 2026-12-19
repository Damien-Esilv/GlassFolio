/**
 * Every donut parts its slices with a stroke in the card colour, never with an angular padding (TGLA-333): an
 * angular gap is narrower near the centre than at the outer edge, a stroke keeps the same width all along.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : [];
});

describe('donut slice gaps', () => {
    it('uses no angular padding on any <Pie>', () => {
        const offenders: string[] = [];
        for (const file of files(join(process.cwd(), 'src'))) {
            const source = readFileSync(file, 'utf8');
            for (const match of source.matchAll(/<Pie\b[\s\S]*?>/g)) {
                const padding = /paddingAngle=\{([^}]*)\}/.exec(match[0]);
                if (padding && Number(padding[1]) !== 0) offenders.push(`${file}: paddingAngle=${padding[1]}`);
                if (!/stroke="var\(--bg-card\)"/.test(match[0])) offenders.push(`${file}: no card-coloured stroke`);
            }
        }
        expect(offenders).toEqual([]);
    });
});

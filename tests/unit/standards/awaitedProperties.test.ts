import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const TESTS = join(import.meta.dirname, '../..');

/** `fc.assert` answers with a promise: left alone, a property that fails is reported beside its test, which passes. */
describe('property tests (TGLA-449)', () => {
    it('wait for what they check', () => {
        const forgotten = readdirSync(TESTS, { recursive: true, encoding: 'utf8' })
            .filter(file => /\.test\.tsx?$/.test(file))
            .flatMap(file => readFileSync(join(TESTS, file), 'utf8').split('\n').flatMap((line, index) => (/^\s*fc\.assert\(/.test(line) ? [`${file}:${index + 1}`] : [])));
        expect(forgotten).toEqual([]);
    });
});

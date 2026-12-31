/** What a browser downloads before the first screen, read from the built files (TGLA-446). */
import { describe, expect, it } from 'vitest';
import { startupReport } from '../../../scripts/lib/startupWeight.mjs';

const chunk = (file: string, modules: string[], imports: string[] = [], css: string[] = []) => ({
    type: 'chunk', fileName: file, moduleIds: modules.map(module => `/project/${module}`), imports, code: `/* ${file} */`.repeat(200), viteMetadata: { importedCss: new Set(css) },
});
const BUILD = [
    chunk('main.js', ['src/main.tsx'], ['react.js'], ['main.css']),
    chunk('react.js', ['node_modules/react/index.js']),
    chunk('App.js', ['src/App.tsx', 'src/services/db.ts'], ['react.js', 'main.js']),
    chunk('Dashboard.js', ['src/pages/Dashboard.tsx'], ['App.js']),
    chunk('Taxes.js', ['src/pages/Taxes.tsx'], ['App.js']),
    { type: 'asset', fileName: 'main.css', source: 'a{color:red}'.repeat(100) },
];
const ROOTS = ['src/main.tsx', 'src/App.tsx', 'src/pages/Dashboard.tsx'];
const report = (over: Partial<Parameters<typeof startupReport>[0]> = {}): ReturnType<typeof startupReport> =>
    startupReport({ output: BUILD, folder: '/project', roots: ROOTS, limits: { kb: 100, files: 10 }, ...over });

describe('startupReport', () => {
    it('counts each file of the start once, styles included, and none of the pages opened later', () => {
        const { files, kb, problems } = report();
        expect(files.map(({ file }) => file).sort()).toEqual(['App.js', 'Dashboard.js', 'main.css', 'main.js', 'react.js']);
        expect(kb).toBeCloseTo(files.reduce((total, file) => total + file.kb, 0), 5);
        expect(kb).toBeGreaterThan(0);
        expect(problems).toEqual([]);
    });

    it('lists the heaviest file first', () => {
        const sizes = report().files.map(({ kb }) => kb);
        expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    });

    it('says by how much the start is too heavy, or in too many files', () => {
        expect(report({ limits: { kb: 0.1, files: 10 } }).problems).toEqual([expect.stringMatching(/^The first screen weighs [\d.]+ KB, above the limit of 0\.1 KB$/)]);
        expect(report({ limits: { kb: 100, files: 4 } }).problems).toEqual(['The first screen needs 5 files, above the limit of 4']);
    });

    it('refuses to measure a start that is no longer there, instead of finding it light', () => {
        expect(report({ roots: [...ROOTS, 'src/Moved.tsx'] }).problems).toEqual(['No built file holds src/Moved.tsx']);
    });

    it('says when a build holds a part of the app that it should leave out', () => {
        expect(report({ absent: ['src/pages/Taxes.tsx', 'src/pages/Landing.tsx'] }).problems).toEqual(['Taxes.js holds src/pages/Taxes.tsx, which this build should leave out']);
    });

    it('refuses to measure the development version of a library, which is never what is sent', () => {
        const output = [...BUILD.filter(({ fileName }) => fileName !== 'react.js'), chunk('react.js', ['node_modules/react-dom/cjs/react-dom-client.development.js'])];
        expect(report({ output }).problems).toEqual(['react.js holds react-dom-client.development.js: this is a development build']);
    });

    it('reads the paths of Windows', () => {
        const output = [{ ...chunk('main.js', []), moduleIds: ['C:\\project\\src\\main.tsx'] }];
        expect(startupReport({ output, folder: 'C:\\project', roots: ['src/main.tsx'], limits: { kb: 100, files: 10 } }).problems).toEqual([]);
    });
});

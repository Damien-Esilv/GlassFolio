import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The app never waits for nothing (TGLA-447): a promise that a timer settles is a wait, and each one has its reason here.
 */
const WAITS: Record<string, string> = {
    'src/components/connections/WoobModulesPanel.tsx': 'the bank worker restarts',
    'src/pages/AuthConfirm.tsx': 'the longest wait for the answer of the sign-up tab',
    'src/services/connectors/sources/evmIndexer.ts': 'the source limits how often it is called',
    'src/services/connectors/sources/solanaWallet.ts': 'the source limits how often it is called',
    'src/services/connectors/syncShared.ts': 'an import is being saved',
    'src/services/currencyService.ts': 'the longest wait for the exchange rates',
    'src/services/mcpBridge/mcpApprovalStore.ts': 'the longest wait for the decision of the user',
    'src/services/mcpBridge/mcpBridgeClient.ts': 'before it connects again',
    'src/services/pagePreloading.ts': 'the screen is being drawn',
    'src/services/portfolio/watchPrice.ts': 'the source limits how often it is called',
    'src/services/priceService.ts': 'the source refused, before it is asked once more',
    'src/utils/pageTurn.ts': 'the page answers and draws between two parts of a long calculation',
};

const ROOT = path.resolve(import.meta.dirname, '../../..');

const calls = (node: ts.Node, name: string): boolean => {
    if (ts.isCallExpression(node)) {
        const called = node.expression;
        if ((ts.isIdentifier(called) && called.text === name) || (ts.isPropertyAccessExpression(called) && called.name.text === name)) return true;
    }
    return ts.forEachChild(node, child => calls(child, name)) ?? false;
};

/** `new Promise(…)` whose own function starts a timer */
const waits = (node: ts.Node): boolean => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Promise' && calls(node, 'setTimeout')) return true;
    return ts.forEachChild(node, waits) ?? false;
};

const filesThatWait = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf-8' })
    .filter(file => /\.tsx?$/.test(file))
    .map(file => path.posix.join('src', file.split(path.sep).join('/')))
    .filter(file => {
        const source = fs.readFileSync(path.join(ROOT, file), 'utf-8');
        return source.includes('new Promise') && source.includes('setTimeout') && waits(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
    });

describe('no artificial wait (TGLA-447)', () => {
    it('waits only where something has to be waited for', () => {
        expect(filesThatWait.sort()).toEqual(Object.keys(WAITS).sort());
    });
});

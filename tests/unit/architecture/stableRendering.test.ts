import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const SRC = join(__dirname, '..', '..', '..', 'src');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });

const files = sourceFiles(SRC).map((file) => ({ path: relative(SRC, file), text: readFileSync(file, 'utf8') }));

interface Place { path: string; node: ts.Node }

const drawn = files.filter(({ path }) => path.endsWith('.tsx')).map(({ path, text }) => ({
  path,
  source: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX),
}));

/** The values given to one property of the elements that `isWanted` keeps */
const given = (property: string, isWanted: (tag: string, path: string) => boolean): (Place & { node: ts.Expression })[] => {
  const found: (Place & { node: ts.Expression })[] = [];
  for (const { path, source } of drawn) {
    const visit = (node: ts.Node): void => {
      if (ts.isJsxAttribute(node) && node.name.getText() === property && isWanted(node.parent.parent.tagName.getText(), path)
        && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        found.push({ path, node: node.initializer.expression });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
};

const names = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name) ? [name.text] : name.elements.flatMap(element => (ts.isBindingElement(element) ? names(element.name) : []));

/** Where a name comes from: a constant of a block around it, or a parameter of a function around it */
const declarationOf = (name: string, from: ts.Node): ts.VariableDeclaration | ts.ParameterDeclaration | undefined => {
  for (let around = from.parent; around; around = around.parent) {
    const declared = ts.isBlock(around) || ts.isSourceFile(around)
      ? around.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
      : ts.isFunctionLike(around) ? [...around.parameters] : [];
    const match = declared.find(one => names(one.name as ts.BindingName).includes(name));
    if (match) return match;
  }
  return undefined;
};

/** Values made again on every render, among those that `value` can be: `const rows = months.map(…)` in a component */
const remade = ({ path, node }: Place): string[] => {
  if (ts.isPropertyAccessExpression(node)) return remade({ path, node: node.expression });
  if (ts.isBinaryExpression(node)) return [...remade({ path, node: node.left }), ...remade({ path, node: node.right })];
  if (ts.isCallExpression(node) && /^use[A-Z]/.test(node.expression.getText().replace(/^React\./, ''))) return [];
  const origin = ts.isIdentifier(node) ? declarationOf(node.text, node) : undefined;
  if (origin && ts.isParameter(origin)) {
    // A property of a component: what the others give it
    const component = ts.isVariableDeclaration(origin.parent.parent) ? origin.parent.parent.name.getText() : '';
    return given((node as ts.Identifier).text, tag => tag === component).flatMap(remade);
  }
  if (origin?.initializer) return ts.isSourceFile(origin.parent.parent.parent) ? [] : remade({ path, node: origin.initializer });
  return [`${path}: ${node.getText().replace(/\s+/g, ' ').slice(0, 60)}`];
};

describe('stable rendering across the site', () => {
  it('every counting number renders through StableNumber, so its box never resizes while it counts', () => {
    const counters = files.filter(
      ({ path, text }) =>
        /useCountUp\(/.test(text)
        && !path.endsWith('hooks/useCountUp.ts')
        && !path.endsWith('hooks/useCountUp.tsx'),
    );
    expect(counters.length).toBeGreaterThan(0);
    for (const { path, text } of counters) {
      expect(text, `${path} counts a number but does not render it with StableNumber`).toContain('StableNumber');
    }
  });

  it('no component is declared inside another component (it would be rebuilt, and its charts replayed, on every render)', () => {
    // An indented `const Name: React.FC…` or `const Name = ({ … }) =>` is a component defined in a function body.
    const nested = /^[ \t]{2,}const [A-Z][A-Za-z0-9]*(?:: React\.FC\b[^=]*)? = (?:React\.memo\(|\(\{|\(props\b)/m;
    const offenders = files.filter(({ text }) => nested.test(text)).map(({ path }) => path);
    expect(offenders).toEqual([]);
  });

  it('a chart is given the same data from one render to the next (new data starts its animation again)', () => {
    const charts = new Map(drawn.map(({ path, source }) => [path, new Set(source.statements.flatMap(statement =>
      ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text === 'recharts'
        && statement.importClause?.namedBindings && ts.isNamedImports(statement.importClause.namedBindings)
        ? statement.importClause.namedBindings.elements.map(element => element.name.text) : []))]));
    const data = given('data', (tag, path) => charts.get(path)?.has(tag) ?? false);
    expect(data.length).toBeGreaterThan(20);
    expect([...new Set(data.flatMap(remade))]).toEqual([]);
  });
});

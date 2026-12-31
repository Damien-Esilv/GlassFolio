/**
 * What the app downloads, read from its source (TGLA-443, TGLA-444): the modules that each module brings with it, the
 * parts it leaves for later, and the groups of texts it names.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { APP_TEXTS, SITE_TEXTS, TEXT_GROUPS, type TextGroup } from '../../../src/config/textGroups';

/** `lazyPage(() => import('…'), […])`: a part of the app downloaded with its own texts */
export interface LazyPart {
    declaredIn: string;
    module: string;
    texts: readonly TextGroup[];
}

interface SourceModule {
    /** Everything it needs, at once or later, except its lazy parts */
    imports: { module: string; later: boolean }[];
    lazyParts: LazyPart[];
    /** Groups of the texts it names */
    names: ReadonlySet<TextGroup>;
    /** Groups it brings by itself: `loadTexts([…])` */
    brings: ReadonlySet<TextGroup>;
}

const KNOWN_LISTS: Record<string, readonly TextGroup[]> = { APP_TEXTS, SITE_TEXTS };
const isGroup = (value: string): value is TextGroup => (TEXT_GROUPS as readonly string[]).includes(value);

const resolve = (from: string, specifier: string): string | undefined => {
    const base = specifier.startsWith('@/') ? path.join('src', specifier.slice(2)) : specifier.startsWith('.') ? path.join(path.dirname(from), specifier) : undefined;
    return base && [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(file => /\.tsx?$/.test(file) && fs.existsSync(file));
};

const isTypeOnly = (statement: ts.ImportDeclaration | ts.ExportDeclaration): boolean => {
    if (ts.isExportDeclaration(statement)) return statement.isTypeOnly;
    const clause = statement.importClause;
    if (!clause) return false;
    const names = clause.namedBindings;
    return clause.isTypeOnly || (!clause.name && names !== undefined && ts.isNamedImports(names) && names.elements.length > 0 && names.elements.every(name => name.isTypeOnly));
};

const groupsOf = (list: ts.Expression | undefined, where: string): TextGroup[] => {
    if (!list) return [];
    if (ts.isIdentifier(list) && KNOWN_LISTS[list.text]) return [...KNOWN_LISTS[list.text]];
    if (!ts.isArrayLiteralExpression(list)) throw new Error(`${where}: write the groups of texts as a list, so that this check can read them`);
    return list.elements.flatMap(element => {
        if (ts.isSpreadElement(element)) return groupsOf(element.expression, where);
        if (!ts.isStringLiteral(element) || !isGroup(element.text)) throw new Error(`${where}: unknown group of texts ${element.getText()}`);
        return [element.text];
    });
};

const importedModule = (node: ts.Node): string | undefined => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) return node.arguments[0].text;
    return ts.forEachChild(node, importedModule);
};

const cache = new Map<string, SourceModule>();

function read(file: string): SourceModule {
    const known = cache.get(file);
    if (known) return known;
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    const imports: SourceModule['imports'] = [];
    const lazyParts: LazyPart[] = [];
    const names = new Set<TextGroup>();
    const brings = new Set<TextGroup>();
    const add = (specifier: string, later: boolean): void => {
        const module = resolve(file, specifier);
        if (module) imports.push({ module, later });
    };
    const visit = (node: ts.Node): void => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
            if (!isTypeOnly(node)) add((node.moduleSpecifier as ts.StringLiteral).text, false);
            return;
        }
        if (ts.isCallExpression(node)) {
            const called = node.expression.getText();
            if (called === 'lazyPage') {
                const specifier = importedModule(node.arguments[0]);
                if (!specifier) throw new Error(`${file}: lazyPage() without an import`);
                const module = resolve(file, specifier);
                // A component of a package holds no module and no text of the app
                if (module) lazyParts.push({ declaredIn: file, module, texts: groupsOf(node.arguments[1], file) });
                else if (/^[.@]\/?/.test(specifier)) throw new Error(`${file}: lazyPage() of ${specifier}, which is not there`);
                return;
            }
            if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) add(node.arguments[0].text, true);
            if (/(^|\.)loadTexts$/.test(called) && node.arguments[0] && ts.isArrayLiteralExpression(node.arguments[0]) && node.arguments[0].elements.every(ts.isStringLiteral)) {
                groupsOf(node.arguments[0], file).forEach(group => brings.add(group));
                return;
            }
            // useTranslation('tax'), useTranslation(['tax', …]): t('key') reads the first one
            if (called === 'useTranslation' && node.arguments[0]) {
                const list = node.arguments[0];
                const first = ts.isArrayLiteralExpression(list) ? list.elements[0] : list;
                if (ts.isStringLiteral(first) && isGroup(first.text)) names.add(first.text);
            }
            if (/(^|\.)getFixedT$/.test(called) && node.arguments[1] && ts.isStringLiteral(node.arguments[1]) && isGroup(node.arguments[1].text)) names.add(node.arguments[1].text);
        }
        if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) {
            // `tax:${key}` names the group; 'tax:' alone is the beginning of some id
            const group = (ts.isTemplateHead(node) ? /^([a-z]+):(?=[A-Za-z]|$)/ : /^([a-z]+):(?=[A-Za-z])/).exec(node.text)?.[1];
            if (group && isGroup(group)) names.add(group);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    const module = { imports, lazyParts, names, brings };
    cache.set(file, module);
    return module;
}

/** The modules that come with these ones, at once or when they need them. `except` stays out, with what only it brings. */
export function modulesOf(roots: readonly string[], { later = true, except = new Set<string>() }: { later?: boolean; except?: ReadonlySet<string> } = {}): Set<string> {
    const seen = new Set(roots);
    const queue = [...roots];
    for (let file = queue.shift(); file; file = queue.shift()) {
        for (const next of read(file).imports) {
            if (seen.has(next.module) || except.has(next.module) || (next.later && !later)) continue;
            seen.add(next.module);
            queue.push(next.module);
        }
    }
    return seen;
}

/** The shortest way from these modules to that one, through what each brings at once. */
export function importChain(roots: readonly string[], target: string): string[] {
    const cameFrom = new Map<string, string | null>(roots.map(root => [root, null]));
    for (const file of cameFrom.keys()) {
        if (file === target) break;
        for (const { module, later } of read(file).imports) if (!later && !cameFrom.has(module)) cameFrom.set(module, file);
    }
    const chain: string[] = [];
    for (let file: string | null | undefined = cameFrom.has(target) ? target : null; file; file = cameFrom.get(file)) chain.unshift(file);
    return chain;
}

/** What these modules load when they need it, and which one asks for it. */
export function laterModulesOf(files: Iterable<string>): { from: string; module: string }[] {
    const known = new Set(files);
    return [...known].flatMap(from => read(from).imports.filter(({ module, later }) => later && !known.has(module)).map(({ module }) => ({ from, module })));
}

/** The groups that these modules name, with where each one is named. */
export function textsOf(modules: Iterable<string>): Map<TextGroup, string[]> {
    const texts = new Map<TextGroup, string[]>();
    for (const file of modules) for (const group of read(file).names) texts.set(group, [...(texts.get(group) ?? []), file]);
    return texts;
}

/** The groups that these modules load by themselves: `loadTexts([…])`. */
export function textsLoadedBy(modules: Iterable<string>): Set<TextGroup> {
    return new Set([...modules].flatMap(file => [...read(file).brings]));
}

export function lazyPartsOf(files: Iterable<string>): LazyPart[] {
    return [...files].flatMap(file => read(file).lazyParts);
}

/** Every source file of the app. */
export const sourceFiles = (): string[] => (fs.readdirSync('src', { recursive: true }) as string[]).filter(file => /\.tsx?$/.test(file) && !file.endsWith('.d.ts')).map(file => path.join('src', file));

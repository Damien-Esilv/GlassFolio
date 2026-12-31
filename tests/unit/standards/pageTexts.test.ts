/**
 * A page downloads its texts with it, and no other (TGLA-444): a key missing from the list would show for a moment on
 * the screen, and a group too many slows the page down for nothing.
 */
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_TEXTS, SITE_TEXTS, type TextGroup } from '../../../src/config/textGroups';
import type { AIToolDefinition } from '../../../src/services/ai/types';
import { laterModulesOf, lazyPartsOf, modulesOf, sourceFiles, textsLoadedBy, textsOf } from './importGraph';

/** Named by the app itself, in both languages: always there */
const ALWAYS: readonly TextGroup[] = ['crash'];
/** Named by the public site, and never shown there */
const NOT_ON_SITE: Partial<Record<TextGroup, string>> = {
    gamification: 'names of the themes to unlock (themeCatalog.ts): the site offers the free ones',
    notifications: 'titles kept with an alert of the account (securityAlerts.ts), shown by the app',
    security: 'the same',
};
/** What makes the alerts: an alert keeps the keys of its texts, which come when it is shown (alertText.ts) */
const MAKES_ALERTS: readonly string[] = ['src/services/alertSources.ts', 'src/components/connections/ConnectionSyncHost.tsx'];
/** The ids of the chart of the flows look like keys: « tax:incomeTax » */
const NOT_TEXTS = new Set(['src/services/cashflow/aggregator.ts']);
/** The tax rules name the texts of the tax pages; the other pages only ask them for figures, or for a yes or no */
const TAX_RULES = /^src\/services\/tax\//;
/** Each tool of the AI brings its texts when it runs (aiToolRegistry.ts) */
const TOOLS = 'src/services/ai/tools/';

const APP = modulesOf(['src/main.tsx', 'src/App.tsx'], { later: false });
const SITE = modulesOf(['src/main.tsx', 'src/ShowcaseApp.tsx'], { later: false });
const parts = lazyPartsOf(sourceFiles());

const lacking = (modules: ReadonlySet<string>, there: readonly TextGroup[]): string[] => {
    const known = new Set([...there, ...ALWAYS, ...textsLoadedBy(modules)]);
    return [...textsOf([...modules].filter(module => !NOT_TEXTS.has(module)))].filter(([group]) => !known.has(group)).map(([group, files]) => `${group} (${files.slice(0, 3).join(', ')})`);
};

describe('texts of the pages', () => {
    it('finds the pages', () => {
        expect(parts.length).toBeGreaterThan(40);
    });

    it('gives the app its texts at startup', () => {
        expect(lacking(APP, APP_TEXTS)).toEqual([]);
        const named = textsOf([...APP, ...modulesOf(['src/pages/Dashboard.tsx'])]);
        expect(APP_TEXTS.filter(group => !named.has(group))).toEqual([]);
    });

    it('gives the public site its texts at startup', () => {
        expect(lacking(SITE, [...SITE_TEXTS, ...Object.keys(NOT_ON_SITE) as TextGroup[]])).toEqual([]);
    });

    it.each([['app', APP, APP_TEXTS], ['public site', SITE, [...SITE_TEXTS, ...Object.keys(NOT_ON_SITE) as TextGroup[]]]] as const)('the %s: what it loads later brings its texts', (_name, startup, there) => {
        const missing = laterModulesOf(startup).filter(({ from }) => !MAKES_ALERTS.includes(from)).flatMap(({ from, module }) => lacking(modulesOf([module], { except: startup }), there).map(group => `${from} → ${module}: ${group}`));
        expect(missing).toEqual([]);
    });

    it.each(parts.map(part => [part.module.replace(/^src\//, ''), part] as const))('%s has its texts, and only them', (_name, part) => {
        const isPublic = part.declaredIn === 'src/publicPages.ts';
        const startup = isPublic ? SITE : APP;
        const there = isPublic ? SITE_TEXTS : APP_TEXTS;
        const own = new Set([...modulesOf([part.module], { except: new Set([...startup, `${TOOLS}index.ts`]) })].filter(module => part.texts.includes('tax') || !TAX_RULES.test(module)));
        expect(lacking(own, [...there, ...part.texts])).toEqual([]);
        const named = textsOf(own);
        expect(part.texts.filter(group => !there.includes(group) && !named.has(group))).toEqual([]);
    });
});

describe('texts of the AI tools', () => {
    const files = fs.readdirSync(TOOLS).filter(file => file.endsWith('Tools.ts'));
    /** Answers in English, for an AI client */
    const WITHOUT_TEXTS = new Set(['check_for_update']);
    const isTool = (value: unknown): value is AIToolDefinition => typeof value === 'object' && value !== null && 'name' in value && 'execute' in value;

    it.each(files)('%s: each tool has the texts it answers with', async file => {
        const words = [...modulesOf([TOOLS + file], { except: APP })].filter(module => module.startsWith(TOOLS));
        // Whoever runs a tool shows its answer, or its card: they bring « ai »
        const named = [...textsOf(words).keys()].filter(group => !APP_TEXTS.includes(group) && group !== 'ai');
        const tools = Object.values(await import(`../../../${TOOLS}${file}`) as Record<string, unknown>).filter(isTool).filter(({ name }) => !WITHOUT_TEXTS.has(name));
        expect(tools.length).toBeGreaterThan(0);
        expect(tools.filter(({ texts = [] }) => !named.every(group => texts.includes(group))).map(({ name }) => `${name}: ${named.join(', ')}`)).toEqual([]);
        expect(tools.flatMap(({ name, texts = [] }) => texts.filter(group => !named.includes(group)).map(group => `${name}: ${group} is not used`))).toEqual([]);
    });
});

/** Every value of the registry has a name, in both languages (TGLA-393): the page « Rates used » lists them all. */
import { describe, expect, it } from 'vitest';
import en from '../../../../../locales/en/tax.json';
import fr from '../../../../../locales/fr/tax.json';
import { getRegistryEntries } from '../../../../../src/services/tax/registry/loadRegistry';
import { listParams } from '../../../../../src/services/tax/registry/schema';

const at = (tree: unknown, path: string): unknown => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree);

describe.each([['fr', fr], ['en', en]] as const)('names of the rates (%s)', (_language, texts) => {
    it('has one for every value, and for every group', () => {
        const missing = getRegistryEntries().flatMap(({ entry }) => listParams(entry.params).flatMap(({ path }) => [
            ...(typeof at(texts.rates.labels, `${entry.countryCode}.${path}`) === 'string' ? [] : [`${entry.countryCode}.${path}`]),
            ...(typeof at(texts.rates.groups, `${entry.countryCode}.${path.split('.')[0]}`) === 'string' ? [] : [`group ${path}`]),
        ]));
        expect([...new Set(missing)]).toEqual([]);
    });
});

/** Every form of the registry has a name in both languages: the page, the PDF, the CSV and the assistant all show it. */
import { describe, expect, it } from 'vitest';
import en from '../../../../../locales/en/tax.json';
import fr from '../../../../../locales/fr/tax.json';
import { getRegistryEntries } from '../../../../../src/services/tax/registry/loadRegistry';

describe('form names', () => {
    const forms = [...new Set(getRegistryEntries().flatMap(({ entry }) => entry.forms.map(({ formId }) => formId)))].sort();
    it.each([['en', en], ['fr', fr]] as const)('are all written in %s', (_language, texts) => {
        const names: Record<string, string> = texts.report.forms;
        expect(forms.filter(formId => !names[formId])).toEqual([]);
    });
});

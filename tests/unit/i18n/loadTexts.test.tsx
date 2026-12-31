import { act, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TextGroup } from '../../../src/config/textGroups';

// The setup gives every text to the other tests: here the module starts with none
vi.unmock('../../../src/i18n');

const { loadTexts, switchLanguage } = await import('../../../src/i18n');

const LANGUAGES = ['en', 'fr'] as const;
const has = (language: string, group: TextGroup): boolean => i18next.hasResourceBundle(language, group);
const loaded = (language: string): string[] => Object.keys(i18next.getDataByLanguage(language) ?? {}).filter(group => group !== 'crash').sort();

/** The file of a group cannot be downloaded, as offline or after a new deployment. */
const breakFile = (path: string): void => {
    vi.doMock(path, () => { throw new Error('offline'); });
};

beforeEach(async () => {
    await i18next.changeLanguage('fr');
    for (const language of LANGUAGES) loaded(language).forEach(group => i18next.removeResourceBundle(language, group));
});

afterEach(() => {
    vi.doUnmock('../../../locales/en/roadmap.json');
    vi.doUnmock('../../../locales/fr/contact.json');
});

describe('texts on demand (TGLA-444)', () => {
    it('loads the groups asked, in the language on screen only', async () => {
        await loadTexts(['estate', 'common']);
        expect(loaded('fr')).toEqual(['common', 'estate']);
        expect(loaded('en')).toEqual([]);
        expect(i18next.t('common:buttons.close')).toBe('Fermer');
    });

    it('does not read again a group it has', async () => {
        await loadTexts(['estate']);
        const added = vi.spyOn(i18next, 'addResourceBundle');
        await loadTexts(['estate']);
        expect(added).not.toHaveBeenCalled();
        added.mockRestore();
    });

    it('says when a group cannot be loaded, and gets it the next time', async () => {
        breakFile('../../../locales/fr/contact.json');
        await expect(loadTexts(['contact'])).rejects.toThrow();
        expect(has('fr', 'contact')).toBe(false);
        vi.doUnmock('../../../locales/fr/contact.json');
        await loadTexts(['contact']);
        expect(has('fr', 'contact')).toBe(true);
    });

    it('has the words of the crash screen in both languages from the start', () => {
        for (const lng of LANGUAGES) expect(i18next.t('crash:reload', { lng })).not.toBe('reload');
    });
});

describe('change of language (TGLA-444)', () => {
    it('brings every group used so far, then switches', async () => {
        await loadTexts(['common', 'estate']);
        await switchLanguage('en');
        expect(i18next.language).toBe('en');
        expect(loaded('en')).toEqual(expect.arrayContaining(['common', 'estate']));
        expect(document.documentElement.lang).toBe('en');
        expect(i18next.t('common:buttons.close')).toBe('Close');
    });

    it('never shows the new language before its texts are there', async () => {
        await loadTexts(['common', 'estate']);
        const missing: string[] = [];
        const check = (): void => { for (const group of ['common', 'estate'] as const) if (!has(i18next.language, group)) missing.push(group); };
        i18next.on('languageChanged', check);
        await switchLanguage('en');
        i18next.off('languageChanged', check);
        expect(missing).toEqual([]);
    });

    it('keeps the current language when the texts of the other one cannot be loaded', async () => {
        await loadTexts(['roadmap']);
        breakFile('../../../locales/en/roadmap.json');
        await expect(switchLanguage('en')).rejects.toThrow();
        expect(i18next.language).toBe('fr');
        vi.doUnmock('../../../locales/en/roadmap.json');
        await switchLanguage('en');
        expect(i18next.language).toBe('en');
    });

    it('ends on the last language asked', async () => {
        await loadTexts(['common']);
        await Promise.all([switchLanguage('en'), switchLanguage('fr')]);
        expect(i18next.language).toBe('fr');
    });

    it('has the texts of a page opened while the language was changing', async () => {
        await loadTexts(['common']);
        await Promise.all([switchLanguage('en'), loadTexts(['liabilities'])]);
        expect(i18next.language).toBe('en');
        expect(has('en', 'liabilities')).toBe(true);
    });
});

describe('a text asked before its group is there (TGLA-444)', () => {
    const Probe: React.FC = () => {
        const { t } = useTranslation();
        return <p>{t('projection:title')}</p>;
    };

    it('brings the group and shows the words, never the key for good', async () => {
        render(<Probe />);
        const words = (await import('../../../locales/fr/projection.json')).default.title;
        expect(await screen.findByText(words)).toBeInTheDocument();
    });

    it('leaves a key that no file has as it is', async () => {
        await loadTexts(['projection']);
        const Wrong: React.FC = () => <p>{useTranslation().t('projection:nowhere.toBeFound')}</p>;
        render(<Wrong />);
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByText('nowhere.toBeFound')).toBeInTheDocument();
    });
});

import i18n, { type ResourceKey } from 'i18next';
import { initReactI18next } from 'react-i18next';
import crashEN from '../locales/en/crash.json';
import crashFR from '../locales/fr/crash.json';
import { TEXT_GROUPS, type TextGroup } from './config/textGroups';
import { orReload } from './services/storage/chunkReload';
import { getSyncedPublicLanguage, type SupportedLanguage } from './services/storage/publicPreferencesSync';

/** One download per language and group, only when asked */
const files = import.meta.glob<ResourceKey>(['../locales/*/*.json', '!../locales/*/crash.json'], { import: 'default' });

/** Every group asked since the start: a change of language brings them all */
const asked = new Set<TextGroup>();

const missing = (groups: Iterable<TextGroup>, language: string): TextGroup[] => [...groups].filter(group => !i18n.hasResourceBundle(language, group));

/** Brings the texts of these groups, in the language on screen unless told otherwise. Rejects when one cannot be downloaded. */
export async function loadTexts(groups: readonly TextGroup[], language = i18n.language as SupportedLanguage): Promise<void> {
    groups.forEach(group => asked.add(group));
    await Promise.all(missing(groups, language).map(async group => {
        i18n.addResourceBundle(language, group, await orReload(await files[`../locales/${language}/${group}.json`]()));
    }));
}

let lastWanted: SupportedLanguage | undefined;

/** Brings every text used so far in this language, then shows it: a screen never mixes two languages. Rejects, and changes nothing, when one is missing. */
export async function switchLanguage(language: SupportedLanguage): Promise<void> {
    lastWanted = language;
    // A page opened meanwhile adds its own groups
    while (missing(asked, language).length > 0) await loadTexts(missing(asked, language), language);
    if (lastWanted === language && i18n.language !== language) await i18n.changeLanguage(language);
}

const TEXTS_LOADED = 'textsLoaded';
const isTextGroup = (group: string): group is TextGroup => (TEXT_GROUPS as readonly string[]).includes(group);

/** A key that comes from the user's data, or a group that a page forgot: bring the words, then draw again. */
const bringForgottenGroup = (group: string): void => {
    if (!isTextGroup(group) || missing([group], i18n.language).length === 0) return;
    loadTexts([group]).then(() => i18n.emit(TEXTS_LOADED), () => undefined);
};

i18n
    .use(initReactI18next)
    .init({
        // The crash screen speaks when nothing else could be downloaded: its words come with the app, in both languages
        resources: { en: { crash: crashEN }, fr: { crash: crashFR } },
        lng: getSyncedPublicLanguage(),
        // Both languages have every key (npm run check:i18n): falling back would download the other one too
        fallbackLng: false,
        defaultNS: 'common',
        interpolation: {
            escapeValue: false, // React already escapes values
        },
        saveMissing: true,
        missingKeyHandler: (_languages, group) => bringForgottenGroup(group),
        react: {
            useSuspense: false,
            bindI18n: `languageChanged ${TEXTS_LOADED}`,
        },
    });

// Screen readers and the browser's own translation read <html lang>: keep it on the UI language
const syncDocumentLanguage = (lng: string | undefined): void => {
    if (typeof document === 'undefined' || !lng) return;
    document.documentElement.lang = lng.toLowerCase().startsWith('fr') ? 'fr' : 'en';
};
i18n.on('languageChanged', syncDocumentLanguage);
syncDocumentLanguage(i18n.language);

export default i18n;

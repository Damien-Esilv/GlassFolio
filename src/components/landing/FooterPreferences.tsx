import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronUp, Globe, Moon, Sparkles, Sun } from 'lucide-react';
import {
  usePublicThemeLang,
  SUPPORTED_LANGUAGES,
  SUPPORTED_THEMES,
  type ShowcaseTheme,
} from '../../hooks/usePublicThemeLang';

const THEME_ICONS: Record<ShowcaseTheme, React.ComponentType<{ size?: number; className?: string }>> = {
  light: Sun,
  dark: Moon,
  night: Sparkles,
};

/**
 * Language and appearance, in the bottom line of the footer (TGLA-295).
 * Language: a quiet text button that opens a short menu upwards, the way large sites
 * place it next to the copyright. Appearance: three icons in one pill, the chosen one
 * raised on a sliding thumb.
 */
export const FooterPreferences: React.FC = () => {
  const { t } = useTranslation();
  const { theme, setTheme, language, setLanguage } = usePublicThemeLang();
  const [isLangOpen, setIsLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isLangOpen) return undefined;
    const onPointer = (event: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(event.target as Node)) setIsLangOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsLangOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [isLangOpen]);

  const current = SUPPORTED_LANGUAGES.find((item) => item.code === language) ?? SUPPORTED_LANGUAGES[0];
  const themeIndex = Math.max(0, SUPPORTED_THEMES.findIndex((item) => item.id === theme));

  return (
    <div className="flex items-center gap-3">
      <div className="relative" ref={langRef}>
        <button
          type="button"
          onClick={() => setIsLangOpen((open) => !open)}
          aria-expanded={isLangOpen}
          aria-haspopup="menu"
          aria-label={`${t('settings:preferences.language')}: ${current.nativeName}`}
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-secondary hover:text-primary hover:bg-subtle transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Globe size={14} aria-hidden="true" />
          <span>{current.nativeName}</span>
          <ChevronUp
            size={12}
            aria-hidden="true"
            className={`transition-transform duration-200 ${isLangOpen ? '' : 'rotate-180'}`}
          />
        </button>

        {isLangOpen && (
          <div
            role="menu"
            aria-label={t('settings:preferences.language')}
            className="absolute bottom-full right-0 mb-2 z-50 min-w-[150px] rounded-xl border border-subtle bg-card p-1 shadow-xl animate-row-in"
          >
            {SUPPORTED_LANGUAGES.map((option) => {
              const selected = option.code === language;
              return (
                <button
                  key={option.code}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  lang={option.code}
                  onClick={() => {
                    setLanguage(option.code);
                    setIsLangOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                    selected ? 'text-primary font-semibold' : 'text-secondary hover:text-primary hover:bg-subtle'
                  }`}
                >
                  <span>{option.nativeName}</span>
                  {selected && <Check size={13} className="text-brand" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div
        role="radiogroup"
        aria-label={t('settings:preferences.appearance')}
        className="relative inline-flex items-center rounded-full border border-subtle bg-subtle p-0.5"
      >
        <span
          aria-hidden="true"
          className="absolute left-0.5 top-0.5 h-7 w-7 rounded-full bg-card shadow-xs transition-transform duration-300 ease-out"
          style={{ transform: `translateX(${themeIndex * 100}%)` }}
        />
        {SUPPORTED_THEMES.map((option) => {
          const Icon = THEME_ICONS[option.id];
          const selected = option.id === theme;
          const label = t(option.labelKey);
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={label}
              title={label}
              onClick={() => setTheme(option.id)}
              className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${
                selected ? 'text-primary' : 'text-tertiary hover:text-secondary'
              }`}
            >
              <Icon size={14} />
            </button>
          );
        })}
      </div>
    </div>
  );
};

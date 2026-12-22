import React, { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { CHEAT_KEYS, CHEAT_TAPS, getThemeCheat, setThemeCheat, subscribeThemeCheat } from '../../services/preferences/themeCheat';
import Button from '../Button';

const KEY_LABELS: Readonly<Record<string, string>> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

interface ThemeCheatSettingProps {
    /** The real level, whose themes come back when the code is turned off. */
    level: number;
}

/** Settings → Appearance (TGLA-371): hidden until the cheat code is entered; then its reset, or a reminder of the code. */
export const ThemeCheatSetting: React.FC<ThemeCheatSettingProps> = ({ level }) => {
    const { t } = useTranslation('settings');
    const state = useSyncExternalStore(subscribeThemeCheat, getThemeCheat, getThemeCheat);
    if (state === 'unknown') return null;

    const enabled = state === 'on';
    return (
        <div className="p-4 rounded-xl border border-subtle bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-3" data-testid="theme-cheat">
            <div>
                <p className="text-sm font-medium text-primary">{t(enabled ? 'preferences.cheat.onTitle' : 'preferences.cheat.offTitle')}</p>
                <p className="text-xs text-secondary mt-0.5">
                    {enabled ? t('preferences.cheat.onInfo', { level }) : t('preferences.cheat.offInfo', { taps: CHEAT_TAPS })}
                </p>
            </div>
            {enabled ? (
                <Button size="sm" variant="secondary" className="shrink-0" onClick={() => setThemeCheat(false)}>
                    {t('preferences.cheat.reset')}
                </Button>
            ) : (
                <div className="flex flex-wrap gap-1 shrink-0">
                    {CHEAT_KEYS.map((key, index) => (
                        <kbd key={index} className="min-w-5 sm:min-w-6 h-6 px-1 rounded-md bg-subtle border border-subtle text-xs font-semibold text-primary inline-flex items-center justify-center">
                            {KEY_LABELS[key] ?? key.toUpperCase()}
                        </kbd>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ThemeCheatSetting;

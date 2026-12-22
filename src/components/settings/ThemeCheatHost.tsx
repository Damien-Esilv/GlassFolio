import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { createCheatDetector, fallbackTheme, getThemeCheat, setThemeCheat, subscribeThemeCheat } from '../../services/preferences/themeCheat';

const MESSAGE_MS = 5000;
const SETTINGS_PATH = /^\/settings(\/|$)/;

const isTyping = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null);

/** Listens for the theme cheat code in Settings (TGLA-371), and puts back an allowed theme, on any page, once it is off. */
export const ThemeCheatHost: React.FC = () => {
    const { t } = useTranslation('settings');
    const { user, updateProfile } = useAuth();
    const inSettings = SETTINGS_PATH.test(useLocation().pathname);
    const state = useSyncExternalStore(subscribeThemeCheat, getThemeCheat, getThemeCheat);
    const previous = useRef(state);
    const [announced, setAnnounced] = useState(false);

    useEffect(() => {
        if (!inSettings) return;
        const press = createCheatDetector();
        const onKeyDown = (event: KeyboardEvent): void => {
            if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
            if (press(event.key)) setThemeCheat(true);
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [inSettings]);

    useEffect(() => {
        const before = previous.current;
        previous.current = state;
        if (before !== state) setAnnounced(state === 'on');
    }, [state]);

    // Checked again whenever the theme changes: one picked just before the reset may be saved after it
    const savedTheme = user?.preferences?.theme;
    const level = user?.level || 1;
    useEffect(() => {
        if (state !== 'off') return;
        const theme = fallbackTheme(savedTheme, level);
        if (theme) updateProfile({ preferences: { theme } }).catch(err => console.error('Theme not reset', err));
    }, [state, savedTheme, level, updateProfile]);

    useEffect(() => {
        if (!announced) return;
        const timer = setTimeout(() => setAnnounced(false), MESSAGE_MS);
        return () => clearTimeout(timer);
    }, [announced]);

    if (!announced) return null;
    return (
        <div className="fixed bottom-5 inset-x-0 z-50 flex justify-center px-4 pointer-events-none">
            <div role="status" className="bg-card border border-subtle rounded-[20px] p-4 flex items-center gap-3 animate-menu-in shadow-float">
                <Trophy size={18} className="text-brand shrink-0" />
                <div>
                    <p className="text-sm font-semibold text-primary">{t('preferences.cheat.toastTitle')}</p>
                    <p className="text-xs text-secondary mt-0.5">{t('preferences.cheat.toastInfo')}</p>
                </div>
            </div>
        </div>
    );
};

export default ThemeCheatHost;

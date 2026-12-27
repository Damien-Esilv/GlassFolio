import React from 'react';
import { useTranslation } from 'react-i18next';
import { Waves } from 'lucide-react';
import { useMotionPreference } from '../../hooks/useMotion';
import {
    MOTION_CATEGORIES,
    MOTION_MODES,
    setMotionPreference,
    type MotionCategory,
    type MotionMode,
} from '../../services/preferences/motionPreferences';

/**
 * Settings → Appearance → Animations (TGLA-348): Full, None, or Custom with one switch per kind of animation.
 * A device preference: it is read before sign-in and never goes into the vault.
 */
export const MotionPreferenceSetting: React.FC = () => {
    const { t } = useTranslation('settings');
    const preference = useMotionPreference();

    const chooseMode = (mode: MotionMode): void => {
        setMotionPreference({ mode });
    };
    const toggle = (category: MotionCategory): void => {
        setMotionPreference({ mode: 'custom', toggles: { [category]: !preference.toggles[category] } });
    };

    return (
        <div className="space-y-4 pt-2" data-testid="motion-preference">
            <div className="flex items-center gap-3">
                <div className="p-2 bg-subtle rounded-lg text-secondary"><Waves size={20} /></div>
                <div>
                    <p id="motion-preference-title" className="text-sm font-medium text-primary">{t('preferences.motion.title')}</p>
                    <p className="text-xs text-tertiary">
                        {preference.chosen ? t('preferences.motion.info') : t('preferences.motion.systemInfo')}
                    </p>
                </div>
            </div>

            <div role="radiogroup" aria-labelledby="motion-preference-title" className="inline-flex flex-wrap gap-1 p-1 bg-subtle rounded-lg border border-subtle">
                {MOTION_MODES.map(mode => {
                    const selected = preference.mode === mode;
                    return (
                        <button
                            key={mode}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => chooseMode(mode)}
                            className={`px-3 py-1.5 text-sm rounded-md transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${selected ? 'bg-card text-primary border border-subtle' : 'text-secondary hover:text-primary'}`}
                        >
                            {t(`preferences.motion.modes.${mode}`)}
                        </button>
                    );
                })}
            </div>

            {preference.mode === 'custom' && (
                <ul className="divide-y divide-border rounded-xl border border-subtle">
                    {MOTION_CATEGORIES.map(category => {
                        const enabled = preference.toggles[category];
                        return (
                            <li key={category} className="flex items-center justify-between gap-4 px-4 py-3">
                                <div>
                                    <p className="text-sm text-primary">{t(`preferences.motion.categories.${category}.title`)}</p>
                                    <p className="text-xs text-tertiary">{t(`preferences.motion.categories.${category}.info`)}</p>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={enabled}
                                    aria-label={t(`preferences.motion.categories.${category}.title`)}
                                    onClick={() => toggle(category)}
                                    className={`w-10 h-5 rounded-full transition-colors relative p-0.5 inline-flex items-center shrink-0 ${enabled ? 'bg-primary' : 'bg-subtle border border-subtle'}`}
                                >
                                    <div className={`w-4 h-4 bg-white rounded-full transition-transform ${enabled ? 'translate-x-[20px]' : 'translate-x-0'}`} />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

export default MotionPreferenceSetting;

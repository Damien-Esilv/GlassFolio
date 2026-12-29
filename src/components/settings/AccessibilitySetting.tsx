import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Accessibility } from 'lucide-react';
import { useAccessibilityPreference } from '../../hooks/useAccessibility';
import {
    ACCESSIBILITY_OPTIONS,
    TEXT_SIZES,
    isAccessibilityOptionOn,
    setAccessibilityPreference,
    type AccessibilityOption,
} from '../../services/preferences/accessibilityPreferences';

interface SwitchProps {
    checked: boolean;
    onToggle: () => void;
    labelledBy: string;
    describedBy: string;
}

export const Switch: React.FC<SwitchProps> = ({ checked, onToggle, labelledBy, describedBy }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        onClick={onToggle}
        className={`w-10 h-5 rounded-full transition-colors relative p-0.5 inline-flex items-center shrink-0 focus:outline-hidden focus:ring-2 focus:ring-primary ${checked ? 'bg-primary' : 'bg-subtle border border-subtle'}`}
    >
        <div className={`w-4 h-4 bg-white rounded-full transition-transform ${checked ? 'translate-x-[20px]' : 'translate-x-0'}`} />
    </button>
);

/**
 * Settings → Appearance → Accessibility mode (TGLA-423): one switch, then the text size and each option.
 * A device preference: it is read before sign-in and never goes into the vault.
 */
export const AccessibilitySetting: React.FC = () => {
    const { t } = useTranslation('settings');
    const id = useId();
    const preference = useAccessibilityPreference();
    const fromSystem = !preference.enabled && isAccessibilityOptionOn('contrast', preference);

    const toggle = (option: AccessibilityOption): void => {
        setAccessibilityPreference({ enabled: true, options: { [option]: !preference.options[option] } });
    };

    return (
        <div className="space-y-4 pt-2" data-testid="accessibility-setting">
            <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-subtle rounded-lg text-secondary"><Accessibility size={20} /></div>
                    <div>
                        <p id={`${id}-title`} className="text-sm font-medium text-primary">{t('preferences.accessibility.title')}</p>
                        <p id={`${id}-info`} className="text-xs text-tertiary">
                            {fromSystem ? t('preferences.accessibility.systemInfo') : t('preferences.accessibility.info')}
                        </p>
                    </div>
                </div>
                <Switch
                    checked={preference.enabled}
                    onToggle={() => setAccessibilityPreference({ enabled: !preference.enabled })}
                    labelledBy={`${id}-title`}
                    describedBy={`${id}-info`}
                />
            </div>

            {preference.enabled && (
                <div className="rounded-xl border border-subtle divide-y divide-border">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                        <p id={`${id}-text`} className="text-sm text-primary">{t('preferences.accessibility.textSize')}</p>
                        <div role="radiogroup" aria-labelledby={`${id}-text`} className="inline-flex flex-wrap gap-1 p-1 bg-subtle rounded-lg border border-subtle">
                            {TEXT_SIZES.map(size => {
                                const selected = preference.textSize === size;
                                return (
                                    <button
                                        key={size}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        onClick={() => setAccessibilityPreference({ enabled: true, textSize: size })}
                                        className={`px-3 py-1.5 text-sm rounded-md transition-colors focus:outline-hidden focus:ring-2 focus:ring-primary ${selected ? 'bg-card text-primary border border-subtle' : 'text-secondary hover:text-primary'}`}
                                    >
                                        {t(`preferences.accessibility.sizes.${size}`)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    {ACCESSIBILITY_OPTIONS.map(option => (
                        <div key={option} className="flex items-center justify-between gap-4 px-4 py-3">
                            <div>
                                <p id={`${id}-${option}`} className="text-sm text-primary">{t(`preferences.accessibility.options.${option}.title`)}</p>
                                <p id={`${id}-${option}-info`} className="text-xs text-tertiary">{t(`preferences.accessibility.options.${option}.info`)}</p>
                            </div>
                            <Switch
                                checked={preference.options[option]}
                                onToggle={() => toggle(option)}
                                labelledBy={`${id}-${option}`}
                                describedBy={`${id}-${option}-info`}
                            />
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default AccessibilitySetting;

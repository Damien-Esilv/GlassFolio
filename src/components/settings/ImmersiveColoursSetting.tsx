import React, { useId, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { getImmersiveColours, setImmersiveColours, subscribeImmersiveColours } from '../../services/preferences/immersiveColours';
import { Switch } from './AccessibilitySetting';

/** Settings → Appearance, under the themes (TGLA-428): alerts take the theme's colours too. */
export const ImmersiveColoursSetting: React.FC = () => {
    const { t } = useTranslation('settings');
    const id = useId();
    const enabled = useSyncExternalStore(subscribeImmersiveColours, getImmersiveColours, getImmersiveColours);

    return (
        <div className="flex items-center justify-between gap-4 pt-2" data-testid="immersive-setting">
            <div className="flex items-center gap-3">
                <div className="p-2 bg-subtle rounded-lg text-secondary"><Sparkles size={20} /></div>
                <div>
                    <p id={`${id}-title`} className="text-sm font-medium text-primary">{t('preferences.immersive.title')}</p>
                    <p id={`${id}-info`} className="text-xs text-tertiary">{t('preferences.immersive.info')}</p>
                </div>
            </div>
            <Switch checked={enabled} onToggle={() => setImmersiveColours(!enabled)} labelledBy={`${id}-title`} describedBy={`${id}-info`} />
        </div>
    );
};

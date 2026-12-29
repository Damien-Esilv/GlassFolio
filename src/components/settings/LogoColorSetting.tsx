import React, { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { BrandMark } from '../brand/BrandMark';
import { getLogoFollowsTheme, setLogoFollowsTheme, subscribeLogo } from '../../services/preferences/logoPreference';

/** Settings → Appearance → Logo (TGLA-369): the logo in GlassFolio blue, or in the theme's main colour. */
export const LogoColorSetting: React.FC = () => {
    const { t } = useTranslation('settings');
    const enabled = useSyncExternalStore(subscribeLogo, getLogoFollowsTheme, getLogoFollowsTheme);

    return (
        <div className="flex items-center justify-between gap-4 pt-2" data-testid="logo-color">
            <div className="flex items-center gap-3">
                <div className="w-9 h-9 flex items-center justify-center shrink-0"><BrandMark size="sm" /></div>
                <div>
                    <p className="text-sm font-medium text-primary">{t('preferences.logo.title')}</p>
                    <p className="text-xs text-tertiary">{t('preferences.logo.info')}</p>
                </div>
            </div>
            <button
                type="button"
                role="switch"
                aria-checked={enabled}
                aria-label={t('preferences.logo.title')}
                onClick={() => setLogoFollowsTheme(!enabled)}
                className={`w-10 h-5 rounded-full transition-colors relative p-0.5 inline-flex items-center shrink-0 ${enabled ? 'bg-primary' : 'bg-subtle border border-subtle'}`}
            >
                <div className={`w-4 h-4 bg-white rounded-full transition-transform ${enabled ? 'translate-x-[20px]' : 'translate-x-0'}`} />
            </button>
        </div>
    );
};

export default LogoColorSetting;

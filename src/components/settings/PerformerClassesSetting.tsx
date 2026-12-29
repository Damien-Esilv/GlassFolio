import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';
import { getAssetClassConfig } from '../../constants/assetClasses';
import { usePerformerClasses } from '../../hooks/usePerformerClasses';
import { PERFORMER_SELECTABLE_CLASSES } from '../../services/portfolio/performerClasses';

/** Which asset classes the dashboard's best and worst performer cards rank (TGLA-297). */
export const PerformerClassesSetting: React.FC = () => {
    const { t } = useTranslation(['settings', 'portfolio']);
    const [classes, setClasses] = usePerformerClasses();
    const { hash } = useLocation();
    const sectionRef = useRef<HTMLDivElement>(null);

    // Opened from a dashboard card: bring the setting into view.
    useEffect(() => {
        if (hash === '#performer-classes') sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, [hash]);

    const toggle = (id: string): void => {
        const next = classes.includes(id) ? classes.filter((c) => c !== id) : [...classes, id];
        void setClasses(PERFORMER_SELECTABLE_CLASSES.filter((c) => next.includes(c)));
    };

    return (
        <div id="performer-classes" ref={sectionRef} className="border-t border-border pt-6 space-y-4 scroll-mt-24">
            <div className="flex items-start gap-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-subtle rounded-lg text-secondary"><Trophy size={20} /></div>
                    <div>
                        <p className="text-sm font-medium text-primary">{t('settings:preferences.performerClasses')}</p>
                        <p className="text-xs text-tertiary">{t('settings:preferences.performerClassesInfo')}</p>
                    </div>
                </div>
            </div>
            <div role="group" aria-label={t('settings:preferences.performerClasses')} className="flex flex-wrap gap-2">
                {PERFORMER_SELECTABLE_CLASSES.map((id) => {
                    const config = getAssetClassConfig(id);
                    const Icon = config.icon;
                    const selected = classes.includes(id);
                    return (
                        <button
                            key={id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggle(id)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${
                                selected
                                    ? 'border-strong bg-subtle text-primary'
                                    : 'border-subtle text-tertiary hover:text-secondary'
                            }`}
                        >
                            <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${selected ? '' : 'opacity-40'}`} style={{ backgroundColor: config.hex }} />
                            <Icon size={14} aria-hidden="true" className={selected ? 'text-secondary' : 'opacity-60'} />
                            {t(`portfolio:categories.${config.i18nKey}`)}
                        </button>
                    );
                })}
            </div>
        </div>
    );
};

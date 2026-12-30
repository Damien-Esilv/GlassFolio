/** A tax page needs a country first: this leads to the settings where it is chosen. */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Button from '../Button';
import { STAGGER_DELAY_MS } from '../../constants/animations';

export const ProfileRequired: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    return (
        <div className="animate-slide-in-left rounded-xl bg-brand/10 border border-brand/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ animationDelay: `${STAGGER_DELAY_MS}ms` }}>
            <div className="flex-1">
                <h2 className="text-sm font-semibold text-primary mb-1">{t('tax:hub.profileRequired')}</h2>
                <p className="text-xs text-secondary">{t('tax:hub.profileRequiredDesc')}</p>
            </div>
            <Button size="sm" onClick={() => navigate('/settings?tab=fiscal')}>{t('tax:hub.goToSettings')}</Button>
        </div>
    );
};

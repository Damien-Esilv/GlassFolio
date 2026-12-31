/** The day of the death the page works out: today, unless the user gives another one (Epic E60 — TGLA-433). */
import React from 'react';
import { useEstateText } from '../../../hooks/useEstateText';
import Button from '../../Button';
import type { EstateStepProps } from './AssetsStep';
import { SavedField } from './SavedField';

export const DeathDay: React.FC<EstateStepProps> = ({ item, side, update }) => {
    const { t, day } = useEstateText(item, side);
    return (
        <div className="flex flex-wrap items-end gap-3">
            <div className="grid grid-cols-[minmax(0,14rem)]">
                <SavedField label={t('estate:shares.day')} type="date" value={day} onSave={value => update(({ day: _day, ...rest }) => ({ ...rest, ...(value ? { day: value } : {}) }))} />
            </div>
            {item.file.day && <Button size="md" variant="ghost" onClick={() => { void update(({ day: _day, ...rest }) => rest); }}>{t('estate:shares.today')}</Button>}
        </div>
    );
};

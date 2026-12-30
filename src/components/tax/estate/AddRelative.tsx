/** Opens a file for a relative (Epic E60 — TGLA-433): their first name, and what they are to the user. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EstateState } from '../../../hooks/useEstate';
import type { EstateError } from '../../../services/tax/estate/estateSchema';
import { RELATIVE_TIES, type RelativeTie } from '../../../services/tax/estate/relatives';
import { Card, SelectField, TextField } from '../prepare/shared';
import { FieldGrid, LineForm } from './LineForm';

type Relative = Parameters<EstateState['add']>[0];

export const AddRelative: React.FC<{ onAdd: EstateState['add']; onClose: () => void }> = ({ onAdd, onClose }) => {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const [tie, setTie] = useState<RelativeTie>('parent');
    const [birthDate, setBirthDate] = useState('');
    const read = (): Relative | EstateError => (name.trim() ? { name, tie, ...(birthDate ? { birthDate } : {}) } : 'missing_name');
    return (
        <Card id="estate-relative" title={t('estate:who.newTitle')} intro={t('estate:who.private')}>
            <LineForm read={read} onSave={onAdd} onClose={onClose} saveLabel={t('estate:who.create')}>
                <FieldGrid>
                    <TextField label={t('estate:who.name')} value={name} onChange={setName} />
                    <SelectField label={t('estate:who.tie')} value={tie} onChange={value => setTie(value as RelativeTie)} options={RELATIVE_TIES.map(value => ({ value, label: t(`tax:windfall.ties.${value}`) }))} />
                    <TextField label={t('estate:people.birthDate')} type="date" value={birthDate} onChange={setBirthDate} />
                </FieldGrid>
            </LineForm>
        </Card>
    );
};

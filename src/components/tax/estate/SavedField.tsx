/** A field that is saved when the user leaves it, not at each key (Epic E60 — TGLA-433): what is refused is said under it. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDraft } from '../../../hooks/useDraft';
import type { EstateError } from '../../../services/tax/estate/estateSchema';
import { TextField } from '../prepare/shared';

export const SavedField: React.FC<{
    label: string;
    value: string;
    type?: 'text' | 'date' | 'amount';
    hint?: string;
    onSave: (value: string) => Promise<EstateError | null>;
}> = ({ label, value, type, hint, onSave }) => {
    const { t } = useTranslation();
    const [text, setText] = useDraft(value);
    const [error, setError] = useState<EstateError | null>(null);
    const save = async (): Promise<void> => {
        if (text.trim() === value) return;
        setError(await onSave(text.trim()));
    };
    return <TextField label={label} type={type} value={text} hint={hint} error={error ? t(`estate:errors.${error}`) : undefined} onChange={next => { setText(next); setError(null); }} onDone={() => { void save(); }} />;
};

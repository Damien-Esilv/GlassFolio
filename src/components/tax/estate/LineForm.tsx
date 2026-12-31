/** The frame of a form about one line of a file (Epic E60 — TGLA-433): what is wrong is said in the form, which stays open. */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Button from '../../Button';
import type { EstateError } from '../../../services/tax/estate/estateSchema';

interface LineFormProps<T> {
    /** The line as typed, or what is missing from it */
    read: () => T | EstateError;
    onSave: (line: T) => Promise<EstateError | null>;
    onClose: () => void;
    saveLabel?: string;
    children: React.ReactNode;
}

export function LineForm<T extends object>({ read, onSave, onClose, saveLabel, children }: LineFormProps<T>): React.ReactElement {
    const { t } = useTranslation();
    const form = useRef<HTMLFormElement>(null);
    const [error, setError] = useState<EstateError | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => { form.current?.querySelector<HTMLElement>('input, select')?.focus(); }, []);

    const submit = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        const line = read();
        if (typeof line === 'string') {
            setError(line);
            return;
        }
        setSaving(true);
        const refused = await onSave(line);
        setSaving(false);
        setError(refused);
        if (!refused) onClose();
    };

    return (
        <form ref={form} onSubmit={event => { void submit(event); }} noValidate className="space-y-4 rounded-xl border border-subtle p-4">
            {children}
            {error && <p role="alert" className="text-xs text-error">{t(`estate:errors.${error}`)}</p>}
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={saving}>{saveLabel ?? t('common:buttons.save')}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={onClose}>{t('common:buttons.cancel')}</Button>
            </div>
        </form>
    );
}

/** The fields of a form, side by side when there is room, in the form itself more than on the screen. */
export const FieldGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))]">{children}</div>;

/**
 * A list of a file (Epic E60 — TGLA-433): each line is changed in its place, taken out, or put back as the app knows it.
 * Closing a form gives the focus back to the button that opened it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Undo2 } from 'lucide-react';
import Button from '../../Button';
import { DeleteInPlace } from '../../ui/DeleteInPlace';
import { isCorrected, putBack, withLine } from '../../../services/tax/estate/estateChanges';
import type { EstateError } from '../../../services/tax/estate/estateSchema';
import type { LineWords } from '../../../services/tax/estate/estateWords';
import { newLineId } from '../../../services/tax/estate/relatives';
import { Card } from '../prepare/shared';

interface Line { id: string }

export interface LineFormProps<T extends Line> {
    /** Absent for a new line, which has its id already */
    line?: T;
    id: string;
    onSave: (line: T) => Promise<EstateError | null>;
    onClose: () => void;
}

interface EditableLinesProps<T extends Line> {
    id: string;
    title: string;
    intro?: string;
    addLabel: string;
    lines: readonly T[];
    /** What the app knows by itself: what differs was corrected, what is missing was left out */
    known?: readonly T[];
    wordsOf: (line: T) => LineWords;
    canRemove?: (line: T) => boolean;
    form: (props: LineFormProps<T>) => React.ReactNode;
    onChange: (change: (lines: readonly T[]) => T[]) => Promise<EstateError | null>;
}

export function EditableLines<T extends Line>({ id, title, intro, addLabel, lines, known = [], wordsOf, canRemove, form, onChange }: EditableLinesProps<T>): React.ReactElement {
    const { t } = useTranslation();
    const [editing, setEditing] = useState<{ id: string; isNew: boolean } | null>(null);
    const [error, setError] = useState<EstateError | null>(null);
    const opener = useRef<string | null>(null);
    const addId = `${id}-add`;
    const buttonOf = (line: T): string => `${id}-${line.id}`;

    useEffect(() => {
        if (editing || !opener.current) return;
        document.getElementById(opener.current)?.focus();
        opener.current = null;
    }, [editing]);

    const open = (line?: T): void => {
        opener.current = line ? buttonOf(line) : addId;
        setError(null);
        setEditing(line ? { id: line.id, isNew: false } : { id: newLineId(), isNew: true });
    };
    const formOf = (line?: T): React.ReactNode => editing && form({
        id: editing.id, onClose: () => setEditing(null), onSave: saved => onChange(all => withLine(all, saved)), ...(line ? { line } : {}),
    });
    // A new line stays in its form until it is saved
    const rows = lines.filter(line => !(editing?.isNew && editing.id === line.id));
    const leftOut = known.filter(line => !lines.some(current => current.id === line.id));

    return (
        <Card id={id} title={title} intro={intro}>
            {rows.length === 0 && !editing && <p className="text-sm text-secondary">{t('estate:lines.none')}</p>}
            {rows.length > 0 && (
                <ul className="divide-y divide-subtle">
                    {rows.map(line => {
                        const { name, about, amount } = wordsOf(line);
                        return (
                            <li key={line.id} className="py-3 first:pt-0 last:pb-0">
                                {editing?.id === line.id ? formOf(line) : (
                                    <div className="flex flex-wrap items-center gap-3">
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-medium text-primary break-words">{name}</p>
                                            <p className="text-xs text-secondary">{[...about, ...(isCorrected(known, line) ? [t('estate:lines.corrected')] : [])].join(' · ')}</p>
                                        </div>
                                        {amount !== undefined && <span className="text-sm font-semibold tabular-nums text-primary">{amount}</span>}
                                        <Button id={buttonOf(line)} size="sm" variant="ghost" aria-label={t('estate:lines.edit', { name })} title={t('estate:lines.edit', { name })} onClick={() => open(line)}><Pencil size={14} aria-hidden="true" /></Button>
                                        {(canRemove?.(line) ?? true) && (
                                            <DeleteInPlace label={t('estate:lines.remove', { name })} warning={t('estate:lines.removeWarning', { name })} confirmLabel={t('common:buttons.remove')}
                                                onDelete={async () => setError(await onChange(all => all.filter(other => other.id !== line.id)))} />
                                        )}
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {editing?.isNew ? formOf() : <Button id={addId} size="sm" variant="secondary" onClick={() => open()}><Plus size={14} aria-hidden="true" />{addLabel}</Button>}
            {error && <p role="alert" className="text-xs text-error">{t(`estate:errors.${error}`)}</p>}
            {leftOut.length > 0 && (
                <div className="space-y-2 border-t border-subtle pt-4">
                    <h4 className="text-xs font-medium text-secondary">{t('estate:lines.leftOut')}</h4>
                    <ul className="flex flex-wrap gap-2">
                        {leftOut.map(line => (
                            <li key={line.id} className="max-w-full">
                                <Button size="sm" variant="outline" className="max-w-full" onClick={() => { void onChange(all => putBack(known, all, line.id)).then(setError); }}>
                                    <Undo2 size={14} aria-hidden="true" className="shrink-0" /><span className="truncate">{t('estate:lines.putBack', { name: wordsOf(line).name })}</span>
                                </Button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </Card>
    );
}

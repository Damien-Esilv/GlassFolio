import React, { useEffect, useId, useRef, useState } from 'react';
import { ClipboardPaste } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ONE_TIME_CODE_LENGTH, readOneTimeCode } from '../../utils/oneTimeCode';

interface OneTimeCodeFieldProps {
    id: string;
    label: string;
    value: string;
    onChange: (code: string) => void;
    /** A code is being checked: a new one waits for the button. */
    busy?: boolean;
    /** Offers to paste a code copied from an email, where the browser allows it. */
    paste?: boolean;
    placeholder?: string;
    autoFocus?: boolean;
}

/**
 * The field of a six-digit code (TGLA-407). One text field, never six boxes, marked `one-time-code`: that is what
 * iPhone, Android keyboards and password managers look for to suggest the code of an email. No length limit, which
 * would cut a pasted « 123 456 ». The form is sent as soon as the code is whole, once per code.
 */
export const OneTimeCodeField: React.FC<OneTimeCodeFieldProps> = ({
    id, label, value, onChange, busy = false, paste = false, placeholder, autoFocus = false,
}) => {
    const { t } = useTranslation('auth');
    const input = useRef<HTMLInputElement>(null);
    const sent = useRef('');
    const noteId = useId();
    const [note, setNote] = useState('');
    const canPaste = paste && typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';

    useEffect(() => {
        if (value.length !== ONE_TIME_CODE_LENGTH || value === sent.current || busy) return;
        sent.current = value;
        input.current?.form?.requestSubmit();
    }, [value, busy]);

    const pasteCode = async (): Promise<void> => {
        setNote('');
        input.current?.focus();
        try {
            const code = readOneTimeCode(await navigator.clipboard.readText());
            if (code.length === ONE_TIME_CODE_LENGTH) onChange(code);
            else setNote(t('verification.pasteNoCode'));
        } catch {
            // Refused by the browser or by the user: the field is ready for a paste by hand
            setNote(t('verification.pasteRefused'));
        }
    };

    return (
        <div>
            <label htmlFor={id} className="block text-xs font-medium text-secondary mb-1.5">{label}</label>
            <div className="flex items-stretch gap-2">
                <input
                    ref={input}
                    id={id}
                    name="otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    autoFocus={autoFocus}
                    placeholder={placeholder}
                    value={value}
                    onChange={event => { setNote(''); onChange(readOneTimeCode(event.target.value)); }}
                    aria-describedby={note ? noteId : undefined}
                    className="w-full min-w-0 bg-subtle border border-subtle text-primary font-mono text-center tracking-[0.3em] text-lg rounded-lg focus:ring-primary focus:border-primary p-2.5 placeholder-tertiary"
                />
                {canPaste && (
                    <button
                        type="button"
                        onClick={() => void pasteCode()}
                        aria-label={t('verification.pasteCode')}
                        className="inline-flex items-center gap-1.5 px-3 rounded-lg bg-subtle border border-subtle text-primary hover:bg-card-hover text-sm font-medium shrink-0 transition-colors"
                    >
                        <ClipboardPaste size={16} aria-hidden="true" />
                        {t('verification.paste')}
                    </button>
                )}
            </div>
            {note && <p id={noteId} role="status" className="text-xs text-warning mt-1.5">{note}</p>}
        </div>
    );
};

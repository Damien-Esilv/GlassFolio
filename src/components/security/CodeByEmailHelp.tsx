import React from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { mailboxFor } from '../../config/mailboxes';

/** Under the field of a code sent by email: where the code shows up, and the way to the mailbox (TGLA-408). */
export const CodeByEmailHelp: React.FC<{ email: string }> = ({ email }) => {
    const { t } = useTranslation('auth');
    const mailbox = mailboxFor(email);
    return (
        <div className="text-xs text-secondary space-y-1.5">
            <p>{t('verification.codeHelp')}</p>
            {mailbox && (
                <a href={mailbox.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand hover:text-brand/80 font-medium">
                    {t('verification.openMailbox', { name: mailbox.name })}
                    <ExternalLink size={14} aria-hidden="true" />
                </a>
            )}
        </div>
    );
};

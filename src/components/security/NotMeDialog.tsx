import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { KeyRound, LogOut, X } from 'lucide-react';
import Button from '../Button';
import { authService } from '../../services/security/authService';
import { mapAuthErrorMessage } from '../../services/security/authErrorMapper';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface NotMeDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** Closes this dialog and opens the password change of the same tab. */
    onChangePassword: () => void;
}

/**
 * "It wasn't me?" (Epic E36, TGLA-316): opened from the new-device notification or the link of the new-device
 * email, both pointing to Settings > Security. Step 1 signs every other device out; step 2 is the password change,
 * opened from the same tab.
 */
export const NotMeDialog: React.FC<NotMeDialogProps> = ({ isOpen, onClose, onChangePassword }) => {
    const { t } = useTranslation();
    const dialogRef = useRef<HTMLDivElement>(null);
    const canSignOutOthers = typeof authService.signOutOtherSessions === 'function';
    const [status, setStatus] = useState<'idle' | 'working' | 'done'>('idle');
    const [error, setError] = useState('');

    useEscapeKey(onClose, isOpen && status !== 'working');
    useFocusTrap(dialogRef, isOpen);

    if (!isOpen) return null;

    const handleSignOutOthers = async (): Promise<void> => {
        setStatus('working');
        setError('');
        try {
            await authService.signOutOtherSessions?.();
            setStatus('done');
        } catch (err: unknown) {
            setStatus('idle');
            setError(mapAuthErrorMessage(err, t, 'security:sessions.signOutOthersFailed'));
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md animate-fade-in" role="presentation">
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="not-me-title"
                aria-describedby="not-me-subtitle"
                className="relative w-full max-w-lg bg-card border border-subtle rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto"
                data-testid="not-me-dialog"
            >
                <button
                    type="button"
                    onClick={onClose}
                    disabled={status === 'working'}
                    aria-label={t('common:close')}
                    className="absolute top-4 right-4 p-2 text-tertiary hover:text-primary rounded-lg transition-colors"
                >
                    <X size={18} />
                </button>

                <div className="space-y-1 pr-8">
                    <h2 id="not-me-title" className="text-xl font-bold text-primary">{t('security:notMe.title')}</h2>
                    <p id="not-me-subtitle" className="text-sm text-secondary">{t('security:notMe.subtitle')}</p>
                </div>

                <section className="space-y-3">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-warning/15 border border-warning/30 text-warning flex items-center justify-center shrink-0">
                            <LogOut size={20} aria-hidden="true" />
                        </div>
                        <h3 className="text-base font-bold text-primary">{t('security:notMe.step1Title')}</h3>
                    </div>
                    <p className="text-sm text-secondary">{t('security:notMe.step1Body')}</p>
                    {canSignOutOthers ? (
                        <>
                            <Button type="button" variant="danger" onClick={handleSignOutOthers} isLoading={status === 'working'} disabled={status === 'done'}>
                                <LogOut size={16} />
                                {t('security:sessions.signOutOthers')}
                            </Button>
                            {status === 'done' && <p role="status" className="text-sm text-positive">{t('security:sessions.signOutOthersDone')}</p>}
                            {error && <p role="alert" className="text-sm text-negative">{error}</p>}
                        </>
                    ) : (
                        <p className="text-sm text-tertiary">{t('security:notMe.localVault')}</p>
                    )}
                </section>

                <section className="space-y-3 pt-4 border-t border-subtle">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-brand/15 border border-brand/30 text-brand flex items-center justify-center shrink-0">
                            <KeyRound size={20} aria-hidden="true" />
                        </div>
                        <h3 className="text-base font-bold text-primary">{t('security:notMe.step2Title')}</h3>
                    </div>
                    <p className="text-sm text-secondary">{t('security:notMe.step2Body')}</p>
                    <Button type="button" variant="secondary" onClick={onChangePassword} disabled={status === 'working'}>
                        <KeyRound size={16} />
                        {t('security:notMe.changePassword')}
                    </Button>
                </section>
            </div>
        </div>,
        document.body,
    );
};

export default NotMeDialog;

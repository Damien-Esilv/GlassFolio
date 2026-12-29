import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Download, Loader2 } from 'lucide-react';
import { useDesktopApp } from '../../hooks/useDesktopApp';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { openDesktopReleasePage } from '../../services/desktop/desktopService';

/**
 * Progress of a desktop update (Epic E44): the shell finds new versions (at launch and every few hours) and the round
 * "Update" button of the header (UpdatePill) starts the install. This dialog appears only while it downloads and
 * restarts, or when it fails, with the release page as a way out. Renders nothing outside the desktop app.
 */
export const DesktopUpdatePrompt: React.FC = () => {
    const { t } = useTranslation();
    const { isDesktop, update } = useDesktopApp();
    const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
    const [started, setStarted] = useState(false);
    const dialogRef = useRef<HTMLDivElement>(null);

    const status = update?.status;
    const version = update?.version ?? null;
    const busy = status === 'downloading' || status === 'restarting';
    useEffect(() => {
        if (busy) setStarted(true);
    }, [busy]);
    const failed = started && status === 'error' && version !== null && dismissedVersion !== version;
    const open = isDesktop && (busy || failed);

    useEscapeKey(() => {
        if (!busy && version) setDismissedVersion(version);
    }, open);
    useFocusTrap(dialogRef, open);

    if (!open || !update || !version) return null;

    const manual = update.strategy === 'manual';
    const percent = Math.round((update.progress ?? 0) * 100);

    const body = (): string => {
        if (status === 'restarting') return t('desktop:update.restarting');
        if (status === 'downloading') return t('desktop:update.downloading', { percent });
        if (failed) return t(`desktop:update.errors.${update.errorCode === 'checksum' || update.errorCode === 'size' ? 'verification' : 'generic'}`);
        return t(manual ? 'desktop:update.bodyManual' : 'desktop:update.body');
    };

    return createPortal(
        <div className="fixed inset-0 z-100060 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs" role="presentation">
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="desktop-update-title"
                className="w-full max-w-md bg-card border border-subtle rounded-[20px] p-6 space-y-4 shadow-float"
            >
                <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-subtle border border-subtle text-secondary flex items-center justify-center shrink-0">
                        {busy ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <Download size={20} aria-hidden="true" />}
                    </div>
                    <div className="space-y-1">
                        <h2 id="desktop-update-title" className="text-base font-semibold text-primary">
                            {t('desktop:update.title', { version })}
                        </h2>
                        <p className="text-sm text-secondary" aria-live="polite">{body()}</p>
                    </div>
                </div>

                {status === 'downloading' && (
                    <div
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                        aria-label={t('desktop:update.progressLabel')}
                        className="h-2 rounded-full bg-subtle overflow-hidden"
                    >
                        <div className="h-full bg-primary transition-[width,height]" style={{ width: `${percent}%` }} />
                    </div>
                )}

                {failed && (
                    <div className="flex flex-wrap justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setDismissedVersion(version)}
                            className="px-4 py-2 rounded-xl text-sm font-semibold text-secondary hover:text-primary hover:bg-subtle transition-colors"
                        >
                            {t('desktop:update.later')}
                        </button>
                        <button
                            type="button"
                            onClick={() => void openDesktopReleasePage()}
                            className="px-4 py-2 rounded-xl text-sm font-semibold bg-primary hover:bg-primary-hover text-on-primary transition-colors"
                        >
                            {t('desktop:update.openReleasePage')}
                        </button>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

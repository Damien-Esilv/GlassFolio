import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, DatabaseZap, Download, Trash2 } from 'lucide-react';
import { useLocalPersistenceStatus } from '../../hooks/useLocalPersistenceStatus';
import { discardLegacyBrowserCopy, downloadLegacyBrowserCopy } from '../../services/storage/legacyBrowserCopy';
import Button from '../Button';

type NoticeKind = 'saveError' | 'legacyIgnored' | 'browserOnly';

/**
 * What the user can do about the other vault left in this browser: keep a copy of it, then remove it. The removal is
 * confirmed in place, never through the browser's own dialog.
 */
const LegacyCopyActions: React.FC = () => {
    const { t } = useTranslation('security');
    const [confirming, setConfirming] = useState(false);
    if (confirming) {
        return (
            <div className="mt-3 flex flex-wrap items-center gap-2">
                <p className="flex items-start gap-1.5 text-xs text-negative basis-full" role="alert">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                    {t('localPersistence.notice.legacyIgnored.discardWarning')}
                </p>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>{t('common:buttons.cancel')}</Button>
                <Button size="sm" variant="danger" className="inline-flex items-center gap-1.5" onClick={() => { discardLegacyBrowserCopy(); setConfirming(false); }}>
                    <Trash2 size={14} aria-hidden="true" />{t('localPersistence.notice.legacyIgnored.discardConfirm')}
                </Button>
            </div>
        );
    }
    return (
        <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" className="inline-flex items-center gap-1.5" onClick={() => downloadLegacyBrowserCopy()}>
                <Download size={14} aria-hidden="true" />{t('localPersistence.notice.legacyIgnored.download')}
            </Button>
            <Button size="sm" variant="ghost" className="inline-flex items-center gap-1.5" onClick={() => setConfirming(true)}>
                <Trash2 size={14} aria-hidden="true" />{t('localPersistence.notice.legacyIgnored.discard')}
            </Button>
        </div>
    );
};

/**
 * Persistent banner about where local-mode data lives: warns when it is stored in the browser
 * only (no local data server), when changes are not reaching the server, or when an older
 * browser vault could not be merged (Epic E33).
 */
export const LocalPersistenceNotice: React.FC = () => {
    const { t } = useTranslation('security');
    const status = useLocalPersistenceStatus();

    let kind: NoticeKind | null = null;
    if (status.mode === 'server' && status.lastError !== null) kind = 'saveError';
    else if (status.mode === 'server' && status.legacyBrowserVaultIgnored) kind = 'legacyIgnored';
    else if (status.mode === 'browser') kind = 'browserOnly';
    if (kind === null) return null;

    const isError = kind === 'saveError';
    const Icon = isError ? DatabaseZap : AlertTriangle;

    return (
        <div
            role={isError ? 'alert' : 'status'}
            data-testid="local-persistence-notice"
            className={`mb-4 flex items-start gap-3 rounded-xl border p-4 ${isError ? 'bg-negative/10 border-negative/30 text-negative' : 'bg-warning-subtle border-warning/30 text-warning'}`}
        >
            <Icon size={20} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
                <p className="text-sm font-semibold">{t(`localPersistence.notice.${kind}.title`)}</p>
                <p className="text-xs mt-1 text-secondary">{t(`localPersistence.notice.${kind}.description`)}</p>
                {kind === 'legacyIgnored' && <LegacyCopyActions />}
            </div>
        </div>
    );
};

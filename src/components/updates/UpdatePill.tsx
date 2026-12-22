/**
 * Small round "Update" button in the header (Epic E44 — TGLA-324), shown only when a newer version exists:
 *   - desktop app: the new version downloads in the background; the button then reads "Restart to update" and one
 *     click installs it (before the download ends, a click downloads with the progress dialog, then installs);
 *   - Docker: one click shows the command to run next to the compose file, since a container cannot replace itself
 *     from the browser.
 * Nothing on the hosted app: new versions are live there at the next page load.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { useDesktopApp } from '../../hooks/useDesktopApp';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import {
    SELF_HOSTED_UPDATE_COMMAND,
    checkSelfHostedUpdate,
    getUpdateChannel,
    type LatestRelease,
} from '../../services/updates/updateCheckService';
import { IconSwap } from '../ui/IconSwap';

const pill = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-primary text-on-primary hover:bg-primary-hover transition-colors animate-fade-in';

export const UpdatePill: React.FC = () => {
    const { t } = useTranslation();
    const channel = getUpdateChannel();
    const { update, install } = useDesktopApp();
    const [release, setRelease] = useState<LatestRelease | null>(null);
    const [open, setOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const panelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (channel !== 'self_hosted') return;
        let alive = true;
        void checkSelfHostedUpdate().then(found => { if (alive) setRelease(found); });
        return () => { alive = false; };
    }, [channel]);

    useEscapeKey(() => setOpen(false), open);
    useEffect(() => {
        if (!open) return;
        const close = (event: MouseEvent): void => {
            if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);

    if (channel === 'desktop') {
        const ready = update?.status === 'ready';
        if ((!ready && update?.status !== 'available') || !update?.version) return null;
        return (
            <button
                type="button"
                className={pill}
                onClick={() => { void install(); }}
                aria-label={t(ready ? 'common:update.desktopReadyLabel' : 'common:update.desktopLabel', { version: update.version })}
                title={ready ? t('common:update.desktopReadyLabel', { version: update.version }) : undefined}
                data-testid="update-pill"
            >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{t(ready ? 'common:update.restart' : 'common:update.pill')}</span>
            </button>
        );
    }

    if (channel !== 'self_hosted' || !release) return null;

    const copy = (): void => {
        void navigator.clipboard?.writeText(SELF_HOSTED_UPDATE_COMMAND).then(() => setCopied(true)).catch(() => setCopied(false));
    };

    return (
        <div className="relative" ref={panelRef}>
            <button
                type="button"
                className={pill}
                onClick={() => { setOpen(value => !value); setCopied(false); }}
                aria-expanded={open}
                aria-haspopup="dialog"
                aria-label={t('common:update.selfHostedLabel', { version: release.version })}
                data-testid="update-pill"
            >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{t('common:update.pill')}</span>
            </button>
            {open && (
                <div role="dialog" aria-labelledby="update-panel-title" className="absolute right-0 top-full mt-2 w-80 rounded-2xl bg-card border border-subtle shadow-float p-4 space-y-3 z-50">
                    <p id="update-panel-title" className="text-sm font-semibold text-primary">{t('common:update.selfHostedTitle', { version: release.version })}</p>
                    <p className="text-xs text-secondary">{t('common:update.selfHostedBody')}</p>
                    <div className="flex items-center gap-2 rounded-lg bg-subtle border border-subtle px-3 py-2">
                        <code className="flex-1 text-xs text-primary break-all">{SELF_HOSTED_UPDATE_COMMAND}</code>
                        <button type="button" onClick={copy} className="shrink-0 text-secondary hover:text-primary" aria-label={t('common:update.copy')}>
                            <IconSwap swapped={copied} from={<Copy size={14} aria-hidden="true" />} to={<Check size={14} aria-hidden="true" />} />
                        </button>
                    </div>
                    <a href={release.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                        {t('common:update.releaseNotes')} <ExternalLink size={14} aria-hidden="true" />
                    </a>
                </div>
            )}
        </div>
    );
};

export default UpdatePill;

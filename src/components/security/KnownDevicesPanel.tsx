import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorSmartphone, Trash2 } from 'lucide-react';
import Button from '../Button';
import { authService } from '../../services/security/authService';
import type { KnownDevice } from '../../services/security/deviceRecognitionService';
import { mapAuthErrorMessage } from '../../services/security/authErrorMapper';
import { staggerDelayMs } from '../../constants/animations';

/**
 * Devices a cloud account was opened from (Epic E36, TGLA-316). Forgetting one makes its next sign-in
 * a "new device" again. Hidden for local vaults, which have no account on a server.
 */
export const KnownDevicesPanel: React.FC = () => {
    const { t, i18n } = useTranslation();
    const supported = typeof authService.listKnownDevices === 'function';
    const [devices, setDevices] = useState<KnownDevice[] | null>(null);
    const [error, setError] = useState<{ cause: unknown; fallbackKey: string } | null>(null);
    const [confirmHash, setConfirmHash] = useState<string | null>(null);
    const [forgettingHash, setForgettingHash] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!supported) return;
        try {
            setDevices(await authService.listKnownDevices!());
            setError(null);
        } catch (err: unknown) {
            setDevices([]);
            setError({ cause: err, fallbackKey: 'security:devices.loadFailed' });
        }
    }, [supported]);

    useEffect(() => {
        void load();
    }, [load]);

    if (!supported) return null;

    const formatDate = (iso: string): string => {
        const date = new Date(iso);
        return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
    };

    const handleForget = async (hash: string) => {
        setForgettingHash(hash);
        try {
            await authService.forgetKnownDevice?.(hash);
            await load();
        } catch (err: unknown) {
            setError({ cause: err, fallbackKey: 'security:devices.forgetFailed' });
        } finally {
            setForgettingHash(null);
            setConfirmHash(null);
        }
    };

    return (
        <div className="space-y-4" data-testid="known-devices">
            <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-brand/15 border border-brand/30 text-brand flex items-center justify-center shrink-0">
                    <MonitorSmartphone size={22} />
                </div>
                <div>
                    <h3 className="text-sm font-semibold text-primary">{t('security:devices.title')}</h3>
                    <p className="text-xs text-secondary mt-0.5">{t('security:devices.subtitle')}</p>
                </div>
            </div>

            {error && <p role="alert" className="text-xs text-negative">{mapAuthErrorMessage(error.cause, t, error.fallbackKey)}</p>}

            {devices !== null && devices.length === 0 && !error && (
                <p className="p-4 bg-subtle border border-subtle rounded-xl text-center text-xs text-secondary">{t('security:devices.empty')}</p>
            )}

            {devices && devices.length > 0 && (
                <ul className="@container space-y-1.5">
                    {devices.map((device, index) => (
                        <li
                            key={device.hash}
                            className="animate-row-in p-2.5 bg-subtle border border-subtle rounded-xl text-xs hover:border-border transition-colors"
                            style={{ animationDelay: `${staggerDelayMs(index)}ms` }}
                        >
                            <div className="flex flex-col @md:flex-row @md:items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                        <span className="font-semibold text-primary truncate">{device.label || t('security:devices.unknownLabel')}</span>
                                        {device.isCurrent && (
                                            <span className="shrink-0 px-1.5 py-0.5 rounded-sm text-[10px] font-semibold bg-brand/10 text-brand border border-brand/20">
                                                {t('security:devices.thisDevice')}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-[11px] text-tertiary mt-0.5">
                                        {t('security:devices.seen', { first: formatDate(device.firstSeen), last: formatDate(device.lastSeen) })}
                                    </p>
                                </div>
                                {!device.isCurrent && confirmHash !== device.hash && (
                                    <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmHash(device.hash)}>
                                        <Trash2 size={14} />
                                        {t('security:devices.forget')}
                                    </Button>
                                )}
                                {confirmHash === device.hash && (
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="text-[11px] text-warning">{t('security:devices.forgetConfirm')}</span>
                                        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmHash(null)} disabled={forgettingHash !== null}>
                                            {t('common:actions.cancel')}
                                        </Button>
                                        <Button type="button" variant="danger" size="sm" onClick={() => handleForget(device.hash)} isLoading={forgettingHash === device.hash}>
                                            {t('security:devices.forgetConfirmButton')}
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

/**
 * Buttons a notification runs in place (TGLA-282): "Keep the value" confirms an asset's value today, "Don't
 * remind me again" stops its reminders. Either one then dismisses the notification for good.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellOff, Check } from 'lucide-react';
import type { Alert, AlertQuickAction } from '../../types';
import { useAlerts } from '../../context/AlertsContext';
import { useData } from '../../context/DataContext';
import { orReload } from '../../services/storage/chunkReload';

interface AlertQuickActionsProps {
    alert: Alert;
    /** Text size of the host list */
    size?: 'xs' | 'sm';
    onDone?: () => void;
}

const ICONS: Record<AlertQuickAction, React.ElementType> = { revaluation_keep: Check, revaluation_off: BellOff };

/** The service comes with the first click: this list is on every screen, and most alerts have no action */
async function runQuickAction(action: AlertQuickAction, instrumentId: string): Promise<boolean> {
    const { revaluationReminderService } = await import('../../services/portfolio/revaluationReminders').then(orReload);
    const { success } = action === 'revaluation_keep'
        ? await revaluationReminderService.keepCurrentValue(instrumentId)
        : await revaluationReminderService.stopReminders(instrumentId);
    return success;
}

export const AlertQuickActions: React.FC<AlertQuickActionsProps> = ({ alert, size = 'xs', onDone }) => {
    const { t } = useTranslation('notifications');
    const { deleteAlert } = useAlerts();
    const { refreshData } = useData();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const instrumentId = typeof alert.params?.instrumentId === 'string' ? alert.params.instrumentId : undefined;
    if (!alert.quickActions?.length || !instrumentId) return null;

    const run = async (action: AlertQuickAction): Promise<void> => {
        setBusy(true);
        setFailed(false);
        const done = await runQuickAction(action, instrumentId).catch(() => false);
        setBusy(false);
        if (!done) {
            setFailed(true);
            return;
        }
        await deleteAlert(alert.id);
        await refreshData();
        onDone?.();
    };

    const text = size === 'sm' ? 'text-xs' : 'text-xs';
    return (
        <>
            {alert.quickActions.map(action => {
                const Icon = ICONS[action];
                return (
                    <button
                        key={action}
                        type="button"
                        disabled={busy}
                        onClick={() => void run(action)}
                        className={`flex items-center gap-0.5 ${text} font-semibold text-secondary hover:text-primary hover:underline disabled:opacity-50`}
                    >
                        <Icon size={size === 'sm' ? 12 : 10} />
                        <span>{t(`quickActions.${action}`)}</span>
                    </button>
                );
            })}
            {failed && <span className={`${text} text-error`} role="alert">{t('quickActions.failed')}</span>}
        </>
    );
};

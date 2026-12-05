/**
 * Buttons a notification runs in place (TGLA-282): "Keep the value" confirms an asset's value today, "Don't
 * remind me again" stops its reminders. Either one then dismisses the notification for good.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellOff, Check } from 'lucide-react';
import type { Alert, AlertQuickAction } from '../../types';
import { useData } from '../../context/DataContext';
import { revaluationReminderService } from '../../services/portfolio/revaluationReminders';

interface AlertQuickActionsProps {
    alert: Alert;
    /** Text size of the host list */
    size?: 'xs' | 'sm';
    onDone?: () => void;
}

const ICONS: Record<AlertQuickAction, React.ElementType> = { revaluation_keep: Check, revaluation_off: BellOff };

export const AlertQuickActions: React.FC<AlertQuickActionsProps> = ({ alert, size = 'xs', onDone }) => {
    const { t } = useTranslation('notifications');
    const { deleteAlert, refreshData } = useData();
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const instrumentId = typeof alert.params?.instrumentId === 'string' ? alert.params.instrumentId : undefined;
    if (!alert.quickActions?.length || !instrumentId) return null;

    const run = async (action: AlertQuickAction): Promise<void> => {
        setBusy(true);
        setFailed(false);
        const result = action === 'revaluation_keep'
            ? await revaluationReminderService.keepCurrentValue(instrumentId)
            : await revaluationReminderService.stopReminders(instrumentId);
        setBusy(false);
        if (result.success === false) {
            setFailed(true);
            return;
        }
        await deleteAlert(alert.id);
        await refreshData();
        onDone?.();
    };

    const text = size === 'sm' ? 'text-[11px]' : 'text-[10px]';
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
            {failed && <span className={`${text} text-negative`} role="alert">{t('quickActions.failed')}</span>}
        </>
    );
};

/** The three latest alerts, on the dashboard. */
import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ANIMATION_DURATION_MS, ANIMATION_EASING, STAGGER_DELAY_MS } from '../../constants/animations';
import { useAlerts } from '../../context/AlertsContext';
import type { Alert } from '../../types';
import { alertText } from '../../utils/alertText';
import Button from '../Button';
import { SkeletonRegion, SkeletonRows } from '../ui/skeleton/Skeleton';

const SHOWN = 3;

interface RecentAlertsCardProps {
  className?: string;
  /** Turns true when the entrance of the page starts */
  animated: boolean;
}

export const RecentAlertsCard: React.FC<RecentAlertsCardProps> = ({ className, animated }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { alerts, isLoadingAlerts, markAlertAsRead } = useAlerts();

  const open = ({ id, read, actionUrl }: Alert): void => {
    if (!read) void markAlertAsRead(id);
    navigate(actionUrl || '/notifications');
  };

  return (
    <div className={className}>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-bold text-primary">{t('dashboard:recentAlerts')}</h3>
        <button onClick={() => navigate('/notifications')} className="text-xs font-bold text-primary hover:underline transition-colors">
          {t('common:actions.viewHistory')}
        </button>
      </div>
      {isLoadingAlerts && <SkeletonRegion><SkeletonRows rows={SHOWN} /></SkeletonRegion>}
      {!isLoadingAlerts && alerts.length === 0 && <p className="text-xs text-secondary text-center py-4">{t('notifications:center.empty')}</p>}
      <div className="space-y-3">
        {alerts.slice(0, SHOWN).map((alert, idx) => {
          const { title, message } = alertText(alert, t);
          return (
            <div
              key={alert.id}
              className={`flex items-center justify-between p-3 rounded-xl transition-colors ${alert.type === 'warning' ? 'bg-warning-subtle ring-1 ring-warning/20' : 'bg-positive-subtle ring-1 ring-positive/20'}`}
              style={{
                opacity: animated ? 1 : 0,
                transform: animated ? 'scale(1)' : 'scale(0.92)',
                transitionDuration: `${ANIMATION_DURATION_MS}ms`,
                transitionTimingFunction: ANIMATION_EASING,
                transitionDelay: `${idx * STAGGER_DELAY_MS}ms`,
              }}
            >
              <div className="flex items-center gap-3 min-w-0 mr-2 flex-1 cursor-pointer" onClick={() => open(alert)}>
                <AlertTriangle size={18} className={alert.type === 'warning' ? 'text-warning shrink-0' : 'text-positive shrink-0'} />
                <div className="min-w-0">
                  <p className="font-bold text-xs text-primary truncate hover:underline">{title}</p>
                  <p className="text-xs text-tertiary truncate">{message}</p>
                </div>
              </div>
              <Button size="sm" variant="ghost" className="text-xs font-bold shrink-0" onClick={() => open(alert)}>
                {t(alert.actionLabelKey || 'common:actions.review')}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default RecentAlertsCard;

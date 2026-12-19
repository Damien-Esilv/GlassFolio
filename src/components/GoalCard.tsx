import React from 'react';
import { FinancialGoal } from '../types';
import { Home, Plane, Car, Shield, Wallet, Pin, Trash2, Edit2, Zap, Link as LinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { AnimatedCounter } from './AnimatedCounter';
import { AnimatedNumber } from './ui/AnimatedNumber';
import { useEntranceAnimation } from '../hooks/useEntranceAnimation';
import { ANIMATION_DURATION_MS, ANIMATION_EASING } from '../constants/animations';

const ICON_MAP = { home: Home, plane: Plane, car: Car, emergency: Shield, other: Wallet };

interface GoalCardProps {
    goal: FinancialGoal;
    onEdit?: (goal: FinancialGoal) => void;
    onDelete?: (id: string) => void;
    onPin?: (id: string) => void;
    showDetailTags?: boolean;
}

const GoalCardComponent: React.FC<GoalCardProps> = ({ goal, onEdit, onDelete, onPin, showDetailTags = true }) => {
    const { t } = useTranslation();
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const currency = user?.preferences?.currency || 'EUR';
    const Icon = ICON_MAP[goal.iconType] || Wallet;
    const safeCurrent = goal.currentAmount || 0;
    const progress = goal.targetAmount > 0 ? Math.min((safeCurrent / goal.targetAmount) * 100, 100) : 0;
    const entered = useEntranceAnimation();

    let colorClass = 'bg-accent-blue';
    if (goal.color === 'emerald') colorClass = 'bg-accent-green';
    if (goal.color === 'rose') colorClass = 'bg-accent-rose';
    if (goal.color === 'orange') colorClass = 'bg-accent-orange';
    if (goal.color === 'indigo') colorClass = 'bg-accent-indigo';

    let iconBgClass = 'bg-accent-blue/10 text-accent-blue';
    if (goal.color === 'emerald') iconBgClass = 'bg-accent-green/10 text-accent-green';
    if (goal.color === 'rose') iconBgClass = 'bg-accent-rose/10 text-accent-rose';
    if (goal.color === 'orange') iconBgClass = 'bg-accent-orange/10 text-accent-orange';
    if (goal.color === 'indigo') iconBgClass = 'bg-accent-indigo/10 text-accent-indigo';

    return (
        <div className="relative group rounded-2xl bg-card p-6 border border-border hover:border-strong transition-colors">
            {/* Actions (Only show if handlers provided) */}
            {(onPin || onEdit || onDelete) && (
                // Always visible on touch screens (nothing to hover with) and when reached with the keyboard
                <div className="absolute top-4 right-4 flex gap-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity z-10">
                    {onPin && (
                        <button type="button" aria-label={t('progress:goals.pinGoal')} aria-pressed={Boolean(goal.isPinned)} onClick={() => onPin(goal.id)} className={`p-2 rounded-full hover:bg-card-hover ${goal.isPinned ? 'text-primary' : 'text-secondary'}`}>
                            <Pin size={16} fill={goal.isPinned ? "currentColor" : "none"} />
                        </button>
                    )}
                    {onEdit && (
                        <button type="button" aria-label={t('progress:goals.editGoal')} onClick={() => onEdit(goal)} className="p-2 rounded-full hover:bg-card-hover text-secondary">
                            <Edit2 size={16} />
                        </button>
                    )}
                    {onDelete && (
                        <button
                            type="button"
                            aria-label={t('progress:goals.deleteGoal')}
                            onClick={() => {
                                if (window.confirm(t('progress:goals.deleteGoalConfirm', { title: goal.title }))) onDelete(goal.id);
                            }}
                            className="p-2 rounded-full hover:bg-error/10 text-error"
                        >
                            <Trash2 size={16} />
                        </button>
                    )}
                </div>
            )}

            <div className="flex items-center gap-4 mb-4">
                <div className={`p-3 rounded-xl ${iconBgClass}`}>
                    <Icon size={24} />
                </div>
                <div className="pr-24 min-w-0">
                    <h3 className="text-lg font-medium text-primary truncate" title={goal.title}>{goal.title}</h3>
                    {goal.method === 'dynamic' && (
                        <div className="flex items-center gap-1 text-xs font-medium text-accent-green mt-0.5">
                            <Zap size={14} fill="currentColor" />
                            <span>{t('common:labels.autoTracking')}</span>
                        </div>
                    )}
                </div>
            </div>

            <div className="space-y-2 mb-4">
                <div className="flex justify-between text-sm font-medium">
                    <span className="text-secondary">{t('common:labels.progress')}</span>
                    <span className="text-primary"><AnimatedNumber value={progress} locale={locale} />%</span>
                </div>
                <div className="w-full bg-subtle h-2 rounded-full overflow-hidden">
                    <div
                        className={`h-full ${colorClass} transition-[width,height] relative overflow-hidden`}
                        style={{ width: `${entered ? progress : 0}%`, transitionDuration: `${ANIMATION_DURATION_MS}ms`, transitionTimingFunction: ANIMATION_EASING }}
                    ></div>
                </div>
                <div className="flex justify-between text-xs text-secondary font-mono">
                    <span><AnimatedCounter value={safeCurrent} currency={currency} locale={locale} options={{ maximumFractionDigits: 0 }} /></span>
                    <span>{t('common:labels.target')}: <AnimatedCounter value={goal.targetAmount} currency={currency} locale={locale} options={{ maximumFractionDigits: 0 }} /></span>
                </div>
            </div>

            {showDetailTags && goal.method === 'dynamic' && goal.linkedAssets && (
                <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-border">
                    {goal.linkedAssets.map(link => (
                        <span key={link.id} className="px-2 py-1 rounded-sm text-xs font-medium bg-subtle text-secondary border border-border flex items-center gap-1">
                            <LinkIcon size={14} /> {link.percentage}% {link.name}
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
};

// Memoize GoalCard to prevent unnecessary re-renders when parent components (e.g. Dashboard, Progress) update state (timer ticks, chart hovers, filter changes)
export const GoalCard = React.memo(GoalCardComponent);
export default GoalCard;

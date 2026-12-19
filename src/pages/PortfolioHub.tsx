import React from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '../components/Button';
import AnimatedCounter from '../components/AnimatedCounter';
import { AnimatedNumber } from '../components/ui/AnimatedNumber';
import { PieChart, LayoutDashboard, ArrowRightLeft, ArrowRight, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useData } from '../context/DataContext';
import { useAuth } from '../context/AuthContext';
import { currencyService } from '../services/currencyService';
import { STAGGER_DELAY_MS } from '../constants/animations';

interface PortfolioHubCard {
    id: string;
    icon: React.FC<{ size?: number; className?: string }>;
    titleKey: string;
    descKey: string;
    route: string;
    badgeValue?: string | number;
    badgeLabelKey?: string;
    isCurrencyBadge?: boolean;
}

const PortfolioHub: React.FC = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { user } = useAuth();
    const { positions, transactions } = useData();

    const currency = user?.preferences?.currency || 'EUR';
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';

    // Calculate total portfolio value
    const totalPortfolioValue = positions.reduce((sum, p) => {
        const valInBase = currencyService.convertAmount(p.marketValue, p.currency || 'EUR', currency);
        return sum + valInBase;
    }, 0);

    const nonCashPositionsCount = positions.filter(p => p.type !== 'Cash' && p.quantity > 0).length;
    const totalTransactionsCount = transactions.length;

    const cards: PortfolioHubCard[] = [
        {
            id: 'summary',
            icon: PieChart,
            titleKey: 'portfolio:hub.cards.summary.title',
            descKey: 'portfolio:hub.cards.summary.desc',
            route: '/portfolio/summary',
            badgeValue: totalPortfolioValue,
            badgeLabelKey: 'portfolio:totalValue',
            isCurrencyBadge: true
        },
        {
            id: 'positions',
            icon: LayoutDashboard,
            titleKey: 'portfolio:hub.cards.positions.title',
            descKey: 'portfolio:hub.cards.positions.desc',
            route: '/positions',
            badgeValue: nonCashPositionsCount,
            badgeLabelKey: 'portfolio:summary.assets'
        },
        {
            id: 'transactions',
            icon: ArrowRightLeft,
            titleKey: 'portfolio:hub.cards.transactions.title',
            descKey: 'portfolio:hub.cards.transactions.desc',
            route: '/transactions',
            badgeValue: totalTransactionsCount,
            badgeLabelKey: 'navigation:menu.transactions'
        }
    ];

    return (
        <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-subtle">
                <div>
                    <h1 className="text-3xl font-medium text-primary">{t('portfolio:hub.title')}</h1>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {cards.map((card, idx) => {
                    const IconComponent = card.icon || Wallet;

                    return (
                        <div
                            key={card.id}
                            onClick={() => navigate(card.route)}
                            className="animate-slide-in-left group relative rounded-2xl bg-card border border-subtle hover:border-strong hover:bg-card-hover p-6 transition-colors duration-150 flex flex-col justify-between overflow-hidden cursor-pointer"
                            style={{ animationDelay: `${idx * STAGGER_DELAY_MS}ms` }}
                        >
                            {/* Decorative background glow */}

                            <div>
                                <div className="flex items-center justify-between mb-4">
                                    <div className="w-10 h-10 rounded-lg bg-subtle border border-subtle text-secondary group-hover:text-primary flex items-center justify-center transition-colors">
                                        <IconComponent size={20} />
                                    </div>
                                    <span className="text-xs font-medium px-3 py-1 rounded-full bg-subtle text-secondary border border-subtle">
                                        {card.isCurrencyBadge && typeof card.badgeValue === 'number' ? (
                                            <AnimatedCounter value={card.badgeValue} currency={currency} locale={locale} options={{ maximumFractionDigits: 0 }} />
                                        ) : (
                                            <>
                                                <AnimatedNumber value={Number(card.badgeValue) || 0} locale={locale} />
                                                {card.badgeLabelKey ? ` ${t(card.badgeLabelKey)}` : ''}
                                            </>
                                        )}
                                    </span>
                                </div>

                                <h3 className="text-xl font-medium text-primary mb-2">{t(card.titleKey)}</h3>
                                <p className="text-secondary text-sm leading-relaxed mb-6">{t(card.descKey)}</p>
                            </div>

                            <div className="pt-4 border-t border-subtle flex items-center justify-end">
                                <Button
                                    size="sm"
                                    className="flex items-center gap-2"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        navigate(card.route);
                                    }}
                                >
                                    <span>{t('portfolio:hub.explore')}</span>
                                    <ArrowRight size={14} className="transition-transform duration-150 group-hover:translate-x-0.5" />
                                </Button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default PortfolioHub;

import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Play } from 'lucide-react';
import { useDemoAccess } from '../../hooks/useDemoAccess';
import { useDemoOffered } from '../../hooks/useDemoOffered';

/**
 * The one-click demo as a framed button: a bold line and, under it, what the demo is.
 * Renders nothing where the demo is not offered (a local install not started for a demo).
 */
export const DemoButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { t } = useTranslation();
  const { launchDemo, isLaunchingDemo, demoError } = useDemoAccess();
  const demoOffered = useDemoOffered();
  if (!demoOffered) return null;

  return (
    <div className={`flex flex-col items-center gap-2 ${className}`}>
      <button
        type="button"
        onClick={() => launchDemo('/')}
        disabled={isLaunchingDemo}
        className="group relative w-full max-w-md flex items-center gap-4 rounded-2xl border border-strong bg-card hover:bg-card-hover px-5 py-4 text-left transition-[color,background-color,transform] duration-150 active:scale-[0.98] focus:outline-hidden focus:ring-2 focus:ring-primary disabled:opacity-60 cursor-pointer"
      >
        <span className="w-10 h-10 rounded-lg bg-subtle border border-subtle text-primary flex items-center justify-center shrink-0">
          <Play size={18} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-base font-medium text-primary">
            {isLaunchingDemo ? t('landing:hero.demoCard.ctaLoading') : t('landing:hero.demoCard.cta')}
          </span>
          <span className="block text-sm text-secondary">{t('landing:hero.demoCard.hint')}</span>
        </span>
        <ArrowRight size={18} className="shrink-0 text-secondary transition-transform duration-150 group-hover:translate-x-0.5" />
      </button>
      {/* e.g. this device already holds a real vault: say why nothing happened */}
      {demoError && <p role="alert" className="text-xs text-negative">{demoError}</p>}
    </div>
  );
};

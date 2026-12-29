import React from 'react';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { ShieldCheck } from 'lucide-react';
import { DemoButton } from './DemoButton';
import { HeroModeChoice } from './HeroModeChoice';
import { HeroPreview } from './HeroPreview';
import { LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S } from '../../constants/animations';

const rise = (delay: number, y = 12) => ({
  initial: { opacity: 0, y },
  animate: { opacity: 1, y: 0 },
  transition: { delay, duration: LANDING_REVEAL_DURATION_S + 0.2, ease: LANDING_EASE_OUT },
});

/**
 * Home hero. TGLA-346 layout (what GlassFolio is, beside an example dashboard drawn with the app's components,
 * then where to run it and the one-click demo) with the character of the first home page kept after review:
 * the slow aurora, the faint grid, the trust badge and the headline arriving word by word.
 */
export const LandingHero: React.FC = () => {
  const { t } = useTranslation();
  const titleWords = t('landing:hero.title').split(' ');
  const wordsDoneAt = 0.15 + titleWords.length * 0.045;

  return (
    <section className="relative overflow-hidden pt-12 lg:pt-20 pb-16 lg:pb-24">
      <div className="landing-aurora" aria-hidden="true" />
      <div className="landing-grid" aria-hidden="true" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative">
        <div className="grid lg:grid-cols-[1.05fr_1fr] gap-12 lg:gap-16 items-center mb-14 lg:mb-20">
          <div className="text-center lg:text-left">
            <m.div
              {...rise(0)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-brand/10 border border-brand/30 text-brand text-xs font-semibold mb-6"
            >
              <ShieldCheck size={14} aria-hidden="true" />
              <span>{t('landing:hero.badge')}</span>
            </m.div>

            <h1 className="text-4xl sm:text-5xl lg:text-[4rem] font-extrabold tracking-tight text-primary leading-[1.05] mb-6 text-balance">
              {titleWords.map((word, index) => (
                <React.Fragment key={`${word}-${index}`}>
                  <m.span
                    className="inline-block"
                    initial={{ opacity: 0, y: 18, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    transition={{ delay: 0.15 + index * 0.045, duration: 0.6, ease: LANDING_EASE_OUT }}
                  >
                    {word}
                  </m.span>
                  {index < titleWords.length - 1 && ' '}
                </React.Fragment>
              ))}
            </h1>

            <m.p {...rise(wordsDoneAt)} className="text-base sm:text-lg text-secondary leading-relaxed max-w-xl mx-auto lg:mx-0">
              {t('landing:hero.subtitle')}
            </m.p>
            <m.div {...rise(wordsDoneAt + 0.1)} className="flex justify-center lg:justify-start">
              <DemoButton className="mt-8 w-full max-w-md lg:items-start" />
            </m.div>
          </div>
          <m.div {...rise(0.3, 32)}>
            <HeroPreview />
          </m.div>
        </div>

        {/* Where to run it: two choices of equal weight */}
        <m.div {...rise(wordsDoneAt + 0.2)}>
          <HeroModeChoice />
        </m.div>
      </div>
    </section>
  );
};

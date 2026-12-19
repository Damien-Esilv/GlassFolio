import React from 'react';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { DemoButton } from './DemoButton';
import { HeroModeChoice } from './HeroModeChoice';
import { HeroPreview } from './HeroPreview';
import { LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S } from '../../constants/animations';

/** One short entrance: the text, then the product preview rising from below. */
const rise = (delay: number, y = 8) => ({
  initial: { opacity: 0, y },
  animate: { opacity: 1, y: 0 },
  transition: { delay, duration: LANDING_REVEAL_DURATION_S, ease: LANDING_EASE_OUT },
});

/**
 * Home hero (TGLA-346): what GlassFolio is, for whom, beside the product itself (an example dashboard drawn
 * with the app's components). Under it, where to run it: at home or online, then the one-click demo.
 * No aurora, grid, eyebrow badge or word-by-word blur.
 */
export const LandingHero: React.FC = () => {
  const { t } = useTranslation();

  return (
    <section className="relative pt-12 lg:pt-20 pb-16 lg:pb-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid lg:grid-cols-[1.05fr_1fr] gap-12 lg:gap-16 items-center mb-14 lg:mb-20">
          <div className="text-center lg:text-left">
            <m.h1 {...rise(0)} className="text-4xl sm:text-5xl lg:text-[4rem] font-medium tracking-tight text-primary leading-[1.05] mb-6 text-balance">
              {t('landing:hero.title')}
            </m.h1>
            <m.p {...rise(0.05)} className="text-base sm:text-lg text-secondary leading-relaxed max-w-xl mx-auto lg:mx-0">
              {t('landing:hero.subtitle')}
            </m.p>
            <m.div {...rise(0.1)} className="flex justify-center lg:justify-start">
              <DemoButton className="mt-8 w-full max-w-md lg:items-start" />
            </m.div>
          </div>
          <m.div {...rise(0.15, 24)}>
            <HeroPreview />
          </m.div>
        </div>

        {/* Where to run it: two choices of equal weight */}
        <m.div {...rise(0.2)}>
          <HeroModeChoice />
        </m.div>
      </div>
    </section>
  );
};

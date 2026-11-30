import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { ArrowRight, CalendarClock, LockKeyhole, PlugZap, Wallet } from 'lucide-react';
import { BrowserFrame, SCREENSHOT_HEIGHT, SCREENSHOT_WIDTH } from './BrowserFrame';
import { Reveal } from './motion/Reveal';
import { buildPublicPagePath } from '../../config/project';
import { ANIMATION_DURATION_S, LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S, LANDING_STAGGER_S } from '../../constants/animations';

const STEPS = [
  { key: 'connect', icon: PlugZap },
  { key: 'vault', icon: LockKeyhole },
  { key: 'run', icon: CalendarClock },
  { key: 'cashflow', icon: Wallet },
] as const;

/**
 * Sync page (TGLA-263): what happens after "Connect", in four steps linked by a rail that draws itself from one
 * icon to the next in the shared animation time, next to the Connections screen.
 */
export const SyncHowItWorks: React.FC = () => {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language?.startsWith('fr') ? 'fr' : 'en';

  return (
    <section aria-labelledby="sync-how" className="py-16 lg:py-24 border-t border-subtle bg-card overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal className="max-w-2xl mb-12">
          <h2 id="sync-how" className="text-3xl sm:text-4xl font-extrabold text-primary tracking-tight leading-tight mb-4">
            {t('landing:sync.how.title')}
          </h2>
          <p className="text-base text-secondary leading-relaxed">{t('landing:sync.how.subtitle')}</p>
        </Reveal>

        <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-10 lg:gap-14 items-center">
          <m.ol className="relative space-y-6" initial="hidden" whileInView="visible" viewport={{ once: true, amount: 0.3 }}>
            {STEPS.map(({ key, icon: Icon }, index) => (
              <m.li
                key={key}
                className="relative flex gap-5"
                variants={{
                  hidden: { opacity: 0, y: 14 },
                  visible: {
                    opacity: 1,
                    y: 0,
                    transition: { delay: LANDING_STAGGER_S + (index * ANIMATION_DURATION_S) / STEPS.length, duration: LANDING_REVEAL_DURATION_S, ease: LANDING_EASE_OUT },
                  },
                }}
              >
                {/* Link to the next step: from under this icon to the top of the next one, never past the last icon */}
                {index < STEPS.length - 1 && (
                  <m.span
                    aria-hidden="true"
                    className="absolute left-6 top-12 -bottom-6 w-px bg-brand/40 origin-top"
                    variants={{
                      hidden: { scaleY: 0 },
                      visible: {
                        scaleY: 1,
                        transition: {
                          delay: LANDING_STAGGER_S + (index * ANIMATION_DURATION_S) / STEPS.length,
                          duration: ANIMATION_DURATION_S / STEPS.length,
                          ease: LANDING_EASE_OUT,
                        },
                      },
                    }}
                  />
                )}
                <div className="relative z-10 shrink-0 w-12 h-12 rounded-2xl bg-canvas border border-strong flex items-center justify-center text-brand shadow-md">
                  <Icon size={20} aria-hidden="true" />
                </div>
                <div className="pt-1">
                  <p className="text-base font-bold text-primary mb-1.5">
                    <span className="text-tertiary tabular-nums mr-2">{index + 1}.</span>
                    {t(`landing:sync.how.steps.${key}.title`)}
                  </p>
                  <p className="text-sm text-secondary leading-relaxed">{t(`landing:sync.how.steps.${key}.body`)}</p>
                </div>
              </m.li>
            ))}
          </m.ol>

          <Reveal delay={LANDING_STAGGER_S}>
            <BrowserFrame address={t('landing:story.addressBar')} className="w-full shadow-2xl">
              <div style={{ aspectRatio: `${SCREENSHOT_WIDTH} / ${SCREENSHOT_HEIGHT}` }}>
                <img
                  src={`/screenshots/${lang}/connections.webp`}
                  alt={t('landing:sync.how.screenshotAlt')}
                  width={SCREENSHOT_WIDTH}
                  height={SCREENSHOT_HEIGHT}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-full object-cover object-top"
                />
              </div>
            </BrowserFrame>
          </Reveal>
        </div>

        <Reveal className="mt-10">
          <Link
            to={`${buildPublicPagePath('/security')}#sync-secrets`}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline"
          >
            <span>{t('landing:sync.how.securityLink')}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </Reveal>
      </div>
    </section>
  );
};

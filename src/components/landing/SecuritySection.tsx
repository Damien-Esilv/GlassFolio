import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { Laptop, Network, Database, KeyRound, Lock, Unlock, Fingerprint, ShieldCheck, LifeBuoy, Landmark, Wallet, Briefcase } from 'lucide-react';
import { ANIMATION_DURATION_MS, ANIMATION_DURATION_S, LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S, LANDING_STAGGER_S } from '../../constants/animations';

const STAGES = [
  { key: 'device', icon: Laptop },
  { key: 'transit', icon: Network },
  { key: 'rest', icon: Database },
] as const;

const POINT_KEYS = ['p1', 'p2', 'p3'] as const;

const KEY_FACTS = [
  { key: 'derived', icon: KeyRound },
  { key: 'maintainer', icon: ShieldCheck },
  { key: 'factors', icon: Fingerprint },
  { key: 'recovery', icon: LifeBuoy },
] as const;

const EASE_OUT = LANDING_EASE_OUT;

/** What each automatic sync keeps, and where (TGLA-246). */
const SYNC_FACTS = [
  { key: 'banks', icon: Landmark },
  { key: 'wallets', icon: Wallet },
  { key: 'brokers', icon: Briefcase },
] as const;

/**
 * Body of the security page (its title is the page's h1). Where the data is protected, as a flow: on the
 * device, in transit, at rest. The connecting rail draws itself in the shared animation time once the
 * section scrolls into view, each stage appears as the rail reaches it, and the lock closes at the end.
 */
export const SecuritySection: React.FC = () => {
  const { t } = useTranslation();
  const [isSealed, setIsSealed] = useState(false);

  return (
    <section aria-label={t('landing:security.title')} className="relative py-16 lg:py-24 bg-card overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

        <m.div
          className="relative"
          initial="hidden"
          whileInView="visible"
          viewport={{ once: true, amount: 0.3 }}
          onViewportEnter={() => window.setTimeout(() => setIsSealed(true), ANIMATION_DURATION_MS)}
        >
          {/* Connecting rail behind the three stages (desktop) */}
          <m.span
            aria-hidden="true"
            className="hidden md:block absolute top-7 left-[16%] right-[16%] h-px bg-brand/40 origin-left"
            variants={{ hidden: { scaleX: 0 }, visible: { scaleX: 1, transition: { duration: ANIMATION_DURATION_S, ease: EASE_OUT } } }}
          />
          <ol className="relative grid md:grid-cols-3 gap-6">
            {STAGES.map(({ key, icon: Icon }, index) => (
              <m.li
                key={key}
                variants={{
                  hidden: { opacity: 0, y: 18 },
                  visible: { opacity: 1, y: 0, transition: { delay: LANDING_STAGGER_S + (index * ANIMATION_DURATION_S) / STAGES.length, duration: LANDING_REVEAL_DURATION_S, ease: EASE_OUT } },
                }}
                className="flex flex-col"
              >
                <div className="relative z-10 w-14 h-14 mx-auto md:mx-0 md:self-center rounded-2xl bg-canvas border border-strong flex items-center justify-center text-brand shadow-float mb-5">
                  {index === STAGES.length - 1 ? (
                    isSealed ? <Lock size={20} /> : <Unlock size={20} />
                  ) : (
                    <Icon size={20} />
                  )}
                </div>
                <div className="flex-1 rounded-2xl border border-subtle bg-canvas p-6">
                  <p className="text-base font-medium text-primary mb-3">{t(`landing:security.stages.${key}.title`)}</p>
                  <ul className="space-y-2.5">
                    {POINT_KEYS.map((point) => (
                      <li key={point} className="text-sm text-secondary leading-relaxed">
                        {t(`landing:security.stages.${key}.points.${point}`)}
                      </li>
                    ))}
                  </ul>
                </div>
              </m.li>
            ))}
          </ol>
        </m.div>

        {/* Key management: the same promise in local and cloud */}
        <div className="mt-14">
          <h3 className="text-xl sm:text-2xl font-medium text-primary tracking-tight mb-6">{t('landing:security.keys.title')}</h3>
          <ul className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-8">
            {KEY_FACTS.map(({ key, icon: Icon }, index) => (
              <m.li
                key={key}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.6 }}
                transition={{ delay: index * LANDING_STAGGER_S, duration: LANDING_REVEAL_DURATION_S, ease: EASE_OUT }}
                className="border-t-2 border-brand/30 pt-4"
              >
                <Icon size={20} className="text-brand mb-3" />
                <p className="text-sm font-medium text-primary mb-1.5">{t(`landing:security.keys.${key}.title`)}</p>
                <p className="text-sm text-secondary leading-relaxed">{t(`landing:security.keys.${key}.body`)}</p>
              </m.li>
            ))}
          </ul>
        </div>

        {/* Automatic sync: where each kind of secret lives (the sync page links here) */}
        <div id="sync-secrets" className="mt-14 scroll-mt-20">
          <h3 className="text-xl sm:text-2xl font-medium text-primary tracking-tight mb-2">{t('landing:security.sync.title')}</h3>
          <p className="text-sm text-secondary mb-6">{t('landing:security.sync.subtitle')}</p>
          <ul className="grid md:grid-cols-3 gap-6">
            {SYNC_FACTS.map(({ key, icon: Icon }, index) => (
              <m.li
                key={key}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ delay: index * LANDING_STAGGER_S, duration: LANDING_REVEAL_DURATION_S, ease: EASE_OUT }}
                className="rounded-2xl border border-subtle bg-canvas p-6"
              >
                <Icon size={20} className="text-brand mb-3" aria-hidden="true" />
                <p className="text-sm font-medium text-primary mb-1.5">{t(`landing:security.sync.items.${key}.title`)}</p>
                <p className="text-sm text-secondary leading-relaxed">{t(`landing:security.sync.items.${key}.body`)}</p>
              </m.li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
};

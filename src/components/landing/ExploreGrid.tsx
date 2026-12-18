import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { ArrowRight, Check, FileUp, Landmark, Layers, LayoutDashboard, LineChart, Trophy, Wallet, Waypoints } from 'lucide-react';
import { BrandChip } from './BrandChip';
import { TiltCard } from './motion/TiltCard';
import { Reveal } from './motion/Reveal';
import { BrowserFrame, SCREENSHOT_HEIGHT, SCREENSHOT_WIDTH } from './BrowserFrame';
import { SHOWCASE_NAV_PAGES, type ShowcaseNavKey } from '../../config/publicNav';
import { SHOWCASE_BANKS } from '../../config/showcaseBanks';
import { buildPublicPagePath } from '../../config/project';
import { AI_TOOL_COUNT } from '../../constants/productFacts';
import { LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S, LANDING_STAGGER_S } from '../../constants/animations';

/** Subjects shown as cards on the home page: every page of the main menu except the FAQ, which has its own block. */
const CARD_KEYS: readonly ShowcaseNavKey[] = ['features', 'sync', 'security', 'ai', 'localCloud'];
const POINT_KEYS = ['p1', 'p2', 'p3'] as const;
/** Banks named on the sync card before the "+N" */
const BANKS_ON_CARD = 5;
/** The features card lists the screens of the guided tour (same order and icons as ProductStory's steps). */
const FEATURE_ITEMS = [
  { key: 'dashboard', icon: LayoutDashboard },
  { key: 'positions', icon: Layers },
  { key: 'performance', icon: LineChart },
  { key: 'cashflow', icon: Wallet },
  { key: 'flows', icon: Waypoints },
  { key: 'tax', icon: Landmark },
  { key: 'import', icon: FileUp },
  { key: 'progress', icon: Trophy },
] as const;

const FeaturesVisual: React.FC = () => {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language?.startsWith('fr') ? 'fr' : 'en';
  return (
    <BrowserFrame address={t('landing:story.addressBar')} className="w-full shadow-lg">
      <div style={{ aspectRatio: `${SCREENSHOT_WIDTH} / ${SCREENSHOT_HEIGHT}` }}>
        <img
          src={`/screenshots/${lang}/dashboard.webp`}
          alt=""
          width={SCREENSHOT_WIDTH}
          height={SCREENSHOT_HEIGHT}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover object-top"
        />
      </div>
    </BrowserFrame>
  );
};

const SyncVisual: React.FC = () => (
  <ul className="flex flex-wrap gap-2" aria-hidden="true">
    {SHOWCASE_BANKS.slice(0, BANKS_ON_CARD).map((bank) => (
      <li key={bank.module}>
        <BrandChip name={bank.name} icon={bank.icon} size="sm" />
      </li>
    ))}
    <li className="inline-flex items-center px-2.5 py-1 rounded-full border border-subtle bg-subtle text-secondary text-[11px] font-semibold">
      +{SHOWCASE_BANKS.length - BANKS_ON_CARD}
    </li>
  </ul>
);

/** The screens of the app, as a two-column list of its big titles. */
const FeatureList: React.FC = () => {
  const { t } = useTranslation();
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 mb-6">
      {FEATURE_ITEMS.map(({ key, icon: Icon }) => (
        <li key={key} className="flex items-center gap-2.5 text-sm font-semibold text-primary">
          <span className="w-7 h-7 rounded-lg bg-brand/10 text-brand flex items-center justify-center shrink-0" aria-hidden="true">
            <Icon size={15} />
          </span>
          {t(`landing:explore.cards.features.items.${key}`)}
        </li>
      ))}
    </ul>
  );
};

/**
 * Home page (TGLA-262): one card per subject, each leading to its page. The whole card is the link (its
 * call to action stretches over it), so there is a single focus stop per card.
 */
export const ExploreGrid: React.FC = () => {
  const { t } = useTranslation();
  const pages = CARD_KEYS.map((key) => SHOWCASE_NAV_PAGES.find((page) => page.key === key)).filter((page) => page !== undefined);

  return (
    <section aria-labelledby="explore-title" className="py-16 lg:py-24 border-t border-subtle bg-canvas">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal className="max-w-2xl mb-12">
          <h2 id="explore-title" className="text-3xl sm:text-4xl font-extrabold text-primary tracking-tight leading-tight mb-4">
            {t('landing:explore.title')}
          </h2>
          <p className="text-base text-secondary leading-relaxed">{t('landing:explore.subtitle')}</p>
        </Reveal>

        <ul className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 items-stretch">
          {pages.map((page, index) => {
            const Icon = page.icon;
            const wide = page.key === 'features';
            return (
              <m.li
                key={page.key}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ delay: (index % 3) * LANDING_STAGGER_S, duration: LANDING_REVEAL_DURATION_S, ease: LANDING_EASE_OUT }}
                className={`h-full flex ${wide ? 'md:col-span-2' : ''}`}
              >
                <TiltCard
                  maxTilt={3}
                  className="relative h-full w-full rounded-2xl border border-subtle bg-card p-6 sm:p-8 hover:border-brand/40 transition-colors flex flex-col gap-6"
                >
                  <div className={wide ? 'grid lg:grid-cols-2 gap-6 lg:gap-8 items-center' : 'flex flex-col gap-6 flex-1'}>
                    <div className="flex flex-col flex-1">
                      <div className="w-11 h-11 rounded-xl bg-brand/10 text-brand flex items-center justify-center mb-5">
                        <Icon size={21} aria-hidden="true" />
                      </div>
                      <h3 className="text-lg sm:text-xl font-bold text-primary mb-2">{t(`landing:explore.cards.${page.key}.title`)}</h3>
                      <p className="text-sm text-secondary leading-relaxed mb-4">{t(`landing:explore.cards.${page.key}.body`)}</p>
                      {wide ? (
                        <FeatureList />
                      ) : (
                        <ul className="space-y-2 mb-6">
                          {POINT_KEYS.map((point) => (
                            <li key={point} className="flex items-start gap-2 text-sm text-primary">
                              <Check size={16} className="text-positive mt-0.5 shrink-0" aria-hidden="true" />
                              <span>{t(`landing:explore.cards.${page.key}.points.${point}`, { count: AI_TOOL_COUNT })}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {page.key === 'sync' && (
                        <div className="mb-6">
                          <SyncVisual />
                        </div>
                      )}
                      <Link
                        to={buildPublicPagePath(page.path)}
                        className="mt-auto inline-flex items-center gap-1.5 text-sm font-bold text-brand after:absolute after:inset-0 after:rounded-2xl focus:outline-hidden focus-visible:after:ring-2 focus-visible:after:ring-primary"
                      >
                        <span>{t(`landing:explore.cards.${page.key}.cta`)}</span>
                        <ArrowRight size={15} aria-hidden="true" />
                      </Link>
                    </div>
                    {wide && <FeaturesVisual />}
                  </div>
                </TiltCard>
              </m.li>
            );
          })}
        </ul>
      </div>
    </section>
  );
};

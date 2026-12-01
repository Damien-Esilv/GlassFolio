import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { LandingHeader } from './LandingHeader';
import { LandingFooter } from './LandingFooter';
import { FaqAccordion, type FaqKey } from './FaqAccordion';
import { LandingMotionProvider } from './motion/LandingMotionProvider';
import { buildPublicPagePath } from '../../config/project';
import { LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S } from '../../constants/animations';

/**
 * - `narrow` (56rem) and `wide` (72rem): the page content sits in one column (about, roadmap, download…).
 * - `sections`: a page of the main menu (TGLA-261) made of full-width sections that set their own width.
 */
export type PublicPageLayout = 'narrow' | 'wide' | 'sections';

const COLUMN: Record<PublicPageLayout, string> = {
  narrow: 'max-w-4xl',
  wide: 'max-w-6xl',
  sections: 'max-w-7xl',
};

interface PublicPageShellProps {
  title: string;
  intro: string;
  /** Optional actions under the intro (buttons, links). */
  actions?: React.ReactNode;
  layout?: PublicPageLayout;
  /** The FAQ questions about the page's subject, after its content, with a link to the full FAQ. */
  faqKeys?: readonly FaqKey[];
  children: React.ReactNode;
}

/** Common frame of the public pages: header, animated title, content, the page's questions, footer. */
export const PublicPageShell: React.FC<PublicPageShellProps> = ({ title, intro, actions, layout = 'narrow', faqKeys, children }) => {
  const { t } = useTranslation();
  const column = COLUMN[layout];
  // A page of the main menu is reached from the menu: no way back to the home page above its title
  const isMenuPage = layout === 'sections';

  return (
    <LandingMotionProvider>
      <div className="min-h-screen bg-canvas text-primary font-display flex flex-col">
        <LandingHeader />
        <main className="flex-1">
          <div className="relative overflow-hidden border-b border-subtle">
            <div className="landing-grid" aria-hidden="true" />
            <m.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: LANDING_REVEAL_DURATION_S, ease: LANDING_EASE_OUT }}
              className={`relative ${column} mx-auto px-4 sm:px-6 lg:px-8 pt-14 pb-12 lg:pt-20`}
            >
              {!isMenuPage && (
                <Link to={buildPublicPagePath('') || '/'} className="inline-block text-sm font-semibold text-brand hover:underline mb-4">
                  {t('selfhost:backToHome')}
                </Link>
              )}
              <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-primary mb-5 text-balance max-w-4xl">{title}</h1>
              <p className="text-lg text-secondary leading-relaxed max-w-2xl">{intro}</p>
              {actions && <div className="mt-8 flex flex-col sm:flex-row gap-3">{actions}</div>}
            </m.div>
          </div>
          {isMenuPage ? children : <div className={`${column} mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16`}>{children}</div>}
          {faqKeys && faqKeys.length > 0 && <FaqAccordion keys={faqKeys} title={t('landing:faq.pageTitle')} showAllLink />}
        </main>
        <LandingFooter />
      </div>
    </LandingMotionProvider>
  );
};

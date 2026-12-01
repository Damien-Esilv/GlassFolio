import React from 'react';
import { LandingHeader } from '../components/landing/LandingHeader';
import { LandingHero } from '../components/landing/LandingHero';
import { LandingStats } from '../components/landing/LandingStats';
import { ExploreGrid } from '../components/landing/ExploreGrid';
import { FaqAccordion } from '../components/landing/FaqAccordion';
import { LandingFooter } from '../components/landing/LandingFooter';
import { LandingMotionProvider } from '../components/landing/motion/LandingMotionProvider';

/** The three questions a first visit asks: can I try it, which edition, where is my data. */
const HOME_FAQ_KEYS = ['q6', 'q5', 'q1'] as const;

/**
 * Home page: the key information, then one card per subject of the main menu. Each subject has its own page
 * (features, sync, security, AI, local or cloud, FAQ) since TGLA-261.
 */
const Landing: React.FC = () => {
  return (
    <LandingMotionProvider>
    <div className="min-h-screen bg-canvas text-primary font-display flex flex-col">
      <LandingHeader />
      <main className="flex-1">
        <LandingHero />
        <LandingStats />
        <ExploreGrid />
        <FaqAccordion keys={HOME_FAQ_KEYS} showAllLink />
      </main>
      <LandingFooter />
    </div>
    </LandingMotionProvider>
  );
};

export default Landing;

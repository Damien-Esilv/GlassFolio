import React from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPageShell } from '../components/landing/PublicPageShell';
import { ProductStory } from '../components/landing/ProductStory';
import { FeatureBentoGrid } from '../components/landing/FeatureBentoGrid';

/** Features (TGLA-262): the app screen by screen, then everything else it does. */
const Features: React.FC = () => {
  const { t } = useTranslation();

  return (
    <PublicPageShell layout="sections" title={t('landing:story.title')} intro={t('landing:story.subtitle')} faqKeys={['q2', 'q3']}>
      <ProductStory />
      <FeatureBentoGrid />
    </PublicPageShell>
  );
};

export default Features;

import React from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPageShell } from '../components/landing/PublicPageShell';
import { SelfHostSection } from '../components/landing/SelfHostSection';

/** Local or cloud (TGLA-262): the three ways to use GlassFolio, compared, and what they share. */
const LocalCloud: React.FC = () => {
  const { t } = useTranslation();

  return (
    <PublicPageShell
      layout="sections"
      title={t('landing:localCloud.title')}
      intro={t('landing:localCloud.subtitle')}
      faqKeys={['q5', 'q8', 'q9', 'q10', 'q7']}
    >
      <SelfHostSection />
    </PublicPageShell>
  );
};

export default LocalCloud;

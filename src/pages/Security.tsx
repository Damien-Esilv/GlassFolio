import React from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPageShell } from '../components/landing/PublicPageShell';
import { SecuritySection } from '../components/landing/SecuritySection';

/** Security (TGLA-262): where the data is protected, the keys, and what each sync keeps. */
const Security: React.FC = () => {
  const { t } = useTranslation();

  return (
    <PublicPageShell layout="sections" title={t('landing:security.title')} intro={t('landing:security.subtitle')} faqKeys={['q1']}>
      <SecuritySection />
    </PublicPageShell>
  );
};

export default Security;

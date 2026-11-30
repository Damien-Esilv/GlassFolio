import React from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPageShell } from '../components/landing/PublicPageShell';
import { SyncSection } from '../components/landing/SyncSection';
import { SyncHowItWorks } from '../components/landing/SyncHowItWorks';

/** Automatic sync (TGLA-263): French banks, brokers and wallets with what each one reaches, then how a sync works. */
const Sync: React.FC = () => {
  const { t } = useTranslation();

  return (
    <PublicPageShell layout="sections" title={t('landing:sync.title')} intro={t('landing:sync.subtitle')} faqKeys={['q11', 'q12', 'q3']}>
      <SyncSection />
      <SyncHowItWorks />
    </PublicPageShell>
  );
};

export default Sync;

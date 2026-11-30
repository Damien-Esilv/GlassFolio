import React from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPageShell } from '../components/landing/PublicPageShell';
import { FaqAccordion } from '../components/landing/FaqAccordion';

/** Every question of the public site on one page (TGLA-262); each page of the main menu also ends with its own. */
const Faq: React.FC = () => {
  const { t } = useTranslation();

  return (
    <PublicPageShell layout="sections" title={t('landing:faq.title')} intro={t('landing:faq.intro')}>
      <FaqAccordion title={null} />
    </PublicPageShell>
  );
};

export default Faq;

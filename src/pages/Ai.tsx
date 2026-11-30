import React from 'react';
import { useTranslation } from 'react-i18next';
import { PublicPageShell } from '../components/landing/PublicPageShell';
import { AiChoiceSection } from '../components/landing/AiChoiceSection';
import { AiExamples } from '../components/landing/AiExamples';

/** AI (TGLA-262): the three ways to run the assistant, its guardrails, the MCP clients and example questions. */
const Ai: React.FC = () => {
  const { t } = useTranslation();

  return (
    <PublicPageShell layout="sections" title={t('landing:aiChoice.title')} intro={t('landing:aiChoice.subtitle')} faqKeys={['q4']}>
      <AiChoiceSection />
      <AiExamples />
    </PublicPageShell>
  );
};

export default Ai;

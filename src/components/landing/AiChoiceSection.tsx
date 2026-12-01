import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { m } from 'motion/react';
import { Cpu, Cloud, PlugZap, ShieldCheck, EyeOff, CheckCircle2, Wrench, ArrowRight } from 'lucide-react';
import { BrowserFrame, SCREENSHOT_HEIGHT, SCREENSHOT_WIDTH } from './BrowserFrame';
import { TiltCard } from './motion/TiltCard';
import { Reveal } from './motion/Reveal';
import { AI_TOOL_COUNT } from '../../constants/productFacts';
import { LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S, LANDING_STAGGER_S } from '../../constants/animations';
import { MCP_CLIENTS } from '../../config/mcpClients';
import { BrandChip } from './BrandChip';
import { AI_CLIENT_ICONS, AI_PROVIDERS, type BrandIcon } from '../../config/syncBrands';
import { buildPublicPagePath } from '../../config/project';

const DEFAULT_CLIENT_ICON: BrandIcon = { glyph: PlugZap };

const RUNTIMES = [
  { key: 'local', icon: Cpu },
  { key: 'api', icon: Cloud },
  { key: 'mcp', icon: PlugZap },
] as const;

const GUARDRAILS = [
  { key: 'redaction', icon: EyeOff },
  { key: 'approval', icon: CheckCircle2 },
  { key: 'tools', icon: Wrench },
] as const;

const EASE_OUT = LANDING_EASE_OUT;

/**
 * Body of the AI page (its title is the page's h1): the assistant at work, three equal ways to run it, the
 * guardrails that apply to all of them, the providers the built-in assistant connects to (your API key, or Ollama
 * locally) and the AI clients the MCP bridge works with (src/config/mcpClients.json).
 */
export const AiChoiceSection: React.FC = () => {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language?.startsWith('fr') ? 'fr' : 'en';

  return (
    <section aria-label={t('landing:aiChoice.title')} className="relative py-16 lg:py-24 bg-canvas overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <m.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: LANDING_REVEAL_DURATION_S, ease: EASE_OUT }}
          className="w-full max-w-5xl mx-auto mb-14"
        >
          <BrowserFrame address={t('landing:story.addressBar')} className="w-full shadow-2xl">
            <div style={{ aspectRatio: `${SCREENSHOT_WIDTH} / ${SCREENSHOT_HEIGHT}` }}>
              <img
                src={`/screenshots/${lang}/ai-assistant.webp`}
                alt={t('landing:aiChoice.screenshotAlt')}
                width={SCREENSHOT_WIDTH}
                height={SCREENSHOT_HEIGHT}
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover object-top"
              />
            </div>
          </BrowserFrame>
        </m.div>

        <ul className="grid md:grid-cols-3 gap-6 mb-10 items-stretch">
          {RUNTIMES.map(({ key, icon: Icon }, index) => (
            <m.li
              key={key}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ delay: index * LANDING_STAGGER_S, duration: LANDING_REVEAL_DURATION_S, ease: EASE_OUT }}
              className="h-full flex"
            >
              <TiltCard maxTilt={4} className="h-full w-full rounded-2xl border border-subtle bg-card p-6 hover:border-brand/40 transition-colors flex flex-col justify-between">
                <div>
                  <div className="w-11 h-11 rounded-xl bg-brand/10 text-brand flex items-center justify-center mb-4">
                    <Icon size={21} />
                  </div>
                  <p className="text-base font-bold text-primary mb-2">{t(`landing:aiChoice.runtimes.${key}.title`)}</p>
                  <p className="text-sm text-secondary leading-relaxed mb-4">{t(`landing:aiChoice.runtimes.${key}.body`)}</p>
                </div>
                <div className="pt-3 border-t border-subtle/60 mt-auto">
                  <p className="text-xs font-semibold text-tertiary">{t(`landing:aiChoice.runtimes.${key}.examples`)}</p>
                </div>
              </TiltCard>
            </m.li>
          ))}
        </ul>

        <div className="rounded-2xl border border-subtle bg-card p-5 sm:p-6 flex flex-col md:flex-row md:items-center gap-5 md:gap-8">
          <p className="inline-flex items-center gap-2 text-sm font-bold text-primary shrink-0">
            <ShieldCheck size={18} className="text-positive" />
            {t('landing:aiChoice.guardrailsTitle')}
          </p>
          <ul className="grid sm:grid-cols-3 gap-4 flex-1">
            {GUARDRAILS.map(({ key, icon: Icon }) => (
              <li key={key} className="flex items-start gap-2 text-sm text-secondary">
                <Icon size={16} className="text-brand mt-0.5 shrink-0" />
                <span>{t(`landing:aiChoice.guardrails.${key}`, { count: AI_TOOL_COUNT })}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* The providers of the built-in assistant (AIProviderType): your own API key, or Ollama on your computer */}
        <Reveal className="mt-14">
          <h2 className="text-xl sm:text-2xl font-bold text-primary tracking-tight mb-2">{t('landing:aiChoice.providers.title')}</h2>
          <p className="text-sm text-secondary leading-relaxed max-w-3xl mb-6">{t('landing:aiChoice.providers.body')}</p>
          <ul aria-label={t('landing:aiChoice.providers.listLabel')} className="flex flex-wrap gap-3">
            {AI_PROVIDERS.map((provider) => (
              <li key={provider.id}>
                <BrandChip name={provider.local ? t('landing:aiChoice.providers.ollama') : provider.name} icon={provider.icon} />
              </li>
            ))}
          </ul>
        </Reveal>

        {/* The AI clients the MCP bridge is documented for, from the same list as the settings and /docs */}
        <Reveal className="mt-14">
          <h2 className="text-xl sm:text-2xl font-bold text-primary tracking-tight mb-2">{t('landing:aiChoice.clients.title')}</h2>
          <p className="text-sm text-secondary leading-relaxed max-w-3xl mb-6">{t('landing:aiChoice.clients.body')}</p>
          <ul className="flex flex-wrap gap-3 mb-6">
            {MCP_CLIENTS.map((client) => (
              <li key={client.id}>
                <BrandChip name={client.name} icon={AI_CLIENT_ICONS[client.id] ?? DEFAULT_CLIENT_ICON} />
              </li>
            ))}
          </ul>
          <Link to={buildPublicPagePath('/docs')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline">
            <span>{t('landing:aiChoice.clients.docsLink')}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </Reveal>

        {/* Legal & Trademark Disclaimer */}
        <p className="text-[11px] text-tertiary text-center mt-6 leading-relaxed max-w-4xl mx-auto">
          {t('landing:aiChoice.trademarkNotice')}
        </p>
      </div>
    </section>
  );
};

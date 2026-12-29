import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, m } from 'motion/react';
import { Bot, Check, Lock, MessageSquare, Wrench, X } from 'lucide-react';
import { Reveal } from './motion/Reveal';
import { LANDING_EASE_OUT, LANDING_REVEAL_DURATION_S, LANDING_STAGGER_S } from '../../constants/animations';

/**
 * Example questions and the tools of the catalog (mcp-server/tools.json) the assistant calls to answer them.
 * `writes`: the tool changes data, so the answer ends with the approval the user is asked for.
 */
const EXAMPLES = [
  { key: 'allocation', tools: ['get_asset_allocation'], writes: false },
  { key: 'cashflow', tools: ['get_cashflow_summary', 'list_recurring_expenses'], writes: false },
  { key: 'tax', tools: ['simulate_tax_impact'], writes: false },
  { key: 'budget', tools: ['list_cashflow_categories', 'set_budget'], writes: true },
  { key: 'alert', tools: ['create_alert_rule'], writes: true },
] as const;

/** One step of the conversation, appearing after the previous one in the shared rhythm. */
const step = (rank: number) => ({
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: rank * 2 * LANDING_STAGGER_S, duration: LANDING_REVEAL_DURATION_S, ease: LANDING_EASE_OUT },
});

/** AI page (TGLA-262): what asking the assistant looks like, on illustrative examples from the demo account. */
export const AiExamples: React.FC = () => {
  const { t } = useTranslation();
  const [active, setActive] = useState(0);
  const example = EXAMPLES[active];
  const text = (key: string): string => t(`landing:aiChoice.examples.items.${example.key}.${key}`);

  return (
    <section aria-labelledby="ai-examples" className="py-16 lg:py-24 border-t border-subtle bg-card">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal className="max-w-2xl mb-10">
          <h2 id="ai-examples" className="text-3xl sm:text-4xl font-extrabold text-primary tracking-tight leading-tight mb-4">
            {t('landing:aiChoice.examples.title')}
          </h2>
          <p className="text-base text-secondary leading-relaxed">{t('landing:aiChoice.examples.subtitle')}</p>
        </Reveal>

        <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6 lg:gap-10 items-start">
          <div role="tablist" aria-label={t('landing:aiChoice.examples.tabsLabel')} aria-orientation="vertical" className="flex flex-col gap-2">
            {EXAMPLES.map((item, index) => {
              const selected = index === active;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  id={`ai-example-tab-${item.key}`}
                  aria-selected={selected}
                  aria-controls="ai-example-panel"
                  onClick={() => setActive(index)}
                  className={`text-left flex items-start gap-3 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${
                    selected ? 'border-brand/40 bg-brand/10 text-primary' : 'border-subtle bg-canvas text-secondary hover:text-primary hover:border-brand/30'
                  }`}
                >
                  <MessageSquare size={16} className={`mt-0.5 shrink-0 ${selected ? 'text-brand' : 'text-tertiary'}`} aria-hidden="true" />
                  <span>{t(`landing:aiChoice.examples.items.${item.key}.question`)}</span>
                </button>
              );
            })}
          </div>

          <div
            id="ai-example-panel"
            role="tabpanel"
            aria-labelledby={`ai-example-tab-${example.key}`}
            className="rounded-2xl border border-subtle bg-canvas p-5 sm:p-6 min-h-88"
          >
            <AnimatePresence mode="wait" initial={false}>
              <m.div key={example.key} className="space-y-4" exit={{ opacity: 0 }} transition={{ duration: LANDING_STAGGER_S * 2 }}>
                <m.div {...step(0)} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary text-on-primary px-4 py-2.5 text-sm leading-relaxed">
                    {text('question')}
                  </p>
                </m.div>

                <m.div {...step(1)} className="flex flex-wrap items-center gap-2 text-xs text-tertiary">
                  <Wrench size={14} aria-hidden="true" />
                  <span className="font-semibold">{t('landing:aiChoice.examples.toolsUsed')}</span>
                  {example.tools.map((tool) => (
                    <code key={tool} className="px-2 py-0.5 rounded-md border border-subtle bg-subtle text-secondary font-mono">
                      {tool}
                    </code>
                  ))}
                </m.div>

                <m.div {...step(2)} className="flex gap-3">
                  <span className="w-8 h-8 rounded-full bg-subtle border border-subtle text-secondary flex items-center justify-center shrink-0" aria-hidden="true">
                    <Bot size={16} />
                  </span>
                  <p className="max-w-[85%] rounded-2xl rounded-tl-md bg-subtle text-primary px-4 py-2.5 text-sm leading-relaxed">{text('answer')}</p>
                </m.div>

                {example.writes && (
                  <m.div {...step(3)} className="ml-11 rounded-xl border border-warning/30 bg-warning-subtle p-4">
                    <p className="flex items-center gap-2 text-xs font-bold text-warning mb-1.5">
                      <Lock size={14} aria-hidden="true" />
                      {t('landing:aiChoice.examples.confirmTitle')}
                    </p>
                    <p className="text-sm text-primary mb-3">{text('confirm')}</p>
                    {/* Shown, not wired: the real buttons live in the app */}
                    <div className="flex gap-2" aria-hidden="true">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-on-primary text-xs font-bold">
                        <Check size={14} />
                        {t('landing:aiChoice.examples.approve')}
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-subtle bg-card text-secondary text-xs font-bold">
                        <X size={14} />
                        {t('landing:aiChoice.examples.decline')}
                      </span>
                    </div>
                  </m.div>
                )}
              </m.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
};

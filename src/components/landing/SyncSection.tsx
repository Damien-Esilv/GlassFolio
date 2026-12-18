import React, { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Bitcoin, Briefcase, ExternalLink, Info, Landmark, Laptop, ShieldCheck, X } from 'lucide-react';
import { Reveal } from './motion/Reveal';
import { BrandMarquee, type MarqueeBrand } from './BrandMarquee';
import { LANDING_STAGGER_S } from '../../constants/animations';
import { buildPublicPagePath, SNAPTRADE_SITE_URL, WOOB_SITE_URL } from '../../config/project';
import { SHOWCASE_BANK_ROWS, showcaseBanksOfRow } from '../../config/showcaseBanks';
import { SNAPTRADE_BROKERS, WALLET_NETWORKS, type SyncBrand } from '../../config/syncBrands';

type SourceKey = 'banks' | 'brokers' | 'wallets';

const SOURCE_ICONS: Record<SourceKey, React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>> = {
  banks: Landmark,
  brokers: Briefcase,
  wallets: Bitcoin,
};

const asMarquee = (brands: readonly SyncBrand[]): MarqueeBrand[] => brands.map(({ id, name, icon }) => ({ key: id, name, icon }));

/** "i" next to the French banks: every bank of the strip in plain text, and the official Woob site. */
const WoobBanksInfo: React.FC = () => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: PointerEvent): void => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t('landing:sync.banks.infoLabel')}
        className="w-8 h-8 rounded-full border border-subtle bg-subtle text-secondary hover:text-primary hover:border-brand/40 flex items-center justify-center transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Info size={16} aria-hidden="true" />
      </button>
      {/* Hidden, not unmounted: the list stays in the prerendered page */}
      <div
        id={panelId}
        role="dialog"
        aria-label={t('landing:sync.banks.infoTitle')}
        hidden={!open}
        className="absolute left-0 top-10 z-30 w-[min(34rem,calc(100vw-2rem))] max-h-[min(36rem,75vh)] overflow-y-auto rounded-2xl border border-subtle bg-card p-5 shadow-2xl text-left"
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <p className="text-sm font-bold text-primary">{t('landing:sync.banks.infoTitle')}</p>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t('landing:sync.banks.infoClose')}
            className="text-secondary hover:text-primary focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="grid sm:grid-cols-2 gap-5 mb-4">
          {SHOWCASE_BANK_ROWS.map((row) => (
            <div key={row}>
              <p className="text-[11px] font-bold uppercase tracking-wide text-tertiary mb-2">{t(`landing:sync.banks.rows.${row}`)}</p>
              <ul className="text-sm text-primary space-y-1">
                {showcaseBanksOfRow(row).map((bank) => (
                  <li key={bank.module}>{bank.name}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="text-xs text-secondary leading-relaxed mb-3">{t('landing:sync.banks.infoBody')}</p>
        <a href={WOOB_SITE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline">
          {t('landing:sync.modes.banks.siteLink')}
          <ExternalLink size={13} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
};

interface SourceBlockProps {
  source: SourceKey;
  /** Section background; the strips fade into it */
  tone: 'canvas' | 'card';
  /** Title next to the icon: the mode title, or for the banks "The French banks of Woob" */
  title: string;
  titleExtra?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const SourceBlock: React.FC<SourceBlockProps> = ({ source, tone, title, titleExtra, children, footer }) => {
  const { t } = useTranslation();
  const Icon = SOURCE_ICONS[source];
  const localOnly = source === 'banks';
  return (
    <section aria-label={title} className={`relative py-14 lg:py-20 border-t border-subtle ${tone === 'card' ? 'bg-card' : 'bg-canvas'} ${source === 'banks' ? 'z-10' : ''}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mb-8">
        <Reveal className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <div className="w-11 h-11 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
              <Icon size={21} aria-hidden={true} />
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-primary tracking-tight">{title}</h2>
            {titleExtra}
            <span
              className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                localOnly ? 'bg-warning-subtle text-warning border-warning/30' : 'bg-subtle text-secondary border-subtle'
              }`}
            >
              {t(`landing:sync.modes.${source}.where`)}
            </span>
          </div>
          <p className="text-[15px] text-secondary leading-relaxed">{t(`landing:sync.modes.${source}.description`)}</p>
        </Reveal>
      </div>
      {/* The strips run from one edge of the screen to the other */}
      <div className="space-y-3">{children}</div>
      {footer && <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8">{footer}</div>}
    </section>
  );
};

/**
 * Sync page (TGLA-263): the three ways to sync, each with the brands it reaches on a strip that runs across the
 * screen. French banks first (read through Woob, on the user's computer only), then brokers through SnapTrade,
 * then the networks of the watch-only wallets.
 */
export const SyncSection: React.FC = () => {
  const { t } = useTranslation();

  return (
    <>
      <SourceBlock
        source="banks"
        tone="canvas"
        title={t('landing:sync.banks.title')}
        titleExtra={<WoobBanksInfo />}
        footer={
          <div className="space-y-4">
            <p className="flex items-start gap-2 text-sm text-primary bg-warning-subtle rounded-xl p-4 max-w-3xl">
              <Laptop size={16} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {t('landing:sync.localOnly')}{' '}
                <Link to={buildPublicPagePath('/download')} className="font-semibold text-brand hover:underline inline-flex items-center gap-1">
                  {t('landing:sync.localOnlyLink')}
                  <ArrowRight size={12} aria-hidden="true" />
                </Link>
              </span>
            </p>
            <p className="text-[11px] text-tertiary leading-relaxed max-w-4xl">{t('landing:sync.banks.notice')}</p>
          </div>
        }
      >
        {SHOWCASE_BANK_ROWS.map((row, index) => (
          <BrandMarquee
            key={row}
            label={t(`landing:sync.banks.rows.${row}`)}
            brands={showcaseBanksOfRow(row).map(({ module, name, icon }) => ({ key: module, name, icon }))}
            direction={index % 2 === 0 ? 1 : -1}
            fade="canvas"
          />
        ))}
      </SourceBlock>

      <SourceBlock
        source="brokers"
        tone="card"
        title={t('landing:sync.modes.brokers.title')}
        footer={
          <div className="space-y-1">
            <p className="text-sm text-secondary">{t('landing:sync.modes.brokers.more')}</p>
            <a href={SNAPTRADE_SITE_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand hover:underline">
              {t('landing:sync.modes.brokers.siteLink')}
              <ExternalLink size={12} aria-hidden="true" />
            </a>
            <p className="text-[11px] text-tertiary">{t('landing:sync.modes.brokers.siteNote')}</p>
          </div>
        }
      >
        <BrandMarquee label={t('landing:sync.modes.brokers.listLabel')} brands={asMarquee(SNAPTRADE_BROKERS)} fade="card" />
      </SourceBlock>

      <SourceBlock source="wallets" tone="canvas" title={t('landing:sync.modes.wallets.title')}>
        <BrandMarquee label={t('landing:sync.modes.wallets.listLabel')} brands={asMarquee(WALLET_NETWORKS)} direction={-1} fade="canvas" />
      </SourceBlock>

      <div className="border-t border-subtle bg-canvas">
        <Reveal delay={LANDING_STAGGER_S} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <p className="flex items-start gap-2 text-sm text-secondary max-w-3xl">
            <ShieldCheck size={18} className="text-positive shrink-0 mt-0.5" aria-hidden="true" />
            {t('landing:sync.promise')}
          </p>
        </Reveal>
      </div>
    </>
  );
};

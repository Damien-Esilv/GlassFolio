import React from 'react';
import { useTranslation } from 'react-i18next';
import { AssetClassLabel } from '../icons/assets/AssetClassLabel';
import { getAssetClassConfig } from '../../constants/assetClasses';
import { formatCurrencySegments } from '../../utils/currency';

/** An example portfolio, shown as the product shows it. Fixed figures: nothing here is a real account. */
const EXAMPLE_TOTAL = 248310.42;
const EXAMPLE_CHANGE = 0.062;
const EXAMPLE_ALLOCATION: ReadonlyArray<{ type: string; share: number }> = [
  { type: 'Equities', share: 0.38 },
  { type: 'ETFs', share: 0.24 },
  { type: 'Bonds', share: 0.22 },
  { type: 'Cash', share: 0.1 },
  { type: 'Crypto', share: 0.06 },
];

/**
 * The hero's product preview (TGLA-346): the dashboard's net worth card and allocation, drawn with the
 * app's own pieces (statement amounts, asset marks, class colours) and an example portfolio, so the
 * public page shows the real product rather than an illustration of it.
 */
export const HeroPreview: React.FC = () => {
  const { t, i18n } = useTranslation();
  const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-US';
  const percent = (value: number, signed = false): string =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1, signDisplay: signed ? 'exceptZero' : 'auto' }).format(value);

  return (
    <figure aria-label={t('landing:hero.preview.ariaLabel')} className="w-full rounded-[20px] border border-subtle bg-card shadow-float p-6 sm:p-8 text-left">
      <figcaption className="flex items-center justify-between gap-3 mb-6">
        <span className="text-sm text-secondary">{t('landing:hero.preview.title')}</span>
        <span className="font-mono text-xs text-tertiary">{t('landing:hero.preview.label')}</span>
      </figcaption>

      <p className="text-4xl sm:text-[2.75rem] leading-none font-medium text-primary tabular-nums">
        {formatCurrencySegments(EXAMPLE_TOTAL, 'EUR', locale).map((segment, index) => (
          <span key={index} className={segment.minor ? 'opacity-60' : undefined}>{segment.text}</span>
        ))}
      </p>
      <p className="mt-3 font-mono text-xs text-positive">
        {t('landing:hero.preview.change', { value: percent(EXAMPLE_CHANGE, true) })}
      </p>

      <div className="mt-8 pt-6 border-t border-subtle">
        <p className="text-sm text-secondary mb-4">{t('landing:hero.preview.allocation')}</p>
        <ul className="space-y-3">
          {EXAMPLE_ALLOCATION.map(({ type, share }) => {
            const config = getAssetClassConfig(type);
            return (
              <li key={type} className="space-y-1.5">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <AssetClassLabel type={type} label={t(`portfolio:categories.${config.i18nKey}`)} className="text-secondary" />
                  <span className="font-mono text-xs text-primary tabular-nums">{percent(share)}</span>
                </div>
                <div className="h-1 rounded-full bg-subtle overflow-hidden" aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${share * 100}%`, backgroundColor: config.hex }} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </figure>
  );
};

export default HeroPreview;

/**
 * WatchCharts price of a watch, read with the user's own key from the vault (TGLA-287). Each lookup spends the
 * user's credits, so it only runs on demand; "Use" records the market price as a dated estimate.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, RefreshCw } from 'lucide-react';
import Button from '../Button';
import type { CollectibleDetails, Instrument, WatchPrice } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency } from '../../utils/currency';
import { formatDate } from '../../utils/date';
import { WatchPriceFailure, watchPriceService } from '../../services/portfolio/watchPrice';
import { valuationService } from '../../services/portfolio/valuationHistory';

interface WatchPricePanelProps {
    instrument: Instrument;
    /** The watch as the form holds it now (brand, reference in the model field) */
    details: CollectibleDetails;
    /** Called once the price is recorded as a value */
    onRecorded: () => void;
}

export const WatchPricePanel: React.FC<WatchPricePanelProps> = ({ instrument, details, onRecorded }) => {
    const { t } = useTranslation('portfolio');
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const dateFormat = user?.preferences?.dateFormat || 'DD/MM/YYYY';
    const [price, setPrice] = useState<WatchPrice | undefined>(instrument.watchPrice);
    const [hasKey, setHasKey] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [used, setUsed] = useState(false);

    useEffect(() => {
        let alive = true;
        void watchPriceService.hasKey().then(found => {
            if (alive) setHasKey(found);
        });
        void watchPriceService.last(instrument.id).then(last => {
            if (alive && last) setPrice(last);
        });
        return () => {
            alive = false;
        };
    }, [instrument.id]);

    const run = async (): Promise<void> => {
        setBusy(true);
        setError(null);
        setUsed(false);
        try {
            setPrice(await watchPriceService.refresh(instrument.id, details));
        } catch (err: unknown) {
            setError(err instanceof WatchPriceFailure ? err.code : 'network');
        } finally {
            setBusy(false);
        }
    };

    const use = async (): Promise<void> => {
        if (!price) return;
        setBusy(true);
        setError(null);
        try {
            await valuationService.record({
                instrumentId: instrument.id,
                value: price.marketPrice,
                currency: price.currency,
                origin: 'estimate',
                note: t('watchPrice.note', { date: formatDate(`${price.date}T00:00:00`, dateFormat) }),
            });
            setUsed(true);
            onRecorded();
        } catch {
            setError('record');
        } finally {
            setBusy(false);
        }
    };

    const money = (value: number, currency: string): string => formatCurrency(value, currency, locale);
    const ready = Boolean(details.brand?.trim() && details.model?.trim());

    return (
        <section className="space-y-2 rounded-lg border border-subtle p-3" aria-labelledby="watch-price-title">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h4 id="watch-price-title" className="text-xs font-semibold text-secondary">{t('watchPrice.title')}</h4>
                    <p className="text-[11px] text-tertiary">{t(hasKey === false ? 'watchPrice.noKey' : 'watchPrice.hint')}</p>
                </div>
                {hasKey && (
                    <Button type="button" size="sm" variant="secondary" className="gap-1 shrink-0" onClick={() => void run()} disabled={busy || !ready}>
                        <RefreshCw size={14} aria-hidden="true" className={busy ? 'animate-spin' : undefined} />
                        {t(price ? 'watchPrice.refresh' : 'watchPrice.run')}
                    </Button>
                )}
            </div>

            {hasKey && !ready && <p className="text-[11px] text-warning">{t('watchPrice.errors.missing_reference')}</p>}
            {error && <p className="text-xs text-warning" role="alert">{t(`watchPrice.errors.${error}`)}</p>}

            {price && (
                <div className="flex items-center gap-3 py-1.5">
                    <div className="flex-1 min-w-0">
                        <p className="text-xs text-secondary">{price.name ?? `${price.brand} ${price.reference}`}</p>
                        <p className="text-[11px] text-tertiary">
                            {t('watchPrice.detail', { date: formatDate(`${price.date}T00:00:00`, dateFormat) })}
                            {price.dealerPrice !== undefined ? ` · ${t('watchPrice.dealer', { price: money(price.dealerPrice, price.currency) })}` : ''}
                        </p>
                    </div>
                    <span className="font-mono text-sm text-primary tabular-nums">{money(price.marketPrice, price.currency)}</span>
                    {used ? (
                        <span className="flex items-center gap-1 text-xs text-positive"><Check size={14} aria-hidden="true" />{t('watchPrice.used')}</span>
                    ) : (
                        <Button type="button" size="sm" variant="secondary" onClick={() => void use()} disabled={busy}>
                            {t('watchPrice.use')}
                        </Button>
                    )}
                </div>
            )}
            <p className="text-[11px] text-tertiary">{t('watchPrice.source')}</p>
        </section>
    );
};

export default WatchPricePanel;

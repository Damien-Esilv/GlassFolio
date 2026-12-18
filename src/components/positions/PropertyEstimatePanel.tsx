/**
 * Automatic estimate of a dwelling (TGLA-279): the local median price per m² times its area (DVF sales) and the
 * price paid moved along the Notaires-Insee index. Each shows its date and source; "Use" records it as a dated
 * value the user can still change. The last estimate stays on the asset, so it shows without network.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, RefreshCw } from 'lucide-react';
import Button from '../Button';
import type { Instrument, PropertyEstimate, RealEstateDetails } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency } from '../../utils/currency';
import { formatDate } from '../../utils/date';
import { PropertyEstimateFailure, propertyEstimateService } from '../../services/portfolio/propertyEstimate';
import { valuationService } from '../../services/portfolio/valuationHistory';

interface PropertyEstimatePanelProps {
    instrument: Instrument;
    /** The property as the form holds it now (area, commune, kind of dwelling) */
    details: RealEstateDetails;
    /** Called once an estimate is recorded as a value */
    onRecorded: () => void;
}

type Method = 'dvf' | 'index';

export const PropertyEstimatePanel: React.FC<PropertyEstimatePanelProps> = ({ instrument, details, onRecorded }) => {
    const { t } = useTranslation('portfolio');
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const dateFormat = user?.preferences?.dateFormat || 'DD/MM/YYYY';
    const [estimate, setEstimate] = useState<PropertyEstimate | undefined>(instrument.propertyEstimate);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [used, setUsed] = useState<Method | null>(null);

    useEffect(() => {
        let alive = true;
        void propertyEstimateService.last(instrument.id).then(last => {
            if (alive && last) setEstimate(last);
        });
        return () => {
            alive = false;
        };
    }, [instrument.id]);

    const run = async (): Promise<void> => {
        setBusy(true);
        setError(null);
        setUsed(null);
        try {
            setEstimate(await propertyEstimateService.refresh(instrument.id, details));
        } catch (err: unknown) {
            setError(err instanceof PropertyEstimateFailure ? err.code : 'network');
        } finally {
            setBusy(false);
        }
    };

    const day = (iso: string): string => formatDate(`${iso}T00:00:00`, dateFormat);
    const money = (value: number): string => formatCurrency(value, 'EUR', locale);

    const use = async (method: Method): Promise<void> => {
        if (!estimate) return;
        const note = method === 'dvf' && estimate.dvf
            ? t('realEstate.estimate.noteDvf', { area: estimate.dvf.areaName, date: day(estimate.date) })
            : estimate.index
                ? t('realEstate.estimate.noteIndex', { from: estimate.index.fromPeriod, to: estimate.index.toPeriod })
                : '';
        const value = method === 'dvf' ? estimate.dvf?.value : estimate.index?.value;
        if (!value) return;
        setBusy(true);
        setError(null);
        try {
            await valuationService.record({ instrumentId: instrument.id, value, currency: 'EUR', note });
            setUsed(method);
            onRecorded();
        } catch {
            setError('record');
        } finally {
            setBusy(false);
        }
    };

    const row = (method: Method, label: string, value: number, detail: string): React.ReactElement => (
        <li className="flex items-center gap-3 py-1.5">
            <div className="flex-1 min-w-0">
                <p className="text-xs text-secondary">{label}</p>
                <p className="text-[11px] text-tertiary">{detail}</p>
            </div>
            <span className="font-mono text-sm text-primary tabular-nums">{money(value)}</span>
            {used === method ? (
                <span className="flex items-center gap-1 text-xs text-positive"><Check size={14} aria-hidden="true" />{t('realEstate.estimate.used')}</span>
            ) : (
                <Button type="button" size="sm" variant="secondary" onClick={() => void use(method)} disabled={busy}>
                    {t('realEstate.estimate.use')}
                </Button>
            )}
        </li>
    );

    const change = estimate?.index ? ((estimate.index.toIndex / estimate.index.fromIndex - 1) * 100) : 0;

    return (
        <section className="space-y-2 rounded-lg border border-subtle p-3" aria-labelledby="property-estimate-title">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h4 id="property-estimate-title" className="text-xs font-semibold text-secondary">{t('realEstate.estimate.title')}</h4>
                    <p className="text-[11px] text-tertiary">{t('realEstate.estimate.hint')}</p>
                </div>
                <Button type="button" size="sm" variant="secondary" className="gap-1 shrink-0" onClick={() => void run()} disabled={busy}>
                    <RefreshCw size={14} aria-hidden="true" className={busy ? 'animate-spin' : undefined} />
                    {t(estimate ? 'realEstate.estimate.refresh' : 'realEstate.estimate.run')}
                </Button>
            </div>

            {error && (
                <p className="text-xs text-warning" role="alert">
                    {t(`realEstate.estimate.errors.${error}`)}
                    {estimate && error === 'network' ? ` ${t('realEstate.estimate.showingLast')}` : ''}
                </p>
            )}

            {estimate && (
                <>
                    <p className="text-[11px] text-tertiary">{t('realEstate.estimate.asOf', { date: day(estimate.date) })}</p>
                    <ul className="divide-y divide-subtle">
                        {estimate.dvf && row(
                            'dvf',
                            t('realEstate.estimate.dvf'),
                            estimate.dvf.value,
                            t('realEstate.estimate.dvfDetail', {
                                price: money(estimate.dvf.pricePerM2),
                                surface: details.surfaceM2 ?? '',
                                count: estimate.dvf.sales,
                                sales: estimate.dvf.sales.toLocaleString(locale),
                                area: `${estimate.dvf.areaName} · ${t(`realEstate.estimate.areas.${estimate.dvf.area}`)}`,
                            }),
                        )}
                        {estimate.index && row(
                            'index',
                            t('realEstate.estimate.index'),
                            estimate.index.value,
                            `${t('realEstate.estimate.indexDetail', {
                                from: estimate.index.fromPeriod,
                                to: estimate.index.toPeriod,
                                change: `${change >= 0 ? '+' : ''}${change.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`,
                            })}${estimate.index.provisional ? ` · ${t('realEstate.estimate.provisional')}` : ''}`,
                        )}
                    </ul>
                    <p className="text-[11px] text-tertiary">{t('realEstate.estimate.sources')}</p>
                </>
            )}
        </section>
    );
};

export default PropertyEstimatePanel;

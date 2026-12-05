/**
 * Tax if the position were sold today (TGLA-284): the taxe forfaitaire on the price against the gains regime,
 * which needs an invoice or a certificate; the lower one is marked. French rules, amounts in euros.
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AssetDetails, Position } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency } from '../../utils/currency';
import {
    hasAcquisitionProof, preciousGoodsCategoryOf, simulatePreciousPosition,
} from '../../services/fiscal/preciousGoodsTax';
import { firstPurchaseDays } from '../../services/portfolio/revaluationReminders';
import { localDay } from '../../services/portfolio/valuationHistory';

interface PreciousSaleTaxPanelProps {
    position: Position;
    instrumentId: string;
    /** The asset as the form holds it now: its kind, form and invoice decide the regime */
    details: AssetDetails;
}

export const PreciousSaleTaxPanel: React.FC<PreciousSaleTaxPanelProps> = ({ position, instrumentId, details }) => {
    const { t } = useTranslation('portfolio');
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const category = preciousGoodsCategoryOf(details);
    const acquisitionDate = useMemo(() => firstPurchaseDays().get(instrumentId), [instrumentId]);
    if (!category) return null;

    const money = (value: number): string => formatCurrency(value, 'EUR', locale);
    const percent = (rate: number): string => `${(rate * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;

    if ((position.currency || 'EUR') !== 'EUR') {
        return (
            <section className="rounded-lg border border-subtle p-3" aria-labelledby="sale-tax-title">
                <h4 id="sale-tax-title" className="text-xs font-semibold text-secondary">{t('saleTax.title')}</h4>
                <p className="text-[11px] text-tertiary">{t('saleTax.euroOnly')}</p>
            </section>
        );
    }

    const costBasis = position.avgCost > 0 ? position.avgCost * position.quantity : undefined;
    const sale = simulatePreciousPosition({
        category,
        quantity: position.quantity,
        value: position.marketValue,
        ...(costBasis !== undefined ? { costBasis } : {}),
        ...(acquisitionDate ? { acquisitionDate } : {}),
        saleDate: localDay(),
        hasProof: hasAcquisitionProof(details),
    });

    // Marked only when the two regimes can be compared
    const best = (regime: 'flat' | 'gains'): React.ReactElement | null => (sale.best === regime && sale.flat && sale.gains.available
        ? <span className="ml-2 rounded-full bg-positive/10 px-2 py-0.5 text-[10px] font-medium text-positive">{t('saleTax.cheapest')}</span>
        : null);

    const gainsDetail = sale.gains.available
        ? t('saleTax.gainsDetail', {
            gain: money(sale.gains.gain),
            count: sale.gains.yearsHeld,
            abatement: percent(sale.gains.abatementRate),
            incomeTax: percent(sale.gains.incomeTaxRate),
            social: percent(sale.gains.socialRate),
        })
        : t(`saleTax.unavailable.${sale.gains.reason ?? 'no_acquisition'}`);

    return (
        <section className="space-y-2 rounded-lg border border-subtle p-3" aria-labelledby="sale-tax-title">
            <div>
                <h4 id="sale-tax-title" className="text-xs font-semibold text-secondary">{t('saleTax.title')}</h4>
                <p className="text-[11px] text-tertiary">{t('saleTax.hint', { value: money(sale.salePrice) })}</p>
            </div>

            {sale.exempt ? (
                <p className="text-xs text-positive">{t('saleTax.exempt', { threshold: money(sale.exemptionThreshold) })}</p>
            ) : (
                <ul className="divide-y divide-subtle">
                    {sale.flat && (
                        <li className="flex items-center gap-3 py-1.5">
                            <div className="flex-1 min-w-0">
                                <p className="text-xs text-secondary">{t('saleTax.flat')}{best('flat')}</p>
                                <p className="text-[11px] text-tertiary">
                                    {t(`saleTax.flatDetail.${category === 'metal' ? 'metal' : 'object'}`, { rate: percent(sale.flat.rate + sale.flat.crdsRate) })}
                                </p>
                            </div>
                            <span className="font-mono text-sm text-primary tabular-nums">{money(sale.flat.tax)}</span>
                        </li>
                    )}
                    <li className="flex items-center gap-3 py-1.5">
                        <div className="flex-1 min-w-0">
                            <p className="text-xs text-secondary">{t('saleTax.gains')}{best('gains')}</p>
                            <p className="text-[11px] text-tertiary">{gainsDetail}</p>
                        </div>
                        {sale.gains.available && (
                            <span className="font-mono text-sm text-primary tabular-nums">{money(sale.gains.tax)}</span>
                        )}
                    </li>
                </ul>
            )}

            {sale.form && (
                <p className="text-[11px] text-secondary">{t('saleTax.form', { form: sale.form, net: money(sale.netProceeds) })}</p>
            )}
            <p className="text-[11px] text-tertiary">{t('saleTax.disclaimer')}</p>
        </section>
    );
};

export default PreciousSaleTaxPanel;

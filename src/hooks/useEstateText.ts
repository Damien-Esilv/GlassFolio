import { useTranslation } from 'react-i18next';
import { useReportFormat } from '../components/tax/TaxReportView';
import { formatLocalizedDay } from '../utils/date';
import type { EstateSide } from '../services/tax/estate/estate';
import type { EstateCase } from '../services/tax/estate/estateService';
import { estateText, type EstateText } from '../services/tax/estate/estateWords';
import { getJurisdiction } from '../services/tax/jurisdictions';

/** The words and the figures of a file, seen from the one who dies (Epic E60 — TGLA-433). */
export function useEstateText(item: EstateCase, side: EstateSide): EstateText {
    const { t, i18n } = useTranslation();
    const { money, params } = useReportFormat(getJurisdiction(item.file.jurisdiction).currency, { rounded: true });
    return estateText(item, side, { t: (key, values) => t(key, values ?? {}), money, params, date: day => formatLocalizedDay(day, i18n.language) });
}

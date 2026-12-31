/**
 * Saves a document built on the device (Epic E55 — TGLA-362; Epic E60 — TGLA-436). `build` loads what makes it, so the
 * page does not carry it: nothing is fetched before the click.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { saveBlob } from '../../services/files/saveBlob';
import { localDay } from '../../services/portfolio/valuationHistory';
import type { PdfTexts } from '../../services/tax/export/pdf';
import type { ReportText } from '../../services/tax/export/reportText';
import { formatLocalizedDay } from '../../utils/date';
import Button from '../Button';

interface PdfButtonProps extends Pick<React.ComponentProps<typeof Button>, 'variant' | 'size'> {
    label: string;
    /** Without its extension */
    fileName: string;
    /** How the page writes amounts and rates */
    format: Pick<ReportText, 'money' | 'params'>;
    build: (texts: PdfTexts) => Promise<Uint8Array>;
}

export const PdfButton: React.FC<PdfButtonProps> = ({ label, fileName, format: { money, params }, build, variant = 'secondary', size = 'sm' }) => {
    const { t, i18n } = useTranslation();
    const [state, setState] = useState<'idle' | 'building' | 'failed'>('idle');
    const building = state === 'building';
    const download = async (): Promise<void> => {
        setState('building');
        try {
            const { language } = i18n;
            const bytes = await build({
                t: (key, options) => t(key, options ?? {}), money, params, language,
                date: day => formatLocalizedDay(day, language), today: formatLocalizedDay(localDay(), language, 'long'),
            });
            saveBlob(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }), `${fileName}.pdf`);
            setState('idle');
        } catch {
            setState('failed');
        }
    };
    return (
        <>
            <Button size={size} variant={variant} disabled={building} aria-busy={building} onClick={() => { void download(); }}>
                <Download size={size === 'sm' ? 14 : 16} aria-hidden="true" />{building ? t('tax:report.pdfPreparing') : label}
            </Button>
            {state === 'failed' && <p role="alert" className="w-full text-xs text-error">{t('tax:report.pdfFailed')}</p>}
        </>
    );
};

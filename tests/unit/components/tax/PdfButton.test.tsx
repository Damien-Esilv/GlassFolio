/** One button for every document built on the device (Epic E60 — TGLA-436). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '../../../../src/i18n';
import '../../../../src/services/tax/taxI18n';

const saveBlob = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/services/files/saveBlob', () => ({ saveBlob, saveText: vi.fn() }));

import { PdfButton } from '../../../../src/components/tax/PdfButton';
import { reportText } from '../../../../src/services/tax/export/reportText';
import type { PdfTexts } from '../../../../src/services/tax/export/pdf';

const format = reportText(key => key, 'en', 'GBP', { rounded: true });
const show = (build: (texts: PdfTexts) => Promise<Uint8Array>): void => { render(<PdfButton label="Download PDF" fileName="glassfolio-estate" format={format} build={build} />); };

describe('PdfButton', () => {
    beforeEach(async () => { await i18n.changeLanguage('en'); saveBlob.mockReset(); });
    afterEach(cleanup);

    it('builds the document in the language of the page, then saves it', async () => {
        let finish: (bytes: Uint8Array) => void = () => {};
        const build = vi.fn((_texts: PdfTexts) => new Promise<Uint8Array>(resolve => { finish = resolve; }));
        show(build);
        fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
        const button = await screen.findByRole('button', { name: 'Preparing the PDF…' });
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('aria-busy', 'true');
        const [texts] = build.mock.calls[0];
        expect([texts.language, texts.money(1_234.4), texts.date('2026-06-15'), texts.t('tax:pdf.sources')]).toEqual(['en', '£1,234', 'Jun 15, 2026', 'Official sources of the rates']);
        finish(new Uint8Array([37, 80]));
        await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
        const [blob, name] = saveBlob.mock.calls[0] as [Blob, string];
        expect([blob.type, blob.size, name]).toEqual(['application/pdf', 2, 'glassfolio-estate.pdf']);
        expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeEnabled();
    });

    it('says so when the document could not be built, and can try again', async () => {
        show(() => Promise.reject(new Error('no font')));
        fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The PDF could not be created. Try again.');
        expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
        expect(saveBlob).not.toHaveBeenCalled();
    });
});

/** The notice of the year on the last step: copy it, see the gap, its cause and what to do (TGLA-401). */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => (params?.box ? `${key} ${String(params.box)} ${String(params.amount)}` : params?.amount ? `${key} ${String(params.amount)}` : params?.date ? `${key} ${String(params.date)}` : key), i18n: { language: 'en', exists: () => true } }) }));
const services = vi.hoisted(() => ({ check: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock('../../../../../src/services/tax/notice/noticeService', () => ({ noticeService: { check: services.check } }));
vi.mock('../../../../../src/services/tax/documents/taxDocumentService', () => ({ taxDocumentService: { save: services.save, remove: services.remove } }));

import { NoticePanel } from '../../../../../src/components/tax/prepare/NoticePanel';
import type { PreparedDeclaration } from '../../../../../src/services/tax/declaration/declarationService';

const prepared = (over: object = {}) => ({ returnId: 'own', institutions: [], declaration: { jurisdiction: 'FR', taxYear: '2025', currency: 'EUR', complete: true, fields: [], duty: { status: 'required' }, ...over } }) as unknown as PreparedDeclaration;
const show = (from = prepared()): { container: HTMLElement } => render(<NoticePanel prepared={from} profile={{}} onChange={vi.fn()} />);
const document = { id: 'n1', kind: 'fr_assessment', taxYear: '2025' };

beforeEach(() => {
    services.check.mockReset().mockResolvedValue({ status: 'none' });
    services.save.mockReset().mockResolvedValue({ success: true });
    services.remove.mockReset().mockResolvedValue(true);
});

describe('notice panel', () => {
    it('lets the user copy the figures, then compares', async () => {
        show();
        fireEvent.click(await screen.findByText('tax:documents.copy'));
        fireEvent.change(screen.getByLabelText('tax:notice.figures.incomeTax'), { target: { value: '7 906' } });
        services.check.mockResolvedValue({ status: 'done', kind: 'fr_assessment', document, verdict: 'less', gap: -198, reasons: [], remedies: [], lines: [{ figure: 'incomeTax', app: 8_104, notice: 7_906, gap: -198, same: false }] });
        fireEvent.click(screen.getByText('tax:documents.save'));
        await waitFor(() => expect(services.save).toHaveBeenCalledWith(expect.objectContaining({ kind: 'fr_assessment', taxYear: '2025', facts: { incomeTax: 7_906 } })));
        expect(await screen.findByText('tax:notice.verdicts.less €198')).toBeInTheDocument();
        expect(screen.getByText('€8,104')).toBeInTheDocument();
        expect(screen.getByText('€7,906')).toBeInTheDocument();
    });

    it('names the cause and what can still be done, and forgets the notice when asked', async () => {
        services.check.mockResolvedValue({
            status: 'done', kind: 'fr_assessment', document, verdict: 'more', gap: 198, lines: [{ figure: 'incomeTax', app: 8_104, notice: 8_302, gap: 198, same: false }],
            reasons: [{ key: 'leftOut', params: { concept: 'donations', box: '7UF', labelKey: 'tax:x', amount: 300 }, tone: 'warning' }],
            remedies: [{ key: 'frCorrect', until: '2026-11-30', url: 'https://www.service-public.gouv.fr/x' }],
        });
        show();
        expect(await screen.findByText('tax:notice.reasons.leftOut 7UF €300')).toBeInTheDocument();
        expect(screen.getByText(/tax:notice\.remedies\.frCorrect .*2026/)).toBeInTheDocument();
        expect(screen.getByText('tax:optimization.officialSource').closest('a')).toHaveAttribute('href', 'https://www.service-public.gouv.fr/x');
        fireEvent.click(screen.getByLabelText('tax:notice.delete'));
        fireEvent.click(await screen.findByText('common:buttons.delete'));
        await waitFor(() => expect(services.remove).toHaveBeenCalledWith('n1'));
    });

    it('stays away while the tax is not worked out, or on the return of the parents', () => {
        expect(show(prepared({ complete: false })).container).toBeEmptyDOMElement();
        expect(show(prepared({ duty: { status: 'attached' } })).container).toBeEmptyDOMElement();
    });
});

/** The papers to keep, on the last step (TGLA-403): what, why, until when, and a tick that is remembered. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, params?: Record<string, unknown>) => [key, ...Object.values(params ?? {})].join(' '), i18n: { language: 'en', exists: () => true } }) }));
const keepRecord = vi.hoisted(() => vi.fn());
vi.mock('../../../../../src/services/tax/declaration/declarationService', async original => ({ ...(await original<object>()), declarationService: { keepRecord } }));

import { RecordsPanel } from '../../../../../src/components/tax/prepare/RecordsPanel';
import { preparedDeclaration, salary } from '../../../helpers/declarationContext';

beforeEach(() => keepRecord.mockReset().mockResolvedValue(true));

describe('RecordsPanel', () => {
    it('lists the papers with their date, and ticks one', async () => {
        const onChange = vi.fn();
        const prepared = preparedDeclaration({ income: [salary(30_000)] });
        render(<RecordsPanel prepared={prepared} onChange={onChange} />);
        expect(screen.getByText(`tax:records.progress 0 ${prepared.records.length}`)).toBeInTheDocument();
        expect(screen.getAllByText(/tax:records\.terms\.standard December 31, 2028/).length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('checkbox', { name: /frPayslips\.title/ }));
        await waitFor(() => expect(keepRecord).toHaveBeenCalledWith('FR', '2025', 'frPayslips', true, 'own'));
        await waitFor(() => expect(onChange).toHaveBeenCalled());
    });

    it('says when a paper is no longer needed', () => {
        const prepared = preparedDeclaration({ income: [salary(30_000)] });
        render(<RecordsPanel prepared={{ ...prepared, records: [{ id: 'frPayslips', term: 'standard', until: '2020-12-31', names: [], kept: false }] }} onChange={vi.fn()} />);
        expect(screen.getByText(/tax:records\.expired December 31, 2020/)).toBeInTheDocument();
    });

    it('stays away when there is nothing to keep', () => {
        const { container } = render(<RecordsPanel prepared={{ ...preparedDeclaration(), records: [] }} onChange={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });
});

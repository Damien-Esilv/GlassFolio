/** Approval of an import asked by the assistant: the user sees everything an operation moves (Epic E55 — TGLA-360). */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '../../../../src/i18n';
import i18n from '../../../../src/i18n';
import { AIActionApprovalCard } from '../../../../src/components/ai/AIActionApprovalCard';
import type { PendingActionProposal } from '../../../../src/services/ai/types';
import { aiToolRegistry } from '../../../../src/services/ai/aiToolRegistry';
import { registerAllStandardTools } from '../../../../src/services/ai/tools';
import enAi from '../../../../locales/en/ai.json';
import frAi from '../../../../locales/fr/ai.json';

beforeEach(async () => { await i18n.changeLanguage('en'); });

describe('approval of an import', () => {
  it('shows what an operation moves besides its asset, and its fee', () => {
    const proposal = {
      id: 'p1', type: 'import_transactions', toolName: 'import_transactions', params: {}, status: 'pending',
      previewData: {
        validCount: 1,
        sampleRows: [{ date: '2025-02-01', type: 'BUY', asset: 'BTC', quantity: '0.01', amount: '900', also: [{ asset: 'EUR', quantity: '-900' }, { asset: 'BNB', quantity: '-0.002', isFee: true }] }],
      },
    } as unknown as PendingActionProposal;
    render(<AIActionApprovalCard proposal={proposal} onApprove={vi.fn()} onReject={vi.fn()} />);

    expect(screen.getByText('-900 EUR')).toBeTruthy();
    expect(screen.getByText('Fee: -0.002 BNB')).toBeTruthy();
  });
});

describe('approval of any other change', () => {
  const show = (type: string, params: Record<string, unknown>) =>
    render(<AIActionApprovalCard proposal={{ id: 'p2', type, toolName: type, params, status: 'pending', previewData: {} } as unknown as PendingActionProposal} onApprove={vi.fn()} onReject={vi.fn()} />);

  it('names every action that waits for the user, in English and in French', () => {
    aiToolRegistry.clear();
    registerAllStandardTools();
    const waiting = aiToolRegistry.getAllTools().filter(tool => tool.requiresConfirmation).map(tool => tool.name);
    expect(waiting.filter(name => !(name in enAi.actionCard.types))).toEqual([]);
    expect(waiting.filter(name => !(name in frAi.actionCard.types))).toEqual([]);
  });

  it('shows what each element of a list holds, not only how many there are', () => {
    show('set_tax_prices', { prices: [{ symbol: 'GHOST', day: '2025-02-01', price: 12.5 }, { symbol: 'GHOST', day: '2025-03-01', price: 14 }] });
    expect(screen.getByText('Ticker: GHOST · Day: 2025-02-01 · Unit Price: 12.5')).toBeTruthy();
    expect(screen.getByText('Ticker: GHOST · Day: 2025-03-01 · Unit Price: 14')).toBeTruthy();
  });

  it('lists plain values, and says how many it does not show', () => {
    show('set_transaction_category', { transactionIds: Array.from({ length: 12 }, (_, index) => `op-${index + 1}`) });
    expect(screen.getByText('op-1')).toBeTruthy();
    expect(screen.queryByText('op-12')).toBeNull();
    expect(screen.getByText('and 2 more')).toBeTruthy();
  });

  it('shows the words of the tool when it has some, instead of ids', () => {
    const summary = [{ label: 'Box', values: ['7UF · Donations'] }, { label: 'People', values: ['Lou', 'Sam'] }, { label: 'For whom?', values: ['Ann'] }];
    render(<AIActionApprovalCard proposal={{ id: 'p3', type: 'set_declaration_amount', toolName: 'set_declaration_amount', params: { concept: 'donations' }, status: 'pending', previewData: {}, summary } as unknown as PendingActionProposal} onApprove={vi.fn()} onReject={vi.fn()} />);
    expect(screen.getByText('7UF · Donations')).toBeTruthy();
    expect(screen.getByText('Box :')).toBeTruthy();
    // A question needs no colon
    expect(screen.getByText('For whom?')).toBeTruthy();
    expect(screen.getByText('Sam')).toBeTruthy();
    expect(screen.queryByText('donations')).toBeNull();
  });
});

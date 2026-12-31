/** Deleting an operation from its dialog, which closes once the figures are read again (TGLA-447). */
import React from 'react';
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../../../../src/i18n';

const refreshData = vi.hoisted(() => vi.fn());
const deleteOperation = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/context/DataContext', () => ({ useData: () => ({ positions: [], refreshData }) }));
vi.mock('../../../../src/services/instituteService', () => ({ accountService: { getAccounts: vi.fn().mockResolvedValue([]) } }));
vi.mock('../../../../src/services/import/operationEditService', () => ({ getEditableOperation: () => ({ accountId: 'acc-1', synced: false, input: null }), deleteOperation }));

import ManualEntryDialog from '../../../../src/components/import/ManualEntryDialog';

it('deletes once, and never calls it a failure, however often « Delete » is clicked before the dialog closes', async () => {
  let refreshed = (): void => undefined;
  refreshData.mockReturnValue(new Promise<void>(resolve => { refreshed = resolve; }));
  deleteOperation.mockResolvedValueOnce({ success: true }).mockResolvedValue({ success: false });
  const onClose = vi.fn();
  render(<ManualEntryDialog mode="edit" operationId="tx-1" onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete operation' }));
  const confirm = screen.getByRole('button', { name: 'Delete' });

  fireEvent.click(confirm);
  await waitFor(() => expect(refreshData).toHaveBeenCalled());
  await act(async () => { fireEvent.click(confirm); });

  expect(deleteOperation).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Deleting failed/)).toBeNull();
  await act(async () => refreshed());
  expect(onClose).toHaveBeenCalledTimes(1);
});

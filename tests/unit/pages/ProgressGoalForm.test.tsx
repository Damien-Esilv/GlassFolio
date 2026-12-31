/** The goal form stays open while the figures are read again: a second click there must not create a second goal (TGLA-447). */
import React from 'react';
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../../../src/i18n';

const data = vi.hoisted(() => ({ goals: [], positions: [], achievements: [], assetGroups: [], quests: [], pinnedBadges: [], transactions: [], xpEvents: [], saveGoal: vi.fn() }));
vi.mock('../../../src/context/DataContext', () => ({ useData: () => data }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u', xp: 0, level: 1, preferences: { language: 'en', currency: 'EUR' } } }) }));

import Progress from '../../../src/pages/Progress';

const nameField = (): HTMLElement | null => screen.queryByPlaceholderText(/Emergency Fund/);
const saveButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'Save' });
const typeAGoal = (): void => {
  render(<MemoryRouter initialEntries={['/progress?tab=goals']}><Progress /></MemoryRouter>);
  fireEvent.click(screen.getAllByRole('button', { name: 'Create New Goal' })[0]);
  fireEvent.change(nameField()!, { target: { value: 'House' } });
};

it('creates one goal, however often « Save » is clicked while it is being saved', async () => {
  let saved = (): void => undefined;
  data.saveGoal.mockReturnValue(new Promise<void>(resolve => { saved = resolve; }));
  typeAGoal();

  fireEvent.click(saveButton());
  fireEvent.click(saveButton());

  expect(data.saveGoal).toHaveBeenCalledTimes(1);
  await act(async () => saved());
  expect(nameField()).toBeNull();
});

it('lets the user try again when the goal could not be saved', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  data.saveGoal.mockReset().mockRejectedValueOnce(new Error('locked')).mockResolvedValue(undefined);
  typeAGoal();

  fireEvent.click(saveButton());
  await waitFor(() => expect(saveButton().disabled).toBe(false));
  fireEvent.click(saveButton());

  await waitFor(() => expect(nameField()).toBeNull());
  expect(data.saveGoal).toHaveBeenCalledTimes(2);
});

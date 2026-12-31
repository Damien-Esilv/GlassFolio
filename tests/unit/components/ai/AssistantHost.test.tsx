/** The assistant beside the page: nothing of it is downloaded before its first opening (TGLA-443). */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '../../../../src/i18n';
import i18n from '../../../../src/i18n';
import type { AIChatPanelProps } from '../../../../src/components/ai/AIChatPanel';
import { askAssistant } from '../../../../src/services/ai/assistantRequests';

const download = vi.fn<() => Promise<void>>();
/** A light panel in place of the real one, downloaded when `download` says so */
const panel = async (): Promise<{ default: React.FC<AIChatPanelProps> }> => {
  await download();
  const Panel = ({ isOpen, question }: AIChatPanelProps): React.ReactElement | null => {
    const [typed, setTyped] = React.useState('');
    React.useEffect(() => { if (question) setTyped(question.prompt); }, [question]);
    return isOpen ? <input aria-label="question" value={typed} onChange={event => setTyped(event.target.value)} /> : null;
  };
  return { default: Panel };
};

/** The page around it: the panel is opened by a button, and by a question */
const show = async (open = false): Promise<void> => {
  const { AssistantHost } = await import('../../../../src/components/ai/AssistantHost');
  const Page: React.FC = () => {
    const [isOpen, setIsOpen] = React.useState(open);
    const openPanel = React.useCallback(() => setIsOpen(true), []);
    return <><button onClick={() => setIsOpen(value => !value)}>toggle</button><AssistantHost isOpen={isOpen} onOpen={openPanel} onClose={() => setIsOpen(false)} width={420} /></>;
  };
  render(<Page />);
};
const toggle = (): void => { fireEvent.click(screen.getByText('toggle')); };
const typed = async (): Promise<HTMLInputElement> => screen.findByLabelText<HTMLInputElement>('question');
const reads = async (text: string): Promise<void> => waitFor(() => expect(screen.getByLabelText('question')).toHaveValue(text));

describe('the assistant beside the page', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.doMock('../../../../src/components/ai/AIChatPanel', panel);
    download.mockReset().mockResolvedValue(undefined);
    await i18n.changeLanguage('en');
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('is downloaded at its first opening, and shows its place with a way out meanwhile', async () => {
    let finish: () => void = () => undefined;
    download.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await show();
    expect(download).not.toHaveBeenCalled();

    toggle();
    expect(await screen.findByRole('complementary')).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('complementary')).toBeNull();

    toggle();
    finish();
    await reads('');
  });

  it('comes by itself when it was left open', async () => {
    await show(true);
    expect(await typed()).toBeInTheDocument();
  });

  it('says that it could not be downloaded, in its own place, and tries again there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    download.mockRejectedValue(new Error('offline'));
    await show(true);
    expect(await screen.findByRole('alert')).toHaveTextContent(i18n.t('crash:offline.title'));
    expect(screen.getByRole('complementary')).toContainElement(screen.getByRole('alert'));
    toggle();
    expect(screen.queryByRole('alert')).toBeNull();
    toggle();
    download.mockResolvedValue(undefined);
    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: i18n.t('crash:offline.retry') }));
    expect(await typed()).toBeInTheDocument();
  });

  it('keeps what is being typed when it is closed and opened again', async () => {
    await show(true);
    fireEvent.change(await typed(), { target: { value: 'my question' } });
    toggle();
    toggle();
    await reads('my question');
  });

  it('opens on a question asked before it was ever there, with the question typed in', async () => {
    await show();
    React.act(() => askAssistant('Categorise my expenses'));
    await reads('Categorise my expenses');
    // The same question again, after the text was changed
    fireEvent.change(await typed(), { target: { value: 'other words' } });
    React.act(() => askAssistant('Categorise my expenses'));
    await reads('Categorise my expenses');
  });
});

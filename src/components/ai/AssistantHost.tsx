import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { onAskAssistant, type AssistantQuestion } from '../../services/ai/assistantRequests';
import { loadWhenQuiet } from '../../services/pagePreloading';
import { lazyPage } from '../../utils/lazyPage';
import { LazyArea } from '../ui/LazyArea';
import { SkeletonRows } from '../ui/skeleton/Skeleton';
import type { AIChatPanelProps } from './AIChatPanel';
import { AssistantFrame } from './AssistantFrame';

const AssistantPanel = lazyPage<AIChatPanelProps>(() => import('./AIChatPanel'), ['ai']);

/** The place of the assistant while it is downloaded, or when it could not be: it can be closed */
const Waiting: React.FC<{ width: number; onClose: () => void; children: React.ReactNode; busy?: boolean }> = ({ width, onClose, children, busy = false }) => {
  const { t } = useTranslation();
  return (
    <AssistantFrame width={width} aria-label={t('navigation:header.assistant')} aria-busy={busy}>
      <div className="h-14 px-4 border-b border-subtle flex items-center justify-between shrink-0">
        <h2 className="text-sm font-bold text-primary truncate">{t('navigation:header.assistant')}</h2>
        <button
          type="button"
          onClick={onClose}
          className="p-2 text-secondary hover:text-primary hover:bg-subtle rounded-lg transition-colors"
          title={t('common:buttons.close')}
          aria-label={t('common:buttons.close')}
        >
          <X size={18} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">{children}</div>
    </AssistantFrame>
  );
};

interface AssistantHostProps extends Omit<AIChatPanelProps, 'question' | 'width'> {
  width: number;
  /** A page asks something: the panel is to open */
  onOpen: () => void;
}

/** The assistant beside the page: downloaded at its first opening, or before when the app is quiet, then kept, with what was typed in it (TGLA-443). */
export const AssistantHost: React.FC<AssistantHostProps> = ({ isOpen, onOpen, onClose, width, ...panel }) => {
  const [opened, setOpened] = useState(isOpen);
  if (isOpen && !opened) setOpened(true);
  const [question, setQuestion] = useState<AssistantQuestion>();

  useEffect(() => loadWhenQuiet([AssistantPanel.preload]), []);
  // Kept until the panel is there to type it in
  useEffect(() => onAskAssistant(prompt => {
    setQuestion({ prompt });
    onOpen();
  }), [onOpen]);

  if (!opened) return null;
  const place = (content: React.ReactNode, busy = false): React.ReactNode => isOpen && <Waiting width={width} onClose={onClose} busy={busy}>{content}</Waiting>;
  return (
    <LazyArea id="assistant" fallback={place(<SkeletonRows rows={3} />, true)} frame={place}>
      <AssistantPanel isOpen={isOpen} onClose={onClose} width={width} question={question} {...panel} />
    </LazyArea>
  );
};

export default AssistantHost;

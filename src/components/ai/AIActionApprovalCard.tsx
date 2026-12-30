import React, { useState } from 'react';
import { ShieldCheck, Check, X, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PendingActionProposal } from '../../services/ai/types';

interface AIActionApprovalCardProps {
  proposal: PendingActionProposal;
  onApprove: (actionId: string) => Promise<void>;
  onReject: (actionId: string) => void;
}

interface ImportSampleRowPreview {
  date: string;
  type: string;
  asset: string;
  quantity?: string;
  amount: string;
  currency?: string;
  /** What the same operation also moves: the other coin of an exchange, the money that paid, the fee */
  also?: { asset: string; quantity: string; isFee?: boolean }[];
}

const MAX_LISTED_ITEMS = 10;
const MAX_TEXT_LENGTH = 160;

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

export const AIActionApprovalCard: React.FC<AIActionApprovalCardProps> = ({
  proposal,
  onApprove,
  onReject,
}) => {
  const { t } = useTranslation();
  const [isProcessing, setIsProcessing] = useState(false);

  const handleApprove = async () => {
    setIsProcessing(true);
    try {
      await onApprove(proposal.id);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = () => {
    onReject(proposal.id);
  };

  const isPending = proposal.status === 'pending';
  const isExecuted = proposal.status === 'executed';
  const isRejected = proposal.status === 'rejected';

  const typeLabel = t(`ai:actionCard.types.${proposal.type}`, { defaultValue: proposal.type });
  const fieldLabel = (key: string): string => t(`ai:actionCard.fields.${key}`, { defaultValue: key });
  /** One value in words: the fields of an object one after another, a long text cut short */
  const describe = (value: unknown): string => {
    if (Array.isArray(value)) return value.map(describe).join(', ');
    if (typeof value === 'object' && value !== null) {
      return Object.entries(value).filter(([, part]) => !isEmpty(part)).map(([key, part]) => `${fieldLabel(key)}: ${describe(part)}`).join(' · ');
    }
    const text = String(value);
    return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text;
  };

  const isImportTransactions = proposal.toolName === 'import_transactions' || proposal.type === 'import_transactions';
  const preview = proposal.previewData || {};
  const sampleRows = Array.isArray(preview.sampleRows)
    ? (preview.sampleRows as ImportSampleRowPreview[])
    : [];
  const dateRange =
    preview.dateRange && typeof preview.dateRange === 'object'
      ? (preview.dateRange as { start?: string; end?: string })
      : null;

  return (
    <div className="mt-3 p-4 rounded-xl bg-subtle border border-subtle space-y-3 text-sm">
      <div className="flex items-center gap-2 font-semibold text-primary">
        <ShieldCheck size={18} className="text-warning" />
        <span>{t('ai:actionCard.title')}</span>
      </div>

      <p className="text-xs text-secondary">{t('ai:actionCard.subtitle')}</p>

      <div className="p-3 rounded-lg bg-card border border-subtle space-y-1.5 text-xs">
        <div className="flex justify-between py-0.5 border-b border-subtle/50">
          <span className="text-tertiary">{t('ai:actionCard.actionType')} :</span>
          <span className="font-semibold text-primary">{typeLabel}</span>
        </div>

        {isImportTransactions ? (
          <div className="space-y-2 pt-1">
            {Boolean(preview.accountName) && (
              <div className="flex justify-between py-0.5 border-b border-subtle/30">
                <span className="text-tertiary">{t('ai:actionCard.importPreview.account')} :</span>
                <span className="font-medium text-primary">{String(preview.accountName)}</span>
              </div>
            )}
            {Boolean(preview.fileName) && (
              <div className="flex justify-between py-0.5 border-b border-subtle/30">
                <span className="text-tertiary">{t('ai:actionCard.importPreview.file')} :</span>
                <span className="font-medium text-primary truncate max-w-[200px]">{String(preview.fileName)}</span>
              </div>
            )}
            {dateRange?.start && dateRange?.end && (
              <div className="flex justify-between py-0.5 border-b border-subtle/30">
                <span className="text-tertiary">{t('ai:actionCard.importPreview.period')} :</span>
                <span className="font-medium text-primary">{dateRange.start} → {dateRange.end}</span>
              </div>
            )}
            <div className="flex flex-wrap gap-2 py-1">
              <span className="px-2 py-0.5 rounded-md bg-subtle text-positive font-semibold">
                {t('ai:actionCard.importPreview.valid', { count: Number(preview.validCount ?? 0) })}
              </span>
              {Number(preview.duplicateCount ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-subtle text-warning font-medium">
                  {t('ai:actionCard.importPreview.duplicates', { count: Number(preview.duplicateCount ?? 0) })}
                </span>
              )}
              {Number(preview.errorCount ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-subtle text-error font-medium">
                  {t('ai:actionCard.importPreview.errors', { count: Number(preview.errorCount ?? 0) })}
                </span>
              )}
            </div>

            {sampleRows.length > 0 && (
              <div className="overflow-x-auto border border-subtle rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-subtle text-tertiary">
                    <tr>
                      <th className="px-2 py-1 font-medium">{t('ai:actionCard.importPreview.date')}</th>
                      <th className="px-2 py-1 font-medium">{t('ai:actionCard.importPreview.type')}</th>
                      <th className="px-2 py-1 font-medium">{t('ai:actionCard.importPreview.asset')}</th>
                      <th className="px-2 py-1 font-medium text-right">{t('ai:actionCard.importPreview.amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sampleRows.slice(0, 5).map((row, idx) => (
                      <tr key={`${row.date}-${row.asset}-${idx}`} className="border-t border-subtle/50">
                        <td className="px-2 py-1 whitespace-nowrap text-secondary">{row.date}</td>
                        <td className="px-2 py-1 font-medium text-primary">{row.type}</td>
                        <td className="px-2 py-1 text-primary">
                          {row.asset}
                          {row.also?.map((move, index) => {
                            const change = `${move.quantity} ${move.asset}`;
                            return (
                              <span key={index} className="block text-tertiary whitespace-nowrap">
                                {move.isFee ? t('ai:actionCard.importPreview.fee', { change }) : change}
                              </span>
                            );
                          })}
                        </td>
                        <td className="px-2 py-1 text-right font-medium text-primary whitespace-nowrap">
                          {row.amount}{row.currency ? ` ${row.currency}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : proposal.summary ? (
          proposal.summary.map(({ label, values }) => (
            <div key={label} className="flex justify-between py-0.5 border-b border-subtle/30 last:border-0 gap-2">
              <span className="text-tertiary shrink-0 max-w-[50%]">{label.endsWith('?') ? label : `${label} :`}</span>
              <div className="font-medium text-primary text-right break-words min-w-0">
                {values.map((value, index) => <div key={index}>{value}</div>)}
              </div>
            </div>
          ))
        ) : (
          Object.entries(proposal.params).map(([key, val]) => {
            if (isEmpty(val)) return null;
            // The user approves what they read: every element of a list, not only how many there are
            const listed = Array.isArray(val) ? val.slice(0, MAX_LISTED_ITEMS) : [val];
            const hidden = Array.isArray(val) ? val.length - listed.length : 0;
            return (
              <div key={key} className="flex justify-between py-0.5 border-b border-subtle/30 last:border-0 gap-2">
                <span className="text-tertiary shrink-0">{fieldLabel(key)} :</span>
                <div className="font-medium text-primary text-right break-words min-w-0">
                  {listed.map((item, index) => <div key={index}>{describe(item)}</div>)}
                  {hidden > 0 && <div className="text-tertiary">{t('ai:actionCard.more', { count: hidden })}</div>}
                </div>
              </div>
            );
          })
        )}
      </div>

      {isPending && (
        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={handleApprove}
            disabled={isProcessing}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-success text-on-positive font-medium text-xs hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {isProcessing ? (
              <>
                <Loader2 size={14} className="animate-spin" />
                <span>{t('ai:actionCard.executing')}</span>
              </>
            ) : (
              <>
                <Check size={14} />
                <span>{t('ai:actionCard.confirm')}</span>
              </>
            )}
          </button>

          <button
            onClick={handleReject}
            disabled={isProcessing}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-subtle text-secondary hover:text-error border border-subtle font-medium text-xs transition-colors disabled:opacity-50"
          >
            <X size={14} />
            <span>{t('ai:actionCard.reject')}</span>
          </button>
        </div>
      )}

      {isExecuted && (
        <div className="flex items-center gap-1.5 text-xs text-success font-medium pt-1">
          <Check size={14} />
          <span>{t('ai:actionCard.confirmed')}</span>
        </div>
      )}

      {isRejected && (
        <div className="flex items-center gap-1.5 text-xs text-tertiary font-medium pt-1">
          <X size={14} />
          <span>{t('ai:actionCard.rejected')}</span>
        </div>
      )}
    </div>
  );
};

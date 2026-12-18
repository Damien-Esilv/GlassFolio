/**
 * Snapshot Wizard Components
 * 
 * Snapshot-specific UI for importing positions with optional reconciliation.
 */

import React from 'react';
import { Link } from 'react-router-dom';
import Button from './Button';
import {
    AlertCircle,
    CheckCircle,
    ArrowRight,
    AlertTriangle,
    Camera,
    ListChecks,
    TrendingUp,
    TrendingDown,
    Minus,
    Plus,
    XCircle
} from 'lucide-react';
import { useSnapshotImport, SNAPSHOT_MAPPABLE_FIELDS } from '../hooks/useSnapshotImport';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { formatCurrency } from '../utils/currency';
import type { ImportBatch } from '../types';
import type { ReconciliationDiff } from '../services/import/types';
import DuplicateFileBanner from './import/DuplicateFileBanner';
import { ImportAssetsTable } from './import/ImportAssetsTable';
import MappingProfilesPanel from './import/MappingProfilesPanel';
import { formatFieldError } from './import/formatFieldError';

// ============================================================================
// MAIN SNAPSHOT WIZARD
// ============================================================================

interface SnapshotWizardProps {
    accountId: string;
    accountName: string;
    rawCSVText: string;
    headers: string[];
    previewRows: string[][];
    /** Batch that already contains this exact file (from the upload step) */
    existingBatch?: ImportBatch | null;
    userId?: string;
    fileName?: string;
    onBack: () => void;
    onComplete: () => void;
}

const SnapshotWizard: React.FC<SnapshotWizardProps> = ({
    accountId,
    accountName,
    rawCSVText,
    headers,
    previewRows,
    existingBatch = null,
    userId,
    fileName,
    onBack,
    onComplete
}) => {
    const { t } = useTranslation('transactions');
    const snapshot = useSnapshotImport(accountId, rawCSVText, headers, previewRows, userId, fileName);

    return (
        <div className="space-y-8">
            {/* Header */}
            <div className="flex items-center gap-3">
                <Camera className="text-brand" size={28} />
                <div>
                    <h2 className="text-xl font-bold text-primary">{t('snapshotWizard.title')}</h2>
                    <p className="text-secondary text-sm">{t('snapshotWizard.subtitle', { accountName })}</p>
                </div>
            </div>

            {/* Error Banner */}
            {snapshot.error && (
                <div className="bg-error/10 border border-error/20 rounded-xl p-4 flex items-center gap-3">
                    <AlertCircle className="text-error" size={20} />
                    <span className="text-error">{snapshot.error}</span>
                </div>
            )}

            {/* Loading */}
            {snapshot.isLoading && (
                <div className="fixed inset-0 bg-canvas/80 z-50 flex items-center justify-center backdrop-blur-xs">
                    <div className="text-center">
                        <div className="w-12 h-12 border-4 border-brand border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                        <p className="text-primary">{t('common:labels.processing')}</p>
                    </div>
                </div>
            )}

            {snapshot.step !== 'complete' && <DuplicateFileBanner batch={snapshot.existingBatch ?? existingBatch} />}

            {/* Step Content: each step fades in as it opens */}
            <div key={snapshot.step} className="animate-fade-in-up">
                {snapshot.step === 'mapping' && (
                    <SnapshotMappingStep snapshot={snapshot} headers={headers} previewRows={previewRows} />
                )}

                {snapshot.step === 'options' && (
                    <SnapshotOptionsStep snapshot={snapshot} />
                )}

                {snapshot.step === 'preview' && (
                    <SnapshotPreviewStep snapshot={snapshot} />
                )}

                {snapshot.step === 'complete' && (
                    <SnapshotCompleteStep snapshot={snapshot} onComplete={onComplete} />
                )}
            </div>

            {/* Navigation */}
            {snapshot.step !== 'complete' && (
                <div className="flex justify-between pt-8 border-t border-subtle">
                    <Button
                        variant="secondary"
                        onClick={snapshot.step === 'mapping' ? onBack : snapshot.goBack}
                    >
                        {t('common:buttons.back')}
                    </Button>

                    {snapshot.step === 'mapping' && (
                        <Button onClick={snapshot.proceedToOptions} disabled={!snapshot.isValidMapping}>
                            {t('common:buttons.next')} <ArrowRight size={18} className="ml-2" />
                        </Button>
                    )}

                    {snapshot.step === 'options' && (
                        <Button onClick={snapshot.analyzeAndPreview}>
                            {t('snapshotWizard.buttons.analyze')} <ArrowRight size={18} className="ml-2" />
                        </Button>
                    )}

                    {snapshot.step === 'preview' && (
                        <Button onClick={snapshot.commitImport} disabled={!snapshot.canCommit}>
                            {t('snapshotWizard.buttons.importPositions')}
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
};

// ============================================================================
// STEP 1: MAPPING
// ============================================================================

const SnapshotMappingStep: React.FC<{
    snapshot: ReturnType<typeof useSnapshotImport>;
    headers: string[];
    previewRows: string[][];
}> = ({ snapshot, headers, previewRows }) => {
    const { t } = useTranslation('transactions');

    const getMappedValue = (row: string[], field: string): string => {
        const mapping = snapshot.mappings[field as keyof typeof snapshot.mappings];
        if (mapping === undefined) return t('snapshotWizard.common.emptyValue');
        const idx = typeof mapping === 'number' ? mapping : headers.indexOf(mapping as string);
        return idx >= 0 && row[idx] ? row[idx] : t('snapshotWizard.common.emptyValue');
    };

    return (
        <div className="space-y-6">
            {/* Info Banner */}
            <div className="bg-brand/10 border border-brand/20 rounded-xl p-4">
                <h3 className="text-brand font-medium mb-2">{t('snapshotWizard.mapping.title')}</h3>
                <p className="text-secondary text-sm">
                    {t('snapshotWizard.mapping.description')}
                </p>
            </div>

            <MappingProfilesPanel
                templates={snapshot.mappingTemplates}
                selectedId={snapshot.selectedTemplateId}
                suggestedId={snapshot.suggestedTemplateId}
                canSave={!!snapshot.isValidMapping}
                onApply={snapshot.applyTemplate}
                onSave={snapshot.saveAsTemplate}
                onDelete={snapshot.deleteTemplate}
                onRename={snapshot.renameTemplate}
            />

            {/* Mapping Grid */}
            <div className="bg-card border border-subtle rounded-xl p-6 shadow-xs">
                <h3 className="text-lg font-bold text-primary mb-4">{t('snapshotWizard.mapping.fieldsTitle')}</h3>

                <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                    {SNAPSHOT_MAPPABLE_FIELDS.map(field => (
                        <div key={field.key} className="space-y-1">
                            <label className="flex items-center gap-1 text-xs font-bold text-secondary uppercase">
                                {t(field.labelKey)}
                                {field.required && <span className="text-error">*</span>}
                            </label>
                            <select
                                value={snapshot.mappings[field.key as keyof typeof snapshot.mappings] as string || ''}
                                onChange={e => snapshot.setMapping(field.key as keyof typeof snapshot.mappings, e.target.value || undefined)}
                                className={`w-full bg-subtle border text-primary text-sm rounded-lg p-2.5 focus:ring-primary focus:border-primary ${field.required && !snapshot.mappings[field.key as keyof typeof snapshot.mappings]
                                    ? 'border-error/50'
                                    : 'border-subtle'
                                    }`}
                            >
                                <option value="">{t('snapshotWizard.mapping.notMappedOption')}</option>
                                {headers.map(h => (
                                    <option key={h} value={h}>{h}</option>
                                ))}
                            </select>
                            {field.hintKey && (
                                <p className="text-xs text-secondary">{t(field.hintKey)}</p>
                            )}
                        </div>
                    ))}
                </div>

                {/* Validation message */}
                {!snapshot.isValidMapping && (
                    <p className="text-warning text-sm mt-4">
                        <AlertTriangle size={14} className="inline mr-1" />
                        {t('snapshotWizard.mapping.validation')}
                    </p>
                )}
            </div>

            {/* Preview */}
            {previewRows.length > 0 && (
                <div className="bg-card border border-subtle rounded-xl overflow-hidden shadow-xs">
                    <div className="px-4 py-3 border-b border-subtle bg-subtle/50">
                        <h3 className="text-sm font-bold text-primary">{t('snapshotWizard.preview.title')}</h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-subtle text-xs uppercase text-secondary">
                                <tr>
                                    <th className="px-4 py-2">{t('snapshotWizard.preview.table.symbol')}</th>
                                    <th className="px-4 py-2">{t('snapshotWizard.preview.table.isin')}</th>
                                    <th className="px-4 py-2 text-right">{t('snapshotWizard.preview.table.quantity')}</th>
                                    <th className="px-4 py-2 text-right">{t('snapshotWizard.preview.table.avgPrice')}</th>
                                    <th className="px-4 py-2">{t('snapshotWizard.preview.table.date')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-subtle">
                                {previewRows.slice(0, 5).map((row, idx) => (
                                    <tr key={idx} className="text-secondary">
                                        <td className="px-4 py-2 font-bold text-primary">{getMappedValue(row, 'assetSymbol')}</td>
                                        <td className="px-4 py-2 font-mono text-xs">{getMappedValue(row, 'assetIsin')}</td>
                                        <td className="px-4 py-2 text-right font-mono">{getMappedValue(row, 'quantity')}</td>
                                        <td className="px-4 py-2 text-right font-mono">{getMappedValue(row, 'avgPrice')}</td>
                                        <td className="px-4 py-2 text-secondary">{getMappedValue(row, 'purchaseDate')}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
};

// ============================================================================
// STEP 2: OPTIONS
// ============================================================================

const SnapshotOptionsStep: React.FC<{
    snapshot: ReturnType<typeof useSnapshotImport>;
}> = ({ snapshot }) => {
    const { t } = useTranslation('transactions');

    return (
        <div className="max-w-2xl mx-auto space-y-6">
            <div className="bg-card border border-subtle rounded-xl p-6 shadow-xs">
                <h3 className="text-lg font-bold text-primary mb-4">{t('snapshotWizard.options.title')}</h3>

                <div className="space-y-4">
                    {/* Snapshot Only */}
                    <button
                        onClick={() => snapshot.setGenerateSyntheticTransactions(false)}
                        className={`w-full p-6 rounded-xl border-2 transition-all text-left ${!snapshot.generateSyntheticTransactions
                            ? 'border-brand bg-brand/10'
                            : 'border-subtle bg-subtle hover:bg-card-hover'
                            }`}
                    >
                        <div className="flex items-start gap-4">
                            <div className={`p-2 rounded-lg ${!snapshot.generateSyntheticTransactions ? 'bg-brand/20' : 'bg-card-hover'}`}>
                                <Camera className={!snapshot.generateSyntheticTransactions ? 'text-brand' : 'text-secondary'} size={24} />
                            </div>
                            <div>
                                <h4 className="text-primary font-bold">{t('snapshotWizard.options.snapshotOnlyTitle')}</h4>
                                <p className="text-secondary text-sm mt-1">
                                    {t('snapshotWizard.options.snapshotOnlyDescription')}
                                </p>
                                <p className="text-secondary text-xs mt-2">
                                    {t('snapshotWizard.options.snapshotOnlyBestFor')}
                                </p>
                            </div>
                        </div>
                    </button>

                    {/* Generate Transactions */}
                    <button
                        onClick={() => snapshot.setGenerateSyntheticTransactions(true)}
                        className={`w-full p-6 rounded-xl border-2 transition-all text-left ${snapshot.generateSyntheticTransactions
                            ? 'border-brand bg-brand/10'
                            : 'border-subtle bg-subtle hover:bg-card-hover'
                            }`}
                    >
                        <div className="flex items-start gap-4">
                            <div className={`p-2 rounded-lg ${snapshot.generateSyntheticTransactions ? 'bg-brand/20' : 'bg-card-hover'}`}>
                                <ListChecks className={snapshot.generateSyntheticTransactions ? 'text-brand' : 'text-secondary'} size={24} />
                            </div>
                            <div>
                                <h4 className="text-primary font-bold">{t('snapshotWizard.options.syntheticTitle')}</h4>
                                <p className="text-secondary text-sm mt-1">
                                    {t('snapshotWizard.options.syntheticDescription')}
                                </p>
                                <p className="text-secondary text-xs mt-2">
                                    {t('snapshotWizard.options.syntheticBestFor')}
                                </p>
                            </div>
                        </div>
                    </button>
                </div>
            </div>

            {/* Close assets absent from the file */}
            <label className="flex items-start gap-3 bg-card border border-subtle rounded-xl p-4 shadow-xs cursor-pointer">
                <input
                    type="checkbox"
                    checked={snapshot.closeMissingAssets}
                    onChange={e => snapshot.setCloseMissingAssets(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded-sm border-subtle bg-subtle text-primary focus:ring-primary"
                />
                <span>
                    <span className="block text-primary font-medium">{t('snapshotWizard.options.closeMissingTitle')}</span>
                    <span className="block text-secondary text-sm mt-1">{t('snapshotWizard.options.closeMissingDescription')}</span>
                </span>
            </label>

            {/* Info */}
            {snapshot.generateSyntheticTransactions && (
                <div className="bg-info/10 border border-info/20 rounded-xl p-4 text-info text-sm">
                    <AlertTriangle size={16} className="inline mr-2" />
                    {t('snapshotWizard.options.syntheticInfo')}
                </div>
            )}
        </div>
    );
};

// ============================================================================
// STEP 3: PREVIEW
// ============================================================================

const SnapshotPreviewStep: React.FC<{
    snapshot: ReturnType<typeof useSnapshotImport>;
}> = ({ snapshot }) => {
    const { t } = useTranslation('transactions');
    const { user } = useAuth();
    const locale = user?.preferences?.language === 'fr' ? 'fr-FR' : 'en-US';
    const currency = user?.preferences?.currency || 'USD';

    const invalidPositions = snapshot.parsedPositions.filter(p => p.status === 'error');
    const diffs = snapshot.reconciliationResult?.diffs ?? [];
    const closures = diffs.filter(d => d.isClosure).length;
    const investedBefore = diffs.reduce((sum, d) => sum + parseFloat(d.oldTotalCost), 0);
    const investedAfter = diffs.reduce((sum, d) => sum + parseFloat(d.newTotalCost), 0);
    const stats = snapshot.reconciliationResult?.stats;

    return (
        <div className="space-y-6">
            {/* Stats */}
            {stats && (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                    <StatCard label={t('snapshotWizard.reconciliation.stats.newAssets')} value={stats.newAssets} icon={Plus} tone="brand" />
                    <StatCard label={t('snapshotWizard.reconciliation.stats.increased')} value={stats.increasePositions} icon={TrendingUp} tone="positive" />
                    <StatCard label={t('snapshotWizard.reconciliation.stats.decreased')} value={stats.decreasePositions - closures} icon={TrendingDown} tone="warning" />
                    <StatCard label={t('snapshotWizard.reconciliation.stats.closed')} value={closures} icon={XCircle} tone="negative" />
                    <StatCard label={t('snapshotWizard.reconciliation.stats.unchanged')} value={stats.unchangedPositions} icon={Minus} tone="neutral" />
                </div>
            )}

            {/* Invested before / after */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-card border border-subtle rounded-xl p-4 shadow-xs">
                    <span className="text-xs font-bold text-secondary uppercase">{t('snapshotWizard.reconciliation.investedBefore')}</span>
                    <div className="text-xl font-bold text-primary mt-1 font-mono">{formatCurrency(investedBefore, currency, locale)}</div>
                </div>
                <div className="bg-card border border-subtle rounded-xl p-4 shadow-xs">
                    <span className="text-xs font-bold text-secondary uppercase">{t('snapshotWizard.reconciliation.investedAfter')}</span>
                    <div className="text-xl font-bold text-primary mt-1 font-mono">{formatCurrency(investedAfter, currency, locale)}</div>
                </div>
            </div>

            {/* The assets of the file: same review and corrections as a history import */}
            <ImportAssetsTable
                instruments={snapshot.instruments}
                onUpdate={snapshot.updateInstrument}
                preview={snapshot.previewInstrumentIssues}
            />

            {/* Reconciliation Table */}
            <div className="bg-card border border-subtle rounded-xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-subtle bg-subtle/50">
                    <h3 className="text-sm font-bold text-primary">{t('snapshotWizard.reconciliation.title')}</h3>
                    <p className="text-xs text-secondary mt-1">
                        {snapshot.generateSyntheticTransactions
                            ? t('snapshotWizard.reconciliation.syntheticHint')
                            : t('snapshotWizard.reconciliation.replaceHint')}
                    </p>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-subtle text-xs uppercase text-secondary">
                            <tr>
                                <th className="px-4 py-3">{t('snapshotWizard.reconciliation.table.asset')}</th>
                                <th className="px-4 py-3 text-right">{t('snapshotWizard.reconciliation.table.quantity')}</th>
                                <th className="px-4 py-3 text-right">{t('snapshotWizard.reconciliation.table.delta')}</th>
                                <th className="px-4 py-3 text-right">{t('snapshotWizard.reconciliation.table.avgPrice')}</th>
                                <th className="px-4 py-3 text-right">{t('snapshotWizard.reconciliation.table.investedDelta')}</th>
                                <th className="px-4 py-3 text-center">{t('snapshotWizard.reconciliation.table.action')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-subtle">
                            {diffs.map(diff => (
                                <ReconciliationRow key={`${diff.assetKey}-${diff.isClosure}`} diff={diff} currency={currency} locale={locale} />
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Rows rejected by the parser */}
            {invalidPositions.length > 0 && (
                <div className="bg-card border border-negative/30 rounded-xl overflow-hidden shadow-xs">
                    <div className="px-4 py-3 border-b border-subtle bg-negative-subtle">
                        <h3 className="text-sm font-bold text-negative">
                            {t('snapshotWizard.preview.invalidRows', { count: invalidPositions.length })}
                        </h3>
                    </div>
                    <ul className="divide-y divide-subtle text-sm">
                        {invalidPositions.map(pos => (
                            <li key={pos.id} className="px-4 py-2 flex flex-wrap gap-2">
                                <span className="font-mono text-secondary">{t('snapshotWizard.preview.rowNumber', { row: pos.rowIndex + 1 })}</span>
                                <span className="font-bold text-primary">{pos.position.displayName}</span>
                                <span className="text-negative">{pos.errors.map(e => formatFieldError(t, e)).join(', ')}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
};

type StatTone = 'brand' | 'positive' | 'warning' | 'negative' | 'neutral';

const STAT_TONE_CLASSES: Record<StatTone, string> = {
    brand: 'text-brand',
    positive: 'text-positive',
    warning: 'text-warning',
    negative: 'text-negative',
    neutral: 'text-secondary'
};

const StatCard: React.FC<{ label: string; value: number; icon: React.ElementType; tone: StatTone }> = ({
    label, value, icon: Icon, tone
}) => (
    <div className="bg-card border border-subtle rounded-xl p-4 shadow-xs">
        <span className="text-xs font-bold text-secondary uppercase">{label}</span>
        <div className="flex items-center gap-2 mt-1">
            <Icon className={STAT_TONE_CLASSES[tone]} size={20} />
            <span className={`text-2xl font-bold ${STAT_TONE_CLASSES[tone]}`}>{value}</span>
        </div>
    </div>
);

const formatQty = (value: string, locale: string): string =>
    parseFloat(value).toLocaleString(locale, { maximumFractionDigits: 8 });

const ReconciliationRow: React.FC<{ diff: ReconciliationDiff; currency: string; locale: string }> = ({ diff, currency, locale }) => {
    const { t } = useTranslation('transactions');
    const deltaQty = parseFloat(diff.deltaQty);
    const deltaCost = parseFloat(diff.deltaTotalCost);
    const isNew = parseFloat(diff.oldQty) === 0 && diff.direction === 'increase';

    let actionKey = 'snapshotWizard.reconciliation.actions.unchanged';
    let actionClass = 'bg-subtle text-secondary';
    if (diff.syntheticType !== 'NONE') {
        if (diff.isClosure) { actionKey = 'snapshotWizard.reconciliation.actions.close'; actionClass = 'bg-negative-subtle text-negative'; }
        else if (isNew) { actionKey = 'snapshotWizard.reconciliation.actions.new'; actionClass = 'bg-brand/10 text-brand'; }
        else if (diff.direction === 'increase') { actionKey = 'snapshotWizard.reconciliation.actions.increase'; actionClass = 'bg-positive-subtle text-positive'; }
        else if (diff.direction === 'decrease') { actionKey = 'snapshotWizard.reconciliation.actions.decrease'; actionClass = 'bg-warning-subtle text-warning'; }
        else { actionKey = 'snapshotWizard.reconciliation.actions.costBasis'; actionClass = 'bg-brand/10 text-brand'; }
    }

    return (
        <tr className={diff.isClosure ? 'bg-negative-subtle' : ''}>
            <td className="px-4 py-3">
                <span className="font-bold text-primary">{diff.displayName}</span>
                {diff.assetIsin && <span className="block text-xs text-secondary font-mono">{diff.assetIsin}</span>}
                {diff.validationMessage && (
                    <span className="flex items-center gap-1 text-xs text-warning mt-1">
                        <AlertTriangle size={12} /> {t(diff.validationMessage)}
                    </span>
                )}
            </td>
            <td className="px-4 py-3 text-right font-mono whitespace-nowrap">
                <span className="text-secondary">{isNew ? t('snapshotWizard.common.emptyValue') : formatQty(diff.oldQty, locale)}</span>
                <span className="text-secondary mx-1" aria-hidden="true">→</span>
                <span className="text-primary">{formatQty(diff.newQty, locale)}</span>
            </td>
            <td className={`px-4 py-3 text-right font-mono ${deltaQty > 0 ? 'text-positive' : deltaQty < 0 ? 'text-warning' : 'text-secondary'}`}>
                {deltaQty > 0 ? '+' : ''}{formatQty(diff.deltaQty, locale)}
            </td>
            <td className="px-4 py-3 text-right font-mono whitespace-nowrap">
                <span className="text-secondary">{isNew ? t('snapshotWizard.common.emptyValue') : formatCurrency(parseFloat(diff.oldAvgPrice), currency, locale)}</span>
                <span className="text-secondary mx-1" aria-hidden="true">→</span>
                <span className="text-primary">{diff.isClosure ? t('snapshotWizard.common.emptyValue') : formatCurrency(parseFloat(diff.newAvgPrice), currency, locale)}</span>
            </td>
            <td className="px-4 py-3 text-right font-mono text-primary">
                {deltaCost > 0 ? '+' : ''}{formatCurrency(deltaCost, currency, locale)}
            </td>
            <td className="px-4 py-3 text-center">
                <span className={`px-2 py-1 rounded-sm text-xs font-bold ${actionClass}`}>{t(actionKey)}</span>
            </td>
        </tr>
    );
};

// ============================================================================
// STEP 4: COMPLETE
// ============================================================================

const SnapshotCompleteStep: React.FC<{
    snapshot: ReturnType<typeof useSnapshotImport>;
    onComplete: () => void;
}> = ({ snapshot, onComplete }) => {
    const { t } = useTranslation('transactions');
    const { refreshData } = useData();

    return (
        <div className="max-w-2xl mx-auto text-center space-y-8">
            <div className="w-20 h-20 bg-success/20 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle className="text-success" size={48} />
            </div>

            <div>
                <h2 className="text-3xl font-bold text-primary mb-2">{t('snapshotWizard.complete.title')}</h2>
                <p className="text-secondary">
                    {t('snapshotWizard.complete.success', { count: snapshot.completedBatch?.transactionCount || 0 })}
                </p>
            </div>

            {snapshot.completedBatch && (
                <div className="bg-card border border-subtle rounded-xl p-6 text-left shadow-xs">
                    <h3 className="text-sm font-bold text-secondary uppercase mb-4">{t('snapshotWizard.complete.summaryTitle')}</h3>
                    <dl className="space-y-2 text-sm">
                        <div className="flex justify-between">
                            <dt className="text-secondary">{t('snapshotWizard.complete.batchId')}</dt>
                            <dd className="text-primary font-mono">{snapshot.completedBatch.id}</dd>
                        </div>
                        <div className="flex justify-between">
                            <dt className="text-secondary">{t('snapshotWizard.complete.positions')}</dt>
                            <dd className="text-primary">{snapshot.completedBatch.transactionCount}</dd>
                        </div>
                        <div className="flex justify-between">
                            <dt className="text-secondary">{t('snapshotWizard.complete.mode')}</dt>
                            <dd className="text-primary">
                                {snapshot.generateSyntheticTransactions
                                    ? t('snapshotWizard.complete.withSynthetic')
                                    : t('snapshotWizard.complete.snapshotOnly')}
                            </dd>
                        </div>
                    </dl>
                </div>
            )}

            <div className="flex justify-center gap-4">
                <Link to="/" onClick={() => { refreshData(); }}>
                    <Button size="lg">{t('snapshotWizard.complete.goToDashboard')}</Button>
                </Link>
                <Button variant="secondary" size="lg" onClick={async () => {
                    await refreshData();
                    onComplete();
                }}>
                    {t('snapshotWizard.complete.importMore')}
                </Button>
            </div>
        </div>
    );
};

export default SnapshotWizard;

/**
 * Universal Import Wizard
 * 
 * 5-step flow for importing financial data:
 * 1. Context Selection (Institute → Account → Mode)
 * 2. File Upload
 * 3. Column Mapping
 * 4. Staging Area (Validation & Editing)
 * 5. Completion
 */

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AddManualAssetDialog } from '../components/positions/AddManualAssetDialog';
import Button from '../components/Button';
import Pager from '../components/ui/Pager';
import { ImportAssetsTable } from '../components/import/ImportAssetsTable';
import { AccountKind, accountKindToFields, accountKindsFor, fieldsToAccountKind } from '../constants/accountKinds';
import { getJurisdiction, normalizeFiscalProfile } from '../services/tax/jurisdictions';
import SnapshotWizard from '../components/SnapshotWizard';
import CashImportWizard from '../components/CashImportWizard';
import ManualEntryForm from '../components/import/ManualEntryForm';
import {
  Upload,
  FileText,
  AlertCircle,
  CheckCircle,
  X,
  ArrowRight,
  Trash2,
  AlertTriangle,
  Building2,
  Settings2,
  Wallet,
  History,
  Camera,
  Plus,
  Download,
  Save,
  ChevronDown,
  Edit3,
  Check,
  Globe,
  CheckCircle2,
  Landmark,
  PiggyBank,
  PenLine,
  TrendingUp
} from 'lucide-react';
import { useImportWizard, WizardStep } from '../hooks/importHooks';
import { movesBeside } from '../services/import/importManager';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { AppThinkingOrb } from '../components/ui/AppThinkingOrb';
import DetectedFormatPanel from '../components/import/DetectedFormatPanel';
import DuplicateFileBanner from '../components/import/DuplicateFileBanner';
import ColumnMappingTable from '../components/import/ColumnMappingTable';
import MappedPreview from '../components/import/MappedPreview';
import MappingProfilesPanel from '../components/import/MappingProfilesPanel';
import { formatFieldError } from '../components/import/formatFieldError';
import { InstituteType } from '../types';
import { useTranslation } from 'react-i18next';
import { homeCountryFor, INSTITUTION_COUNTRIES } from '../constants/institutionCountries';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

type AddTab = 'flow' | 'asset';
const ADD_TABS: readonly AddTab[] = ['flow', 'asset'];

/**
 * One place to add anything (TGLA-331): import a file or enter a brokerage trade, or add an asset held outside
 * the market (coins, property, objects…), which used to be a pop-up of the Positions page. `?tab=asset` opens
 * the second tab directly.
 */
const ImportWizard: React.FC = () => {
  const { t } = useTranslation('transactions');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: AddTab = searchParams.get('tab') === 'asset' ? 'asset' : 'flow';
  const select = (next: AddTab): void => {
    const params = new URLSearchParams(searchParams);
    if (next === 'flow') params.delete('tab'); else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };
  return (
    <div className="py-8 space-y-6">
      <div role="tablist" aria-label={t('importWizard.tabs.label')} className="inline-flex flex-wrap gap-1 rounded-xl bg-subtle p-1 border border-subtle">
        {ADD_TABS.map(entry => (
          <button
            key={entry}
            type="button"
            role="tab"
            aria-selected={tab === entry}
            onClick={() => select(entry)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${tab === entry ? 'bg-card text-primary border border-subtle' : 'text-secondary hover:text-primary'}`}
          >
            {t(`importWizard.tabs.${entry}`)}
          </button>
        ))}
      </div>
      {tab === 'asset' ? <AddAssetTab onDone={() => navigate('/positions')} /> : <ImportFlow />}
    </div>
  );
};

const AddAssetTab: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const { t } = useTranslation('portfolio');
  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-subtle">
        <h1 className="text-3xl font-bold text-primary">{t('positions.addAsset.title')}</h1>
        <p className="text-secondary mt-1">{t('positions.addAsset.subtitle')}</p>
      </div>
      <AddManualAssetDialog variant="page" onClose={onDone} />
    </div>
  );
};

const ImportFlow: React.FC = () => {
  const { user } = useAuth();
  const { refreshData } = useData();
  const wizard = useImportWizard(user?.id || 'default-user');
  const { t } = useTranslation('transactions');
  // Reloaded as soon as the import is written: the user may leave by the menu, which reloads nothing (TGLA-376)
  const importTransactions = async (): Promise<void> => {
    if (await wizard.finalizeImport()) await refreshData();
  };
  // What the chosen account takes (Epic E52): a checking account its bank operations; a savings account its
  // operations or its current balance; any other account trades and holdings
  const [cashChoice, setCashChoice] = useState<CashChoice>('operations');
  const accountType = wizard.selectedAccount?.type;
  const cashAccountSelected = isCashAccount(accountType);
  const cashOperations = accountType === 'checking' || (accountType === 'savings' && cashChoice === 'operations');
  const cashBalanceWizard = accountType === 'savings' && cashChoice === 'balance' && wizard.step >= 2;
  // Bank operations are a history import, never a snapshot of holdings
  const { importMode, setImportMode } = wizard;
  useEffect(() => {
    if (cashOperations && importMode !== 'history') setImportMode('history');
  }, [cashOperations, importMode, setImportMode]);

  // For snapshot mode, show dedicated SnapshotWizard from step 3 onwards
  const showSnapshotWizard = wizard.importMode === 'snapshot' &&
    wizard.step >= 3 &&
    wizard.rawCSVText &&
    wizard.selectedAccountId;

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4 mb-8 pb-4 border-b border-subtle">
        <div>
          <h1 className="text-3xl font-bold text-primary">{t('importWizard.title')}</h1>
          <p className="text-secondary mt-1">
            {wizard.step === 1 && t('importWizard.stepDescription.context')}
            {wizard.step === 2 && t('importWizard.stepDescription.upload')}
            {wizard.step === 3 && (wizard.importMode === 'snapshot'
              ? t('importWizard.stepDescription.mappingSnapshot')
              : t('importWizard.stepDescription.mappingHistory'))}
            {wizard.step === 4 && t('importWizard.stepDescription.review')}
            {wizard.step === 5 && t('importWizard.stepDescription.complete')}
          </p>
        </div>
        {!showSnapshotWizard && <StepIndicator currentStep={wizard.step} />}
      </div>

      {/* Bank statement: the lines become operations of a checking or savings account, never trades (Epic E52) */}
      {cashAccountSelected && cashOperations && wizard.step >= 2 && wizard.step <= 4 && (
        <div className="mb-6 flex items-start gap-3 p-4 rounded-xl bg-brand/10 border border-brand/30 text-sm" role="note">
          <Landmark size={20} className="text-brand shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-primary">{t('importWizard.bankImport.title')}</p>
            <p className="text-secondary">{t('importWizard.bankImport.body')}</p>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {wizard.error && !showSnapshotWizard && (
        <div className="bg-error/10 border border-error/20 rounded-xl p-4 mb-6 flex items-center gap-3">
          <AlertCircle className="text-error" size={20} />
          <span className="text-error">{wizard.error}</span>
          <button onClick={() => wizard.goToStep(wizard.step)} className="ml-auto text-tertiary hover:text-primary">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Loading Overlay */}
      {wizard.isLoading && !showSnapshotWizard && (
        <div className="fixed inset-0 bg-canvas/80 z-50 flex items-center justify-center backdrop-blur-xs">
          <div className="text-center">
            <AppThinkingOrb state="searching" size={64} className="mx-auto mb-4" label={t('common:labels.processing')} />
            <p className="text-primary">{t('common:labels.processing')}</p>
          </div>
        </div>
      )}

      {/* Step Content */}
      {/* Keyed by step and flow: every step change plays the entrance, like the rest of the app */}
      <div key={cashBalanceWizard ? 'cash' : showSnapshotWizard ? 'snapshot' : `step-${wizard.step}`}
        className="min-h-[450px] animate-fade-in-up">
        {/* Route to Cash Import Wizard if Cash Account is selected */}
        {cashBalanceWizard ? (
          <CashImportWizard
            accountId={wizard.selectedAccountId!}
            accountName={wizard.selectedAccount?.name ?? ''}
            defaultCurrency={wizard.selectedAccount?.defaultCurrency ?? 'EUR'}
            onBack={wizard.goBack}
            onChooseOperations={() => setCashChoice('operations')}
          />
        ) : showSnapshotWizard ? (
          <SnapshotWizard
            accountId={wizard.selectedAccountId!}
            accountName={wizard.selectedAccount?.name || t('importWizard.fallbackAccount')}
            rawCSVText={wizard.rawCSVText}
            headers={wizard.headers}
            previewRows={wizard.previewRows}
            existingBatch={wizard.existingBatch}
            userId={user?.id || 'default-user'}
            fileName={wizard.file?.name}
            onBack={() => wizard.goToStep(2)}
            onComplete={wizard.reset}
          />
        ) : (
          <>
            {wizard.step === 1 && <Step1ContextSelection wizard={wizard} cashChoice={cashChoice} onCashChoice={setCashChoice} />}
            {wizard.step === 2 && <Step2FileUpload wizard={wizard} />}
            {wizard.step === 3 && wizard.importMode === 'history' && <Step3Mapping wizard={wizard} />}
            {wizard.step === 4 && <Step4StagingArea wizard={wizard} />}
            {wizard.step === 5 && <Step5Complete wizard={wizard} />}
          </>
        )}
      </div>

      {/* Navigation Footer - only for history mode after step 2 */}
      {!showSnapshotWizard && wizard.step > 1 && wizard.step < 5 && (
        <div className="flex justify-between mt-12 pt-8 border-t border-subtle">
          <Button variant="secondary" size="lg" onClick={wizard.goBack}>
            {t('common:buttons.back')}
          </Button>

          {wizard.step === 3 && wizard.importMode === 'history' && (
            <Button
              size="lg"
              onClick={wizard.analyzeData}
              disabled={!wizard.isValidMappingForAnalysis}
            >
              {t('importWizard.buttons.analyzeData')} <ArrowRight size={18} className="ml-2" />
            </Button>
          )}

          {wizard.step === 4 && (
            <Button
              size="lg"
              onClick={importTransactions}
              disabled={wizard.importableTxCount === 0}
            >
              {t('importWizard.buttons.importTransactions', { count: wizard.importableTxCount })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// STEP INDICATOR
// ============================================================================

const StepIndicator: React.FC<{ currentStep: WizardStep }> = ({ currentStep }) => {
  const { t } = useTranslation('transactions');
  const steps = [
    { num: 1, label: t('importWizard.steps.context') },
    { num: 2, label: t('importWizard.steps.upload') },
    { num: 3, label: t('importWizard.steps.mapping') },
    { num: 4, label: t('importWizard.steps.review') },
    { num: 5, label: t('importWizard.steps.done') }
  ];

  return (
    <div className="flex items-center gap-1 sm:gap-2 min-w-0 max-w-full">
      {steps.map((step, idx) => (
        <React.Fragment key={step.num}>
          <div className={`
            w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-sm font-bold
            ${currentStep === step.num ? 'bg-brand text-on-primary' :
              currentStep > step.num ? 'bg-success text-on-positive' :
                'bg-subtle text-secondary'}
          `}>
            {currentStep > step.num ? <Check size={14} /> : step.num}
          </div>
          {idx < steps.length - 1 && (
            <div className={`w-8 min-w-1 h-0.5 ${currentStep > step.num ? 'bg-success' : 'bg-subtle'}`} />
          )}
        </React.Fragment>
      ))}
    </div>
  );
};

// ============================================================================
// STEP 1: CONTEXT SELECTION
// ============================================================================


/** Accounts that hold bank operations (Epic E52). */
const isCashAccount = (type: string | undefined): boolean => type === 'checking' || type === 'savings';

/** What a savings account receives from a file: its operations, or its current balance. */
type CashChoice = 'operations' | 'balance';

/** What an account takes, shown on its card: bank operations, operations or balance, or trades and holdings. */
const accountTakes = (type: string | undefined): 'checking' | 'savings' | 'investment' =>
  type === 'checking' ? 'checking' : type === 'savings' ? 'savings' : 'investment';

/**
 * Step 1: where the file goes. Every account can be chosen; the screen then says what it takes: a checking account
 * its bank operations, a savings account its operations or its balance, any other account trades and holdings.
 */
const Step1ContextSelection: React.FC<{
  wizard: ReturnType<typeof useImportWizard>;
  cashChoice: CashChoice;
  onCashChoice: (choice: CashChoice) => void;
}> = ({ wizard, cashChoice, onCashChoice }) => {
  const { t } = useTranslation('transactions');
  const { user } = useAuth();
  // The wrappers offered follow the tax jurisdiction: CTO, PEA, AV, PER in France; GIA, ISA, LISA, SIPP in the UK
  const jurisdiction = normalizeFiscalProfile(user?.preferences?.fiscalProfile).jurisdiction;
  const taxModule = getJurisdiction(jurisdiction ?? 'FR');
  const accountKinds = accountKindsFor(jurisdiction);
  // Accounts abroad are listed on a form of their own in France only
  const declaresForeignAccounts = taxModule.forms.some(form => form.id === '3916');
  const [showNewInstitute, setShowNewInstitute] = useState(false);
  const [showNewAccount, setShowNewAccount] = useState(false);
  const [newInstituteName, setNewInstituteName] = useState('');
  const [newInstituteType, setNewInstituteType] = useState<InstituteType>('broker');
  const [newInstituteCountry, setNewInstituteCountry] = useState<string>(homeCountryFor(jurisdiction));
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountKind, setNewAccountKind] = useState<AccountKind>(accountKinds[0]);
  const takes = accountTakes(wizard.selectedAccount?.type);
  const [newAccountCurrency, setNewAccountCurrency] = useState<string>(taxModule.currency);
  // An investment account takes a file (history or snapshot) or one operation typed by hand (Epic E35)
  const [manualEntry, setManualEntry] = useState(false);

  const handleCreateInstitute = async () => {
    if (!newInstituteName.trim()) return;
    await wizard.createInstitute(newInstituteName.trim(), newInstituteType, newInstituteCountry);
    setShowNewInstitute(false);
    setNewInstituteName('');
    setNewInstituteCountry(homeCountryFor(jurisdiction));
  };

  const handleCreateAccount = async () => {
    if (!newAccountName.trim()) return;
    const { type, wrapperType } = accountKindToFields(newAccountKind);
    await wizard.createAccount(newAccountName.trim(), type, newAccountCurrency, wrapperType);
    setShowNewAccount(false);
    setNewAccountName('');
  };

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      {/* Institute Selection */}
      <div className="bg-card border border-subtle rounded-2xl p-6">
        <div className="flex items-center gap-3 mb-4">
          <Building2 className="text-brand" size={24} />
          <h2 className="text-lg font-bold text-primary flex-1">{t('importWizard.context.selectInstitution')}</h2>
          {/* Renaming or deleting institutions and accounts happens in Settings */}
          <Link to="/settings?tab=accounts" className="inline-flex items-center gap-1.5 text-xs font-medium text-brand hover:underline">
            <Settings2 size={14} aria-hidden="true" />
            {t('settings:accounts.importLink')}
          </Link>
        </div>

        {!showNewInstitute ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {wizard.institutes.map(inst => (
                <button
                  key={inst.id}
                  onClick={() => wizard.selectInstitute(inst.id)}
                  className={`p-4 rounded-xl border-2 transition-colors text-left flex flex-col justify-between ${wizard.selectedInstituteId === inst.id
                    ? 'border-brand bg-brand/10'
                    : 'border-subtle bg-subtle hover:bg-card-hover'
                    }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-primary font-medium truncate">{inst.name}</span>
                      {inst.country && (
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                          inst.country === 'FR'
                            ? 'bg-success/10 text-success border-success/20'
                            : 'bg-warning/10 text-warning border-warning/20'
                        }`}>
                          {inst.country}
                        </span>
                      )}
                    </div>
                    <span className="block text-xs text-secondary capitalize">{inst.type}</span>
                  </div>
                </button>
              ))}

              <button
                onClick={() => setShowNewInstitute(true)}
                className="p-4 rounded-xl border-2 border-dashed border-subtle hover:border-brand transition-colors flex flex-col items-center justify-center text-secondary hover:text-brand"
              >
                <Plus size={24} />
                <span className="text-sm mt-1">{t('importWizard.context.new')}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <input
              type="text"
              value={newInstituteName}
              onChange={e => setNewInstituteName(e.target.value)}
              placeholder={t('importWizard.context.institutionNamePlaceholder')}
              aria-label={t('importWizard.context.institutionName')}
              className="w-full bg-subtle border border-subtle text-primary rounded-lg p-3 focus:border-primary focus:ring-1 focus:ring-primary"
              autoFocus
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                aria-label={t('importWizard.context.institutionType')}
                value={newInstituteType}
                onChange={e => setNewInstituteType(e.target.value as InstituteType)}
                className="w-full bg-subtle border border-subtle text-primary rounded-lg p-3 focus:ring-primary focus:border-primary"
              >
                <option value="broker">{t('importWizard.context.instituteTypes.broker')}</option>
                <option value="bank">{t('importWizard.context.instituteTypes.bank')}</option>
                <option value="exchange">{t('importWizard.context.instituteTypes.exchange')}</option>
                <option value="wallet">{t('importWizard.context.instituteTypes.wallet')}</option>
                <option value="other">{t('importWizard.context.instituteTypes.other')}</option>
              </select>

              <select
                aria-label={t('importWizard.context.institutionCountry')}
                value={newInstituteCountry}
                onChange={e => setNewInstituteCountry(e.target.value)}
                className="w-full bg-subtle border border-subtle text-primary rounded-lg p-3 focus:ring-primary focus:border-primary"
              >
                {INSTITUTION_COUNTRIES.map(code => (
                  <option key={code} value={code}>{t(`importWizard.context.countries.${code}`)}</option>
                ))}
              </select>
            </div>

            {/* Foreign vs Domestic account indicator */}
            {declaresForeignAccounts && (newInstituteCountry === 'FR' ? (
              <div className="flex items-center gap-2.5 p-3 rounded-lg bg-success/10 border border-success/20 text-success text-xs font-medium">
                <CheckCircle2 size={16} className="shrink-0" />
                <span>{t('importWizard.context.domesticAccountBadge')}</span>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 p-3 rounded-lg bg-warning/10 border border-warning/20 text-warning text-xs font-medium">
                <Globe size={16} className="shrink-0" />
                <span>{t('importWizard.context.foreignAccountBadge')}</span>
              </div>
            ))}

            <div className="flex gap-2">
              <Button onClick={handleCreateInstitute} disabled={!newInstituteName.trim()}>
                {t('common:buttons.create')}
              </Button>
              <Button variant="secondary" onClick={() => setShowNewInstitute(false)}>
                {t('common:buttons.cancel')}
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Account Selection */}
      {wizard.selectedInstituteId && (
        <div className="bg-card border border-subtle rounded-2xl p-6 animate-fade-in">
          <div className="flex items-center gap-3 mb-4">
            <Wallet className="text-success" size={24} />
            <h2 className="text-lg font-bold text-primary">{t('importWizard.context.selectAccount')}</h2>
          </div>

          {!showNewAccount ? (
            <div className="space-y-4">
              {wizard.accounts.length === 0 ? (
                <p className="text-secondary text-sm">{t('importWizard.context.noAccounts')}</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {wizard.accounts.map(acc => {
                    const kind = accountTakes(acc.type);
                    const KindIcon = kind === 'checking' ? Landmark : kind === 'savings' ? PiggyBank : TrendingUp;
                    return (
                      <button
                        key={acc.id}
                        onClick={() => wizard.selectAccount(acc.id)}
                        className={`p-4 rounded-xl border-2 transition-colors text-left ${wizard.selectedAccountId === acc.id
                          ? 'border-success bg-success/10'
                          : 'border-subtle bg-subtle hover:bg-card-hover'
                          }`}
                      >
                        <span className="text-primary font-medium">{acc.name}</span>
                        <span className="block text-xs text-secondary mt-1">
                          {acc.defaultCurrency} · {t(`importWizard.context.accountKinds.${fieldsToAccountKind(acc.type, acc.wrapperType)}`)}
                        </span>
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-tertiary mt-2">
                          <KindIcon size={14} aria-hidden="true" /> {t(`importWizard.accountTakes.${kind}.short`)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <button
                onClick={() => setShowNewAccount(true)}
                className="flex items-center gap-2 text-brand hover:text-brand/80 text-sm"
              >
                <Plus size={16} /> {t('importWizard.context.createNewAccount')}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <input
                type="text"
                value={newAccountName}
                onChange={e => setNewAccountName(e.target.value)}
                placeholder={t('importWizard.context.accountNamePlaceholder')}
                aria-label={t('importWizard.context.accountName')}
                className="w-full bg-subtle border border-subtle text-primary rounded-lg p-3 focus:border-primary focus:ring-primary"
                autoFocus
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-account-kind" className="block text-xs font-medium text-secondary mb-1">
                    {t('importWizard.context.accountKindLabel')}
                  </label>
                  <select
                    id="new-account-kind"
                    value={newAccountKind}
                    onChange={e => setNewAccountKind(e.target.value as AccountKind)}
                    className="w-full bg-subtle border border-subtle text-primary rounded-lg p-3 focus:ring-primary focus:border-primary"
                  >
                    {accountKinds.map(kind => (
                      <option key={kind} value={kind}>{t(`importWizard.context.accountKinds.${kind}`)}</option>
                    ))}
                  </select>
                  <p className="text-xs text-tertiary mt-1">{t('importWizard.context.accountKindHint')}</p>
                </div>
                <div>
                  <label htmlFor="new-account-currency" className="block text-xs font-medium text-secondary mb-1">
                    {t('importWizard.context.currencyLabel')}
                  </label>
                  <select
                    id="new-account-currency"
                    value={newAccountCurrency}
                    onChange={e => setNewAccountCurrency(e.target.value)}
                    className="w-full bg-subtle border border-subtle text-primary rounded-lg p-3 focus:ring-primary focus:border-primary"
                  >
                    <option value="EUR">EUR</option>
                    <option value="USD">USD</option>
                    <option value="GBP">GBP</option>
                    <option value="USDT">USDT</option>
                    <option value="BTC">BTC</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-2">
                <Button onClick={handleCreateAccount} disabled={!newAccountName.trim()}>
                  {t('common:buttons.create')}
                </Button>
                <Button variant="secondary" onClick={() => setShowNewAccount(false)}>
                  {t('common:buttons.cancel')}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* What a checking or savings account takes (Epic E52) */}
      {wizard.selectedAccountId && takes !== 'investment' && (
        <div className="bg-card border border-subtle rounded-2xl p-6 animate-fade-in space-y-4" aria-label={t('importWizard.accountTakes.title')} role="region">
          <div className="flex items-center gap-3">
            {takes === 'checking' ? <Landmark className="text-brand" size={24} /> : <PiggyBank className="text-brand" size={24} />}
            <h2 className="text-lg font-bold text-primary">{t(`importWizard.accountTakes.${takes}.title`)}</h2>
          </div>
          <p className="text-sm text-secondary">{t(`importWizard.accountTakes.${takes}.body`)}</p>
          {takes === 'savings' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(['operations', 'balance'] as const).map(choice => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={cashChoice === choice}
                  onClick={() => onCashChoice(choice)}
                  className={`p-4 rounded-2xl border-2 text-left transition-colors ${cashChoice === choice ? 'border-brand bg-brand/10' : 'border-subtle bg-subtle hover:bg-card-hover'}`}
                >
                  <span className="block font-semibold text-primary">{t(`importWizard.accountTakes.savings.${choice}`)}</span>
                  <span className="block text-xs text-secondary mt-1">{t(`importWizard.accountTakes.savings.${choice}Hint`)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Import Mode - investment and other accounts: trades and holdings */}
      {wizard.selectedAccountId && takes === 'investment' && (
        <div className="bg-card border border-subtle rounded-2xl p-6 animate-fade-in">
          <div className="flex items-center gap-3 mb-2">
            <FileText className="text-brand" size={24} />
            <h2 className="text-lg font-bold text-primary">{t('importWizard.mode.title')}</h2>
          </div>
          <p className="text-sm text-secondary mb-4">{t('importWizard.accountTakes.investment.body')}</p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              onClick={() => { setManualEntry(false); wizard.setImportMode('history'); }}
              aria-pressed={!manualEntry && wizard.importMode === 'history'}
              className={`p-6 rounded-xl border-2 transition-colors text-left ${!manualEntry && wizard.importMode === 'history'
                ? 'border-brand bg-brand/10'
                : 'border-subtle bg-subtle hover:bg-card-hover'
                }`}
            >
              <History className={!manualEntry && wizard.importMode === 'history' ? 'text-brand' : 'text-secondary'} size={24} />
              <div className="mt-3">
                <span className="text-primary font-bold">{t('importWizard.mode.historyTitle')}</span>
                <p className="text-secondary text-sm mt-1">{t('importWizard.mode.historyDescription')}</p>
              </div>
            </button>

            <button
              onClick={() => { setManualEntry(false); wizard.setImportMode('snapshot'); }}
              aria-pressed={!manualEntry && wizard.importMode === 'snapshot'}
              className={`p-6 rounded-xl border-2 transition-colors text-left ${!manualEntry && wizard.importMode === 'snapshot'
                ? 'border-brand bg-brand/10'
                : 'border-subtle bg-subtle hover:bg-card-hover'
                }`}
            >
              <Camera className={!manualEntry && wizard.importMode === 'snapshot' ? 'text-brand' : 'text-secondary'} size={24} />
              <div className="mt-3">
                <span className="text-primary font-bold">{t('importWizard.mode.snapshotTitle')}</span>
                <p className="text-secondary text-sm mt-1">{t('importWizard.mode.snapshotDescription')}</p>
              </div>
            </button>

            <button
              onClick={() => { setManualEntry(true); wizard.setImportMode('history'); }}
              aria-pressed={manualEntry}
              className={`p-6 rounded-xl border-2 transition-colors text-left ${manualEntry
                ? 'border-brand bg-brand/10'
                : 'border-subtle bg-subtle hover:bg-card-hover'
                }`}
            >
              <PenLine className={manualEntry ? 'text-brand' : 'text-secondary'} size={24} />
              <div className="mt-3">
                <span className="text-primary font-bold">{t('importWizard.mode.manualTitle')}</span>
                <p className="text-secondary text-sm mt-1">{t('importWizard.mode.manualDescription')}</p>
              </div>
            </button>
          </div>

          {!manualEntry && wizard.importMode === 'snapshot' && (
            <div className="mt-4 bg-warning/10 border border-warning/20 rounded-lg p-3 text-warning text-sm">
              <AlertTriangle size={16} className="inline mr-2" />
              {t('importWizard.mode.snapshotWarning')}
            </div>
          )}

          {/* Cost basis method (applies to every position of the account) */}
          <fieldset className="mt-6">
            <legend className="block text-xs font-bold text-secondary mb-2">{t('importWizard.costBasis.label')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                { method: 'WAC', titleKey: 'importWizard.costBasis.wac', hintKey: 'importWizard.costBasis.wacHint' },
                { method: 'FIFO', titleKey: 'importWizard.costBasis.fifo', hintKey: 'importWizard.costBasis.fifoHint' },
              ] as const).map(option => {
                const selected = (wizard.selectedAccount?.costBasisMethod ?? 'WAC') === option.method;
                return (
                  <label
                    key={option.method}
                    className={`cursor-pointer rounded-xl border-2 p-4 transition-colors focus-within:ring-2 focus-within:ring-primary ${selected
                      ? 'border-brand bg-brand/10'
                      : 'border-subtle bg-subtle hover:bg-card-hover'}`}
                  >
                    <input
                      type="radio"
                      name="cost-basis-method"
                      value={option.method}
                      checked={selected}
                      onChange={() => void wizard.setCostBasisMethod(option.method)}
                      aria-describedby={`cost-basis-${option.method}-hint`}
                      className="sr-only"
                    />
                    <span className="block text-sm font-bold text-primary">{t(option.titleKey)}</span>
                    <span id={`cost-basis-${option.method}-hint`} className="block text-xs text-secondary mt-1">{t(option.hintKey)}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-secondary mt-2">{t('importWizard.costBasis.hint')}</p>
            <p className="text-xs text-tertiary mt-1">{t('importWizard.costBasis.taxNote')}</p>
          </fieldset>

          {manualEntry && wizard.selectedAccount ? (
            <ManualEntryForm
              key={wizard.selectedAccount.id}
              accountId={wizard.selectedAccount.id}
              accountName={wizard.selectedAccount.name}
              accountCurrency={wizard.selectedAccount.defaultCurrency || 'EUR'}
            />
          ) : (
            /* Continue Button */
            <div className="mt-6 flex justify-end">
              <Button
                size="lg"
                onClick={() => wizard.goToStep(2)}
                disabled={!wizard.canProceedFromStep1}
              >
                {t('common:buttons.continue')} <ArrowRight size={18} className="ml-2" />
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Cash Accounts - Continue button directly under selection */}
      {wizard.selectedAccountId && takes !== 'investment' && (
        <div className="mt-6 flex justify-end">
          <Button
            size="lg"
            onClick={() => {
              // Operations are a history; the balance of a savings account goes through the balances wizard
              wizard.setImportMode(takes === 'savings' && cashChoice === 'balance' ? 'snapshot' : 'history');
              wizard.goToStep(2);
            }}
          >
            {t('common:buttons.continue')} <ArrowRight size={18} className="ml-2" />
          </Button>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// STEP 2: FILE UPLOAD
// ============================================================================

const Step2FileUpload: React.FC<{ wizard: ReturnType<typeof useImportWizard> }> = ({ wizard }) => {
  const { t } = useTranslation('transactions');
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && /\.(csv|txt|ofx|qfx)$/i.test(file.name)) {
      wizard.handleFileUpload(file);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      wizard.handleFileUpload(file);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      {/* Context Summary */}
      <div className="bg-subtle border border-subtle rounded-xl p-4 flex items-center gap-4">
        <div className="flex-1">
          <span className="text-secondary text-sm">{t('importWizard.upload.importingTo')}</span>
          <div className="text-primary font-medium">
            {wizard.selectedInstitute?.name} → {wizard.selectedAccount?.name}
          </div>
        </div>
        <div className="px-3 py-1 rounded-full bg-brand/20 text-brand text-sm font-medium">
          {wizard.importMode === 'history'
            ? t('importWizard.mode.history')
            : t('importWizard.mode.snapshot')}
        </div>
      </div>

      {/* Drop Zone */}
      <label
        onDrop={handleDrop}
        onDragOver={e => e.preventDefault()}
        className="border-2 border-dashed border-subtle rounded-[20px] p-16 flex flex-col items-center justify-center text-center hover:border-brand transition-colors cursor-pointer bg-card/50 group"
      >
        <Upload className="text-secondary group-hover:text-brand mb-4" size={32} />
        <h3 className="text-xl font-medium text-primary mb-2">{t('importWizard.upload.dropTitle')}</h3>
        <p className="text-secondary text-sm">{t('importWizard.upload.dropSubtitle')}</p>
        <input
          type="file"
          accept=".csv,.txt,.ofx,.qfx"
          className="hidden"
          onChange={handleFileChange}
        />
      </label>

    </div>
  );
};

// ============================================================================
// STEP 3: MAPPING
// ============================================================================

const Step3Mapping: React.FC<{ wizard: ReturnType<typeof useImportWizard> }> = ({ wizard }) => {
  const { t } = useTranslation('transactions');

  return (
    <div className="max-w-6xl mx-auto space-y-8">
      <DuplicateFileBanner batch={wizard.existingBatch} />

      <DetectedFormatPanel
        encoding={wizard.fileEncoding}
        delimiter={wizard.delimiter}
        dateFormat={wizard.dateFormat}
        detectedPreset={wizard.detectedPreset}
        onDelimiterChange={wizard.setDelimiter}
        onDateFormatChange={wizard.setDateFormat}
      />

      <MappingProfilesPanel
        templates={wizard.mappingTemplates}
        selectedId={wizard.selectedTemplateId}
        suggestedId={wizard.suggestedTemplateId}
        canSave={wizard.isValidMappingForAnalysis}
        onApply={wizard.applyTemplate}
        onSave={wizard.saveAsTemplate}
        onDelete={wizard.deleteTemplate}
        onRename={wizard.renameTemplate}
      />

      {/* Detected Preset Banner */}
      {wizard.detectedPreset && (
        <div className="bg-success/10 border border-success/20 rounded-xl p-4 flex items-center gap-3">
          <CheckCircle className="text-success" size={20} />
          <span className="text-success">
            {t('importWizard.mapping.detectedFormat', { preset: wizard.detectedPreset })}
          </span>
        </div>
      )}

      <ColumnMappingTable
        columns={wizard.mappingColumns}
        summary={wizard.mappingSummary}
        rowCount={wizard.rowCount}
        mappings={wizard.mappings}
        pendingCount={wizard.pendingSuggestionCount}
        onChange={wizard.setColumnField}
        onAcceptAll={wizard.acceptAllProposals}
        cashAccount={wizard.selectedAccount?.type === 'checking' || wizard.selectedAccount?.type === 'savings'}
      />

      <MappedPreview rows={wizard.mappedPreview} ready={wizard.isValidMappingForAnalysis} />
    </div>
  );
};

// ============================================================================
// STEP 4: STAGING AREA
// ============================================================================

/** Staged rows shown per page: a 2,000-row file stays light to render and to scroll */
const STAGING_PAGE_SIZE = 50;

const Step4StagingArea: React.FC<{ wizard: ReturnType<typeof useImportWizard> }> = ({ wizard }) => {
  const { t } = useTranslation('transactions');
  const { stats, stagedTransactions } = wizard;
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(stagedTransactions.length / STAGING_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = currentPage * STAGING_PAGE_SIZE;
  const pageRows = stagedTransactions.slice(pageStart, pageStart + STAGING_PAGE_SIZE);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <StatCard label={t('importWizard.staging.stats.totalRows')} value={stats.total} color="blue" />
        <StatCard label={t('importWizard.staging.stats.valid')} value={stats.valid} color="emerald" />
        <StatCard label={t('importWizard.staging.stats.warnings')} value={stats.warnings} color="amber" />
        <StatCard label={t('importWizard.staging.stats.errors')} value={stats.errors} color="rose" />
        <StatCard label={t('importWizard.staging.stats.duplicates')} value={stats.duplicates} color="purple" />
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap gap-4 items-center">
        {stats.duplicates > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-tertiary text-sm">{t('importWizard.staging.duplicatesLabel')}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => wizard.bulkSetResolution('duplicate', 'skip')}
            >
              {t('importWizard.staging.skipAll')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => wizard.bulkSetResolution('duplicate', 'import')}
            >
              {t('importWizard.staging.importAll')}
            </Button>
          </div>
        )}

        {stats.errors > 0 && (
          <button
            onClick={wizard.downloadInvalidRows}
            className="flex items-center gap-2 text-warning hover:text-warning/80 text-sm ml-auto"
          >
            <Download size={16} /> {t('importWizard.staging.downloadInvalid')}
          </button>
        )}
      </div>

      {/* Assets the import creates or uses: review and correct their metadata */}
      <ImportAssetsTable
        instruments={wizard.instruments}
        onUpdate={wizard.updateImportInstrument}
        preview={wizard.previewImportInstrumentIssues}
      />

      {stagedTransactions.some(tx => tx.also?.length) && (
        <p className="text-sm text-secondary">{t('importWizard.staging.readTogether')}</p>
      )}

      {/* Staging Table */}
      <div className="bg-card border border-subtle rounded-xl overflow-hidden">
        <div className="max-h-[500px] overflow-y-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-subtle text-xs text-secondary sticky top-0 z-10">
              <tr>
                <th className="px-4 py-3 w-24">{t('importWizard.staging.table.status')}</th>
                <th className="px-4 py-3">{t('importWizard.staging.table.date')}</th>
                <th className="px-4 py-3">{t('importWizard.staging.table.type')}</th>
                <th className="px-4 py-3">{t('importWizard.staging.table.asset')}</th>
                <th className="px-4 py-3 text-right">{t('importWizard.staging.table.amount')}</th>
                <th className="px-4 py-3 text-right">{t('importWizard.staging.table.quantity')}</th>
                <th className="px-4 py-3">{t('importWizard.staging.table.errors')}</th>
                <th className="px-4 py-3 w-32 text-right">{t('importWizard.staging.table.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle">
              {pageRows.map(tx => (
                <StagingRow key={tx.id} tx={tx} wizard={wizard} />
              ))}
            </tbody>
          </table>
        </div>
        <Pager
          page={currentPage}
          pageCount={pageCount}
          range={t('importWizard.staging.pagination.range', { from: pageStart + 1, to: pageStart + pageRows.length, total: stagedTransactions.length })}
          previousLabel={t('importWizard.staging.pagination.previous')}
          nextLabel={t('importWizard.staging.pagination.next')}
          onChange={setPage}
          className="border-t border-subtle px-4 py-3"
        />
      </div>
    </div>
  );
};

const StatCard: React.FC<{ label: string; value: number; color: string }> = ({ label, value, color }) => {
  const colorClasses: Record<string, string> = {
    blue: 'text-brand',
    emerald: 'text-positive',
    amber: 'text-warning',
    rose: 'text-negative',
    purple: 'text-accent-purple'
  };

  return (
    <div className="bg-card border border-subtle rounded-2xl p-4">
      <span className="text-xs font-bold text-secondary">{label}</span>
      <div className={`text-2xl font-bold mt-1 ${colorClasses[color]}`}>{value}</div>
    </div>
  );
};

const StagingRow: React.FC<{
  tx: ReturnType<typeof useImportWizard>['stagedTransactions'][0];
  wizard: ReturnType<typeof useImportWizard>;
}> = ({ tx, wizard }) => {
  const { t } = useTranslation('transactions');
  const isEditing = wizard.editingRowId === tx.id;

  const statusBadge = {
    valid: { icon: CheckCircle, color: 'text-positive', label: t('importWizard.staging.status.valid') },
    warning: { icon: AlertTriangle, color: 'text-warning', label: t('importWizard.staging.status.warning') },
    error: { icon: AlertCircle, color: 'text-negative', label: t('importWizard.staging.status.error') },
    duplicate: { icon: AlertTriangle, color: 'text-accent-purple', label: t('importWizard.staging.status.duplicate') }
  }[tx.status];

  const StatusIcon = statusBadge.icon;

  return (
    <tr className={`hover:bg-card-hover ${tx.resolution === 'skip' ? 'opacity-50' : ''}`}>
      <td className="px-4 py-3">
        <span className={`flex items-center gap-1.5 ${statusBadge.color}`}>
          <StatusIcon size={14} />
          <span className="text-xs">{statusBadge.label}</span>
        </span>
      </td>
      <td className="px-4 py-3">
        {isEditing ? (
          <input
            type="text"
            value={tx.parsed.transactionDate?.split('T')[0] || ''}
            onChange={e => wizard.updateRowField(tx.id, 'transactionDate', e.target.value)}
            className="bg-subtle border border-primary text-primary rounded-sm px-2 py-1 text-xs w-28 focus:ring-primary"
          />
        ) : (
          <span className={`font-mono text-xs ${tx.errors.some(e => e.field === 'transactionDate') ? 'text-error' : 'text-primary'
            }`}>
            {tx.parsed.transactionDate?.split('T')[0] || t('importWizard.common.emptyValue')}
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-secondary">{tx.parsed.type || t('importWizard.common.emptyValue')}</td>
      <td className="px-4 py-3">
        {isEditing ? (
          <input
            type="text"
            value={tx.parsed.assetSymbol || ''}
            onChange={e => wizard.updateRowField(tx.id, 'assetSymbol', e.target.value)}
            className="bg-subtle border border-primary text-primary rounded-sm px-2 py-1 text-xs w-20 focus:ring-primary"
          />
        ) : (
          <span className={`font-bold ${tx.errors.some(e => e.field === 'assetSymbol') ? 'text-error' : 'text-primary'
            }`}>
            {tx.parsed.assetSymbol || t('importWizard.common.emptyValue')}
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-right">
        {isEditing ? (
          <input
            type="text"
            value={tx.parsed.amountPrimary || ''}
            onChange={e => wizard.updateRowField(tx.id, 'amountPrimary', e.target.value)}
            className="bg-subtle border border-primary text-primary rounded-sm px-2 py-1 text-xs w-24 text-right focus:ring-primary"
          />
        ) : (
          <span className={`font-mono ${tx.errors.some(e => e.field === 'amountPrimary') ? 'text-error' : 'text-primary'
            }`}>
            {tx.parsed.amountPrimary || t('importWizard.common.emptyValue')}
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-right font-mono text-secondary">
        {tx.parsed.quantity || t('importWizard.common.emptyValue')}
        {movesBeside(tx).map((move, index) => {
          const change = `${move.change} ${move.symbol}`;
          return (
            <span key={index} className="block text-xs text-tertiary whitespace-nowrap">
              {move.isFee ? t('importWizard.staging.fee', { change }) : change}
            </span>
          );
        })}
      </td>
      <td className="px-4 py-3">
        {tx.errors.length > 0 && (
          <span className="text-error text-xs">
            {tx.errors.map(e => formatFieldError(t, e)).join(', ')}
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-right">
        <div className="flex items-center justify-end gap-1">
          {tx.status === 'error' && !isEditing && (
            <button
              onClick={() => wizard.startEditRow(tx.id)}
              className="p-1.5 text-brand hover:text-brand/80"
              title={t('importWizard.staging.editRow')}
            >
              <Edit3 size={14} />
            </button>
          )}

          {isEditing && (
            <button
              onClick={() => wizard.cancelEditRow()}
              className="p-1.5 text-success hover:text-success/80"
              title={t('importWizard.staging.doneEditing')}
            >
              <Check size={14} />
            </button>
          )}

          {tx.status === 'duplicate' && (
            <>
              <button
                onClick={() => wizard.setRowResolution(tx.id, tx.resolution === 'import' ? 'skip' : 'import')}
                className={`px-2 py-1 rounded text-xs ${tx.resolution === 'import'
                  ? 'bg-brand text-on-primary'
                  : 'bg-subtle text-secondary hover:bg-card-hover'
                  }`}
              >
                {tx.resolution === 'import'
                  ? t('importWizard.staging.importing')
                  : t('importWizard.staging.skipping')}
              </button>
            </>
          )}

          <button
            onClick={() => wizard.removeRow(tx.id)}
            className="p-1.5 text-secondary hover:text-error"
            title={t('importWizard.staging.removeRow')}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </td>
    </tr>
  );
};

// ============================================================================
// STEP 5: COMPLETE
// ============================================================================

const Step5Complete: React.FC<{ wizard: ReturnType<typeof useImportWizard> }> = ({ wizard }) => {
  const { t } = useTranslation('transactions');
  return (
    <div className="max-w-2xl mx-auto text-center space-y-8">
      <div className="w-20 h-20 bg-success/20 rounded-full flex items-center justify-center mx-auto">
        <CheckCircle className="text-success" size={32} />
      </div>

      <div>
        <h2 className="text-3xl font-bold text-primary mb-2">{t('importWizard.complete.title')}</h2>
        <p className="text-secondary">
          {t('importWizard.complete.success', { count: wizard.completedBatch?.transactionCount || 0 })}
        </p>
      </div>

      {wizard.completedBatch && (
        <div className="bg-card border border-subtle rounded-2xl p-6 text-left">
          <h3 className="text-sm font-bold text-secondary mb-4">{t('importWizard.complete.summaryTitle')}</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-secondary">{t('importWizard.complete.batchId')}</dt>
              <dd className="text-primary font-mono">{wizard.completedBatch.id}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-secondary">{t('importWizard.complete.transactions')}</dt>
              <dd className="text-primary">{wizard.completedBatch.transactionCount}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-secondary">{t('importWizard.complete.mode')}</dt>
              <dd className="text-primary capitalize">
                {wizard.completedBatch.importMode === 'history'
                  ? t('importWizard.mode.history')
                  : t('importWizard.mode.snapshot')}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-secondary">{t('importWizard.complete.file')}</dt>
              <dd className="text-primary">{wizard.completedBatch.fileName}</dd>
            </div>
          </dl>
        </div>
      )}

      <div className="flex justify-center gap-4">
        <Link to="/">
          <Button size="lg">{t('importWizard.complete.goToDashboard')}</Button>
        </Link>
        <Button variant="secondary" size="lg" onClick={wizard.reset}>
          {t('importWizard.complete.importMore')}
        </Button>
      </div>
    </div>
  );
};

export default ImportWizard;
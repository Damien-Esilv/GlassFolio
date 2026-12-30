import { aiToolRegistry } from '../aiToolRegistry';
import { getPortfolioSummaryTool, getAssetAllocationTool } from './portfolioTools';
import { listPositionsTool } from './positionTools';
import { listInstrumentsTool, updateInstrumentTool } from './instrumentTools';
import { listValuationHistoryTool, recordValuationTool, deleteValuationTool } from './valuationTools';
import { createManualAssetTool, listManualAssetsTool, setRevaluationReminderTool, confirmAssetValueTool, estimatePropertyValueTool, simulatePreciousSaleTool, getWatchMarketPriceTool } from './manualAssetTools';
import { listTransactionsTool, recordTransactionTool, updateTransactionTool, deleteTransactionTool } from './transactionTools';
import {
  computeTaxReportTool,
  getTaxFormSheetTool,
  getTaxRegistryInfoTool,
  getTaxSummaryTool,
  listTaxAnomaliesTool,
  listTaxDisposalsTool,
  setTaxJurisdictionTool,
  setTaxPricesTool,
  simulateTaxImpactTool,
} from './fiscalTools';
import { listGoalsTool, createGoalTool } from './goalTools';
import { projectPortfolioTool, compareProjectionScenariosTool, estimateRetirementAgeTool } from './projectionTools';
import { checkForUpdateTool, getReleaseNotesTool } from './releaseTools';
import { getAccessibilityPreferenceTool, getAnimationPreferenceTool, getImmersiveColoursTool, setImmersiveColoursTool, getLogoColorTool, getThemeCheatTool, setAccessibilityPreferenceTool, setAnimationPreferenceTool, setLogoColorTool, setThemeCheatTool } from './preferenceTools';
import {
  listLiabilitiesTool,
  getAmortizationScheduleTool,
  getNetWorthTool,
  simulateEarlyRepaymentTool,
  getRateWatchTool,
  createLiabilityTool,
  recordLiabilityEventTool,
} from './liabilityTools';
import { 
  getGamificationStatusTool, 
  suggestNextMilestoneTool, 
  listQuestsTool,
  getProgressStatsTool
} from './gamificationTools';
import {
  getSecurityStatusTool,
  listAuthMethodsTool,
  listVaultSecretsTool,
  lockVaultTool,
  listSecurityEventsTool,
  signOutOtherSessionsTool,
  listKnownDevicesTool,
  forgetKnownDeviceTool,
  rotateEncryptionKeyTool,
  getEmailVerificationStatusTool,
  resendVerificationEmailTool,
  getStorageStatusTool,
} from './securityTools';
import { getPrivacyStatusTool, exportGdprArchiveTool } from './legalTools';
import {
  listNotificationsTool,
  manageNotificationsTool,
  listAlertRulesTool,
  createAlertRuleTool,
} from './notificationTools';
import {
  previewCsvImportTool,
  proposeCsvMappingTool,
  previewSnapshotImportTool,
  importSnapshotTool,
  previewTransactionImportTool,
  importTransactionsTool,
  getCostBasisMethodTool,
  setCostBasisMethodTool,
} from './importTools';
import { listConnectionsTool, syncConnectionTool, addWatchOnlyWalletTool, getBankSyncStatusTool } from './connectionTools';
import { listInstitutionsTool, renameAccountTool, setAccountDetailsTool, setAccountWrapperTool, setCashAccountKindTool, setInstitutionCountryTool, setInstitutionDetailsTool } from './accountTools';
import { listEarnedIncomeTool, setEarnedIncomeTool } from './earnedIncomeTools';
import {
  confirmDeclarationItemTool,
  getBestDeclarationTool,
  getDeclarationProgressTool,
  setAccountHolderTool,
  setDeclarationAmountTool,
  setHouseholdTool,
  setRentalYearTool,
  setBusinessYearTool,
} from './declarationTools';
import { simulateLifeEventTool } from './whatIfTools';
import { compareTaxNoticeTool } from './noticeTools';
import { getYearTaxTipsTool } from './yearTipTools';
import { listTaxRecordsTool } from './recordTools';
import { completeTaxReminderTool, listTaxRemindersTool } from './reminderTools';
import { recordWindfallTool } from './windfallTools';
import { compareEstateSavingsTool, estimateEstateTool, saveEstateTool } from './estateTools';
import { getPropertyIncomeTool, linkLiabilityToAssetTool, setPropertyRentalTool } from './propertyTools';
import { getTaxRateStatusTool, setTaxRateTool } from './taxRateTools';
import {
  getCashflowSummaryTool,
  listCashflowTransactionsTool,
  listCashflowCategoriesTool,
  listCashflowRulesTool,
  listUpcomingOperationsTool,
  listRecurringExpensesTool,
  setRecurringStatusTool,
  getBudgetStatusTool,
  setBudgetTool,
  getCashflowForecastTool,
  getCashflowTaxItemsTool,
  updateCashflowOperationTool,
  setTransactionCategoryTool,
  createCashflowCategoryTool,
  createCategorizationRuleTool,
  recordCashOperationTool,
} from './cashflowTools';

/**
 * Initializes and registers all standard GlassFolio AI / MCP tools.
 * In line with AGENTS.md, any new business domain must register its tools here.
 */
export function registerAllStandardTools(): void {
  aiToolRegistry.registerTool(getPortfolioSummaryTool);
  aiToolRegistry.registerTool(getAssetAllocationTool);
  aiToolRegistry.registerTool(listPositionsTool);
  aiToolRegistry.registerTool(listInstrumentsTool);
  aiToolRegistry.registerTool(updateInstrumentTool);
  aiToolRegistry.registerTool(listValuationHistoryTool);
  aiToolRegistry.registerTool(recordValuationTool);
  aiToolRegistry.registerTool(deleteValuationTool);
  aiToolRegistry.registerTool(createManualAssetTool);
  aiToolRegistry.registerTool(listManualAssetsTool);
  aiToolRegistry.registerTool(setRevaluationReminderTool);
  aiToolRegistry.registerTool(confirmAssetValueTool);
  aiToolRegistry.registerTool(estimatePropertyValueTool);
  aiToolRegistry.registerTool(simulatePreciousSaleTool);
  aiToolRegistry.registerTool(getWatchMarketPriceTool);
  aiToolRegistry.registerTool(listTransactionsTool);
  aiToolRegistry.registerTool(recordTransactionTool);
  aiToolRegistry.registerTool(updateTransactionTool);
  aiToolRegistry.registerTool(deleteTransactionTool);
  aiToolRegistry.registerTool(getTaxSummaryTool);
  aiToolRegistry.registerTool(computeTaxReportTool);
  aiToolRegistry.registerTool(listTaxDisposalsTool);
  aiToolRegistry.registerTool(getTaxFormSheetTool);
  aiToolRegistry.registerTool(listTaxAnomaliesTool);
  aiToolRegistry.registerTool(getTaxRegistryInfoTool);
  aiToolRegistry.registerTool(simulateTaxImpactTool);
  aiToolRegistry.registerTool(setTaxJurisdictionTool);
  aiToolRegistry.registerTool(setTaxPricesTool);
  aiToolRegistry.registerTool(listGoalsTool);
  aiToolRegistry.registerTool(createGoalTool);
  aiToolRegistry.registerTool(listLiabilitiesTool);
  aiToolRegistry.registerTool(projectPortfolioTool);
  aiToolRegistry.registerTool(compareProjectionScenariosTool);
  aiToolRegistry.registerTool(estimateRetirementAgeTool);
  aiToolRegistry.registerTool(getReleaseNotesTool);
  aiToolRegistry.registerTool(checkForUpdateTool);
  aiToolRegistry.registerTool(getAmortizationScheduleTool);
  aiToolRegistry.registerTool(getNetWorthTool);
  aiToolRegistry.registerTool(simulateEarlyRepaymentTool);
  aiToolRegistry.registerTool(getRateWatchTool);
  aiToolRegistry.registerTool(createLiabilityTool);
  aiToolRegistry.registerTool(recordLiabilityEventTool);
  aiToolRegistry.registerTool(getPropertyIncomeTool);
  aiToolRegistry.registerTool(setPropertyRentalTool);
  aiToolRegistry.registerTool(linkLiabilityToAssetTool);
  aiToolRegistry.registerTool(getGamificationStatusTool);
  aiToolRegistry.registerTool(suggestNextMilestoneTool);
  aiToolRegistry.registerTool(listQuestsTool);
  aiToolRegistry.registerTool(getProgressStatsTool);
  aiToolRegistry.registerTool(getSecurityStatusTool);
  aiToolRegistry.registerTool(listAuthMethodsTool);
  aiToolRegistry.registerTool(listVaultSecretsTool);
  aiToolRegistry.registerTool(lockVaultTool);
  aiToolRegistry.registerTool(listSecurityEventsTool);
  aiToolRegistry.registerTool(signOutOtherSessionsTool);
  aiToolRegistry.registerTool(listKnownDevicesTool);
  aiToolRegistry.registerTool(forgetKnownDeviceTool);
  aiToolRegistry.registerTool(rotateEncryptionKeyTool);
  aiToolRegistry.registerTool(getEmailVerificationStatusTool);
  aiToolRegistry.registerTool(resendVerificationEmailTool);
  aiToolRegistry.registerTool(getStorageStatusTool);
  aiToolRegistry.registerTool(listNotificationsTool);
  aiToolRegistry.registerTool(manageNotificationsTool);
  aiToolRegistry.registerTool(listAlertRulesTool);
  aiToolRegistry.registerTool(createAlertRuleTool);
  aiToolRegistry.registerTool(getPrivacyStatusTool);
  aiToolRegistry.registerTool(exportGdprArchiveTool);
  aiToolRegistry.registerTool(previewCsvImportTool);
  aiToolRegistry.registerTool(proposeCsvMappingTool);
  aiToolRegistry.registerTool(previewSnapshotImportTool);
  aiToolRegistry.registerTool(importSnapshotTool);
  aiToolRegistry.registerTool(previewTransactionImportTool);
  aiToolRegistry.registerTool(importTransactionsTool);
  aiToolRegistry.registerTool(getCostBasisMethodTool);
  aiToolRegistry.registerTool(setCostBasisMethodTool);
  aiToolRegistry.registerTool(listConnectionsTool);
  aiToolRegistry.registerTool(syncConnectionTool);
  aiToolRegistry.registerTool(addWatchOnlyWalletTool);
  aiToolRegistry.registerTool(getBankSyncStatusTool);
  aiToolRegistry.registerTool(listInstitutionsTool);
  aiToolRegistry.registerTool(renameAccountTool);
  aiToolRegistry.registerTool(setCashAccountKindTool);
  aiToolRegistry.registerTool(setInstitutionCountryTool);
  aiToolRegistry.registerTool(setInstitutionDetailsTool);
  aiToolRegistry.registerTool(setAccountDetailsTool);
  aiToolRegistry.registerTool(setAccountWrapperTool);
  aiToolRegistry.registerTool(listEarnedIncomeTool);
  aiToolRegistry.registerTool(setEarnedIncomeTool);
  aiToolRegistry.registerTool(getDeclarationProgressTool);
  aiToolRegistry.registerTool(getBestDeclarationTool);
  aiToolRegistry.registerTool(setHouseholdTool);
  aiToolRegistry.registerTool(setAccountHolderTool);
  aiToolRegistry.registerTool(setRentalYearTool);
  aiToolRegistry.registerTool(setBusinessYearTool);
  aiToolRegistry.registerTool(setDeclarationAmountTool);
  aiToolRegistry.registerTool(confirmDeclarationItemTool);
  aiToolRegistry.registerTool(recordWindfallTool);
  aiToolRegistry.registerTool(estimateEstateTool);
  aiToolRegistry.registerTool(compareEstateSavingsTool);
  aiToolRegistry.registerTool(saveEstateTool);
  aiToolRegistry.registerTool(simulateLifeEventTool);
  aiToolRegistry.registerTool(compareTaxNoticeTool);
  aiToolRegistry.registerTool(getYearTaxTipsTool);
  aiToolRegistry.registerTool(listTaxRecordsTool);
  aiToolRegistry.registerTool(listTaxRemindersTool);
  aiToolRegistry.registerTool(completeTaxReminderTool);
  aiToolRegistry.registerTool(getTaxRateStatusTool);
  aiToolRegistry.registerTool(setTaxRateTool);
  // Cash flow (Epic E52)
  aiToolRegistry.registerTool(getCashflowSummaryTool);
  aiToolRegistry.registerTool(listCashflowTransactionsTool);
  aiToolRegistry.registerTool(listCashflowCategoriesTool);
  aiToolRegistry.registerTool(listCashflowRulesTool);
  aiToolRegistry.registerTool(listUpcomingOperationsTool);
  aiToolRegistry.registerTool(listRecurringExpensesTool);
  aiToolRegistry.registerTool(setRecurringStatusTool);
  aiToolRegistry.registerTool(getBudgetStatusTool);
  aiToolRegistry.registerTool(setBudgetTool);
  aiToolRegistry.registerTool(getCashflowForecastTool);
  aiToolRegistry.registerTool(getCashflowTaxItemsTool);
  aiToolRegistry.registerTool(updateCashflowOperationTool);
  aiToolRegistry.registerTool(setTransactionCategoryTool);
  aiToolRegistry.registerTool(createCashflowCategoryTool);
  aiToolRegistry.registerTool(createCategorizationRuleTool);
  aiToolRegistry.registerTool(recordCashOperationTool);
  aiToolRegistry.registerTool(getAnimationPreferenceTool);
  aiToolRegistry.registerTool(setAnimationPreferenceTool);
  aiToolRegistry.registerTool(getLogoColorTool);
  aiToolRegistry.registerTool(setLogoColorTool);
  aiToolRegistry.registerTool(getAccessibilityPreferenceTool);
  aiToolRegistry.registerTool(setAccessibilityPreferenceTool);
  aiToolRegistry.registerTool(getImmersiveColoursTool);
  aiToolRegistry.registerTool(setImmersiveColoursTool);
  aiToolRegistry.registerTool(getThemeCheatTool);
  aiToolRegistry.registerTool(setThemeCheatTool);
}

// Auto-register on import
registerAllStandardTools();

export {
  getPortfolioSummaryTool,
  getAssetAllocationTool,
  listPositionsTool,
  listInstrumentsTool,
  updateInstrumentTool,
  listTransactionsTool,
  recordTransactionTool,
  getTaxSummaryTool,
  simulateTaxImpactTool,
  listGoalsTool,
  createGoalTool,
  getGamificationStatusTool,
  suggestNextMilestoneTool,
  listQuestsTool,
  getProgressStatsTool,
  getSecurityStatusTool,
  listAuthMethodsTool,
  listVaultSecretsTool,
  lockVaultTool,
  listSecurityEventsTool,
  signOutOtherSessionsTool,
  listKnownDevicesTool,
  forgetKnownDeviceTool,
  rotateEncryptionKeyTool,
  getEmailVerificationStatusTool,
  resendVerificationEmailTool,
  getStorageStatusTool,
  listNotificationsTool,
  manageNotificationsTool,
  listAlertRulesTool,
  createAlertRuleTool,
  getPrivacyStatusTool,
  exportGdprArchiveTool,
  previewCsvImportTool,
  proposeCsvMappingTool,
  previewSnapshotImportTool,
  importSnapshotTool,
  previewTransactionImportTool,
  importTransactionsTool,
  getCostBasisMethodTool,
  setCostBasisMethodTool,
  listConnectionsTool,
  syncConnectionTool,
  addWatchOnlyWalletTool,
  getBankSyncStatusTool,
  getCashflowSummaryTool,
  listCashflowTransactionsTool,
  listCashflowCategoriesTool,
  listCashflowRulesTool,
  listUpcomingOperationsTool,
  listRecurringExpensesTool,
  setRecurringStatusTool,
  getBudgetStatusTool,
  setBudgetTool,
  getCashflowForecastTool,
  getCashflowTaxItemsTool,
  updateCashflowOperationTool,
  setTransactionCategoryTool,
  createCashflowCategoryTool,
  createCategorizationRuleTool,
  recordCashOperationTool,
};

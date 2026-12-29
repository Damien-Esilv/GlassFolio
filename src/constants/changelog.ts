/**
 * changelog.ts
 *
 * Release notes shown on the changelog page, newest first. Texts live in
 * locales/{en,fr}/changelog.json under `entries.<id>`.
 *
 * Rule (AGENTS.md, Git protocol): only the promotion into `main` writes here. Merges into
 * `develop` never touch this file. Until a release is announced, add to the newest version
 * instead of opening a new one; its EN + FR texts go in the same commit.
 * tests/unit/constants/changelog.test.ts checks the order, the unique versions and the
 * translations.
 */
export type ChangeKind = 'new' | 'improved';

export interface ChangelogHighlight {
  key: string;
  kind: ChangeKind;
}

export interface ChangelogEntry {
  /** Used in i18n keys and as the page anchor. */
  id: string;
  version: string;
  /** ISO 8601 date (YYYY-MM-DD). */
  date: string;
  highlights: readonly ChangelogHighlight[];
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    id: 'v1-2',
    version: '1.2',
    date: '2026-12-27',
    highlights: [
      { key: 'declaration', kind: 'new' },
      { key: 'everyHousehold', kind: 'new' },
      { key: 'selfEmployed', kind: 'new' },
      { key: 'taxAllYear', kind: 'new' },
      { key: 'assetClasses', kind: 'new' },
      { key: 'loans', kind: 'new' },
      { key: 'rents', kind: 'new' },
      { key: 'manualEntry', kind: 'new' },
      { key: 'projection', kind: 'new' },
      { key: 'themes', kind: 'new' },
      { key: 'themeColours', kind: 'new' },
      { key: 'accessibility', kind: 'new' },
      { key: 'signInAlerts', kind: 'new' },
      { key: 'emailCodes', kind: 'improved' },
      { key: 'fasterPages', kind: 'improved' },
      { key: 'backups', kind: 'improved' },
    ],
  },
  {
    id: 'v1-1',
    version: '1.1',
    date: '2026-11-30',
    highlights: [
      { key: 'cashflow', kind: 'new' },
      { key: 'budgetsForecast', kind: 'new' },
      { key: 'bankOperations', kind: 'new' },
      { key: 'autoSync', kind: 'new' },
      { key: 'frenchBanks', kind: 'new' },
      { key: 'cryptoWallets', kind: 'new' },
      { key: 'desktopApp', kind: 'new' },
      { key: 'dockerImages', kind: 'new' },
      { key: 'aiStatementImport', kind: 'new' },
      { key: 'accountsManagement', kind: 'new' },
      { key: 'newPresets', kind: 'new' },
      { key: 'reliablePrices', kind: 'improved' },
      { key: 'downloadPage', kind: 'improved' },
      { key: 'readableFigures', kind: 'improved' },
      { key: 'publicSite', kind: 'improved' },
    ],
  },
  {
    id: 'v1-0-1',
    version: '1.0.1',
    date: '2026-11-19',
    highlights: [
      { key: 'localMultiVault', kind: 'new' },
      { key: 'multiTotpPasskeys', kind: 'new' },
      { key: 'passwordManagerAutofill', kind: 'improved' },
      { key: 'smallRefinements', kind: 'improved' },
      { key: 'bugFixes', kind: 'improved' },
    ],
  },
  {
    id: 'v1-0',
    version: '1.0',
    date: '2026-10-31',
    highlights: [
      { key: 'selfHostVault', kind: 'new' },
      { key: 'e2eEncryption', kind: 'new' },
      { key: 'multiAssets', kind: 'new' },
      { key: 'universalImport', kind: 'new' },
      { key: 'taxReporting', kind: 'new' },
      { key: 'animationHarmonization', kind: 'improved' },
      { key: 'assetAllocationExtensible', kind: 'new' },
      { key: 'smartNotifications', kind: 'improved' },
      { key: 'frenchPages', kind: 'new' },
      { key: 'findablePublicPages', kind: 'improved' },
      { key: 'taxRates', kind: 'improved' },
      { key: 'consentSwitch', kind: 'new' },
      { key: 'readability', kind: 'improved' },
      { key: 'mcpBridge', kind: 'new' },
      { key: 'mcpDocs', kind: 'new' },
      { key: 'mcpSetupPrompt', kind: 'new' },
      { key: 'mcpClientPicker', kind: 'improved' },
      { key: 'autonomousMode', kind: 'new' },
      { key: 'contactPage', kind: 'new' },
    ],
  },
  {
    id: 'v0-4',
    version: '0.4',
    date: '2026-10-15',
    highlights: [
      { key: 'mcpServer', kind: 'new' },
      { key: 'inAppCopilot', kind: 'new' },
      { key: 'productionCore', kind: 'improved' },
    ],
  },
  {
    id: 'v0-3',
    version: '0.3',
    date: '2026-08-05',
    highlights: [
      { key: 'feeAnalysis', kind: 'new' },
      { key: 'assetComparisons', kind: 'new' },
      { key: 'geographicBreakdown', kind: 'new' },
    ],
  },
  {
    id: 'v0-2',
    version: '0.2',
    date: '2026-03-01',
    highlights: [
      { key: 'gamificationHub', kind: 'new' },
      { key: 'achievements', kind: 'new' },
      { key: 'wealthDashboard', kind: 'improved' },
    ],
  },
  {
    id: 'v0-1',
    version: '0.1',
    date: '2026-01-15',
    highlights: [
      { key: 'corePortfolio', kind: 'new' },
      { key: 'marketPrices', kind: 'new' },
      { key: 'csvImport', kind: 'new' },
    ],
  },
];

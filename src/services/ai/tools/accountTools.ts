/**
 * Institutions and accounts (Settings → Institutions & accounts): list them with what feeds each account, rename them
 * and complete what a declaration asks about them, with the user's approval. Deleting stays in the settings, never offered to the assistant: the project
 * exposes no account deletion to AI (tests/unit/services/ai/tools/legalTools.test.ts).
 */
import { AIToolDefinition } from '../types';
import type { WrapperType } from '../../../types/types.backend';
import { listAvailableJurisdictions } from '../../tax/jurisdictions';
import { accountManagementService, type AccountDetails, type CashAccountKind, type InstitutionDetails, type ManagedInstitution, type ManagementResult } from '../../accountManagementService';

export const listInstitutionsTool: AIToolDefinition<Record<string, never>, ManagedInstitution[]> = {
  name: 'list_institutions',
  description:
    'List the institutions (banks, brokers, wallets) and their accounts: id, name, type, country (ISO code, absent when unknown), registered name, address and website when recorded, currency, tax wrapper, opening and closing dates, last characters of the account number, number of operations, known (registered name, address, country and official page of the company the app recognised, already used on the return when nothing else is recorded), and the automatic sync that feeds each account (null when it is fed by imports and manual entries).',
  parameters: { type: 'object', properties: {} },
  execute: async () => accountManagementService.listInstitutions(),
};

export const renameAccountTool: AIToolDefinition<{ kind: 'institution' | 'account'; id: string; name: string }, ManagementResult> = {
  name: 'rename_account',
  description:
    'Rename an institution or an account. Requires explicit human confirmation. Use list_institutions to find the id.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', description: 'What to rename', enum: ['institution', 'account'] },
      id: { type: 'string', description: 'Id from list_institutions' },
      name: { type: 'string', description: 'New name (80 characters at most)' },
    },
    required: ['kind', 'id', 'name'],
  },
  execute: async ({ kind, id, name }) =>
    kind === 'institution' ? accountManagementService.renameInstitution(id, name) : accountManagementService.renameAccount(id, name),
};

export const setCashAccountKindTool: AIToolDefinition<{ accountId: string; kind: string }, ManagementResult> = {
  name: 'set_cash_account_kind',
  description:
    'Switch a cash account between a checking account, a regulated tax-free livret (France: Livret A, LDDS, LEP, livret jeune) and a taxed savings account (compte sur livret, term deposit, PEL, any UK savings account). A checking account takes bank operations, a savings account its operations or its balance; the interest of a taxed savings account is reported in the tax report. Only between these kinds; investment accounts keep theirs. Requires explicit human confirmation. Use list_institutions to find the id.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      accountId: { type: 'string', description: 'Account id from list_institutions' },
      kind: { type: 'string', description: 'The new kind', enum: ['checking', 'livret', 'savings'] },
    },
    required: ['accountId', 'kind'],
  },
  execute: async ({ accountId, kind }) => {
    if (kind !== 'checking' && kind !== 'livret' && kind !== 'savings') return { success: false, error: 'not_cash_account' };
    return accountManagementService.setCashAccountKind(accountId, kind as CashAccountKind);
  },
};

export const setInstitutionCountryTool: AIToolDefinition<{ institutionId: string; country: string }, ManagementResult> = {
  name: 'set_institution_country',
  description:
    'Set the country a bank, broker or exchange is in, as a two-letter ISO code (FR, DE, US, GB…) or OTHER for another foreign country. The tax report needs it to know which accounts are held abroad (France: forms 3916 / 3916-bis) and flags every institution without one. Requires explicit human confirmation. Use list_institutions to find the id and the current country.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      institutionId: { type: 'string', description: 'Institution id from list_institutions' },
      country: { type: 'string', description: 'Two-letter ISO 3166-1 code, or OTHER' },
    },
    required: ['institutionId', 'country'],
  },
  execute: async ({ institutionId, country }) => accountManagementService.setInstitutionCountry(institutionId, country),
};

export const setInstitutionDetailsTool: AIToolDefinition<{ institutionId: string } & InstitutionDetails, ManagementResult> = {
  name: 'set_institution_details',
  description:
    'Record the registered name, postal address and website of a bank, broker or exchange, which the return for accounts held abroad asks for (France: form 3916 / 3916-bis). Only the details given change; an empty text removes one. Not needed when list_institutions gives known, unless the user has a contract with another company. Take them from the user or from a document they gave, never from memory. Requires explicit human confirmation. Use list_institutions to find the id and what is already known.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      institutionId: { type: 'string', description: 'Institution id from list_institutions' },
      legalName: { type: 'string', description: 'Registered name of the company, as written on its contract' },
      address: { type: 'string', description: 'Postal address: number, street and town' },
      website: { type: 'string', description: 'Address of its website' },
    },
    required: ['institutionId'],
  },
  execute: async ({ institutionId, legalName, address, website }) => accountManagementService.setInstitutionDetails(institutionId, { legalName, address, website }),
};

export const setAccountDetailsTool: AIToolDefinition<{ accountId: string } & AccountDetails, ManagementResult> = {
  name: 'set_account_details',
  description:
    'Record when an account was opened and closed, and the end of its number. The opening date gives the age of a PEA or a life insurance contract; both dates go on the return for accounts held abroad. A closed account keeps its operations and is no longer offered for new ones. Only the details given change; an empty text removes one. Never send the whole account number: only its last 4 characters are kept. Requires explicit human confirmation. Use list_institutions to find the id and what is already known.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      accountId: { type: 'string', description: 'Account id from list_institutions' },
      openedAt: { type: 'string', description: 'Opening date (YYYY-MM-DD), today at the latest' },
      closedAt: { type: 'string', description: 'Closing date (YYYY-MM-DD), today at the latest; empty when the account is open again' },
      numberEnding: { type: 'string', description: 'Last 4 characters of the account number' },
    },
    required: ['accountId'],
  },
  execute: async ({ accountId, openedAt, closedAt, numberEnding }) => accountManagementService.setAccountDetails(accountId, { openedAt, closedAt, numberEnding }),
};

/** Every wrapper a supported country knows, whatever the user's own: an ISA can be held by a resident of France */
const WRAPPERS: readonly string[] = [...new Set<string>(listAvailableJurisdictions().flatMap(({ wrappers }) => wrappers.map(({ id }) => id))), 'OTHER'];

export const setAccountWrapperTool: AIToolDefinition<{ accountId: string; wrapper: string }, ManagementResult | { success: false; error: 'unknown_wrapper'; supported: readonly string[] }> = {
  name: 'set_account_wrapper',
  description:
    'Set the tax wrapper of an investment account: CTO (ordinary French brokerage account), PEA, PEA_PME, ASSURANCE_VIE, PER, LIVRET, or GIA (ordinary UK account), ISA, LISA, SIPP; OTHER when none applies. The tax report reads it to decide what is taxed, exempt or deferred, so a wrong one makes the tax wrong. Requires explicit human confirmation. Never guess it: ask the user. Use list_institutions to find the id and the current wrapper.',
  requiresConfirmation: true,
  parameters: {
    type: 'object',
    properties: {
      accountId: { type: 'string', description: 'Account id from list_institutions' },
      wrapper: { type: 'string', enum: [...WRAPPERS], description: 'Tax wrapper of the account' },
    },
    required: ['accountId', 'wrapper'],
  },
  execute: async ({ accountId, wrapper }) =>
    WRAPPERS.includes(wrapper) ? accountManagementService.setAccountWrapper(accountId, wrapper as WrapperType) : { success: false, error: 'unknown_wrapper', supported: WRAPPERS },
};

import type { Account, Institute } from '../../types';
import { accountLabel } from '../../utils/accountLabel';

/** A GlassFolio account as the connection forms offer it. */
export interface AccountChoice {
    id: string;
    label: string;
}

export const toAccountChoices = (accounts: Account[], institutes: Map<string, Institute>): AccountChoice[] =>
    accounts
        .map(account => ({ id: account.id, label: accountLabel(account, institutes) }))
        .sort((a, b) => a.label.localeCompare(b.label));

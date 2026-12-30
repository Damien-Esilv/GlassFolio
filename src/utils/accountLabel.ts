import type { Account, Institute } from '../types/types.backend';

/** A GlassFolio account with its bank, "Bitget · Crypto", so two "Crypto" accounts stay apart. One named after its bank says it already. */
export function accountLabel(account: Pick<Account, 'instituteId' | 'name'>, institutes: ReadonlyMap<string, Pick<Institute, 'name'>>): string {
    const institute = institutes.get(account.instituteId)?.name;
    const named = institute === undefined || `${account.name} `.toLowerCase().startsWith(`${institute} `.toLowerCase());
    return named ? account.name : `${institute} · ${account.name}`;
}

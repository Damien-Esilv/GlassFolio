/**
 * What the app already knows of a household's estate (Epic E60 — TGLA-432): the people of the tax return, a line for
 * each account, property and object, the contracts paid to someone by name, and the loans. Pure: the service reads, this
 * sorts. The user corrects what is wrong.
 */
import type { AssetDetails } from '../../../types/assetDetails';
import type { Account } from '../../../types/types.backend';
import { fieldsToAccountKind, type AccountKind } from '../../../constants/accountKinds';
import { round2 } from '../engine/report';
import { hasPartner, isUnion, jointPartnerOf, livesTogether, partnerDied, partnerIdOf, SELF_ID, type HouseholdMember, type HouseholdYear } from '../household/household';
import type { JurisdictionId } from '../jurisdictions/types';
import type { EstateAsset, EstateAssetKind, EstateContract, EstateDebt, EstateFile, EstateOwner, EstatePerson, EstateSpec, EstateUnion } from './estate';
import { sum } from './family';

/** Part of a position held in an account, in the country's currency */
export interface KnownHolding {
    id: string;
    name: string;
    details?: AssetDetails;
    /** Absent when nothing says where it is held: it is the user's */
    account?: Pick<Account, 'id' | 'type' | 'wrapperType' | 'holderId'> & { label: string };
    value: number;
    /** Part of the value it has gained; negative when it has lost */
    gain?: number;
}

export interface KnownLoan {
    id: string;
    label: string;
    /** What the household still owes */
    amount: number;
    /** What it paid for */
    instrumentId?: string;
    insured?: boolean;
}

export interface HouseholdFacts {
    jurisdiction: JurisdictionId;
    region?: string;
    day: string;
    members: readonly HouseholdMember[];
    year: HouseholdYear | null;
    holdings: readonly KnownHolding[];
    loans: readonly KnownLoan[];
    /** Money paid into accounts */
    payments: ReadonlyArray<{ accountId: string; day: string; amount: number }>;
}

type Family = Pick<EstateFile, 'union' | 'main' | 'partner' | 'people'>;
const CHILD_OF = { both: 'both', self: 'main', partner: 'partner' } as const;
/** What an account is anywhere; investments when nothing says otherwise */
const ACCOUNT_ASSETS: Partial<Record<AccountKind, EstateAssetKind>> = { CASH: 'savings', LIVRET: 'savings', SAVINGS: 'savings', CRYPTO: 'crypto' };

function familyOf(members: readonly HouseholdMember[], year: HouseholdYear | null, partnerId: string | null): Family {
    const union: EstateUnion = year && livesTogether(year) ? 'cohabiting' : year?.status ?? 'single';
    const partner = members.find(({ id }) => id === partnerId);
    return {
        union,
        main: { ...(year?.birthDate ? { birthDate: year.birthDate } : {}), ...(year?.disabled ? { disabled: true } : {}) },
        ...(partnerId ? { partner: { ...(partner?.name ? { name: partner.name } : {}), ...(partner?.birthDate ? { birthDate: partner.birthDate } : {}), ...(year?.partnerDisabled ? { disabled: true } : {}) } } : {}),
        people: members.filter(({ relation }) => relation === 'child').map(({ id, name, birthDate }): EstatePerson => {
            const dependant = year?.dependants.find(({ memberId }) => memberId === id);
            // A couple with one return is never asked whose child it is: theirs
            const parents = dependant?.childOf ?? (year && isUnion(year.status) ? 'both' : 'self');
            return {
                id, name, relation: 'child', of: CHILD_OF[parents], ...(birthDate ? { birthDate } : {}),
                ...(dependant?.disabled ? { disabled: true } : {}), ...(dependant?.care === 'other_parent' ? { livesElsewhere: true } : {}),
            };
        }),
    };
}

/** Whose an account is, and which part of it counts; null for a child's, or that of someone who left. */
function holderOf(holderId: string | undefined, partnerId: string | null): { holder?: EstateOwner; part: number } | null {
    if (!holderId || holderId === SELF_ID) return { part: 1 };
    if (holderId === partnerId) return { holder: 'partner', part: 1 };
    const shared = jointPartnerOf(holderId);
    if (shared === null) return null;
    return shared === partnerId ? { holder: 'both', part: 1 } : { part: 1 / 2 };
}

/** What a thing with facts of its own is; null when it is only a part of its account */
function kindOf(details: AssetDetails | undefined, objects: EstateAssetKind): EstateAssetKind | null {
    switch (details?.kind) {
        case undefined: return null;
        case 'real_estate': return details.nature === 'scpi' ? 'investments' : details.use === 'main_residence' ? 'home' : 'property';
        case 'vehicle':
        case 'collectible': return objects;
        case 'precious_metal': return 'other';
        case 'private_equity': return 'investments';
    }
}

/** The household's file, as the app knows it: the largest things first. */
export function knownEstate(spec: Pick<EstateSpec, 'regimes' | 'accountAssets' | 'assetQuestions' | 'contractAccounts' | 'contractKinds' | 'objects' | 'lateAge'>, facts: HouseholdFacts): EstateFile {
    const { jurisdiction, region, day, members, year, payments } = facts;
    const partnerId = year && hasPartner(year) && !partnerDied(year) ? partnerIdOf(year) : null;
    const family = familyOf(members, year, partnerId);
    const holdings = facts.holdings.flatMap(holding => {
        const owner = holderOf(holding.account?.holderId, partnerId);
        return owner ? [{ ...holding, value: holding.value * owner.part, gain: (holding.gain ?? 0) * owner.part, holder: owner.holder ? { holder: owner.holder } : {} }] : [];
    });
    const gained = (kind: EstateAssetKind, gain: number): Pick<EstateAsset, 'gain'> => (spec.assetQuestions[kind] === 'gain' ? { gain: Math.max(0, round2(gain)) } : {});

    const assets: EstateAsset[] = [];
    const contracts: EstateContract[] = [];
    const debts: EstateDebt[] = [];
    for (const { id, name: label, details, value, gain, holder } of holdings) {
        const kind = kindOf(details, spec.objects);
        if (kind === null || value <= 0) continue;
        const inContract = details?.kind === 'real_estate' && details.scpi?.holding === 'life_insurance' && spec.contractKinds.includes('life_insurance');
        if (inContract) contracts.push({ id, kind: 'life_insurance', label, value: round2(value), ...(holder.holder === 'partner' ? { holder: 'partner' } : {}) });
        else assets.push({ id, kind, label, value: round2(value), ...gained(kind, gain), ...holder });
    }

    const accounts = new Map(holdings.flatMap(({ account, holder }) => (account ? [[account.id, { ...account, holder }] as const] : [])));
    const lateAge = spec.lateAge?.(day);
    for (const { id, label, type, wrapperType, holder } of accounts.values()) {
        const held = holdings.filter(holding => holding.account?.id === id && kindOf(holding.details, spec.objects) === null);
        const value = round2(sum(held.map(holding => holding.value)));
        const contract = wrapperType && spec.contractAccounts[wrapperType];
        if (value < 0) debts.push({ id, label, amount: -value, ...holder });
        if (value <= 0) continue;
        if (!contract) {
            const kind = { ...ACCOUNT_ASSETS, ...spec.accountAssets }[fieldsToAccountKind(type, wrapperType)] ?? 'investments';
            assets.push({ id, kind, label, value, ...gained(kind, sum(held.map(({ gain }) => gain))), ...holder });
            continue;
        }
        const theirs = holder.holder === 'partner';
        const birthDate = (theirs ? family.partner : family.main)?.birthDate;
        const paid = contract === 'life_insurance' ? payments.filter(({ accountId }) => accountId === id) : [];
        const lateFrom = birthDate && lateAge ? `${Number(birthDate.slice(0, 4)) + lateAge}${birthDate.slice(4)}` : null;
        const late = lateFrom ? paid.filter(payment => payment.day >= lateFrom) : [];
        contracts.push({
            id, kind: contract, label, value, ...(theirs ? { holder: 'partner' } : {}),
            ...(paid.length > 0 ? { contributions: round2(sum(paid.map(({ amount }) => amount))) } : {}), ...(late.length > 0 ? { lateContributions: round2(sum(late.map(({ amount }) => amount))) } : {}),
        });
    }

    const loans = facts.loans.filter(({ amount }) => amount > 0).map(({ id, label, amount, instrumentId, insured }): EstateDebt => {
        const paidFor = assets.find(asset => asset.id === instrumentId);
        return { id, label, amount: round2(amount), ...(paidFor?.holder ? { holder: paidFor.holder } : {}), ...(paidFor ? { assetId: paidFor.id } : {}), ...(insured ? { insured } : {}) };
    });
    return {
        jurisdiction, ...(region ? { region } : {}), ...family, ...(family.union === 'married' && spec.regimes.length > 0 ? { regime: spec.regimes[0] } : {}),
        assets: assets.sort((a, b) => b.value - a.value), debts: [...loans, ...debts].sort((a, b) => b.amount - a.amount), contracts: contracts.sort((a, b) => b.value - a.value), gifts: [], wishes: {},
    };
}

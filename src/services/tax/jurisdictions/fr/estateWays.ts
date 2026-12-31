/**
 * What French law allows to leave more and pay less (Epic E60 — TGLA-437), from what anyone does alone to what takes a
 * structure. Every figure comes from the registry.
 */
import type { EstateWay } from '../../estate/estate';
import { wayIn } from '../../estate/estateWays';
import { registryRules } from '../../registry/loadRegistry';
import { ratioOf } from '../../registry/schema';

/** What can be given at once, without a deed */
const MOVED = ['savings', 'investments', 'crypto'] as const;

export function frEstateWays(day: string): EstateWay[] {
    const entry = registryRules('FR', day.slice(0, 4));
    const { gifts, lifeInsurance, estates, usufruct, reducedGifts, companies, reliefs, afterDeath } = entry.params;
    const way = wayIn(entry);
    const years = gifts.renewalAfter.value;
    const age = lifeInsurance.premiumsBeforeAge.value;
    const free = lifeInsurance.deathAllowancePerBeneficiary.value;
    const rate = gifts.unrelatedRate.value;
    const months = usufruct.givenBefore.value;
    return [
        way('usualGift', 'gifts', 'alone', 'for_good', 'present-usage', { kinds: ['savings', 'movables'] }),
        way('allowance', 'gifts', 'alone', 'for_good', 'donations', { params: { child: gifts.childAllowance.value, sibling: gifts.siblingAllowance.value, nephew: gifts.nephewAllowance.value, years }, kinds: [...MOVED, 'tax_free', 'movables'] }),
        way('familyCash', 'gifts', 'alone', 'for_good', 'don-familial', { params: { limit: gifts.familyCash.value, donorAge: gifts.familyCashDonorBeforeAge.value, months: gifts.familyCashDeclaredWithin.value, years }, kinds: ['savings'] }),
        ...(reducedGifts && day <= (reducedGifts.period.end ?? day) ? [way('reducedGift', 'gifts', 'alone', 'for_good', reducedGifts.period.sourceId, {
            kinds: ['savings'],
            period: { start: reducedGifts.period.start, end: reducedGifts.period.end, ...(reducedGifts.period.pending ? { pending: true } : {}) },
            params: {
                rate: reducedGifts.rate.value, limit: reducedGifts.limit.value, perReceiver: reducedGifts.perReceiver.value, familyCash: reducedGifts.familyCash.value, months: reducedGifts.declaredWithin.value,
                charityRate: reducedGifts.charityRate.value, charityShareRate: reducedGifts.charityShare.value,
            },
        })] : []),
        way('grandchildren', 'gifts', 'alone', 'for_good', 'donations', { params: { allowance: gifts.grandchildAllowance.value, inherited: estates.defaultAllowance.value, years }, kinds: MOVED }),
        way('giveGains', 'investments', 'alone', 'for_good', 'titres-recus', { kinds: ['investments', 'crypto'] }),
        way('coinKeys', 'investments', 'alone', 'nothing', 'crypto-recus', { kinds: ['crypto'] }),
        way('insuranceEarly', 'contracts', 'alone', 'nothing', 'assurance-vie-deces', { params: { free, age }, kinds: ['savings', 'life_insurance'] }),
        way('insuranceLate', 'contracts', 'alone', 'nothing', 'assurance-vie-deces', { params: { free: estates.lateContributionsAllowance.value, age }, kinds: ['savings', 'life_insurance'] }),
        way('nameHeirs', 'contracts', 'alone', 'nothing', 'assurance-vie-deces', { params: { free }, kinds: ['life_insurance', 'pension'] }),
        way('spouseShare', 'partner', 'alone', 'nothing', 'qui-herite', { afterDeath: true }),
        way('civilWill', 'partner', 'alone', 'nothing', 'qui-herite'),

        way('sharedGift', 'family', 'professional', 'for_good', 'donation-notariee', { kinds: ['home', 'property'] }),
        way('bare', 'property', 'professional', 'keep_use', 'usufruit-donne', { params: { months }, kinds: ['home', 'property'] }),
        way('barePortfolio', 'investments', 'professional', 'keep_use', 'titres-partages', { params: { months }, kinds: ['investments'] }),
        way('capitalContract', 'investments', 'professional', 'for_good', 'contrat-capitalisation', { kinds: ['savings', 'investments'] }),
        way('splitClause', 'contracts', 'professional', 'nothing', 'clause-partagee', { params: { free }, kinds: ['life_insurance', 'pension'] }),
        way('spouseDeed', 'partner', 'professional', 'nothing', 'qui-herite'),
        way('union', 'partner', 'professional', 'nothing', 'successions', { params: { rate } }),
        way('adoption', 'family', 'professional', 'nothing', 'successions', { params: { rate } }),
        way('inventory', 'property', 'professional', 'nothing', 'calcul-succession', { params: { rate: estates.movablesFlatRate.value }, afterDeath: true, kinds: ['movables'] }),
        ...(reliefs ? [
            way('lease', 'property', 'professional', 'nothing', 'terres-louees', { kinds: ['farmland'], params: {
                rate: reliefs.farmland.value, limit: reliefs.farmlandLimit.value, years: reliefs.farmlandKept.value, longLimit: reliefs.farmlandLongLimit.value, longYears: reliefs.farmlandKeptLonger.value,
                aboveRate: reliefs.farmlandAbove.value, leaseYears: reliefs.farmlandLease.value,
            } }),
            way('forest', 'property', 'professional', 'nothing', 'bois-forets', { kinds: ['woodland'], params: { rate: ratioOf(reliefs.woodland), years: reliefs.woodlandManaged.value }, afterDeath: true }),
        ] : []),
        way('giveUp', 'family', 'professional', 'nothing', 'option-successorale', { afterDeath: true }),
        way('payLater', 'family', 'professional', 'nothing', 'paiement-succession', { afterDeath: true, kinds: ['home', 'property', 'business', 'farmland', 'woodland'], params: {
            years: afterDeath.instalmentsWithin.value, shareRate: afterDeath.hardToSellShare.value, longYears: afterDeath.hardToSellWithin.value,
        } }),

        way('universal', 'partner', 'structure', 'nothing', 'regime-matrimonial'),
        way('company', 'property', 'structure', 'keep_use', 'sci', { params: { child: gifts.childAllowance.value, homeRate: estates.mainResidenceReduction.value, loanRate: companies.loanDuty.value, years }, kinds: ['property'] }),
        ...(reliefs ? [
            way('business', 'business', 'structure', 'nothing', 'pacte-dutreil', { afterDeath: true, kinds: ['business'], params: {
                rate: reliefs.business.value, togetherYears: reliefs.businessTogether.value, keptYears: reliefs.businessKept.value, runYears: reliefs.businessRun.value, months: reliefs.businessSignedWithin.value,
            } }),
            way('businessGift', 'business', 'structure', 'for_good', 'entreprise-donnee', { kinds: ['business'], params: {
                rate: reliefs.business.value, giftRate: reliefs.businessGift.value, donorAge: reliefs.businessGiftBeforeAge.value,
            } }),
        ] : []),
    ];
}

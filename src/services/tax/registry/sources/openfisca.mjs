/**
 * France: what OpenFisca France says of each value of the registry (Epics E55, E59 — TGLA-353, TGLA-393). Read by the
 * weekly robot (scripts/tax-registry) and by the app itself, on each user's machine (registry/taxRateService.ts).
 * OpenFisca encodes the law with its references; its hosted API can lag a new law by months: every value comes with
 * the day it dates from, so that an old one never replaces a newer one.
 */

export const OPENFISCA_PARAMETER_URL = 'https://api.fr.openfisca.org/latest/parameter/';

/**
 * How a value is read from its parameter; the value in force at the end of the year when absent.
 *   brackets        a scale
 *   schedule        an amount that changes during the year
 *   previousYear    `factor` × the value of the year before, to the nearest euro (10 % of the social security ceiling)
 *   monthlyAverage  `factor` × the average of the twelve months, to the nearest euro (three times the minimum wage)
 * @typedef {{ path: string, id: string, read?: 'brackets' | 'schedule' | 'previousYear' | 'monthlyAverage', factor?: number }} ParameterLink
 * @typedef {{ id: string, values?: Record<string, unknown>, brackets?: Record<string, unknown>, lastValueStillValidOn: string | null }} TrimmedParameter
 * @typedef {{ value: number | Array<{ from: number, to: number | null, rate: number }> | Array<{ from: string, amount: number }>, from: string }} OfficialValue
 */

/** Registry value → OpenFisca parameter. @type {readonly ParameterLink[]} */
export const FR_PARAMETER_MAP = Object.freeze([
  { path: 'pfu.incomeTax', id: 'taxation_capital.prelevement_forfaitaire.partir_2018.taux_prelevement_forfaitaire_rev_capital_eligibles_pfu_interets_dividendes_etc' },
  { path: 'socialContributions.csgInvestmentIncome', id: 'taxation_capital.prelevements_sociaux.csg.taux_global.produits_de_placement' },
  // OpenFisca ends its "revenus du patrimoine" CSG in 2018: since then the same rate is "produits de placement"
  { path: 'socialContributions.csgCapitalGains', id: 'taxation_capital.prelevements_sociaux.csg.taux_global.produits_de_placement' },
  { path: 'socialContributions.crds', id: 'prelevements_sociaux.contributions_sociales.crds' },
  { path: 'socialContributions.solidarityLevy', id: 'taxation_capital.prelevements_sociaux.prelevements_solidarite.revenus_du_patrimoine' },
  { path: 'socialContributions.deductibleCsg', id: 'taxation_capital.prelevements_sociaux.csg.taux_deductible.revenus_du_patrimoine' },
  { path: 'incomeTax.brackets', id: 'impot_revenu.bareme_ir_depuis_1945.bareme', read: 'brackets' },
  { path: 'incomeTax.dividendAllowanceRate', id: 'impot_revenu.calcul_revenus_imposables.rvcm.revenus_capitaux_mobiliers_dividendes.taux_abattement' },
  { path: 'crypto.exemptionThreshold', id: 'impot_revenu.calcul_impot_revenu.pv.actifs_numeriques.plancher' },
  { path: 'lifeInsurance.allowanceSingle', id: 'impot_revenu.calcul_revenus_imposables.rvcm.produits_assurances_vies_assimiles.abattement_celib' },
  { path: 'lifeInsurance.allowanceCouple', id: 'impot_revenu.calcul_revenus_imposables.rvcm.produits_assurances_vies_assimiles.abattement_couple' },
  { path: 'lifeInsurance.reducedRate', id: 'taxation_capital.prelevement_forfaitaire.partir_2018.taux_prelevement_produits_assurance_vie_non_eligibles_prelevement_forfaitaire_unique' },
  { path: 'lifeInsurance.premiumsThreshold', id: 'taxation_capital.prelevement_forfaitaire.partir_2018.seuil_primes_applique_eligibilite_produits_assurance_vie_prelevement_forfaitaire_unique' },
  { path: 'familyQuotient.halfShareCap', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.plafond_avantages_procures_par_demi_part.general' },
  { path: 'familyQuotient.singleParentCap', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.plafond_avantages_procures_par_demi_part.celib_enf' },
  { path: 'familyQuotient.formerSingleParentCap', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.plafond_avantages_procures_par_demi_part.celib' },
  { path: 'familyQuotient.disabilityComplement', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.plafond_avantages_procures_par_demi_part.reduc_postplafond' },
  { path: 'familyQuotient.widowedComplement', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.plafond_avantages_procures_par_demi_part.reduc_postplafond_veuf' },
  { path: 'taxDiscount.single', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.decote.seuil_celib' },
  { path: 'taxDiscount.couple', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.decote.seuil_couple' },
  { path: 'taxDiscount.rate', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.decote.taux' },
  { path: 'overseasReduction.rate', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.abat_dom.guadeloupe_martinique_reunion.taux' },
  { path: 'overseasReduction.cap', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.abat_dom.guadeloupe_martinique_reunion.plaf' },
  { path: 'overseasReduction.remoteRate', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.abat_dom.guyane_mayotte.taux' },
  { path: 'overseasReduction.remoteCap', id: 'impot_revenu.calcul_impot_revenu.plaf_qf.abat_dom.guyane_mayotte.plaf' },
  { path: 'specialAllowances.attachedFamily', id: 'impot_revenu.calcul_revenus_imposables.abat_rni.enfant_marie' },
  { path: 'credits.homeServices.rate', id: 'impot_revenu.credits_impots.emploi_salarie_domicile.taux' },
  { path: 'credits.homeServices.cap', id: 'impot_revenu.credits_impots.emploi_salarie_domicile.plafond' },
  { path: 'credits.homeServices.maximumCap', id: 'impot_revenu.credits_impots.emploi_salarie_domicile.plafond_maximum' },
  { path: 'credits.childcare.rate', id: 'impot_revenu.credits_impots.gardenf.taux' },
  { path: 'credits.childcare.capPerChild', id: 'impot_revenu.credits_impots.gardenf.plafond' },
  { path: 'highIncome.single', id: 'impot_revenu.contributions_exceptionnelles.contribution_exceptionnelle_hauts_revenus.celibataire_ou_assimile', read: 'brackets' },
  { path: 'highIncome.couple', id: 'impot_revenu.contributions_exceptionnelles.contribution_exceptionnelle_hauts_revenus.maries_ou_pacses', read: 'brackets' },
  { path: 'earnedIncome.salaryDeductionRate', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatpro.taux' },
  { path: 'earnedIncome.salaryDeductionMinimum', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatpro.min' },
  { path: 'earnedIncome.salaryDeductionMaximum', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatpro.max' },
  { path: 'earnedIncome.pensionAllowanceRate', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatpen.taux' },
  { path: 'earnedIncome.pensionAllowanceMinimum', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatpen.min' },
  { path: 'earnedIncome.pensionAllowanceMaximum', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatpen.max' },
  { path: 'lifeAnnuity.under50', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatviag.taux1' },
  { path: 'lifeAnnuity.from50', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatviag.taux2' },
  { path: 'lifeAnnuity.from60', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatviag.taux3' },
  { path: 'lifeAnnuity.from70', id: 'impot_revenu.calcul_revenus_imposables.deductions.abatviag.taux4' },
  { path: 'youth.studentJobExemption', id: 'marche_travail.salaire_minimum.smic.smic_b_mensuel', read: 'monthlyAverage', factor: 3 },
  { path: 'youth.apprenticeExemption', id: 'marche_travail.salaire_minimum.smic.smic_b_mensuel', read: 'monthlyAverage', factor: 12 },
  { path: 'taxDiscount.collectionThreshold', id: 'impot_revenu.calcul_impot_revenu.recouvrement.min_avant_credits_impots' },
  { path: 'familySupport.adultChildCap', id: 'impot_revenu.calcul_revenus_imposables.charges_deductibles.pensions_alimentaires.plafond' },
  { path: 'familySupport.hostedChildFlat', id: 'impot_revenu.calcul_revenus_imposables.charges_deductibles.accueil_personne_agee.plafond' },
  { path: 'credits.donations.rate', id: 'impot_revenu.calcul_reductions_impots.dons.taux_reduction' },
  { path: 'credits.donations.incomeShareCap', id: 'impot_revenu.calcul_reductions_impots.dons.plafond_dons' },
  { path: 'credits.donations.aidRate', id: 'impot_revenu.calcul_reductions_impots.dons.dons_coluche.taux' },
  { path: 'credits.donations.aidCap', id: 'impot_revenu.calcul_reductions_impots.dons.dons_coluche.plafond', read: 'schedule' },
  { path: 'credits.homeServices.perDependant', id: 'impot_revenu.credits_impots.emploi_salarie_domicile.increment_plafond' },
  { path: 'credits.unionDues.rate', id: 'impot_revenu.credits_impots.cotisations_syndicales.taux' },
  { path: 'credits.unionDues.salaryShareCap', id: 'impot_revenu.credits_impots.cotisations_syndicales.plafond' },
  { path: 'credits.schooling.lowerSecondary', id: 'impot_revenu.calcul_reductions_impots.enfants_scolarises.college' },
  { path: 'credits.schooling.upperSecondary', id: 'impot_revenu.calcul_reductions_impots.enfants_scolarises.lycee' },
  { path: 'credits.schooling.higherEducation', id: 'impot_revenu.calcul_reductions_impots.enfants_scolarises.universite' },
  { path: 'credits.retirementSavings.floor', id: 'prelevements_sociaux.pss.plafond_securite_sociale_annuel', read: 'previousYear', factor: 0.1 },
  { path: 'credits.retirementSavings.ceiling', id: 'prelevements_sociaux.pss.plafond_securite_sociale_annuel', read: 'previousYear', factor: 0.8 },
  { path: 'highIncome.minimumTax.rate', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.taux_cdhr' },
  { path: 'highIncome.minimumTax.singleThreshold', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.seuil_celibataire' },
  { path: 'highIncome.minimumTax.coupleThreshold', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.seuil_couple' },
  { path: 'highIncome.minimumTax.dependantIncrease', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.majoration_impot_pac' },
  { path: 'highIncome.minimumTax.coupleIncrease', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.majoration_impot_couple' },
  { path: 'highIncome.minimumTax.smoothingRate', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.taux_decote' },
  { path: 'highIncome.minimumTax.smoothingSingleLimit', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.plafond_revenus_decote_celibataire' },
  { path: 'highIncome.minimumTax.smoothingCoupleLimit', id: 'impot_revenu.contributions_exceptionnelles.contribution_differentielle_hauts_revenus.plafond_revenus_decote_couple' },
  { path: 'rentalIncome.microThreshold', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microfoncier.plafond_recettes' },
  { path: 'rentalIncome.microAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microfoncier.taux' },
  { path: 'rentalIncome.deficitCap', id: 'impot_revenu.calcul_revenus_imposables.foncier_deduc.plafond' },
  { path: 'furnishedLetting.longTermThreshold', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bic.services.plafond' },
  { path: 'furnishedLetting.longTermAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bic.services.taux' },
  { path: 'microBusiness.salesThreshold', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bic.marchandises.plafond' },
  { path: 'microBusiness.servicesThreshold', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bnc.plafond' },
  { path: 'microBusiness.salesAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bic.marchandises.taux' },
  { path: 'microBusiness.servicesAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bic.services.taux' },
  { path: 'microBusiness.liberalAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_bnc.taux' },
  { path: 'microBusiness.minimumAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.montant_minimum' },
  { path: 'farm.microThreshold', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_ba.plafond_recettes' },
  { path: 'farm.microAllowance', id: 'impot_revenu.calcul_revenus_imposables.rpns.micro.microentreprise.regime_micro_ba.taux' },
  { path: 'microBusiness.flatTaxSales', id: 'impot_revenu.calcul_revenus_imposables.rpns.microsocial.vente' },
  { path: 'microBusiness.flatTaxServices', id: 'impot_revenu.calcul_revenus_imposables.rpns.microsocial.servi' },
  { path: 'microBusiness.flatTaxLiberal', id: 'impot_revenu.calcul_revenus_imposables.rpns.microsocial.bnc' },
  { path: 'reductionCaps.general', id: 'impot_revenu.credits_impots.plaf_nich.plafond' },
]);

/** The part of an answer the comparison reads: recorded as a fixture, so the tests never touch the network. */
export function trimOpenFiscaParameter(/** @type {any} */ raw) {
  return {
    id: raw.id,
    ...(raw.values ? { values: raw.values } : {}),
    ...(raw.brackets ? { brackets: raw.brackets } : {}),
    lastValueStillValidOn: raw.metadata?.last_value_still_valid_on ?? null,
  };
}

/** The value in force on `date` (YYYY-MM-DD): the latest one dated on or before it; null when none or repealed. */
export function valueAt(/** @type {Record<string, any> | undefined} */ values, /** @type {string} */ date) {
  const dates = Object.keys(values ?? {}).filter((key) => key <= date).sort();
  if (dates.length === 0) return null;
  return values[dates[dates.length - 1]];
}

/** A barème in force on `date`, in the registry's shape ({ from, to, rate }), or null. */
export function bracketsAt(/** @type {Record<string, any> | undefined} */ brackets, /** @type {string} */ date) {
  const table = valueAt(brackets, date);
  if (!table || typeof table !== 'object') return null;
  const thresholds = Object.entries(table)
    .filter(([, rate]) => typeof rate === 'number')
    .map(([threshold, rate]) => ({ from: Number(threshold), rate }))
    .sort((a, b) => a.from - b.from);
  return thresholds.map((bracket, index) => ({ ...bracket, to: index + 1 < thresholds.length ? thresholds[index + 1].from : null }));
}

const isAmount = (/** @type {unknown} */ value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isTable = (/** @type {unknown} */ table) => typeof table === 'object' && table !== null;
const lastDate = (/** @type {Record<string, unknown>} */ table, /** @type {string} */ day) => Object.keys(table).filter((date) => date <= day).sort().at(-1);

/**
 * What a parameter says of a tax year, and the day it dates from. Null when it says nothing usable: unknown, repealed
 * or damaged. A rate that dates from an earlier year may still be right, or simply not be updated yet.
 * @param {TrimmedParameter | undefined} parameter
 * @param {ParameterLink} link
 * @param {string} taxYear
 * @returns {OfficialValue | null}
 */
export function officialValue(parameter, { read, factor = 1 }, taxYear) {
  const table = read === 'brackets' ? parameter?.brackets : parameter?.values;
  if (!isTable(table)) return null;
  const end = `${read === 'previousYear' ? Number(taxYear) - 1 : taxYear}-12-31`;
  const from = lastDate(table, end);
  if (!from) return null;
  if (read === 'brackets') {
    const value = bracketsAt(table, end);
    return value && value.length > 0 ? { value, from } : null;
  }
  const value = table[from];
  if (!isAmount(value)) return null;
  if (read === 'previousYear') return { value: Math.round(value * factor), from: `${Number(from.slice(0, 4)) + 1}${from.slice(4)}` };
  if (read === 'monthlyAverage') {
    const months = Array.from({ length: 12 }, (_, month) => valueAt(table, `${taxYear}-${String(month + 1).padStart(2, '0')}-01`));
    if (!months.every(isAmount)) return null;
    // To the cent first: 1801.8 × 12 / 12 is not exactly 1801.8
    const average = Math.round((months.reduce((sum, month) => sum + month, 0) / 12) * 1e6) / 1e6;
    return { value: Math.round(average * factor), from: from.startsWith(taxYear) ? `${taxYear}-01-01` : from };
  }
  if (read === 'schedule') {
    const start = `${taxYear}-01-01`;
    const steps = [start, ...Object.keys(table).filter((date) => date > start && date <= end).sort()].map((date) => ({ from: date, amount: valueAt(table, date) }));
    return steps.every(({ amount }) => isAmount(amount)) ? { value: steps, from } : null;
  }
  return { value, from };
}

const sameNumber = (/** @type {unknown} */ a, /** @type {unknown} */ b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9;

/** Whether two values of the registry are the same: a number, a scale or a schedule. @returns {boolean} */
export function sameValue(/** @type {any} */ a, /** @type {any} */ b) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((row, index) => Object.keys(row).every((key) => row[key] === b[index][key] || sameNumber(row[key], b[index][key])));
  return a === b || sameNumber(a, b);
}

/** The value at a path of an entry's `params`. @returns {any} */
export const readPath = (/** @type {any} */ params, /** @type {string} */ path) => path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), params);

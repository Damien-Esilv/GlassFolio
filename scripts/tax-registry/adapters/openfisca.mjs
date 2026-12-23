/**
 * France: compare the registry with the parameters of OpenFisca France (Epic E55 — TGLA-353).
 * OpenFisca encodes the law with its references; its hosted API can lag a new law by months, so a difference is
 * only ever reported for review (a pull request), never written into the registry by itself.
 */

export const OPENFISCA_PARAMETER_URL = 'https://api.fr.openfisca.org/latest/parameter/';

/** Registry value → OpenFisca parameter. `kind: 'brackets'` reads a barème, the others a value. */
export const FR_PARAMETER_MAP = Object.freeze([
  { path: 'pfu.incomeTax', id: 'taxation_capital.prelevement_forfaitaire.partir_2018.taux_prelevement_forfaitaire_rev_capital_eligibles_pfu_interets_dividendes_etc' },
  { path: 'socialContributions.csgInvestmentIncome', id: 'taxation_capital.prelevements_sociaux.csg.taux_global.produits_de_placement' },
  // OpenFisca ends its "revenus du patrimoine" CSG in 2018: since then the same rate is "produits de placement"
  { path: 'socialContributions.csgCapitalGains', id: 'taxation_capital.prelevements_sociaux.csg.taux_global.produits_de_placement' },
  { path: 'socialContributions.crds', id: 'prelevements_sociaux.contributions_sociales.crds' },
  { path: 'socialContributions.solidarityLevy', id: 'taxation_capital.prelevements_sociaux.prelevements_solidarite.revenus_du_patrimoine' },
  { path: 'socialContributions.deductibleCsg', id: 'taxation_capital.prelevements_sociaux.csg.taux_deductible.revenus_du_patrimoine' },
  { path: 'incomeTax.brackets', id: 'impot_revenu.bareme_ir_depuis_1945.bareme', kind: 'brackets' },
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
  { path: 'highIncome.single', id: 'impot_revenu.contributions_exceptionnelles.contribution_exceptionnelle_hauts_revenus.celibataire_ou_assimile', kind: 'brackets' },
  { path: 'highIncome.couple', id: 'impot_revenu.contributions_exceptionnelles.contribution_exceptionnelle_hauts_revenus.maries_ou_pacses', kind: 'brackets' },
]);

/** The part of an answer the comparison reads: recorded as a fixture, so the tests never touch the network. */
export function trimOpenFiscaParameter(raw) {
  return {
    id: raw.id,
    ...(raw.values ? { values: raw.values } : {}),
    ...(raw.brackets ? { brackets: raw.brackets } : {}),
    lastValueStillValidOn: raw.metadata?.last_value_still_valid_on ?? null,
  };
}

/** The value in force on `date` (YYYY-MM-DD): the latest one dated on or before it; null when none or repealed. */
export function valueAt(values, date) {
  const dates = Object.keys(values ?? {}).filter((key) => key <= date).sort();
  if (dates.length === 0) return null;
  return values[dates[dates.length - 1]];
}

/** A barème in force on `date`, in the registry's shape ({ from, to, rate }), or null. */
export function bracketsAt(brackets, date) {
  const table = valueAt(brackets, date);
  if (!table || typeof table !== 'object') return null;
  const thresholds = Object.entries(table)
    .filter(([, rate]) => typeof rate === 'number')
    .map(([threshold, rate]) => ({ from: Number(threshold), rate }))
    .sort((a, b) => a.from - b.from);
  return thresholds.map((bracket, index) => ({ ...bracket, to: index + 1 < thresholds.length ? thresholds[index + 1].from : null }));
}

const readPath = (params, path) => path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), params);
const sameNumber = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9;

function sameBrackets(registry, official) {
  return Array.isArray(official)
    && registry.length === official.length
    && registry.every((bracket, index) => sameNumber(bracket.from, official[index].from) && sameNumber(bracket.rate, official[index].rate));
}

/**
 * Differences between French registry entries and OpenFisca. `fetchParameter(id)` returns a trimmed parameter.
 * A year is read at its last day: the rule that applied to that year's income.
 */
export async function compareWithOpenFisca(entries, fetchParameter) {
  const parameters = new Map();
  for (const { id } of FR_PARAMETER_MAP) parameters.set(id, await fetchParameter(id));
  const differences = [];
  for (const entry of entries.filter((candidate) => candidate.countryCode === 'FR')) {
    const date = `${entry.taxYear}-12-31`;
    for (const mapping of FR_PARAMETER_MAP) {
      const param = readPath(entry.params, mapping.path);
      if (!param) continue;
      const parameter = parameters.get(mapping.id);
      const official = mapping.kind === 'brackets' ? bracketsAt(parameter?.brackets, date) : valueAt(parameter?.values, date);
      const same = mapping.kind === 'brackets' ? sameBrackets(param.value, official) : sameNumber(param.value, official);
      if (!same) {
        differences.push({
          country: 'FR',
          taxYear: entry.taxYear,
          path: mapping.path,
          registry: param.value,
          official,
          officialSource: `${OPENFISCA_PARAMETER_URL}${mapping.id}`,
          officialCheckedUpTo: parameter?.lastValueStillValidOn ?? null,
        });
      }
    }
  }
  return differences;
}

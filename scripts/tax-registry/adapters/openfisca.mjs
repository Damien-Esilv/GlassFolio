/**
 * France: compare the registry with OpenFisca France (Epic E55 — TGLA-353). What each parameter says is read by
 * src/services/tax/registry/sources/openfisca.mjs, shared with the app; here, every difference is reported for review
 * (a pull request), even when OpenFisca is only late. Nothing is written into the registry.
 */
import { FR_PARAMETER_MAP, OPENFISCA_PARAMETER_URL, officialValue, readPath, sameValue } from '../../../src/services/tax/registry/sources/openfisca.mjs';

export * from '../../../src/services/tax/registry/sources/openfisca.mjs';

/**
 * Differences between French registry entries and OpenFisca. `fetchParameter(id)` returns a trimmed parameter.
 * A year is read at its last day: the rule that applied to that year's income.
 */
export async function compareWithOpenFisca(entries, fetchParameter) {
  const parameters = new Map();
  for (const id of new Set(FR_PARAMETER_MAP.map((link) => link.id))) parameters.set(id, await fetchParameter(id));
  const differences = [];
  for (const entry of entries.filter((candidate) => candidate.countryCode === 'FR')) {
    for (const link of FR_PARAMETER_MAP) {
      const param = readPath(entry.params, link.path);
      if (!param) continue;
      const parameter = parameters.get(link.id);
      const official = officialValue(parameter, link, entry.taxYear)?.value ?? null;
      if (!sameValue(param.value, official)) {
        differences.push({
          country: 'FR',
          taxYear: entry.taxYear,
          path: link.path,
          registry: param.value,
          official,
          officialSource: `${OPENFISCA_PARAMETER_URL}${link.id}`,
          officialCheckedUpTo: parameter?.lastValueStillValidOn ?? null,
        });
      }
    }
  }
  return differences;
}

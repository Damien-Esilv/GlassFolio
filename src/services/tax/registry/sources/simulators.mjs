/**
 * The calculators of service-public.gouv.fr (Epic E60 — TGLA-440). Neither has an API nor reads its address, but each one
 * takes the answers of a form sent from anywhere and shows its result at once. The page « Inheritance » opens the first
 * one filled in, on a click; the weekly robot asks both the cases of tests/fixtures/tax-registry/calculators.json again.
 */

const CALCULATORS = 'https://www.service-public.gouv.fr/simulateur/calcul/';
export const SUCCESSION_CALCULATOR = `${CALCULATORS}droits-succession`;
export const USUFRUCT_CALCULATOR = `${CALCULATORS}bareme-fiscal-usufruit`;

/** On the page where the answer is shown at once */
const COMMON = { view: 'Particuliers-DSE', step: '1', script: '0' };

const direct = (/** @type {string} */ tie) => ({ liensParenteDirect: tie });
const line = (/** @type {string} */ tie) => ({ ...direct(tie), renonciationParent: 'non' });
const family = (/** @type {string} */ tie, /** @type {Record<string, string>} */ more = {}) => ({ ...direct('autreMembreFamille'), liensParenteSuite: tie, ...more });

/** Who receives, in the words of the calculator; the space at the end of the last one is its own. @type {Readonly<Record<string, Record<string, string>>>} */
const HEIRS = Object.freeze({
  spouse: direct('sa femme ou son mari'),
  civil_partner: direct('son partenaire de Pacs'),
  child: line('sa fille ou son fils'),
  grandchild: line('sa petite-fille ou son petit-fils'),
  great_grandchild: family('son arrière-petite-fille ou fils'),
  parent: line('sa mère ou son père'),
  grandparent: family('sa grand-mère ou son grand-père'),
  sibling: family('sa soeur ou son frère', { vieAvecDefunt5Ans: 'non', renonciationFrereSoeur: 'non' }),
  niece_nephew: family('sa nièce ou son neveu', { renonciationFrereSoeur: 'non' }),
  relative: family('un autre membre de la famille', { liensParenteFin: 'sa cousine ou son cousin germain' }),
  friend: direct('sans lien de parenté '),
});

/**
 * The fields of the calculator of inheritance tax for one heir: their part of the estate, without gifts nor life insurance.
 * @param {{ heir: string, disabled?: boolean, amount: number, day: string }} given `day`: YYYY-MM-DD
 * @returns {Record<string, string>}
 */
export function successionFields({ heir, disabled = false, amount, day }) {
  const tie = HEIRS[heir];
  if (!tie) throw new Error(`No such heir in the calculator: ${heir}`);
  return {
    ...COMMON, result: '', qualiteDefunt: 'Autre', domicileDefuntEnFrance: 'oui', dateOuvertureSuccession: day,
    montantActifSuccessoral: amount.toFixed(2), situationHandicap: disabled ? 'oui' : 'non', mutileDeGuerre: 'non', ...tie,
  };
}

/** The fields of the calculator of a usufruct. @returns {Record<string, string>} */
export const usufructFields = (/** @type {{ age: number, value: number }} */ { age, value }) => ({ ...COMMON, ValeurBien: value.toFixed(2), ageusufuitier: String(age) });

/** HMRC's own checker, « Check if you need to pay Inheritance Tax »: no name, one question after the other; it finds the value of an estate. */
export const ESTATE_CHECKER = 'https://www.tax.service.gov.uk/guidance/check-inheritance-tax-due';

/**
 * What it asks, in its order: the page of an amount, after the yes or no it may ask `first`. `say` is the answer that leads
 * to the amount: before what the partner receives, it asks whether they receive everything. Without a `key`: 0 or « no ».
 * @type {ReadonlyArray<{ key?: string, first?: string, say?: 'yes' | 'no', page: string }>}
 */
export const ESTATE_QUESTIONS = Object.freeze([
  { key: 'day', page: 'input/date-of-death' },
  { key: 'property', page: 'input/property' },
  { key: 'homeToFamily', first: 'question/descendants', say: 'yes', page: 'input/home-value' },
  { key: 'money', page: 'input/money' },
  { key: 'belongings', page: 'input/personal-items' },
  { key: 'shares', page: 'input/stocks-and-shares' },
  { page: 'input/assets-in-trust' },
  { page: 'foreign-assets' },
  { key: 'other', page: 'input/other-assets' },
  { key: 'mortgages', page: 'input/mortgage' },
  { key: 'debts', page: 'input/debts' },
  { page: 'input/funeral-expenses' },
  { key: 'gifts', first: 'question/receive-gifts', say: 'yes', page: 'input/gifts' },
  { page: 'question/benefit-from-gifts' },
  { key: 'unused', first: 'question/inherited-unused-threshold', say: 'yes', page: 'input/unused-threshold' },
  { key: 'partner', first: 'question/all-assets-left-to-spouse', say: 'no', page: 'input/assets-left-to-spouse' },
  { key: 'charity', page: 'input/assets-left-to-charity' },
  { page: 'question/need-probate-figures' },
]);

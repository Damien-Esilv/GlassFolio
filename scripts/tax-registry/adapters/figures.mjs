/**
 * What an official page says in figures: amounts, rates, lengths of time, fractions and dates (Epic E60 — TGLA-440). Pages
 * are compared by them: a new measure always brings one, and they tell a reader at once what moved.
 */
const MONTHS = 'janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|January|February|March|April|May|June|July|August|September|October|November|December';
const FIGURE = new RegExp(
  [
    String.raw`£\d+(?:,\d{3})*(?:\.\d+)?(?: (?:million|billion))?`,
    String.raw`\d{1,3}(?: \d{3})+(?:,\d+)? €`,
    String.raw`\d+(?:,\d+)? €`,
    String.raw`\d+(?:[.,]\d+)? ?%`,
    String.raw`\d{1,2} (?:${MONTHS}) \d{4}`,
    String.raw`(?<!\d)\d{1,3} (?:années?|ans?|mois|jours?|(?:tax )?years?|months?|days?)(?![a-zé])`,
    String.raw`(?<![\d/])\d/\d(?![\d/])`,
  ].join('|'),
  'g',
);

/** Lengths of time that a law writes in letters */
const LETTERS = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, vingt: 20, 'vingt-deux': 22, trente: 30, cinquante: 50, soixante: 60, 'soixante-dix': 70, 'quatre-vingts': 80,
  one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
};
const IN_LETTERS = new RegExp(String.raw`(?<![\wé-])(${Object.keys(LETTERS).sort((a, b) => b.length - a.length).join('|')})(?= (?:années?|ans?|mois|jours?|(?:tax )?years?|months?|days?)(?![a-zé]))`, 'gi');

/** One way of writing each figure: « 0,20% » and « 0,2 % », « 10 années » and « 10 ans » are the same */
const tidy = (figure) => figure
  .replace(/ ?%$/, ' %')
  .replace(/([.,]\d*?)0+(?= [%€])/, '$1')
  .replace(/[.,](?= [%€])/, '')
  .replace(/(?:années?|ans?)$/, 'ans')
  .replace(/jour$/, 'jours')
  .replace(' tax year', ' year');

/** The figures of a text, each one once, in a stable order. */
export function figuresOf(text) {
  const plain = text
    .replace(/\s+/g, ' ')
    .replace(/(\d)\.(?=\d{3} ?(?:€|euros?))/g, '$1 ')
    .replace(/(\d) ?euros?(?![a-z])/g, '$1 €')
    .replace(/(\d)€/g, '$1 €')
    .replace(/(\d)er (?=[a-zé])/g, '$1 ')
    .replace(/(?<![a-z])la moitié(?![a-zé])/gi, '1/2')
    .replace(/(?<![a-z])trois quarts(?![a-z])/gi, '3/4')
    .replace(IN_LETTERS, (word) => String(LETTERS[word.toLowerCase()]));
  return [...new Set((plain.match(FIGURE) ?? []).map(tidy))].sort();
}

const french = (value) => value.toLocaleString('fr-FR', { maximumFractionDigits: 4 }).replace(/\s/g, ' ');
const euros = (amount) => `${french(amount)} €`;
const pounds = (amount) => `£${amount.toLocaleString('en-GB')}`;
const longDate = (day, language) => new Date(`${day}T00:00:00Z`).toLocaleDateString(language, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace('1er ', '1 ');
const LENGTHS = { years: 'ans', months: 'mois', days: 'jours' };

/** How the pages of a country write each kind of value: every figure that must be on the page. */
const FRENCH = {
  amount: ({ value }) => [euros(value)],
  rate: ({ value }) => [`${french(value * 100)} %`],
  count: ({ value, unit }) => [`${value} ${LENGTHS[unit]}`],
  ratio: ({ numerator, denominator }) => [`${numerator}/${denominator}`],
  period: ({ end }) => (end ? [longDate(end, 'fr-FR')] : []),
  brackets: ({ value, unit }) => value.flatMap(({ to, rate }) => [...(to === null ? [] : [unit ? `${to} ${LENGTHS[unit]}` : euros(to)]), `${french(rate * 100)} %`]),
};
const BRITISH = {
  amount: ({ value }) => [pounds(value)],
  rate: ({ value }) => [`${Number((value * 100).toFixed(4))} %`],
  count: ({ value, unit }) => [`${value} ${value === 1 ? unit.replace(/s$/, '') : unit}`],
  // « £1 for every £2 »
  ratio: ({ numerator, denominator }) => [pounds(numerator), pounds(denominator)],
  period: ({ start }) => [longDate(start, 'en-GB')],
};

const writtenAs = (ways, country) => (param) => {
  if (!ways[param.kind]) throw new Error(`Nobody said how a ${country} page writes a value of kind ${param.kind}`);
  return ways[param.kind](param);
};
export const frenchFigures = writtenAs(FRENCH, 'French');
export const britishFigures = writtenAs(BRITISH, 'British');

/** What moved on a page since its last review, or null. Nothing added nor removed: its publisher announces a change in words only. */
export function movedOn(before, after) {
  const known = before?.figures ?? [];
  const added = after.figures.filter((figure) => !known.includes(figure));
  const removed = known.filter((figure) => !after.figures.includes(figure));
  return added.length > 0 || removed.length > 0 || before?.updatedAt !== after.updatedAt ? { added, removed } : null;
}

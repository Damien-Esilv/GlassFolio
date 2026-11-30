import { siCarrefour, siN26 } from 'simple-icons';
import type { BrandIcon } from './syncBrands';

/**
 * French banks, brokers and life insurers shown on the public sync page (TGLA-263).
 *
 * The app itself never uses this list: it asks the Woob worker for every bank module that loads
 * (companions/woob/glassfolio_woob/catalog.py). This is a hand-picked, marketing-only selection of
 * those modules, checked against the pinned Woob (companions/woob/woob-source.json). Out of it: a bank Woob
 * cannot read right now (Caisse d'Épargne waits for a Woob fix) and brands that no longer serve French
 * customers (Crédit du Nord, now Société Générale; ING and AXA Banque, which left retail banking in France).
 *
 * Every bank shows its official icon, taken from its own website on 2026-11-30 with Damien's approval and
 * scaled down (public/brands/), or its Simple Icons glyph. Carrefour Banque uses the Carrefour mark: its site
 * only publishes a 16 px icon.
 */
export type ShowcaseBankRow = 'banks' | 'savings';

export interface ShowcaseBank {
  /** Woob module id */
  module: string;
  /** Brand name, as the bank writes it */
  name: string;
  row: ShowcaseBankRow;
  icon: BrandIcon;
}

export const SHOWCASE_BANKS: readonly ShowcaseBank[] = [
  { module: 'boursorama', name: 'BoursoBank', row: 'banks', icon: { file: 'boursorama.svg', padded: true } },
  { module: 'bnp', name: 'BNP Paribas', row: 'banks', icon: { file: 'bnp.webp' } },
  { module: 'cragr', name: 'Crédit Agricole', row: 'banks', icon: { file: 'cragr.webp' } },
  { module: 'societegenerale', name: 'Société Générale', row: 'banks', icon: { file: 'societegenerale.webp' } },
  { module: 'lcl', name: 'LCL', row: 'banks', icon: { file: 'lcl.webp' } },
  { module: 'creditmutuel', name: 'Crédit Mutuel', row: 'banks', icon: { file: 'creditmutuel.webp' } },
  { module: 'banquepopulaire', name: 'Banque Populaire', row: 'banks', icon: { file: 'banquepopulaire.webp' } },
  { module: 'bp', name: 'La Banque Postale', row: 'banks', icon: { file: 'bp.webp' } },
  { module: 'fortuneo', name: 'Fortuneo', row: 'banks', icon: { file: 'fortuneo.webp' } },
  { module: 'hellobank', name: 'Hello bank!', row: 'banks', icon: { file: 'hellobank.webp' } },
  { module: 'bforbank', name: 'BforBank', row: 'banks', icon: { file: 'bforbank.webp' } },
  { module: 'bred', name: 'BRED', row: 'banks', icon: { file: 'bred.webp' } },
  { module: 'milleis', name: 'Milleis', row: 'banks', icon: { file: 'milleis.webp' } },
  { module: 'n26', name: 'N26', row: 'banks', icon: { simple: siN26 } },
  { module: 'carrefourbanque', name: 'Carrefour Banque', row: 'banks', icon: { simple: siCarrefour } },
  { module: 'nef', name: 'La Nef', row: 'banks', icon: { file: 'nef.webp' } },
  { module: 'boursedirect', name: 'Bourse Direct', row: 'savings', icon: { file: 'boursedirect.webp' } },
  { module: 'degiro', name: 'DEGIRO', row: 'savings', icon: { file: 'degiro.webp' } },
  { module: 'amundi', name: 'Amundi', row: 'savings', icon: { file: 'amundi.webp' } },
  { module: 'yomoni', name: 'Yomoni', row: 'savings', icon: { file: 'yomoni.webp' } },
  { module: 'nalo', name: 'Nalo', row: 'savings', icon: { file: 'nalo.webp' } },
  { module: 'spirica', name: 'Spirica', row: 'savings', icon: { file: 'spirica.webp' } },
  { module: 'suravenir', name: 'Suravenir', row: 'savings', icon: { file: 'suravenir.webp' } },
  { module: 'swisslife', name: 'Swiss Life', row: 'savings', icon: { file: 'swisslife.webp' } },
  { module: 'abeilleassurances', name: 'Abeille Assurances', row: 'savings', icon: { file: 'abeilleassurances.webp' } },
  { module: 'groupama', name: 'Groupama', row: 'savings', icon: { file: 'groupama.webp' } },
  { module: 'ganassurances', name: 'Gan Assurances', row: 'savings', icon: { file: 'ganassurances.webp' } },
  { module: 'gmf', name: 'GMF', row: 'savings', icon: { file: 'gmf.webp' } },
  { module: 'afer', name: 'Afer', row: 'savings', icon: { file: 'afer.webp' } },
];

export const SHOWCASE_BANK_ROWS: readonly ShowcaseBankRow[] = ['banks', 'savings'];

export const showcaseBanksOfRow = (row: ShowcaseBankRow): readonly ShowcaseBank[] =>
  SHOWCASE_BANKS.filter((bank) => bank.row === row);

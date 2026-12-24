/**
 * Company behind the banks, brokers and platforms often held from France (Epic E59 — TGLA-392): what form 3916 / 3916-bis
 * asks about them, so nobody has to look it up. Taken on DIRECTORY_VERIFIED_AT from each company's own legal page or from
 * a public register: the ESMA register of crypto-asset service providers, the LEI register (GLEIF), the American FDIC.
 * Proposals only: what the user writes always wins. A name that fits several companies is left to the user.
 */
import type { Account, Institute } from '../types/types.backend';

/** Day every line below was compared with its source */
export const DIRECTORY_VERIFIED_AT = '2026-12-24';

/** What an account holds: some groups keep each in a different company, sometimes in a different country. */
export type HeldKind = 'cash' | 'securities' | 'digital_assets';

export interface KnownCompany {
    legalName: string;
    /** Postal address, without the country */
    address: string;
    /** ISO code; FR for a branch in France, whose accounts are not held abroad */
    country: string;
    website: string;
    /** What it holds; everything when absent */
    kinds?: readonly HeldKind[];
    sourceUrl: string;
}

export interface KnownInstitution {
    /** Names it goes by, in capitals: an institution is one of them when its name starts with it */
    names: readonly string[];
    companies: readonly KnownCompany[];
}

const ESMA = 'https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/markets-crypto-assets-regulation-mica';
const LEI = 'https://search.gleif.org/';
const REVOLUT = 'https://help.revolut.com/fr-FR/help/profile-and-plan/more-help-with-my-account/tax-declaration/fr-understanding-your-revolut-products-and-where-they-are-held/';

export const INSTITUTION_DIRECTORY: readonly KnownInstitution[] = [
    // ---- Brokers ----
    { names: ['DEGIRO', 'FLATEXDEGIRO'], companies: [{ legalName: 'flatexDEGIRO Bank Dutch Branch', address: 'Amstelplein 1, 1096 HA Amsterdam', country: 'NL', website: 'https://www.degiro.fr', sourceUrl: 'https://www.degiro.fr/' }] },
    { names: ['INTERACTIVE BROKERS', 'IBKR'], companies: [{ legalName: 'Interactive Brokers Ireland Limited', address: 'North Dock One, 91/92 North Wall Quay, Dublin 1, D01 H7V7', country: 'IE', website: 'https://www.interactivebrokers.ie', sourceUrl: 'https://www.interactivebrokers.ie/en/home.php' }] },
    {
        names: ['TRADE REPUBLIC'],
        companies: [
            { legalName: 'Trade Republic Bank GmbH', address: 'Brunnenstraße 19-21, 10119 Berlin', country: 'DE', website: 'https://traderepublic.com', sourceUrl: ESMA },
            // Accounts with a French IBAN and their securities since January 2025; crypto-assets stay in Berlin
            { legalName: 'Trade Republic Bank GmbH, Branch France', address: '29 rue du Pont, 92200 Neuilly-sur-Seine', country: 'FR', website: 'https://traderepublic.com', kinds: ['cash', 'securities'], sourceUrl: 'https://traderepublic.com/fr-fr/imprint' },
        ],
    },
    { names: ['SCALABLE CAPITAL', 'SCALABLE'], companies: [{ legalName: 'Scalable Capital Bank GmbH', address: 'Seitzstraße 8e, 80538 München', country: 'DE', website: 'https://scalable.capital', sourceUrl: 'https://de.scalable.capital/impressum' }] },
    { names: ['LIGHTYEAR'], companies: [{ legalName: 'Lightyear Europe AS', address: 'Volta 1, 10412 Tallinn', country: 'EE', website: 'https://lightyear.com', sourceUrl: 'https://lightyear.com/fr-fr' }] },
    { names: ['TRADING 212', 'TRADING212'], companies: [{ legalName: 'Trading 212 Markets Ltd', address: 'Agias Filaxeos 1, Floor 2, Office 1, 3025 Limassol', country: 'CY', website: 'https://www.trading212.com', sourceUrl: LEI }] },
    { names: ['ETORO'], companies: [{ legalName: 'eToro (Europe) Ltd', address: '4 Profiti Ilias Street, Kanika Business Centre, 7th Floor, Germasogeia, 4046 Limassol', country: 'CY', website: 'https://www.etoro.com', sourceUrl: ESMA }] },
    {
        names: ['XTB'],
        companies: [
            { legalName: 'XTB S.A.', address: 'ul. Prosta 67, 00-838 Warszawa', country: 'PL', website: 'https://www.xtb.com', sourceUrl: LEI },
            { legalName: 'XTB S.A. Succursale française', address: '20 avenue André Prothin, 92927 Paris La Défense', country: 'FR', website: 'https://www.xtb.com', sourceUrl: LEI },
        ],
    },
    {
        names: ['SWISSQUOTE'],
        companies: [
            { legalName: 'Swissquote Bank SA', address: 'Chemin de la Crétaux 33, 1196 Gland', country: 'CH', website: 'https://www.swissquote.com', sourceUrl: LEI },
            { legalName: 'Swissquote Bank Europe SA', address: '2 rue Edward Steichen, L-2540 Luxembourg', country: 'LU', website: 'https://www.swissquote.com', sourceUrl: LEI },
        ],
    },
    { names: ['FREEDOM24', 'FREEDOM FINANCE'], companies: [{ legalName: 'Freedom Finance Europe Ltd', address: 'Christaki Kranou 20, Freedom Tower, Floor 5, Germasogeia, 4041 Limassol', country: 'CY', website: 'https://freedom24.com', sourceUrl: LEI }] },
    // ---- Banks and payment accounts ----
    {
        names: ['REVOLUT'],
        companies: [
            { legalName: 'Revolut Bank UAB', address: 'Konstitucijos pr. 21B, LT-08130 Vilnius', country: 'LT', website: 'https://www.revolut.com', kinds: ['cash'], sourceUrl: LEI },
            { legalName: 'Revolut France, succursale de Revolut Bank UAB', address: '10 avenue Kléber, 75116 Paris', country: 'FR', website: 'https://www.revolut.com', kinds: ['cash'], sourceUrl: REVOLUT },
            { legalName: 'Revolut Securities Europe UAB', address: 'Konstitucijos pr. 21B, LT-08130 Vilnius', country: 'LT', website: 'https://www.revolut.com', kinds: ['securities'], sourceUrl: REVOLUT },
            { legalName: 'Revolut Digital Assets (Europe) Ltd', address: 'Soho Embassy, Omonoias 13, 3052 Limassol', country: 'CY', website: 'https://www.revolut.com', kinds: ['digital_assets'], sourceUrl: ESMA },
        ],
    },
    {
        names: ['N26'],
        companies: [
            { legalName: 'N26 Bank SE', address: 'Voltairestraße 8, 10179 Berlin', country: 'DE', website: 'https://n26.com', sourceUrl: 'https://n26.com/en-eu/imprint' },
            { legalName: 'N26 Bank SE, succursale française', address: '17-21 rue Saint-Fiacre, 75002 Paris', country: 'FR', website: 'https://n26.com', sourceUrl: LEI },
        ],
    },
    {
        names: ['BUNQ'],
        companies: [
            { legalName: 'bunq B.V.', address: 'Basisweg 32, 1043 AP Amsterdam', country: 'NL', website: 'https://www.bunq.com', sourceUrl: 'https://www.bunq.com/imprint' },
            { legalName: 'bunq B.V., succursale française', address: "27 avenue de l'Opéra, 75001 Paris", country: 'FR', website: 'https://www.bunq.com', sourceUrl: LEI },
        ],
    },
    {
        names: ['VIVID'],
        companies: [
            { legalName: 'Vivid Money S.A.', address: '21 rue Glesener, L-1631 Luxembourg', country: 'LU', website: 'https://vivid.money', sourceUrl: LEI },
            { legalName: 'Vivid Money S.A., succursale française', address: '9 rue du Quatre-Septembre, 75002 Paris', country: 'FR', website: 'https://vivid.money', sourceUrl: LEI },
        ],
    },
    { names: ['WISE', 'TRANSFERWISE'], companies: [{ legalName: 'Wise Europe SA', address: 'Rue du Trône 100, 1050 Bruxelles', country: 'BE', website: 'https://wise.com', sourceUrl: 'https://wise.com/fr/' }] },
    { names: ['PAYPAL'], companies: [{ legalName: 'PayPal (Europe) S.à r.l. et Cie, S.C.A.', address: '22-24 boulevard Royal, L-2449 Luxembourg', country: 'LU', website: 'https://www.paypal.com', sourceUrl: LEI }] },
    {
        names: ['CHASE', 'JPMORGAN CHASE'],
        companies: [
            { legalName: 'JPMorgan Chase Bank, National Association', address: '1111 Polaris Parkway, Columbus, Ohio 43240', country: 'US', website: 'https://www.chase.com', sourceUrl: 'https://api.fdic.gov/banks/institutions?filters=CERT:628' },
            { legalName: 'J.P. Morgan Europe Limited', address: '25 Bank Street, Canary Wharf, London E14 5JP', country: 'GB', website: 'https://www.chase.co.uk', sourceUrl: 'https://www.chase.co.uk/gb/en/' },
        ],
    },
    // ---- Crypto platforms (authorised in the European Union) ----
    { names: ['BITVAVO'], companies: [{ legalName: 'Bitvavo B.V.', address: 'Keizersgracht 281, 1016 ED Amsterdam', country: 'NL', website: 'https://bitvavo.com', sourceUrl: LEI }] },
    { names: ['COINBASE'], companies: [{ legalName: 'Coinbase Luxembourg S.A.', address: '5 place de la Gare, L-1616 Luxembourg', country: 'LU', website: 'https://www.coinbase.com', sourceUrl: ESMA }] },
    { names: ['KRAKEN'], companies: [{ legalName: 'Payward Europe Solutions Limited', address: "70 Sir John Rogerson's Quay, Dublin 2, D02 R296", country: 'IE', website: 'https://www.kraken.com', sourceUrl: ESMA }] },
    { names: ['BITPANDA'], companies: [{ legalName: 'Bitpanda GmbH', address: 'Stella-Klein-Löw-Weg 17, 1020 Wien', country: 'AT', website: 'https://www.bitpanda.com', sourceUrl: ESMA }] },
    { names: ['BITSTAMP'], companies: [{ legalName: 'Bitstamp Europe S.A.', address: '40 avenue Monterey, L-2163 Luxembourg', country: 'LU', website: 'https://www.bitstamp.net', sourceUrl: ESMA }] },
    { names: ['OKX', 'OKEX'], companies: [{ legalName: 'OKX Europe Limited', address: 'Piazzetta Business Plaza, Office 4, Floor 2, Triq Għar il-Lembi, Sliema SLM 1562', country: 'MT', website: 'https://www.okx.com', sourceUrl: ESMA }] },
    { names: ['CRYPTO.COM'], companies: [{ legalName: 'Foris DAX MT Limited', address: "Level 7, Spinola Park, Triq Mikiel Ang Borg, San Ġiljan SPK 1000", country: 'MT', website: 'https://crypto.com', sourceUrl: ESMA }] },
    { names: ['GEMINI'], companies: [{ legalName: 'Gemini Intergalactic EU Ltd', address: 'Office C, Q2, Tigné Point, Sliema SLM 3190', country: 'MT', website: 'https://www.gemini.com', sourceUrl: ESMA }] },
    { names: ['ROBINHOOD'], companies: [{ legalName: 'Robinhood Europe, UAB', address: 'Konstitucijos pr. 21A, LT-08130 Vilnius', country: 'LT', website: 'https://robinhood.com', sourceUrl: ESMA }] },
];

/** Whether a name typed by the user is one of these names, alone or followed by something else ("Degiro (perso)"). */
export const startsWithName = (typed: string, names: readonly string[]): boolean => {
    const name = typed.trim().toUpperCase();
    return names.some(known => name.startsWith(known) && !/^[\p{L}\p{N}]/u.test(name.slice(known.length)));
};

const companiesOf = (institution: Pick<Institute, 'name'>): readonly KnownCompany[] =>
    INSTITUTION_DIRECTORY.find(({ names }) => startsWithName(institution.name, names))?.companies ?? [];

/** Whether an institution from abroad also has a branch in France, whose accounts are not held abroad. */
export const hasFrenchBranch = (institution: Pick<Institute, 'name'>): boolean => companiesOf(institution).some(({ country }) => country === 'FR');

/** What an account holds, for the directory. */
export function heldKindOf(account: Pick<Account, 'type'>, institution: Pick<Institute, 'type'>): HeldKind {
    if (institution.type === 'exchange' || account.type.startsWith('crypto')) return 'digital_assets';
    return account.type === 'checking' || account.type === 'savings' ? 'cash' : 'securities';
}

/** The company holding this kind of account at an institution, when there is only one it can be. */
export function knownCompanyOf(institution: Pick<Institute, 'name' | 'country'>, kind: HeldKind): KnownCompany | undefined {
    const companies = companiesOf(institution);
    const holding = companies.filter(({ kinds }) => !kinds || kinds.includes(kind));
    const only = (found: readonly KnownCompany[]): KnownCompany | undefined => (found.length === 1 ? found[0] : undefined);
    const { country } = institution;
    if (!country) return only(holding);
    const there = holding.filter(company => company.country === country);
    if (there.length > 0) return only(there);
    // The country is that of a branch which does not hold this kind of account
    return companies.some(company => company.country === country) ? only(holding) : undefined;
}

/**
 * Exchange-traded products backed by physical metal ("paper gold", Epic E34, TGLA-277): they stay priced by the
 * market but are counted with precious metals, with a badge that tells them from metal held in hand.
 * Known by ISIN or ticker; a name that says "physical gold" (or silver, platinum, palladium) is enough too.
 */
import type { PreciousMetal } from '../types';

const BY_ISIN: Record<string, PreciousMetal> = {
    // Gold
    FR0013416716: 'gold', // Amundi Physical Gold ETC
    IE00B4ND3602: 'gold', // iShares Physical Gold ETC
    IE00B579F325: 'gold', // Invesco Physical Gold ETC
    DE000A0S9GB0: 'gold', // Xetra-Gold
    DE000EWG0LD1: 'gold', // EUWAX Gold
    JE00B1VS3770: 'gold', // WisdomTree Physical Gold
    JE00BN2CJ301: 'gold', // WisdomTree Core Physical Gold
    JE00B588CD74: 'gold', // Gold Bullion Securities
    US78463V1070: 'gold', // SPDR Gold Shares
    US4642852044: 'gold', // iShares Gold Trust
    // Silver
    IE00B4NCWG09: 'silver', // iShares Physical Silver ETC
    JE00B1VS3333: 'silver', // WisdomTree Physical Silver
    US46428Q1094: 'silver', // iShares Silver Trust
};

const BY_SYMBOL: Record<string, PreciousMetal> = {
    GLD: 'gold',
    IAU: 'gold',
    'GOLD.PA': 'gold',
    'SGLN.L': 'gold',
    'SGLD.L': 'gold',
    'PHAU.L': 'gold',
    '4GLD.DE': 'gold',
    SLV: 'silver',
    'SSLN.L': 'silver',
    'PHAG.L': 'silver',
};

const BY_NAME: Array<[RegExp, PreciousMetal]> = [
    [/physical\s+gold|xetra[-\s]gold|euwax\s+gold|gold\s+bullion\s+securities|or\s+physique/i, 'gold'],
    [/physical\s+silver|argent\s+physique/i, 'silver'],
    [/physical\s+platinum|platine\s+physique/i, 'platinum'],
    [/physical\s+palladium|palladium\s+physique/i, 'palladium'],
];

/** The metal behind an exchange-traded product backed by physical metal, else null. */
export function paperMetalOf(asset: { isin?: string; symbol?: string; name?: string }): PreciousMetal | null {
    const isin = asset.isin?.trim().toUpperCase();
    if (isin && BY_ISIN[isin]) return BY_ISIN[isin];
    const symbol = asset.symbol?.trim().toUpperCase();
    if (symbol && BY_SYMBOL[symbol]) return BY_SYMBOL[symbol];
    const name = asset.name ?? '';
    for (const [pattern, metal] of BY_NAME) {
        if (pattern.test(name)) return metal;
    }
    return null;
}

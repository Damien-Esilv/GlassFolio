/**
 * French departments and the online-declaration zone each belongs to (Epic E55 — TGLA-352, moved from
 * services/fiscal/taxCalendarService.ts). Zone 1: 01 to 19 and non-residents; zone 2: 20 to 54; zone 3: 55 to 976.
 */

export interface FrenchDepartment {
    code: string;
    name: string;
    zone: 'zone_1' | 'zone_2' | 'zone_3';
}

export type FrenchTaxZone = FrenchDepartment['zone'];

export const FRENCH_DEPARTMENTS: FrenchDepartment[] = [
    { code: 'NR', name: 'Non-résidents / Français établis hors de France', zone: 'zone_1' },
    { code: '01', name: 'Ain', zone: 'zone_1' },
    { code: '02', name: 'Aisne', zone: 'zone_1' },
    { code: '03', name: 'Allier', zone: 'zone_1' },
    { code: '04', name: 'Alpes-de-Haute-Provence', zone: 'zone_1' },
    { code: '05', name: 'Hautes-Alpes', zone: 'zone_1' },
    { code: '06', name: 'Alpes-Maritimes', zone: 'zone_1' },
    { code: '07', name: 'Ardèche', zone: 'zone_1' },
    { code: '08', name: 'Ardennes', zone: 'zone_1' },
    { code: '09', name: 'Ariège', zone: 'zone_1' },
    { code: '10', name: 'Aube', zone: 'zone_1' },
    { code: '11', name: 'Aude', zone: 'zone_1' },
    { code: '12', name: 'Aveyron', zone: 'zone_1' },
    { code: '13', name: 'Bouches-du-Rhône', zone: 'zone_1' },
    { code: '14', name: 'Calvados', zone: 'zone_1' },
    { code: '15', name: 'Cantal', zone: 'zone_1' },
    { code: '16', name: 'Charente', zone: 'zone_1' },
    { code: '17', name: 'Charente-Maritime', zone: 'zone_1' },
    { code: '18', name: 'Cher', zone: 'zone_1' },
    { code: '19', name: 'Corrèze', zone: 'zone_1' },

    // Zone 2 : Départements 20 (Corse) à 54
    { code: '2A', name: 'Corse-du-Sud', zone: 'zone_2' },
    { code: '2B', name: 'Haute-Corse', zone: 'zone_2' },
    { code: '21', name: 'Côte-d\'Or', zone: 'zone_2' },
    { code: '22', name: 'Côtes-d\'Armor', zone: 'zone_2' },
    { code: '23', name: 'Creuse', zone: 'zone_2' },
    { code: '24', name: 'Dordogne', zone: 'zone_2' },
    { code: '25', name: 'Doubs', zone: 'zone_2' },
    { code: '26', name: 'Drôme', zone: 'zone_2' },
    { code: '27', name: 'Eure', zone: 'zone_2' },
    { code: '28', name: 'Eure-et-Loir', zone: 'zone_2' },
    { code: '29', name: 'Finistère', zone: 'zone_2' },
    { code: '30', name: 'Gard', zone: 'zone_2' },
    { code: '31', name: 'Haute-Garonne', zone: 'zone_2' },
    { code: '32', name: 'Gers', zone: 'zone_2' },
    { code: '33', name: 'Gironde', zone: 'zone_2' },
    { code: '34', name: 'Hérault', zone: 'zone_2' },
    { code: '35', name: 'Ille-et-Vilaine', zone: 'zone_2' },
    { code: '36', name: 'Indre', zone: 'zone_2' },
    { code: '37', name: 'Indre-et-Loire', zone: 'zone_2' },
    { code: '38', name: 'Isère', zone: 'zone_2' },
    { code: '39', name: 'Jura', zone: 'zone_2' },
    { code: '40', name: 'Landes', zone: 'zone_2' },
    { code: '41', name: 'Loir-et-Cher', zone: 'zone_2' },
    { code: '42', name: 'Loire', zone: 'zone_2' },
    { code: '43', name: 'Haute-Loire', zone: 'zone_2' },
    { code: '44', name: 'Loire-Atlantique', zone: 'zone_2' },
    { code: '45', name: 'Loiret', zone: 'zone_2' },
    { code: '46', name: 'Lot', zone: 'zone_2' },
    { code: '47', name: 'Lot-et-Garonne', zone: 'zone_2' },
    { code: '48', name: 'Lozère', zone: 'zone_2' },
    { code: '49', name: 'Maine-et-Loire', zone: 'zone_2' },
    { code: '50', name: 'Manche', zone: 'zone_2' },
    { code: '51', name: 'Marne', zone: 'zone_2' },
    { code: '52', name: 'Haute-Marne', zone: 'zone_2' },
    { code: '53', name: 'Mayenne', zone: 'zone_2' },
    { code: '54', name: 'Meurthe-et-Moselle', zone: 'zone_2' },

    // Zone 3 : Départements 55 à 976 (incluant Paris, Lyon, DOM)
    { code: '55', name: 'Meuse', zone: 'zone_3' },
    { code: '56', name: 'Morbihan', zone: 'zone_3' },
    { code: '57', name: 'Moselle', zone: 'zone_3' },
    { code: '58', name: 'Nièvre', zone: 'zone_3' },
    { code: '59', name: 'Nord', zone: 'zone_3' },
    { code: '60', name: 'Oise', zone: 'zone_3' },
    { code: '61', name: 'Orne', zone: 'zone_3' },
    { code: '62', name: 'Pas-de-Calais', zone: 'zone_3' },
    { code: '63', name: 'Puy-de-Dôme', zone: 'zone_3' },
    { code: '64', name: 'Pyrénées-Atlantiques', zone: 'zone_3' },
    { code: '65', name: 'Hautes-Pyrénées', zone: 'zone_3' },
    { code: '66', name: 'Pyrénées-Orientales', zone: 'zone_3' },
    { code: '67', name: 'Bas-Rhin', zone: 'zone_3' },
    { code: '68', name: 'Haut-Rhin', zone: 'zone_3' },
    { code: '69', name: 'Rhône / Lyon', zone: 'zone_3' },
    { code: '70', name: 'Haute-Saône', zone: 'zone_3' },
    { code: '71', name: 'Saône-et-Loire', zone: 'zone_3' },
    { code: '72', name: 'Sarthe', zone: 'zone_3' },
    { code: '73', name: 'Savoie', zone: 'zone_3' },
    { code: '74', name: 'Haute-Savoie', zone: 'zone_3' },
    { code: '75', name: 'Paris', zone: 'zone_3' },
    { code: '76', name: 'Seine-Maritime', zone: 'zone_3' },
    { code: '77', name: 'Seine-et-Marne', zone: 'zone_3' },
    { code: '78', name: 'Yvelines', zone: 'zone_3' },
    { code: '79', name: 'Deux-Sèvres', zone: 'zone_3' },
    { code: '80', name: 'Somme', zone: 'zone_3' },
    { code: '81', name: 'Tarn', zone: 'zone_3' },
    { code: '82', name: 'Tarn-et-Garonne', zone: 'zone_3' },
    { code: '83', name: 'Var', zone: 'zone_3' },
    { code: '84', name: 'Vaucluse', zone: 'zone_3' },
    { code: '85', name: 'Vendée', zone: 'zone_3' },
    { code: '86', name: 'Vienne', zone: 'zone_3' },
    { code: '87', name: 'Haute-Vienne', zone: 'zone_3' },
    { code: '88', name: 'Vosges', zone: 'zone_3' },
    { code: '89', name: 'Yonne', zone: 'zone_3' },
    { code: '90', name: 'Territoire de Belfort', zone: 'zone_3' },
    { code: '91', name: 'Essonne', zone: 'zone_3' },
    { code: '92', name: 'Hauts-de-Seine', zone: 'zone_3' },
    { code: '93', name: 'Seine-Saint-Denis', zone: 'zone_3' },
    { code: '94', name: 'Val-de-Marne', zone: 'zone_3' },
    { code: '95', name: 'Val-d\'Oise', zone: 'zone_3' },
    { code: '971', name: 'Guadeloupe', zone: 'zone_3' },
    { code: '972', name: 'Martinique', zone: 'zone_3' },
    { code: '973', name: 'Guyane', zone: 'zone_3' },
    { code: '974', name: 'La Réunion', zone: 'zone_3' },
    { code: '976', name: 'Mayotte', zone: 'zone_3' },
];

/**
 * Resolve French tax zone from department code
 */
export function getTaxZoneForDepartment(deptCode?: string): 'zone_1' | 'zone_2' | 'zone_3' {
    if (!deptCode) return 'zone_3'; // Default to Zone 3 (Paris/IDF majority)
    const normalized = deptCode.trim().toUpperCase();
    if (normalized === 'NR' || normalized === 'NON_RESIDENT') return 'zone_1';

    const match = FRENCH_DEPARTMENTS.find(d => d.code.toUpperCase() === normalized);
    if (match) return match.zone;

    // Fallback based on numeric code
    const num = parseInt(normalized, 10);
    if (!isNaN(num)) {
        if (num >= 1 && num <= 19) return 'zone_1';
        if (num >= 20 && num <= 54) return 'zone_2';
        if (num >= 55) return 'zone_3';
    }

    return 'zone_3';
}

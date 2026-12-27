/**
 * Automatic estimate of a property (Epic E34, TGLA-279), from free public data that browsers may call directly
 * (CORS open, no key):
 *
 * 1. The median price per m² of the sales of the last five years around the property (DVF statistics published
 *    by Etalab on data.gouv.fr), times its area: the arrondissement in Paris, Lyon and Marseille, else the
 *    commune, else the department when fewer than MIN_SALES sold.
 * 2. The price paid, moved along the Notaires-Insee index of older dwellings (quarterly, Insee BDM) from the
 *    quarter of purchase to the last one published: the department's series in Île-de-France, the region's where
 *    Insee publishes one, else provincial France.
 *
 * What leaves the device: the postal code (to find the commune), the commune's Insee code and the index series.
 * The last estimate is kept on the asset, so it still shows without network. Amounts are in euros, for the whole
 * property (the position counts the share held).
 */
import type { DvfArea, DwellingType, Instrument, PropertyEstimate, RealEstateDetails } from '../../types';
import { db, delay } from '../db';
import { dwellingOf, isDwelling, realEstateDetailsOf } from './realEstate';
import { localDay } from './valuationHistory';

export const GEO_API_URL = 'https://geo.api.gouv.fr/communes';
/** "Statistiques totales DVF" resource of the dataset statistiques-dvf, through the data.gouv.fr tabular API */
export const DVF_STATS_URL = 'https://tabular-api.data.gouv.fr/api/resources/851d342f-9c96-41c1-924a-11a7a7aae8a6/data/';
export const INSEE_BDM_URL = 'https://bdm.insee.fr/series/sdmx/data/SERIES_BDM/';

/** Below this many sales, a median says little: the wider area is used. */
export const MIN_SALES = 10;
const TIMEOUT_MS = 10_000;

export type PropertyEstimateError = 'not_a_property' | 'not_a_dwelling' | 'missing_location' | 'commune_not_found' | 'no_data' | 'network';

export class PropertyEstimateFailure extends Error {
    constructor(public readonly code: PropertyEstimateError) {
        super(code);
        this.name = 'PropertyEstimateFailure';
    }
}

export interface Commune {
    code: string;
    name: string;
    department: string;
}

async function getJson<T>(url: string): Promise<T> {
    const text = await getText(url);
    return JSON.parse(text) as T;
}

async function getText(url: string): Promise<string> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : undefined;
    try {
        const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
        if (!response.ok) throw new PropertyEstimateFailure('network');
        return await response.text();
    } catch (error) {
        if (error instanceof PropertyEstimateFailure) throw error;
        throw new PropertyEstimateFailure('network');
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** The communes of a postal code (several share one in the countryside). */
export async function findCommunes(postalCode: string): Promise<Commune[]> {
    const code = postalCode.trim();
    if (!/^\d{5}$/.test(code)) return [];
    const rows = await getJson<Array<{ code: string; nom: string; codeDepartement: string }>>(
        `${GEO_API_URL}?codePostal=${code}&fields=code,nom,codeDepartement`,
    );
    return rows.map(row => ({ code: row.code, name: row.nom, department: row.codeDepartement }));
}

/** The commune named by the user among those of the postal code, or the only one; none when it is ambiguous. */
export function pickCommune(communes: Commune[], name: string | undefined): Commune | undefined {
    const wanted = name?.trim().toLowerCase();
    return communes.find(item => item.name.toLowerCase() === wanted) ?? (communes.length === 1 ? communes[0] : undefined);
}

/** Insee code of the arrondissement of Paris, Lyon or Marseille a postal code points to, else null. */
export function arrondissementCode(communeCode: string, postalCode: string | undefined): string | null {
    if (!postalCode || !/^\d{5}$/.test(postalCode)) return null;
    const last = Number(postalCode.slice(3));
    if (communeCode === '75056' && postalCode.startsWith('75') && last >= 1 && last <= 20) return `751${postalCode.slice(3)}`;
    if (communeCode === '69123' && postalCode.startsWith('690') && last >= 1 && last <= 9) return `6938${postalCode.slice(4)}`;
    if (communeCode === '13055' && postalCode.startsWith('130') && last >= 1 && last <= 16) return `132${postalCode.slice(3)}`;
    return null;
}

/** Department of a commune code (2A/2B for Corsica, three digits overseas). */
export const departmentOf = (communeCode: string): string =>
    communeCode.startsWith('97') ? communeCode.slice(0, 3) : communeCode.slice(0, 2);

interface DvfRow {
    code_geo: string;
    libelle_geo: string;
    echelle_geo: string;
    nb_ventes_whole_appartement: number | null;
    med_prix_m2_whole_appartement: number | null;
    nb_ventes_whole_maison: number | null;
    med_prix_m2_whole_maison: number | null;
    nb_ventes_whole_apt_maison: number | null;
    med_prix_m2_whole_apt_maison: number | null;
}

const DVF_SUFFIX: Record<DwellingType | 'any', 'appartement' | 'maison' | 'apt_maison'> = { apartment: 'appartement', house: 'maison', any: 'apt_maison' };

/** The median price per m² of one area for one kind of dwelling, when enough sold there. */
function medianOf(row: DvfRow | undefined, dwelling: DwellingType | undefined): { pricePerM2: number; sales: number } | null {
    if (!row) return null;
    const suffix = DVF_SUFFIX[dwelling ?? 'any'];
    const sales = Number(row[`nb_ventes_whole_${suffix}`] ?? 0);
    const price = Number(row[`med_prix_m2_whole_${suffix}`] ?? 0);
    return sales >= MIN_SALES && price > 0 ? { pricePerM2: price, sales } : null;
}

/** The local median price per m²: arrondissement, then commune, then department. */
export async function localPricePerM2(communeCode: string, postalCode: string | undefined, dwelling: DwellingType | undefined): Promise<{ pricePerM2: number; sales: number; area: DvfArea; areaName: string } | null> {
    const arrondissement = arrondissementCode(communeCode, postalCode);
    const department = departmentOf(communeCode);
    const codes = [arrondissement, communeCode, department].filter((code): code is string => Boolean(code));
    const { data } = await getJson<{ data: DvfRow[] }>(`${DVF_STATS_URL}?code_geo__in=${codes.join(',')}&page_size=10`);
    const scales: Array<{ code: string | null; scale: string; area: DvfArea }> = [
        { code: arrondissement, scale: 'commune', area: 'arrondissement' },
        { code: communeCode, scale: 'commune', area: 'commune' },
        { code: department, scale: 'departement', area: 'department' },
    ];
    for (const { code, scale, area } of scales) {
        if (!code) continue;
        const row = data.find(item => item.code_geo === code && item.echelle_geo === scale);
        const median = medianOf(row, dwelling);
        if (row && median) return { ...median, area, areaName: row.libelle_geo };
    }
    return null;
}

/** Departments of Île-de-France with their own series: [flats, all, houses] (idbank suffixes). */
const ILE_DE_FRANCE: Record<string, [string, string, string]> = {
    '77': ['015', '017', '019'], '78': ['021', '023', '025'], '91': ['027', '029', '031'], '92': ['033', '035', '037'],
    '93': ['039', '041', '043'], '94': ['045', '047', '049'], '95': ['051', '053', '055'],
};
const REGIONS: Array<{ departments: string[]; series: [string, string, string] }> = [
    // Auvergne-Rhône-Alpes
    { departments: ['01', '03', '07', '15', '26', '38', '42', '43', '63', '69', '73', '74'], series: ['129', '131', '133'] },
    // Provence-Alpes-Côte d'Azur
    { departments: ['04', '05', '06', '13', '83', '84'], series: ['111', '113', '115'] },
    // Hauts-de-France
    { departments: ['02', '59', '60', '62', '80'], series: ['123', '125', '127'] },
];
const PROVINCE: [string, string, string] = ['063', '073', '075'];
const FRANCE: [string, string, string] = ['117', '119', '121'];

/** The Notaires-Insee series (idbank) that fits a department and a kind of dwelling. */
export function housingIndexSeries(department: string, dwelling: DwellingType | undefined): string {
    const pick = (series: [string, string, string]): string => `010567${dwelling === 'apartment' ? series[0] : dwelling === 'house' ? series[2] : series[1]}`;
    // Paris has a series for flats only; its houses follow Île-de-France's
    if (department === '75') return dwelling === 'house' ? '010567091' : '010567013';
    if (ILE_DE_FRANCE[department]) return pick(ILE_DE_FRANCE[department]);
    const region = REGIONS.find(item => item.departments.includes(department));
    if (region) return pick(region.series);
    return pick(department.length === 3 ? FRANCE : PROVINCE);
}

export interface IndexPoint {
    period: string;
    value: number;
    provisional: boolean;
}

/** Reads the observations of an Insee BDM (SDMX) answer. */
export function parseBdmSeries(xml: string): IndexPoint[] {
    const points: IndexPoint[] = [];
    for (const match of xml.matchAll(/<Obs\s([^>]*)\/?>/g)) {
        const attributes = Object.fromEntries([...match[1].matchAll(/(\w+)="([^"]*)"/g)].map(found => [found[1], found[2]]));
        const value = Number(attributes.OBS_VALUE);
        if (attributes.TIME_PERIOD && Number.isFinite(value) && value > 0) {
            points.push({ period: attributes.TIME_PERIOD, value, provisional: attributes.OBS_STATUS === 'P' });
        }
    }
    return points.sort((a, b) => a.period.localeCompare(b.period));
}

/** Quarter of a day: 2024-05-10 → 2024-Q2. */
export const quarterOf = (day: string): string => `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;

/** The price paid moved along the index, from the purchase quarter to the last one published. */
export function indexedValue(price: number, purchaseDay: string, points: IndexPoint[]): PropertyEstimate['index'] | null {
    const from = points.find(point => point.period === quarterOf(purchaseDay));
    const to = points.at(-1);
    if (!from || !to || !(price > 0)) return null;
    return {
        value: Math.round(price * (to.value / from.value)),
        fromPeriod: from.period,
        toPeriod: to.period,
        fromIndex: from.value,
        toIndex: to.value,
        idbank: '',
        provisional: to.provisional,
    };
}

/** The first purchase of an asset: its day and the price of one unit (the whole property). */
export function purchaseOf(instrumentId: string): { day: string; price: number } | null {
    const buys = db.getUnifiedTransactions()
        .filter(tx => tx.instrumentId === instrumentId && tx.type === 'BUY')
        .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));
    const first = buys[0];
    const price = first ? Number(first.priceUnit) : NaN;
    return first && price > 0 ? { day: first.transactionDate.slice(0, 10), price } : null;
}

/** What an estimate needs to know of the property. */
export interface PropertyFacts {
    details: RealEstateDetails;
    purchase: { day: string; price: number } | null;
}

/** Works out both estimates; the ones that cannot be made are left out. Fails when neither can. */
export async function estimateProperty({ details, purchase }: PropertyFacts, today: string = localDay()): Promise<PropertyEstimate> {
    if (!isDwelling(details.nature)) throw new PropertyEstimateFailure('not_a_dwelling');
    let communeCode = details.inseeCode;
    if (!communeCode) {
        if (!details.postalCode) throw new PropertyEstimateFailure('missing_location');
        const communes = await findCommunes(details.postalCode);
        const commune = pickCommune(communes, details.commune);
        if (!commune) throw new PropertyEstimateFailure('commune_not_found');
        communeCode = commune.code;
    }

    const estimate: PropertyEstimate = { date: today };
    const local = details.surfaceM2 ? await localPricePerM2(communeCode, details.postalCode, dwellingOf(details)) : null;
    if (local && details.surfaceM2) estimate.dvf = { value: Math.round(local.pricePerM2 * details.surfaceM2), ...local };

    if (purchase) {
        const idbank = housingIndexSeries(departmentOf(communeCode), dwellingOf(details));
        const points = parseBdmSeries(await getText(`${INSEE_BDM_URL}${idbank}?startPeriod=${quarterOf(purchase.day)}`));
        const indexed = indexedValue(purchase.price, purchase.day, points);
        if (indexed) estimate.index = { ...indexed, idbank };
    }

    if (!estimate.dvf && !estimate.index) throw new PropertyEstimateFailure(!details.surfaceM2 && !purchase ? 'missing_location' : 'no_data');
    return estimate;
}

/** The Insee code of the commune, once found, is kept with the property so the lookup is not repeated. */
async function withInseeCode(instrument: Instrument, details: RealEstateDetails): Promise<RealEstateDetails> {
    if (details.inseeCode || !details.postalCode) return details;
    const communes = await findCommunes(details.postalCode);
    const commune = pickCommune(communes, details.commune);
    if (!commune) return details;
    const next = { ...details, inseeCode: commune.code, ...(details.commune ? {} : { commune: commune.name }) };
    db.saveInstruments(db.getInstruments().map(item => (item.id === instrument.id ? { ...item, details: next } : item)));
    return next;
}

/**
 * Estimates a property held and keeps the result on the asset. `details` are the facts as the form holds them
 * now (not saved yet); the stored ones otherwise, and then the commune found is kept with them.
 */
export async function refreshPropertyEstimate(instrumentId: string, details?: RealEstateDetails): Promise<PropertyEstimate> {
    await delay(50);
    const instrument = db.getInstruments().find(item => item.id === instrumentId);
    const stored = realEstateDetailsOf(instrument);
    if (!instrument || !stored) throw new PropertyEstimateFailure('not_a_property');
    const facts = details ?? await withInseeCode(instrument, stored);
    const estimate = await estimateProperty({ details: facts, purchase: purchaseOf(instrumentId) });
    db.saveInstruments(db.getInstruments().map(item => (item.id === instrumentId ? { ...item, propertyEstimate: estimate } : item)));
    return estimate;
}

/** The last estimate kept on the asset. */
export function lastPropertyEstimate(instrumentId: string): PropertyEstimate | undefined {
    return db.getInstruments().find(item => item.id === instrumentId)?.propertyEstimate;
}

export const propertyEstimateService = {
    refresh: refreshPropertyEstimate,
    last: async (instrumentId: string): Promise<PropertyEstimate | undefined> => {
        await delay(20);
        return lastPropertyEstimate(instrumentId);
    },
};

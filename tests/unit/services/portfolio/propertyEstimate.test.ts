/**
 * Automatic estimate of a property (Epic E34, TGLA-279): commune lookup, arrondissements, the local median price
 * per m² with its fallbacks, the Notaires-Insee series by place and kind, the indexed price, the estimate kept on
 * the asset for offline use, and the AI tool. The public APIs are answered by a fake fetch shaped like the real
 * answers (geo.api.gouv.fr, data.gouv.fr tabular API, Insee BDM SDMX).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../../src/services/db', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../src/services/db')>();
  return { ...actual, delay: () => Promise.resolve() };
});

import enPortfolio from '../../../../locales/en/portfolio.json';
import frPortfolio from '../../../../locales/fr/portfolio.json';
import { db } from '../../../../src/services/db';
import { vaultService } from '../../../../src/services/security/vaultService';
import { LocalAuthProvider } from '../../../../src/services/security/authService';
import {
  DVF_STATS_URL, GEO_API_URL, INSEE_BDM_URL, arrondissementCode, departmentOf, estimateProperty, housingIndexSeries, indexedValue,
  lastPropertyEstimate, parseBdmSeries, pickCommune, quarterOf, refreshPropertyEstimate,
} from '../../../../src/services/portfolio/propertyEstimate';
import { createManualAsset } from '../../../../src/services/portfolio/manualAssetService';
import { estimatePropertyValueTool } from '../../../../src/services/ai/tools/manualAssetTools';
import { buildRealEstateDetails } from '../../../../src/services/portfolio/realEstate';
import { buildContentSecurityPolicy } from '../../../../server/securityHeaders.mjs';

const ACCOUNT = 'acc-assets';

const sdmx = (observations: Array<[string, number, boolean?]>): string =>
  `<?xml version='1.0' encoding='UTF-8'?><message:StructureSpecificData><message:DataSet><Series IDBANK="010567129" FREQ="T">${
    observations.map(([period, value, provisional]) => `<Obs TIME_PERIOD="${period}" OBS_VALUE="${value}" OBS_STATUS="${provisional ? 'P' : 'A'}" OBS_QUAL="DEF" OBS_TYPE="A"/>`).join('')
  }</Series></message:DataSet></message:StructureSpecificData>`;

const dvfRow = (code: string, name: string, scale: string, flats: [number, number], houses: [number, number]) => ({
  code_geo: code, libelle_geo: name, echelle_geo: scale,
  nb_ventes_whole_appartement: flats[0], med_prix_m2_whole_appartement: flats[1],
  nb_ventes_whole_maison: houses[0], med_prix_m2_whole_maison: houses[1],
  nb_ventes_whole_apt_maison: flats[0] + houses[0], med_prix_m2_whole_apt_maison: flats[1],
});

const DVF_ROWS = [
  dvfRow('69383', 'Lyon 3e Arrondissement', 'commune', [7208, 4800], [250, 6446]),
  dvfRow('69123', 'Lyon', 'commune', [36041, 4768], [912, 5954]),
  dvfRow('69', 'Rhone', 'departement', [88221, 3952], [30313, 3785]),
  dvfRow('01001', "L'Abergement-Clémenciat", 'commune', [0, 0], [4, 2100]),
  dvfRow('01', 'Ain', 'departement', [9000, 2900], [12000, 2600]),
];

const requests: string[] = [];
const fakeFetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
  const url = String(input);
  requests.push(url);
  if (url.startsWith(GEO_API_URL)) {
    const postal = new URL(url).searchParams.get('codePostal');
    const communes = postal === '69003' ? [{ code: '69123', nom: 'Lyon', codeDepartement: '69' }]
      : postal === '01400' ? [{ code: '01001', nom: "L'Abergement-Clémenciat", codeDepartement: '01' }, { code: '01093', nom: 'Châtillon-sur-Chalaronne', codeDepartement: '01' }]
        : [];
    return new Response(JSON.stringify(communes));
  }
  if (url.startsWith(DVF_STATS_URL)) {
    const codes = (new URL(url).searchParams.get('code_geo__in') ?? '').split(',');
    return new Response(JSON.stringify({ data: DVF_ROWS.filter(row => codes.includes(row.code_geo)) }));
  }
  if (url.startsWith(INSEE_BDM_URL)) {
    return new Response(sdmx([['2020-Q1', 110], ['2020-Q2', 111], ['2026-Q2', 129], ['2026-Q3', 132, true]]));
  }
  return new Response('not found', { status: 404 });
});

beforeEach(async () => {
  localStorage.clear();
  requests.length = 0;
  await vaultService.resetVault();
  await new LocalAuthProvider().signUp('estimate@example.test', 'Property-Estimate-Test-Key-2026!#', 'Estimate');
  db.saveInstitutes([{ id: 'inst-assets', ownerId: 'u', name: 'Assets', type: 'other' } as never]);
  db.saveAccounts([{ id: ACCOUNT, ownerId: 'u', instituteId: 'inst-assets', name: 'Assets', type: 'other', defaultCurrency: 'EUR', isActive: true } as never]);
  vi.stubGlobal('fetch', fakeFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const addLyonFlat = async (): Promise<string> => {
  const result = await createManualAsset({
    type: 'real_estate', name: 'Appartement Lyon', accountId: ACCOUNT, purchaseDate: '2020-02-10', quantity: 1, unitPrice: 220_000,
    details: { kind: 'real_estate', propertyType: 'main_residence', dwelling: 'apartment', commune: 'Lyon', postalCode: '69003', surfaceM2: 60 },
  });
  if (result.success === false) throw new Error(result.error);
  return result.instrument.id;
};

describe('places and series', () => {
  it('finds the arrondissement of Paris, Lyon and Marseille from the postal code', () => {
    expect(arrondissementCode('75056', '75011')).toBe('75111');
    expect(arrondissementCode('75056', '75116')).toBe('75116');
    expect(arrondissementCode('69123', '69003')).toBe('69383');
    expect(arrondissementCode('13055', '13008')).toBe('13208');
    expect(arrondissementCode('69123', '69100')).toBeNull();
    expect(arrondissementCode('01001', '01400')).toBeNull();
    expect(departmentOf('2A004')).toBe('2A');
    expect(departmentOf('97411')).toBe('974');
  });

  it('picks the commune named by the user, or the only one', () => {
    const communes = [{ code: '01001', name: "L'Abergement-Clémenciat", department: '01' }, { code: '01093', name: 'Châtillon-sur-Chalaronne', department: '01' }];
    expect(pickCommune(communes, 'châtillon-sur-chalaronne')?.code).toBe('01093');
    expect(pickCommune(communes, 'Ailleurs')).toBeUndefined();
    expect(pickCommune(communes.slice(0, 1), 'Ailleurs')?.code).toBe('01001');
  });

  it('chooses the Notaires-Insee series of the place and the kind of dwelling', () => {
    expect(housingIndexSeries('75', 'apartment')).toBe('010567013');
    expect(housingIndexSeries('75', 'house')).toBe('010567091');
    expect(housingIndexSeries('92', 'house')).toBe('010567037');
    expect(housingIndexSeries('69', 'apartment')).toBe('010567129');
    expect(housingIndexSeries('13', undefined)).toBe('010567113');
    expect(housingIndexSeries('59', 'house')).toBe('010567127');
    expect(housingIndexSeries('35', 'apartment')).toBe('010567063');
    expect(housingIndexSeries('974', 'house')).toBe('010567121');
  });

  it('reads the index and moves a price along it', () => {
    const points = parseBdmSeries(sdmx([['2026-Q3', 132, true], ['2020-Q1', 110]]));
    expect(points).toEqual([{ period: '2020-Q1', value: 110, provisional: false }, { period: '2026-Q3', value: 132, provisional: true }]);
    expect(quarterOf('2020-02-10')).toBe('2020-Q1');
    expect(quarterOf('2024-12-31')).toBe('2024-Q4');
    expect(indexedValue(220_000, '2020-02-10', points)).toMatchObject({ value: 264_000, fromPeriod: '2020-Q1', toPeriod: '2026-Q3', provisional: true });
    expect(indexedValue(220_000, '2019-06-01', points)).toBeNull();
  });
});

describe('estimate of a property', () => {
  it('estimates a 60 m² flat in Lyon 3e from its arrondissement and the regional index, dated and sourced', async () => {
    const id = await addLyonFlat();
    const estimate = await refreshPropertyEstimate(id);
    expect(estimate.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(estimate.dvf).toEqual({ value: 288_000, pricePerM2: 4800, sales: 7208, area: 'arrondissement', areaName: 'Lyon 3e Arrondissement' });
    expect(estimate.index).toMatchObject({ value: 264_000, fromPeriod: '2020-Q1', toPeriod: '2026-Q3', idbank: '010567129', provisional: true });
    // The commune found is kept, so the lookup is not repeated
    expect(db.getInstruments()[0].details).toMatchObject({ inseeCode: '69123' });
    // Only the postal code, the commune codes and the series leave the device
    expect(requests.some(url => url.includes('codePostal=69003'))).toBe(true);
    expect(requests.some(url => url.includes('code_geo__in=69383,69123,69'))).toBe(true);
    expect(requests.some(url => url.startsWith(`${INSEE_BDM_URL}010567129?startPeriod=2020-Q1`))).toBe(true);
  });

  it('keeps the last estimate for offline use, and fails cleanly without network', async () => {
    const id = await addLyonFlat();
    await refreshPropertyEstimate(id);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(refreshPropertyEstimate(id)).rejects.toMatchObject({ code: 'network' });
    expect(lastPropertyEstimate(id)?.dvf?.value).toBe(288_000);
  });

  it('falls back to the department when the commune has too few sales, and asks for the commune when ambiguous', async () => {
    const details = { kind: 'real_estate' as const, propertyType: 'rental' as const, dwelling: 'apartment' as const, postalCode: '01400', surfaceM2: 40 };
    await expect(estimateProperty({ details, purchase: null })).rejects.toMatchObject({ code: 'commune_not_found' });
    const estimate = await estimateProperty({ details: { ...details, commune: "L'Abergement-Clémenciat" }, purchase: null });
    expect(estimate.dvf).toMatchObject({ area: 'department', areaName: 'Ain', pricePerM2: 2900, value: 116_000 });
    expect(estimate.index).toBeUndefined();
  });

  it('estimates only dwellings with a place, and uses the purchase alone when the area is unknown', async () => {
    await expect(estimateProperty({ details: { kind: 'real_estate', propertyType: 'parking', postalCode: '69003' }, purchase: null })).rejects.toMatchObject({ code: 'not_a_dwelling' });
    await expect(estimateProperty({ details: { kind: 'real_estate', propertyType: 'rental' }, purchase: null })).rejects.toMatchObject({ code: 'missing_location' });
    const indexOnly = await estimateProperty({ details: { kind: 'real_estate', propertyType: 'rental', inseeCode: '69123' }, purchase: { day: '2020-05-01', price: 100_000 } });
    expect(indexOnly.dvf).toBeUndefined();
    expect(indexOnly.index?.value).toBe(Math.round(100_000 * 132 / 111));
  });

  it('is offered to the assistant, which records nothing', async () => {
    const id = await addLyonFlat();
    const result = await estimatePropertyValueTool.execute({ instrumentId: id });
    expect(result).toMatchObject({ success: true, currency: 'EUR', estimate: { dvf: { value: 288_000 } } });
    expect(db.getValuationPoints()).toEqual([]);
    expect(await estimatePropertyValueTool.execute({ instrumentId: 'nope' })).toMatchObject({ success: false, error: 'not_a_property' });
  });
});

describe('form, security and texts', () => {
  it('keeps the kind of dwelling for a home only', () => {
    expect(buildRealEstateDetails({ propertyType: 'rental', dwelling: 'house' })).toMatchObject({ ok: true, details: { dwelling: 'house' } });
    const parking = buildRealEstateDetails({ propertyType: 'parking', dwelling: 'house' });
    expect(parking.ok && parking.details.dwelling).toBeFalsy();
    expect(buildRealEstateDetails({ propertyType: 'rental', dwelling: 'castle' as never })).toEqual({ ok: false, error: 'invalid_dwelling' });
  });

  it('lets the browser reach the three public sources, online and local', () => {
    for (const profile of ['cloud', 'local'] as const) {
      const connect = String(buildContentSecurityPolicy(profile)).split(';').find(part => part.trim().startsWith('connect-src')) ?? '';
      for (const origin of ['https://geo.api.gouv.fr', 'https://tabular-api.data.gouv.fr', 'https://bdm.insee.fr']) expect(connect).toContain(origin);
    }
  });

  it('has the estimate texts in English and French', () => {
    for (const texts of [enPortfolio, frPortfolio]) {
      expect(texts.realEstate.estimate.dvfDetail_other).toContain('{{sales}}');
      expect(Object.keys(texts.realEstate.estimate.errors)).toEqual(['not_a_property', 'not_a_dwelling', 'missing_location', 'commune_not_found', 'no_data', 'network', 'record']);
    }
  });
});

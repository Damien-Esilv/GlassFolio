/**
 * The estate of an invented relative of the demo user (Epic E60 — TGLA-432): their mother, widowed, with a house, savings
 * and two children, in France and in the United Kingdom. Dates are relative to now. Demo vault only.
 */
import type { EstateFile } from './tax/estate/estate';
import type { EstateRecord } from './tax/estate/estateService';
import { buildDemoHousehold } from './mockData.household';

const ME = 'demo-estate-me';
const BROTHER = 'demo-estate-brother';

export function buildDemoEstates(now: Date = new Date()): EstateRecord[] {
    const year = now.getUTCFullYear();
    const { birthDate } = Object.values(buildDemoHousehold(now).years)[0];
    const family: Pick<EstateFile, 'main' | 'union' | 'people' | 'gifts'> = {
        main: { name: 'Monique', birthDate: `${year - 72}-06-18` },
        union: 'widowed',
        people: [{ id: ME, name: '', relation: 'child', birthDate }, { id: BROTHER, name: 'Claire', relation: 'child', birthDate: `${year - 38}-02-27` }],
        gifts: [{ id: 'demo-estate-gift', personId: BROTHER, date: `${year - 5}-09-10`, amount: 20_000 }],
    };
    const record = (jurisdiction: EstateFile['jurisdiction'], file: Pick<EstateFile, 'assets' | 'contracts' | 'unusedBands'>): EstateRecord => {
        const { people, gifts, main, union } = family;
        const { assets, contracts, unusedBands } = file;
        return { id: `demo-estate-${jurisdiction}`, jurisdiction, self: ME, changes: { facts: { main, union, ...(unusedBands ? { unusedBands } : {}) }, lines: {}, added: { people, gifts, assets, contracts } }, updatedAt: now.toISOString() };
    };
    return [
        record('FR', {
            assets: [
                { id: 'demo-estate-house', kind: 'home', label: 'Maison', value: 320_000 },
                { id: 'demo-estate-savings', kind: 'savings', label: 'Livrets', value: 45_000 },
            ],
            contracts: [{ id: 'demo-estate-insurance', kind: 'life_insurance', label: 'Assurance vie', value: 90_000, contributions: 70_000, beneficiaries: [{ personId: ME, share: 0.5 }, { personId: BROTHER, share: 0.5 }] }],
        }),
        record('UK', {
            assets: [
                { id: 'demo-estate-house', kind: 'home', label: 'House', value: 640_000 },
                { id: 'demo-estate-savings', kind: 'savings', label: 'Savings', value: 180_000 },
                { id: 'demo-estate-isa', kind: 'tax_free', label: 'ISA', value: 260_000 },
            ],
            contracts: [{ id: 'demo-estate-pension', kind: 'pension', label: 'Pension', value: 120_000 }],
            // Everything went to them when their spouse died
            unusedBands: { threshold: 1, home: 1 },
        }),
    ];
}

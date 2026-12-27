/**
 * Demo examples of the new asset classes (Epic E34, TGLA-298): a gold coin, an apartment with a dated
 * value history, a furnished studio that is let (TGLA-391), a vehicle and a watch valued by hand. Symbols follow manualAssetSymbol, so they read
 * like the ones the app gives a real asset; cards show the asset's name for anything not quoted.
 * Dated relative to now, so the demo looks current on every load. Demo vault only.
 */
import type { Account, Institute, Instrument, UnifiedTransaction } from '../types/types.backend';
import type { Position } from '../types';
import type { ValuationPoint } from '../types/valuation';
import { yearsAgoISO } from '../utils/demoDates';

const OWNER_ID = 'default-user';
export const DEMO_MANUAL_INSTITUTE_ID = 'inst-demo-manual';
export const DEMO_MANUAL_ACCOUNT_ID = 'acc-demo-manual';
export const DEMO_APARTMENT_ID = 'instr-demo-apartment';
export const DEMO_STUDIO_ID = 'instr-demo-studio';
/** The studio was bought in April, two calendar years ago: its first year of rents is not a full one. */
export const demoStudioBoughtAt = (now: Date = new Date()): string => new Date(Date.UTC(now.getUTCFullYear() - 2, 3, 10, 10)).toISOString();
const MANUAL_SOURCE = 'Patrimoine manuel';
const MANUAL_ACCOUNT_NAME = 'Biens et objets';

/** The holding of the assets that are not held at a bank (same shape as the accounts the app creates). */
export function buildDemoManualInstitutes(now: Date = new Date()): Institute[] {
    const createdAt = yearsAgoISO(3, 0, 1, 0, 0, now);
    return [
        {
            id: DEMO_MANUAL_INSTITUTE_ID,
            ownerId: OWNER_ID,
            name: MANUAL_SOURCE,
            type: 'other',
            isCustom: true,
            country: 'FR',
            createdAt,
            updatedAt: createdAt,
        },
    ];
}

export function buildDemoManualAccounts(now: Date = new Date()): Account[] {
    const createdAt = yearsAgoISO(3, 0, 1, 0, 0, now);
    return [
        {
            id: DEMO_MANUAL_ACCOUNT_ID,
            ownerId: OWNER_ID,
            instituteId: DEMO_MANUAL_INSTITUTE_ID,
            name: MANUAL_ACCOUNT_NAME,
            type: 'other',
            defaultCurrency: 'EUR',
            isActive: true,
            createdAt,
            updatedAt: createdAt,
        },
    ];
}

export function buildDemoManualInstruments(now: Date = new Date()): Instrument[] {
    const created = yearsAgoISO(3, 0, 15, 10, 0, now);
    return [
        {
            id: 'instr-demo-napoleon',
            ownerId: OWNER_ID,
            name: 'Napoléon 20 F (pièce d\'or)',
            type: 'precious_metal',
            valuationMode: 'reference',
            details: {
                kind: 'precious_metal',
                metal: 'gold',
                form: 'coin',
                productId: 'napoleon-20f',
                grossWeightGrams: 6.45,
                fineness: 0.9,
                fineWeightGrams: 5.8,
                hasInvoice: false,
            },
            marketIdentifier: { symbol: 'XAU-NAPOLEON-20F' },
            isMarketReady: false,
            denominationCurrency: 'EUR',
            createdAt: created,
            updatedAt: created,
        },
        {
            id: DEMO_APARTMENT_ID,
            ownerId: OWNER_ID,
            name: 'Appartement Lyon 6e (résidence principale)',
            type: 'real_estate',
            valuationMode: 'estimate',
            details: {
                kind: 'real_estate',
                propertyType: 'main_residence',
                dwelling: 'apartment',
                commune: 'Lyon',
                postalCode: '69006',
                surfaceM2: 62,
                notaryFees: 8000,
                worksCost: 0,
            },
            marketIdentifier: { symbol: 'PROPERTY-LYON6' },
            isMarketReady: false,
            denominationCurrency: 'EUR',
            createdAt: created,
            updatedAt: created,
        },
        {
            id: DEMO_STUDIO_ID,
            ownerId: OWNER_ID,
            name: 'Studio Villeurbanne (loué meublé)',
            type: 'real_estate',
            valuationMode: 'estimate',
            details: {
                kind: 'real_estate',
                propertyType: 'rental',
                dwelling: 'apartment',
                letting: 'furnished',
                commune: 'Villeurbanne',
                postalCode: '69100',
                surfaceM2: 21,
                notaryFees: 6500,
                worksCost: 0,
            },
            marketIdentifier: { symbol: 'PROPERTY-VILLEURBANNE' },
            isMarketReady: false,
            denominationCurrency: 'EUR',
            createdAt: demoStudioBoughtAt(now),
            updatedAt: demoStudioBoughtAt(now),
        },
        {
            id: 'instr-demo-vehicle',
            ownerId: OWNER_ID,
            name: 'Peugeot 208 (2019)',
            type: 'vehicle',
            valuationMode: 'estimate',
            details: {
                kind: 'vehicle',
                make: 'Peugeot',
                model: '208',
                year: 2019,
                mileageKm: 62000,
                depreciation: { firstYearPercent: 20, yearlyPercent: 15 },
            },
            marketIdentifier: { symbol: 'VEHICLE-PEUGEOT-208' },
            isMarketReady: false,
            denominationCurrency: 'EUR',
            createdAt: created,
            updatedAt: created,
        },
        {
            id: 'instr-demo-watch',
            ownerId: OWNER_ID,
            name: 'Montre automatique Seiko SARB033',
            type: 'collectible',
            valuationMode: 'manual',
            details: {
                kind: 'collectible',
                category: 'watch',
                brand: 'Seiko',
                model: 'SARB033',
                year: 2015,
                hasCertificate: true,
            },
            marketIdentifier: { symbol: 'COLLECTIBLE-SEIKO-SARB033' },
            isMarketReady: false,
            denominationCurrency: 'EUR',
            createdAt: created,
            updatedAt: created,
        },
    ];
}

/** The symbol of each demo asset, as the app would have given it. */
const DEMO_SYMBOLS: Record<string, string> = {
    'instr-demo-napoleon': 'XAU-NAPOLEON-20F',
    [DEMO_APARTMENT_ID]: 'PROPERTY-LYON6',
    [DEMO_STUDIO_ID]: 'PROPERTY-VILLEURBANNE',
    'instr-demo-vehicle': 'VEHICLE-PEUGEOT-208',
    'instr-demo-watch': 'COLLECTIBLE-SEIKO-SARB033',
};

/** One purchase per new asset, so each one has a position in the demo portfolio. */
export function buildDemoManualTransactions(now: Date = new Date()): UnifiedTransaction[] {
    const purchase = (
        id: string,
        instrumentId: string,
        label: string,
        date: string,
        quantity: number,
        unitPrice: number,
    ): UnifiedTransaction => ({
        id,
        ownerId: OWNER_ID,
        accountId: DEMO_MANUAL_ACCOUNT_ID,
        instrumentId,
        batchId: 'batch-demo-manual-assets',
        rowHash: `hash-${id}`,
        sourceOrigin: 'MANUAL',
        isSynthetic: false,
        isFiscal: true,
        sourceMode: 'history',
        transactionDate: date,
        type: 'BUY',
        rawType: 'Buy',
        label,
        rawLabel: `Achat ${label}`,
        amountPrimary: (quantity * unitPrice).toFixed(2),
        assetSymbol: DEMO_SYMBOLS[instrumentId] ?? instrumentId,
        priceUnit: unitPrice.toFixed(2),
        quantity: quantity.toFixed(2),
        feeAmount: '0.00',
        createdAt: date,
        updatedAt: date,
        version: 1,
    });
    return [
        purchase('utx-demo-napoleon', 'instr-demo-napoleon', 'Napoléon 20 F', yearsAgoISO(3, 2, 12, 10, 0, now), 2, 610),
        purchase('utx-demo-apartment', DEMO_APARTMENT_ID, 'Appartement Lyon 6e', yearsAgoISO(3, 0, 15, 10, 0, now), 1, 185000),
        purchase('utx-demo-studio', DEMO_STUDIO_ID, 'Studio Villeurbanne', demoStudioBoughtAt(now), 1, 82000),
        purchase('utx-demo-vehicle', 'instr-demo-vehicle', 'Peugeot 208', yearsAgoISO(4, 5, 3, 10, 0, now), 1, 14500),
        purchase('utx-demo-watch', 'instr-demo-watch', 'Seiko SARB033', yearsAgoISO(2, 6, 20, 10, 0, now), 1, 1200),
    ];
}

/** Current positions of the new assets, consistent with the purchases and the values above. */
export function buildDemoManualPositions(now: Date = new Date()): Position[] {
    const today = yearsAgoISO(0, 0, 1, 10, 0, now).slice(0, 10);
    const position = (
        id: string,
        instrumentId: string,
        instrument: string,
        type: Position['type'],
        quantity: number,
        avgCost: number,
        lastPrice: number,
        valuationMode: Position['valuationMode'],
        valuedAt?: string,
    ): Position => {
        const marketValue = quantity * lastPrice;
        const unrealizedPL = marketValue - quantity * avgCost;
        return {
            id,
            ownerId: OWNER_ID,
            instrumentId,
            instrument,
            symbol: DEMO_SYMBOLS[instrumentId] ?? instrumentId,
            quantity,
            avgCost,
            lastPrice,
            marketValue,
            unrealizedPL,
            unrealizedPLPercent: (unrealizedPL / (quantity * avgCost)) * 100,
            currency: 'EUR',
            type,
            valuationMode,
            valuedAt,
            source: MANUAL_SOURCE,
            accountId: DEMO_MANUAL_ACCOUNT_ID,
            accountName: MANUAL_ACCOUNT_NAME,
        };
    };
    return [
        position('pos-demo-napoleon', 'instr-demo-napoleon', 'Napoléon 20 F (pièce d\'or)', 'PreciousMetal', 2, 610, 690, 'reference'),
        position('pos-demo-apartment', DEMO_APARTMENT_ID, 'Appartement Lyon 6e (résidence principale)', 'RealEstate', 1, 185000, 198000, 'estimate', today),
        position('pos-demo-studio', DEMO_STUDIO_ID, 'Studio Villeurbanne (loué meublé)', 'RealEstate', 1, 82000, 86500, 'estimate', today),
        position('pos-demo-vehicle', 'instr-demo-vehicle', 'Peugeot 208 (2019)', 'Vehicle', 1, 14500, 10900, 'estimate', today),
        position('pos-demo-watch', 'instr-demo-watch', 'Montre automatique Seiko SARB033', 'Collectible', 1, 1200, 1450, 'manual', today),
    ];
}

/** Dated values: the apartment's estimates over time, the watch valued by hand twice. */
export function buildDemoValuationPoints(now: Date = new Date()): ValuationPoint[] {
    const day = (years: number, month: number, dayOfMonth: number): string =>
        yearsAgoISO(years, month, dayOfMonth, 10, 0, now).slice(0, 10);
    const point = (
        id: string,
        instrumentId: string,
        date: string,
        value: number,
        origin: ValuationPoint['origin'],
        note?: string,
    ): ValuationPoint => ({
        id,
        instrumentId,
        date,
        value,
        currency: 'EUR',
        origin,
        note,
        createdAt: `${date}T10:00:00.000Z`,
    });
    return [
        point('vp-demo-apt-1', DEMO_APARTMENT_ID, day(3, 0, 15), 185000, 'entry', 'Prix d\'achat'),
        point('vp-demo-apt-2', DEMO_APARTMENT_ID, day(2, 0, 15), 189000, 'estimate'),
        point('vp-demo-apt-3', DEMO_APARTMENT_ID, day(1, 0, 15), 194000, 'estimate'),
        point('vp-demo-apt-4', DEMO_APARTMENT_ID, day(0, 0, 1), 198000, 'estimate'),
        point('vp-demo-studio-1', DEMO_STUDIO_ID, demoStudioBoughtAt(now).slice(0, 10), 82000, 'entry', 'Prix d\'achat'),
        point('vp-demo-studio-2', DEMO_STUDIO_ID, day(1, 0, 10), 84500, 'estimate'),
        point('vp-demo-studio-3', DEMO_STUDIO_ID, day(0, 0, 1), 86500, 'estimate'),
        point('vp-demo-watch-1', 'instr-demo-watch', day(2, 6, 20), 1200, 'entry', 'Prix d\'achat'),
        point('vp-demo-watch-2', 'instr-demo-watch', day(0, 0, 1), 1450, 'entry', 'Estimation de l\'utilisateur'),
    ];
}

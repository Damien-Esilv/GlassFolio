/** Let properties for the assistant (Epic E57): it reads what the bank shows, and changes a lease or a loan only once confirmed. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../src/services/db', async importOriginal => {
    const actual = await importOriginal<typeof import('../../../../../src/services/db')>();
    return { ...actual, delay: () => Promise.resolve() };
});
vi.mock('../../../../../src/services/currencyService', () => ({
    currencyService: { getExchangeRates: async (codes: string[]) => Object.fromEntries(codes.map(code => [code, 1])), convertAmount: (amount: number) => amount },
}));

import { db } from '../../../../../src/services/db';
import { getPropertyIncomeTool, linkLiabilityToAssetTool, setPropertyRentalTool } from '../../../../../src/services/ai/tools/propertyTools';
import { listLiabilitiesTool } from '../../../../../src/services/ai/tools/liabilityTools';
import { realEstateDetailsOf } from '../../../../../src/services/portfolio/realEstate';
import { LocalAuthProvider } from '../../../../../src/services/security/authService';
import { vaultService } from '../../../../../src/services/security/vaultService';
import type { AIParameterSummary } from '../../../../../src/services/ai/types';

const instrument = (id: string, type: string, details?: object) => ({ id, name: id, type, marketIdentifier: { symbol: id.toUpperCase() }, denominationCurrency: 'EUR', ...(details ? { details } : {}) }) as never;
const held = (instrumentId: string, quantity = 1) => ({ id: `p-${instrumentId}`, instrumentId, symbol: instrumentId, instrument: instrumentId, quantity, marketValue: 80_000, currency: 'EUR' }) as never;
const detailsOf = (id: string) => realEstateDetailsOf(db.getInstruments().find(item => item.id === id));

beforeEach(async () => {
    localStorage.clear();
    await vaultService.resetVault();
    await new LocalAuthProvider().signUp('rents@example.test', 'Rents-Test-Key-2026!#xx', 'Rents');
    db.saveInstruments([
        instrument('studio', 'real_estate', { kind: 'real_estate', nature: 'apartment', use: 'long_let', letting: 'furnished', surfaceM2: 20, tenancy: { monthlyRent: 480, monthlyCharges: 40, dueDay: 5 } }),
        instrument('home', 'real_estate', { kind: 'real_estate', nature: 'house', use: 'main_residence' }),
        instrument('corum', 'real_estate', { kind: 'real_estate', nature: 'scpi', scpi: { managementCompany: 'CORUM' } }),
        instrument('etf', 'etf'),
    ]);
    db.savePositions([held('studio'), held('home'), held('corum', 10), held('etf')]);
    db.saveUnifiedTransactions([]);
    db.saveLiabilities([{
        id: 'loan', ownerId: 'u', kind: 'amortizing', name: 'Studio loan', currency: 'EUR', principal: 70_000, annualRate: 3, startDate: '2024-01-05', durationMonths: 240, share: 1, events: [], createdAt: '2024-01-05', updatedAt: '2024-01-05',
    }] as never);
});

describe('what is shown before approving', () => {
    it('names the property, the loan and the answers instead of their ids', async () => {
        const said = (rows: AIParameterSummary[] | Promise<AIParameterSummary[]> | undefined) => Object.fromEntries((rows as AIParameterSummary[]).map(({ label, values }) => [label, values.join(', ')]));
        const { default: i18n } = await import('i18next');
        const [ai, portfolio, cashflow] = await Promise.all(['ai', 'portfolio', 'cashflow'].map(name => import(`../../../../../locales/fr/${name}.json`)));
        await i18n.init({ lng: 'fr', resources: { fr: { ai: ai.default, portfolio: portfolio.default, cashflow: cashflow.default } } });
        expect(said(setPropertyRentalTool.preview?.({ instrumentId: 'studio', use: 'long_let', monthlyRent: 500, missedMonth: '2026-11', answer: 'tenant_left' }))).toEqual({
            Actif: 'studio', Usage: "Loué à l'année", 'Loyer mensuel hors charges': '500', 'Loyer non reçu': '2026-11', Réponse: 'Le locataire est parti',
        });
        expect(said(linkLiabilityToAssetTool.preview?.({ liabilityId: 'loan', instrumentId: 'studio' }))).toMatchObject({ Actif: 'studio' });
        expect(Object.values(said(linkLiabilityToAssetTool.preview?.({ liabilityId: 'loan' })))).toContain('Studio loan');
    });
});

describe('get_property_income', () => {
    it('lists what is let with its rent, its balance and where the figure comes from', async () => {
        const { properties } = await getPropertyIncomeTool.execute({});
        expect(properties.map(({ instrumentId }) => instrumentId).sort()).toEqual(['corum', 'studio']);
        expect(properties.find(({ instrumentId }) => instrumentId === 'studio')).toMatchObject({ use: 'long_let', letting: 'furnished', monthlyIncome: 520, incomeOrigin: 'estimate' });
        expect((await getPropertyIncomeTool.execute({ instrumentId: 'studio' })).properties).toHaveLength(1);
    });
});

describe('set_property_rental', () => {
    it('asks the user first', () => expect(setPropertyRentalTool.requiresConfirmation).toBe(true));

    it('changes only what is given', async () => {
        expect(await setPropertyRentalTool.execute({ instrumentId: 'studio', monthlyRent: 500, bankLabel: 'LEA MARTIN' })).toMatchObject({ success: true });
        expect(detailsOf('studio')).toMatchObject({ use: 'long_let', letting: 'furnished', surfaceM2: 20, tenancy: { monthlyRent: 500, monthlyCharges: 40, dueDay: 5, bankLabel: 'LEA MARTIN' } });
    });

    it('lets a property out, and completes SCPI parts', async () => {
        expect(await setPropertyRentalTool.execute({ instrumentId: 'home', use: 'long_let', letting: 'unfurnished', monthlyRent: 900 })).toMatchObject({ success: true });
        expect(detailsOf('home')).toMatchObject({ nature: 'house', use: 'long_let', letting: 'unfurnished', tenancy: { monthlyRent: 900 } });
        expect(await setPropertyRentalTool.execute({ instrumentId: 'corum', scpi: { distributionRatePercent: 6, subscriptionPrice: 1_135 } })).toMatchObject({ success: true });
        expect(detailsOf('corum')).toMatchObject({ scpi: { managementCompany: 'CORUM', distributionRatePercent: 6, subscriptionPrice: 1_135 } });
    });

    it('refuses a lease that makes no sense, a property not let, and an asset that is no property', async () => {
        expect(await setPropertyRentalTool.execute({ instrumentId: 'studio', dueDay: 45 })).toMatchObject({ success: false });
        expect(await setPropertyRentalTool.execute({ instrumentId: 'home', monthlyRent: 900 })).toMatchObject({ success: false });
        expect(await setPropertyRentalTool.execute({ instrumentId: 'etf', use: 'long_let' })).toMatchObject({ success: false });
        expect(await setPropertyRentalTool.execute({ instrumentId: 'studio' })).toMatchObject({ success: false });
        expect(detailsOf('studio')).toMatchObject({ tenancy: { monthlyRent: 480, dueDay: 5 } });
        expect(detailsOf('home')).toMatchObject({ use: 'main_residence' });
    });

    it('keeps the answer about a rent that did not come', async () => {
        expect(await setPropertyRentalTool.execute({ instrumentId: 'studio', missedMonth: '2026-03', answer: 'late' })).toMatchObject({ success: true });
        expect(await setPropertyRentalTool.execute({ instrumentId: 'studio', missedMonth: 'March', answer: 'late' })).toMatchObject({ success: false });
        expect(await setPropertyRentalTool.execute({ instrumentId: 'studio', missedMonth: '2026-03' })).toMatchObject({ success: false });
    });
});

describe('link_liability_to_asset', () => {
    const linked = async (): Promise<unknown> => (await listLiabilitiesTool.execute({}) as Array<{ linkedInstrumentId: unknown }>)[0].linkedInstrumentId;

    it('asks the user first, links the loan, shows it, and takes the link back', async () => {
        expect(linkLiabilityToAssetTool.requiresConfirmation).toBe(true);
        expect(await linkLiabilityToAssetTool.execute({ liabilityId: 'loan', instrumentId: 'studio' })).toMatchObject({ success: true });
        expect(await linked()).toBe('studio');
        const [studio] = (await getPropertyIncomeTool.execute({ instrumentId: 'studio' })).properties;
        expect(studio.loans).toMatchObject([{ id: 'loan', name: 'Studio loan' }]);
        expect(await linkLiabilityToAssetTool.execute({ liabilityId: 'loan' })).toMatchObject({ success: true });
        expect(await linked()).toBeNull();
    });

    it('says when the loan or the asset does not exist', async () => {
        expect(await linkLiabilityToAssetTool.execute({ liabilityId: 'none', instrumentId: 'studio' })).toMatchObject({ success: false });
        expect(await linkLiabilityToAssetTool.execute({ liabilityId: 'loan', instrumentId: 'none' })).toMatchObject({ success: false });
    });
});

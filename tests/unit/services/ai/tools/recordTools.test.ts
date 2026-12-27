/** The papers to keep, for the assistant (TGLA-403). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const services = vi.hoisted(() => ({ load: vi.fn(), profile: vi.fn() }));
vi.mock('../../../../../src/services/tax/declaration/declarationService', async original => ({ ...(await original<object>()), declarationService: { load: services.load } }));
vi.mock('../../../../../src/services/ai/tools/fiscalTools', async original => ({ ...(await original<object>()), userFiscalProfile: services.profile }));

import i18n from 'i18next';
import en from '../../../../../locales/en/tax.json';
import { listTaxRecordsTool } from '../../../../../src/services/ai/tools/recordTools';
import { preparedDeclaration, salary } from '../../../helpers/declarationContext';

const context = { language: 'en' } as never;

beforeEach(async () => {
    await i18n.init({ lng: 'en', resources: { en: { tax: en } } });
    services.profile.mockReset().mockResolvedValue({ jurisdiction: 'FR', byJurisdiction: { FR: { fiscalShares: 1 } } });
    services.load.mockReset().mockResolvedValue(preparedDeclaration({ income: [salary(30_000)] }));
});

describe('list_tax_records', () => {
    it('names each paper, why it matters and until when', async () => {
        expect(listTaxRecordsTool.requiresConfirmation).toBeFalsy();
        const result = await listTaxRecordsTool.execute({ taxYear: '2025' }, context) as { records: Array<Record<string, unknown>> };
        expect(result).toMatchObject({ taxYear: '2025', putAway: 0 });
        expect(result.records).toContainEqual(expect.objectContaining({ paper: 'Payslips and employment contract', keepUntil: '2028-12-31', putAway: false }));
    });

    it('asks for the profile first', async () => {
        services.profile.mockResolvedValue(undefined);
        expect(await listTaxRecordsTool.execute({}, context)).toMatchObject({ success: false, error: 'profile_missing' });
    });
});

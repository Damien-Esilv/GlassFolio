/** Alerts keep raw values: a day reads in the user's own format. */
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../../src/i18n';
import { alertText } from '../../../src/utils/alertText';
import type { Alert } from '../../../src/types';

const alert = { id: 'a', title: '', message: '', titleKey: 'notifications:engine.taxFilingTitle', messageKey: 'notifications:engine.taxFiling', params: { year: '2025', deadline: '2026-06-04' } } as unknown as Alert;

describe('alertText', () => {
    beforeEach(async () => { await i18n.changeLanguage('en'); });

    it('writes a day in the language of the interface', async () => {
        expect(alertText(alert, i18n.t)).toEqual({ title: 'Tax return 2025', message: 'It must be filed online by June 4, 2026.' });
        await i18n.changeLanguage('fr');
        expect(alertText(alert, i18n.t)).toEqual({ title: 'Déclaration de revenus 2025', message: 'Elle est à faire en ligne au plus tard le 4 juin 2026.' });
    });
});

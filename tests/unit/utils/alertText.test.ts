/** Alerts keep raw values: a day reads in the user's own format. */
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../../src/i18n';
import { alertText, alertTextGroups } from '../../../src/utils/alertText';
import type { Alert } from '../../../src/types';
import { buildDemoAlerts } from '../../../src/services/mockData';

const alert = { id: 'a', title: '', message: '', titleKey: 'notifications:engine.taxFilingTitle', messageKey: 'notifications:engine.taxFiling', params: { year: '2025', deadline: '2026-06-04' } } as unknown as Alert;

describe('alertText', () => {
    beforeEach(async () => { await i18n.changeLanguage('en'); });

    it('writes a day in the language of the interface', async () => {
        expect(alertText(alert, i18n.t)).toEqual({ title: 'Tax return 2025', message: 'It must be filed online by June 4, 2026.' });
        await i18n.changeLanguage('fr');
        expect(alertText(alert, i18n.t)).toEqual({ title: 'Déclaration de revenus 2025', message: 'Elle est à faire en ligne au plus tard le 4 juin 2026.' });
    });

    const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
    const message = (messageKey: string, params: Alert['params']): string => plain(alertText({ ...alert, messageKey: `notifications:engine.${messageKey}`, params }, i18n.t).message);

    it('writes an amount in the language of the interface, alerts stored earlier included', async () => {
        const rent = { property: 'Studio', amount: '520.00', currency: 'EUR', deadline: '2026-11-04' };
        const budget = { category: 'Transport', spent: 1134, limit: 75, currency: 'EUR' };
        expect(message('rentMissing', rent)).toContain('Studio: €520 was due on November 4, 2026.');
        await i18n.changeLanguage('fr');
        expect(message('rentMissing', rent)).toContain('Studio : 520 € étaient attendus le 4 novembre 2026.');
        expect(message('budgetOver', budget)).toBe('Transport : 1 134 € dépensés ce mois-ci, au-delà du plafond de 75 €.');
        expect(message('priceRise', { merchant: 'Netflix', percent: 19, amount: '15.99', currency: 'EUR' })).toBe('Netflix a augmenté de 19 % : 15,99 € désormais.');
        expect(message('renegotiation', { loan: 'Prêt', gain: 4200, currency: 'EUR', rate: '3.10' })).toContain('4 200 € d\'économie à 3,10 %');
        expect(message('goalReached', { goal: 'Vacances', target: 3000, currency: 'EUR' })).toBe('Vous avez atteint votre objectif de 3 000 €.');
        expect(message('newSubscription', { merchant: 'Netflix', amount: '15.99', currency: 'EUR' })).toContain('15,99 € à chaque fois');
        expect(message('dormantCash', { percent: 31.24, amount: 12000, currency: 'EUR' })).toContain('31,2 % de votre patrimoine (12 000 €)');
    });

    it('tells which texts the alerts need, whatever is stored in them', () => {
        const stored = [
            alert,
            { ...alert, titleKey: 'tax:reminders.items.familyChange.title', actionLabelKey: 'common:actions.review' },
            { ...alert, titleKey: undefined, messageKey: 'gone:for.ever', actionLabelKey: 'no group' },
        ];
        expect(alertTextGroups(stored).sort()).toEqual(['common', 'notifications', 'tax']);
        expect(alertTextGroups([])).toEqual([]);
    });

    it('says it in plain words when its texts could not be downloaded', () => {
        const words = { title: 'Tax reminder', message: 'Something to do by 2026-06-04.' };
        expect(alertText({ ...alert, ...words, titleKey: 'gone:title', messageKey: 'gone:message' }, i18n.t)).toEqual(words);
    });

    it('shows the alerts of the demo in the language of the interface', async () => {
        await i18n.changeLanguage('fr');
        const shown = buildDemoAlerts().map(item => alertText(item, i18n.t)).map(({ title, message: text }) => plain(`${title} | ${text}`));
        expect(shown).toEqual([
            'Titres à vérifier | 3 opérations importées ne sont pas reliées à un titre. Vérifiez-les.',
            'Dividende reçu | AAPL vous a versé 45,20 $US de dividendes.',
        ]);
    });
});

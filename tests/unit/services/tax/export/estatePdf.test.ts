/** The file of an estate as a document (Epic E60 — TGLA-436): what the page says, in the same words, to keep or to take to the notaire. */
import { beforeAll, describe, expect, it } from 'vitest';
import type { i18n as I18n } from 'i18next';
import { PARTNER, type EstateFile, type EstateSide } from '../../../../../src/services/tax/estate/estate';
import { HOUSEHOLD_CASE, type EstateCase } from '../../../../../src/services/tax/estate/estateService';
import { buildEstatePdf, estateDocument } from '../../../../../src/services/tax/export/estatePdf';
import type { PdfBlock, PdfTexts, TaxPdfDocument } from '../../../../../src/services/tax/export/pdf';
import { reportText } from '../../../../../src/services/tax/export/reportText';
import { formatLocalizedDay } from '../../../../../src/utils/date';
import { asset, child, estateFile, person } from '../estate/estateFiles';
import { readPdf, translator } from './pdfText';

let fr: I18n;
let en: I18n;
beforeAll(async () => { [fr, en] = await Promise.all([translator('fr'), translator('en')]); });

const texts = (instance: I18n, currency: string): PdfTexts => {
    const t: PdfTexts['t'] = (key, options) => instance.t(key, options ?? {});
    const { money, params } = reportText(t, instance.language, currency, { rounded: true });
    return { t, money, params, date: day => formatLocalizedDay(day, instance.language), language: instance.language, today: '15 juin 2026' };
};
const estateCase = (over: Partial<EstateFile>, more: Partial<EstateCase> = {}): EstateCase => {
    const file = estateFile(over);
    return { id: HOUSEHOLD_CASE, file, known: file, ...more };
};
const couple = (over: Partial<EstateFile> = {}, more: Partial<EstateCase> = {}): EstateCase => estateCase({
    union: 'married', regime: 'community', main: { birthDate: '1956-05-12' }, partner: { name: 'Camille', birthDate: '1958-04-02' },
    people: [child('z', { name: 'Zoé', birthDate: '1990-01-02' }), child('l', { name: 'Léo' }), person('msf', 'charity', { name: 'MSF' })],
    assets: [asset('flat', 900_000, { label: 'Appartement à Lyon', kind: 'home' }), asset('cash', 500_000, { label: '' })],
    contracts: [{ id: 'c', kind: 'life_insurance', label: 'Contrat Vie', value: 200_000, contributions: 150_000, beneficiaries: [{ personId: 'z', share: 1 }] }],
    debts: [{ id: 'd', label: 'Prêt', amount: 40_000 }],
    gifts: [{ id: 'g', personId: 'z', date: '2020-05-01', amount: 60_000 }, { id: 'h', from: 'partner', personId: 'l', date: '2021-06-02', amount: 7_000 }],
    wishes: { main: { partner: 'usufruct', legacies: [{ id: 'x', personId: 'msf', amount: 5_000 }] } }, ...over,
}, more);

const wordsOf = (block: PdfBlock): string => {
    switch (block.kind) {
        case 'figures': return block.rows.map(({ label, value }) => `${label} = ${value}`).join('\n');
        case 'table': return block.rows.map(row => row.join(' | ')).join('\n');
        case 'list': return block.items.map(({ title, text }) => `${title ?? ''} > ${text}`).join('\n');
        default: return block.text;
    }
};
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');
/** What is said under a heading, or everywhere */
const said = ({ blocks }: TaxPdfDocument, heading?: string): string => {
    if (!heading) return plain(blocks.map(wordsOf).join('\n'));
    const start = blocks.findIndex(block => block.kind === 'heading' && block.text === heading);
    const end = blocks.findIndex((block, index) => index > start && block.kind === 'heading');
    return start === -1 ? '' : plain(blocks.slice(start, end === -1 ? undefined : end).map(wordsOf).join('\n'));
};
/** A key, a figure nobody gave, or « -0 » */
const LEAKS = /\b(estate|tax):[a-z]|\{\{|undefined|NaN|(?<!\d)-£?0(?![\d.,])/;
const documentOf = (item: EstateCase, side: EstateSide = 'main', instance = fr, currency = 'EUR'): TaxPdfDocument => estateDocument(item, side, texts(instance, currency));

describe('the document of an estate', () => {
    it('says whose estate it is, on which day, with which rates, and that it is an estimate', () => {
        const document = documentOf(couple({ day: '2026-06-15' }));
        expect(document.title).toBe('Estimation de l’héritage · France'.replace('’', "'"));
        expect(document.subtitle.map(plain)).toEqual([
            'Personne concernée : Vous', 'Calculé pour un décès le 15 juin 2026', expect.stringMatching(/^Barème 2026, révision \d+, vérifié le /), expect.stringMatching(/^Préparé par GlassFolio le 15 juin 2026/),
        ]);
        expect(document.blocks[0]).toEqual({ kind: 'paragraph', tone: 'warning', text: fr.t('estate:disclaimer.FR') });
        expect(document.footer).toBe(fr.t('estate:pdf.footer.FR'));
        expect(plain(documentOf(couple()).subtitle[1])).toMatch(/^Calculé pour un décès aujourd'hui, le /);
    });

    it('lists what is owned and owed, with its type, whose it is and what it is worth', () => {
        const wealth = said(documentOf(couple()), 'Patrimoine');
        expect(wealth).toContain('Appartement à Lyon | Logement principal · Aux deux | 900 000 €');
        expect(wealth).toContain('Comptes et livrets | Aux deux | 500 000 €');
        expect(wealth).toContain('Contrat Vie | Assurance vie · Vous · Pour : Zoé | 200 000 €');
        expect(wealth).toContain('Prêt | Aux deux | 40 000 €');
        expect(wealth).toContain('Patrimoine net = 1 560 000 €');
    });

    it('gives the notaire the family, the marriage, what was decided and what was given, for both of a couple', () => {
        const family = said(documentOf(couple()), 'Famille et volontés');
        expect(family).toContain('Situation de famille | Marié(e)');
        expect(family).toContain('Contrat de mariage | Sans contrat');
        expect(family).toContain('Date de naissance : Camille | 2 avr. 1958');
        expect(family).toContain('Zoé | Enfant · 2 janv. 1990');
        expect(family).toMatch(/Personne concernée : Vous[^]*Part laissée au conjoint \| L'usage de tout[^]*Legs : MSF \| 5 000 €[^]*Don : Zoé \| 1er mai 2020 \| 60 000 €[^]*Personne concernée : Camille[^]*Don : Léo \| 2 juin 2021 \| 7 000 €/);
    });

    it('shares out both deaths, heir by heir, with the calculation', () => {
        const shares = said(documentOf(couple()), 'Qui reçoit quoi');
        expect(shares).toContain('Impôt des deux décès = ');
        expect(shares).toMatch(/Premier décès : Vous[^]*Second décès : Camille/);
        expect(shares).toMatch(/Camille \| [\d ]+ € \| 0 € \| [\d ]+ €/);
        expect(shares).toContain('Aucun impôt entre époux ou partenaires.');
        expect(shares).toMatch(/Zoé > [^]*Abattement : -100 000 €/);
        expect(shares).toContain('Logement principal, réduit de 20 % = -');
        // Where the notaire, or the family, checks it
        expect(shares).toContain('Vérifier avec le site officiel : https://www.service-public.gouv.fr/simulateur/calcul/droits-succession');
    });

    it('explains how to pay less, then what to do after a death, each with its law', () => {
        const document = documentOf(couple());
        const savings = said(document, 'Payer moins');
        expect(savings).toContain("ces économies ne s'additionnent pas");
        expect(savings).toMatch(/Donner dès maintenant, sans impôt · Facile · Économie : [\d ]+ € · Compte après 15 ans\n/);
        // Its figures one below the other, then what to do, what it takes away and the law
        expect(savings).toMatch(/Pour : Zoé = [\d ]+ €\n[^]*Impôt avec ce choix, dans 15 ans = [\d ]+ €\n > Choisir l'argent[^]*Un don est définitif[^\n]*\nCGI, art\. [^\n]*https:\/\//);
        const after = said(document, 'Après un décès');
        expect(after).toMatch(/Déclarer[^\n]*> [^]*https:\/\//);
        // Nobody has died: there is no last day to give
        expect(after).not.toContain('Au plus tard le');
    });

    it('says what time changes, then what each kind of asset adds to the tax and what can be done with it', () => {
        const year = new Date().getFullYear();
        const document = documentOf(couple({ gifts: [{ id: 'g', personId: 'z', date: `${year - 14}-12-31`, amount: 60_000 }] }));
        const dates = said(document, 'Les prochaines dates');
        expect(dates).toMatch(new RegExp(`Don sans impôt pour Zoé : de nouveau possible > À partir du 31 décembre ${year + 1}\n[^\n]*60 000 € peuvent être donnés à nouveau sans impôt\\.\n`));
        expect(dates).toMatch(/\nImpôt en cas de décès : [\d ]+ € avant cette date, [\d ]+ € après\nhttps:\/\//);
        expect(dates).toMatch(/\nAssurance vie : verser avant 70 ans \(Camille\) > Au plus tard le 1er avril 2028\n/);

        const kinds = said(document, 'Bien par bien');
        expect(kinds).toMatch(/\nLogement principal \| 900 000 € \| [\d ]+ €\nComptes et livrets \| 500 000 € \| [\d ]+ €\n/);
        expect(kinds).toMatch(/\nLogement principal > Au décès : Sa valeur [^\n]*\nLe piège à éviter : [^\n]*\n[^]*Donner un logement et en garder l'usage : Appartement à Lyon · Économie : [\d ]+ €[^\n]*\n[^]*https:\/\//);
        // Nothing of what they do not own: the page explains it
        expect(kinds).not.toContain('Cryptomonnaies');
        expect(dates + kinds).not.toMatch(LEAKS);
        expect(said(documentOf(couple({ day: '2020-01-31' })), 'Bien par bien')).toBe('');
        // A title is never left alone
        expect(said(documentOf(estateCase({ main: {}, people: [] })))).not.toMatch(/Les prochaines dates|Bien par bien/);
    });

    it('gives the plan once they said what they are ready to do, step by step, and why the rest is not in it', () => {
        const savings = said(documentOf(couple({ day: '2030-06-01', aims: { effort: 'professional', giving: 'for_good', keep: 100_000 } })), 'Payer moins');
        expect(savings).toContain("Quel effort est possible ? | Intermédiaire\nQue peut-on donner dès maintenant ? | De l'argent ou un bien, pour de bon\nÉpargne à garder de côté | 100 000 €\nLe plus important | Payer le moins d'impôt");
        // The deed counts after three months; their older gifts, and those of the plan, are forgotten in fifteen years
        expect(savings).toMatch(/Impôt aujourd'hui, pour les deux décès = [\d ]+ €\nImpôt avec ce plan, dans 3 mois = [\d ]+ €\nImpôt sans ce plan, dans 15 ans = [\d ]+ €\nImpôt avec ce plan, dans 15 ans \(à 89 ans\) = [\d ]+ €\n/);
        expect(savings).toMatch(/\n1\. [^\n]* · Facile · [^]*\n2\. [^\n]* · /);
        expect(savings).toMatch(/\nDonner dès maintenant, sans impôt \| Les autres étapes suffisent · Économie : [\d ]+ €/);
        // Worked out alone, they would be told twice
        expect(savings).not.toContain("ces économies ne s'additionnent pas");
        expect(savings).not.toMatch(LEAKS);
    });

    it('says what they answered when nothing helps', () => {
        const alone = estateCase({ people: [child('a')], assets: [asset('flat', 300_000, { kind: 'property' })], aims: { effort: 'alone', giving: 'nothing' } });
        const savings = said(documentOf(alone), 'Payer moins');
        expect(savings).toMatch(/Quel effort est possible \? \| Facile\n[^]*Avec ces choix, aucune étape ne fait baisser l'impôt\./);
        expect(savings).not.toContain('Épargne à garder');
    });

    it('is about the one it is asked for', () => {
        const document = documentOf(couple(), 'partner');
        expect(document.subtitle[0]).toBe('Personne concernée : Camille');
        expect(said(document, 'Qui reçoit quoi')).toMatch(/Premier décès : Camille[^]*Second décès : Vous/);
    });

    it('tells the user what they would receive from a relative, and the last days once the death is known', () => {
        const relative = estateCase({ day: '2020-01-31', main: { name: 'Monique', birthDate: '1940-01-01' }, people: [child('me', { name: '' }), child('s', { name: 'Claire' })], assets: [asset('flat', 400_000)] }, { id: 'r1', self: 'me' });
        const document = documentOf(relative);
        expect(document.subtitle[0]).toBe('Personne concernée : Monique');
        expect(said(document, 'Qui reçoit quoi')).toMatch(/Vous recevriez [\d ]+ € et l'impôt serait de [\d ]+ €/);
        // What the heirs can still choose, with its figures when it has some
        expect(said(document, 'Payer moins')).toMatch(/Le décès a déjà eu lieu[^]*Faire l'inventaire des meubles[^\n]*Économie : jusqu'à [\d ]+ €[^]*Refuser un héritage/);
        expect(said(document, 'Après un décès')).toContain('Date dépassée : 31 juil. 2020');
    });

    it('says so when there is nothing to pass on, and lists nothing', () => {
        const document = documentOf(estateCase({ people: [] }));
        expect(said(document, 'Qui reçoit quoi')).toContain('Rien à transmettre pour l\'instant');
        expect(document.blocks.filter(block => block.kind === 'table').map(block => block.kind === 'table' && block.rows.length)).not.toContain(0);
    });

    it('names the official pages of the figures it uses, and no other', () => {
        const sources = said(documentOf(couple()), 'Sources officielles des taux');
        expect(sources).toContain('service-public.gouv.fr');
        // What a deed costs, and a loan a company takes over
        expect(sources).toContain('F1404');
        expect(sources).toContain('CGI, art. 683 bis');
        const all = said(documentOf(couple()));
        // Withdrawing from a life insurance is not inheriting
        expect(sources).not.toContain('F15274');
        expect(all).not.toMatch(LEAKS);
    });

    it('speaks English and pounds for the United Kingdom', () => {
        const uk = estateCase({ jurisdiction: 'UK', people: [child('a', { name: 'Ann' })], assets: [asset('home', 700_000, { label: 'House', kind: 'home' })], contracts: [{ id: 'p', kind: 'pension', label: '', value: 100_000 }] });
        const document = documentOf(uk, 'main', en, 'GBP');
        expect(document.title).toBe('Inheritance estimate · United Kingdom');
        expect(said(document)).toContain('£700,000');
        expect(said(document)).not.toContain('€');
        // Interest on a child's savings is not an inheritance
        expect(said(document, 'Official sources of the rates')).not.toContain('savings-for-children');
        expect(said(document)).not.toMatch(LEAKS);
    });

    it('prints on numbered pages, with every accent', async () => {
        const { pages, title } = await readPdf(await buildEstatePdf(couple({ people: [child('z', { name: 'Zoé' }), child('l', { name: 'Léo', parentId: PARTNER })] }), 'main', texts(fr, 'EUR')));
        expect(title).toBe("Estimation de l'héritage · France");
        expect(pages.length).toBeGreaterThan(2);
        pages.forEach((text, index) => {
            expect(text).toContain(`Page ${index + 1} sur ${pages.length}`);
            expect(text).toContain('Un notaire confirme');
        });
        expect(pages.join(' ')).toContain('Appartement à Lyon');
        // A character the fonts cannot print would show as « ? »
        expect(pages.join(' ').replace(/https?:\S+/g, '')).not.toMatch(/\?(?! )\S/);
    });
});

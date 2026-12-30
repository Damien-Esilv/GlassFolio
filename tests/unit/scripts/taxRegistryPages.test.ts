/** What the weekly robot reads on the official pages (TGLA-440): their figures, and the values it looks for there. */
import { describe, expect, it } from 'vitest';
import { britishFigures, figuresOf, frenchFigures, movedOn } from '../../../scripts/tax-registry/adapters/figures.mjs';
import { UK_FIGURE_CHECKS } from '../../../scripts/tax-registry/adapters/govuk.mjs';
import { compareWithOfficialPages, officialPagesOf, onlyByHand, readableAddress, trimOfficialPage } from '../../../scripts/tax-registry/adapters/officialPages.mjs';
import { readRegistryEntries } from '../../../scripts/tax-registry/sync.mjs';

const entryOf = (country: string, year: string) => readRegistryEntries().find((entry: { countryCode: string; taxYear: string }) => entry.countryCode === country && entry.taxYear === year);
const FR = entryOf('FR', '2026');
const UK = entryOf('UK', '2026-27');
const sheet = (body: string, important = 'dateDerniereModificationImportante="2026-01-01"'): string => `<?xml version="1.0" encoding="UTF-8"?>
<Publication ID="F10203" type="Fiche" ${important} spUrl="https://www.service-public.gouv.fr/particuliers/vosdroits/F10203">
<dc:title>Don d'argent</dc:title><dc:date>modified 2026-05-13</dc:date><dc:source>https://www.legifrance.gouv.fr/article 99 €</dc:source>${body}
<OuSAdresser ID="R1"><Titre>Plateforme, 0,99 € par appel</Titre></OuSAdresser><PourEnSavoirPlus><Titre>Barème de 1 234 €</Titre></PourEnSavoirPlus></Publication>`;

describe('the figures of a page', () => {
    it('are its amounts, rates, lengths of time, fractions and dates, each one once', () => {
        expect(figuresOf('Jusqu’à 8 072 € : 5 %. De 8 073 à 1 805 677,50 euros : 31,25 %. Intérêt de 0,20 % par mois, encore 5 %. Avant le 1er janvier 2027 ou le 31 décembre 2026. Les 3/4.')).toEqual(
            ['0,2 %', '1 805 677,5 €', '1 janvier 2027', '3/4', '31 décembre 2026', '31,25 %', '5 %', '8 072 €'],
        );
        expect(figuresOf('£325,000 at 40%, £2.5 million, up to £17.75 a week, 7 years before 6 April 2027, within 2 months')).toEqual(['2 months', '40 %', '6 April 2027', '7 years', '£17.75', '£2.5 million', '£325,000']);
    });

    it('are read in letters where the French law writes them so', () => {
        expect(figuresOf('Dans les trois mois. Les dix années suivantes, plus de vingt-deux ans, avant quatre-vingts ans. La moitié des biens. Un an.')).toEqual(['1 ans', '1/2', '10 ans', '22 ans', '3 mois', '80 ans']);
        expect(figuresOf('exonérés à concurrence des trois quarts de leur montant, pendant trente ans')).toEqual(['3/4', '30 ans']);
    });

    it('are read in letters on a British page too, and a tax year is a year', () => {
        expect(figuresOf('from the previous 3 tax years, but only for one tax year, within five days or twelve months')).toEqual(['1 year', '12 months', '3 years', '5 days']);
        // The name of a tax year is no length of time
        expect(figuresOf('for the 2025 to 2026 tax year')).toEqual([]);
    });

    it('are whole: 1 500 € is not in 11 500 €, a date with slashes is no fraction, and a comma after an amount is no part of it', () => {
        expect(figuresOf('un plafond de 11 500 €, ou 5.000 €, publié le 28/11/2025')).toEqual(['11 500 €', '5 000 €']);
        expect(figuresOf('limited to £50,000, or 25% of £1,234,567, if higher')).toEqual(['25 %', '£1,234,567', '£50,000']);
    });

    it('tell what moved since the last review, or that the publisher announces a change in words only', () => {
        const before = { updatedAt: '2026-01-01', figures: ['15 ans', '31 865 €'] };
        expect(movedOn(before, before)).toBeNull();
        expect(movedOn(before, { updatedAt: '2027-01-01', figures: ['15 ans', '70 000 €'] })).toEqual({ added: ['70 000 €'], removed: ['31 865 €'] });
        expect(movedOn(before, { ...before, updatedAt: '2026-06-01' })).toEqual({ added: [], removed: [] });
        expect(movedOn(undefined, before)).toEqual({ added: before.figures, removed: [] });
    });
});

describe('a value of the registry, as a French page writes it', () => {
    it.each([
        [{ kind: 'amount', value: 31_865 }, ['31 865 €']],
        [{ kind: 'rate', value: 0.002 }, ['0,2 %']],
        [{ kind: 'rate', value: 0.3125 }, ['31,25 %']],
        [{ kind: 'count', value: 15, unit: 'years' }, ['15 ans']],
        [{ kind: 'count', value: 14, unit: 'days' }, ['14 jours']],
        [{ kind: 'ratio', numerator: 1, denominator: 4 }, ['1/4']],
        [{ kind: 'period', start: '2025-02-15', end: '2026-12-31' }, ['31 décembre 2026']],
        [{ kind: 'brackets', value: [{ from: 0, to: 6_500, rate: 0.05804 }, { from: 6_500, to: null, rate: 0.011976 }] }, ['6 500 €', '5,804 %', '1,1976 %']],
        [{ kind: 'brackets', unit: 'years', value: [{ from: 0, to: 21, rate: 0.9 }, { from: 21, to: null, rate: 0.1 }] }, ['21 ans', '90 %', '10 %']],
    ])('%j', (param, figures) => {
        expect(frenchFigures(param)).toEqual(figures);
    });

    it('is refused when nobody said how: a new kind of value is never skipped in silence', () => {
        expect(() => frenchFigures({ kind: 'colour', value: 1 })).toThrow('colour');
        expect(() => britishFigures({ kind: 'colour', value: 1 })).toThrow('colour');
    });
});

describe('a value of the registry, as a British page writes it', () => {
    it.each([
        [{ kind: 'amount', value: 2_880 }, ['£2,880']],
        [{ kind: 'rate', value: 0.08 }, ['8 %']],
        [{ kind: 'count', value: 6, unit: 'months' }, ['6 months']],
        [{ kind: 'count', value: 1, unit: 'years' }, ['1 year']],
        // « £1 for every £2 »
        [{ kind: 'ratio', numerator: 1, denominator: 2 }, ['£1', '£2']],
        [{ kind: 'period', start: '2027-04-06' }, ['6 April 2027']],
    ])('%j', (param, figures) => {
        expect(britishFigures(param)).toEqual(figures);
        // Written as figuresOf reads them
        expect(figuresOf(figures.join(' and '))).toEqual([...figures].sort());
    });
});

describe('a French official page', () => {
    it('is read where a program may read it', () => {
        expect(readableAddress('https://www.service-public.gouv.fr/particuliers/vosdroits/F10203')).toBe('https://lecomarquage.service-public.gouv.fr/vdd/3.4/part/xml/F10203.xml');
        expect(readableAddress('https://bofip.impots.gouv.fr/bofip/3137-PGP.html')).toBe('https://bofip.impots.gouv.fr/bofip/3137-PGP.html');
        // A PDF, the contents page of a brochure, a site closed to programs
        for (const url of ['https://www.impots.gouv.fr/x/3916_5454.pdf', 'https://www.impots.gouv.fr/www2/fichiers/documentation/brochure/ir_2026/accueil.htm', 'https://www.legifrance.gouv.fr/jorf/article_jo/JORFARTI000053226452']) expect(readableAddress(url)).toBeNull();
    });

    it('of Service-Public keeps what the sheet says, without its contacts and links, and the day of its last important change', () => {
        const url = 'https://www.service-public.gouv.fr/particuliers/vosdroits/F10203';
        const body = '<ListeSituations><Texte><Paragraphe>Un don de <MiseEnEvidence>31&#160;865&#160;€</MiseEnEvidence> tous les 15 ans.</Paragraphe></Texte></ListeSituations>';
        expect(trimOfficialPage(url, sheet(body))).toEqual({ url, updatedAt: '2026-01-01', figures: ['15 ans', '31 865 €'] });
        expect(trimOfficialPage(url, sheet(body, ''))).toMatchObject({ updatedAt: null });
    });

    it('of the tax doctrine is dated by its version, and read without the menus around it', () => {
        const url = 'https://bofip.impots.gouv.fr/bofip/3137-PGP.html';
        const html = '<head><link rel="canonical" href="https://bofip.impots.gouv.fr/bofip/3137-PGP.html/identifiant%3DBOI-ENR-DMTOI-10-40-20160601" /></head><nav>12 € 12 ans</nav><main><script>var a = "7 %";</script><p>au taux global de 5&nbsp;%</p></main><footer>99 %</footer>';
        expect(trimOfficialPage(url, html)).toEqual({ url, updatedAt: '2016-06-01', figures: ['5 %'] });
    });

    it('is refused when it says nothing: another page came in its place', () => {
        expect(() => trimOfficialPage('https://bofip.impots.gouv.fr/bofip/3137-PGP.html', '<main>Vérification de votre navigateur</main>')).toThrow('no figure');
    });
});

describe('the French values that OpenFisca does not have', () => {
    type Found = { path: string; url: string; figures: string[] };
    const all = officialPagesOf(FR) as Found[];

    it('are looked for on the page the registry gives as their source', () => {
        expect(all).toContainEqual({ path: 'gifts.familyCash', url: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F10203', figures: ['31 865 €'] });
        expect(all).toContainEqual({ path: 'newHomeGifts.period', url: 'https://bofip.impots.gouv.fr/bofip/3362-PGP.html', figures: ['31 décembre 2026'] });
        // Every rule of an inheritance, but the measure of 2027: no program can read the law it comes from
        const estates = Object.entries(FR.params).filter(([group]) => ['gifts', 'estates', 'companies', 'usufruct', 'heirs', 'afterDeath', 'newHomeGifts', 'notary', 'reliefs'].includes(group)).flatMap(([group, params]) => Object.keys(params as object).map(key => `${group}.${key}`));
        expect(estates.filter(path => !all.some(found => found.path === path))).toEqual([]);
        expect(all.filter(({ path }) => path.startsWith('reducedGifts'))).toEqual([]);
        // OpenFisca already watches these
        expect(all.map(({ path }) => path)).not.toContain('incomeTax.brackets');
    });

    it('are named when no program can read their source', () => {
        expect(onlyByHand(FR)).toEqual(expect.arrayContaining(['specialAllowances.senior', 'reducedGifts.rate']));
        expect(onlyByHand(FR).filter((path: string) => all.some(found => found.path === path))).toEqual([]);
    });

    it('are left alone while their law is only voted: it is on no page', () => {
        const { reducedGifts } = FR.params;
        const voted = { ...FR, params: { ...FR.params, reducedGifts: { ...reducedGifts, period: { ...reducedGifts.period, pending: true } } } };
        expect(onlyByHand(FR).filter((path: string) => !onlyByHand(voted).includes(path))).toEqual(Object.keys(reducedGifts).map(key => `reducedGifts.${key}`));
        expect(officialPagesOf(voted)).toEqual(all);
    });

    it('are reported once their page no longer has them, with every figure that is missing', () => {
        const url = 'https://www.service-public.gouv.fr/particuliers/vosdroits/F14203';
        const page = { url, updatedAt: null, figures: all.filter(found => found.url === url).flatMap(({ figures }) => figures).filter(figure => figure !== '100 000 €') };
        expect(compareWithOfficialPages(FR, new Map([[url, page]]))).toEqual([{ country: 'FR', taxYear: '2026', path: 'gifts.childAllowance', registry: '100 000 €', official: 'not on the page', officialSource: url, officialCheckedUpTo: null }]);
        // A page that was not read says nothing
        expect(compareWithOfficialPages(FR, new Map())).toEqual([]);
    });
});

describe('a page of GOV.UK', () => {
    const url = 'https://www.gov.uk/paying-inheritance-tax';
    const answer = (body: string): string => JSON.stringify({ base_path: '/paying-inheritance-tax', public_updated_at: '2026-04-06T00:15:13+01:00', details: { body } });

    it('is read as data, a chapter of a guide like the guide', () => {
        expect(readableAddress(url)).toBe('https://www.gov.uk/api/content/paying-inheritance-tax');
        expect(readableAddress('https://www.gov.uk/inheritance-tax/gifts')).toBe('https://www.gov.uk/api/content/inheritance-tax/gifts');
        expect(readableAddress('https://assets.publishing.service.gov.uk/media/x/SA100-2026.pdf')).toBeNull();
    });

    it('keeps its figures and the day of its last important change; the page of a form may have none', () => {
        expect(trimOfficialPage(url, answer('<p>within 6&nbsp;months, or over 10 years</p>'))).toEqual({ url, updatedAt: '2026-04-06', figures: ['10 years', '6 months'] });
        expect(trimOfficialPage(url, answer('<p>Use this form.</p>'))).toMatchObject({ figures: [] });
        // Not data: another page came in its place
        expect(() => trimOfficialPage(url, '<html>Sorry, we are down</html>')).toThrow();
    });
});

describe('the British values that the app does not check itself', () => {
    const cited = officialPagesOf(UK) as Array<{ path: string; url: string; figures: string[] }>;

    it('are looked for on the page the registry gives as their source, like the French ones', () => {
        expect(cited).toContainEqual({ path: 'estates.payWithin', url: 'https://www.gov.uk/paying-inheritance-tax', figures: ['6 months'] });
        expect(cited).toContainEqual({ path: 'afterDeath.tellOnceWithin', url: 'https://www.gov.uk/after-a-death', figures: ['28 days'] });
        expect(cited).toContainEqual(expect.objectContaining({ path: 'selfEmployment.annualInvestmentAllowance', figures: ['£1,000,000'] }));
    });

    it('are named when only a PDF gives them, so that each value is watched or known not to be', () => {
        expect(onlyByHand(UK)).toEqual(['selfAssessment.foreignInterestOnMainReturn', 'selfAssessment.foreignDividendsOnMainReturn']);
        const watched = [...UK_FIGURE_CHECKS, ...cited].map(({ path }: { path: string }) => path);
        const all = Object.entries(UK.params).flatMap(([group, params]) => Object.keys(params as object).map(key => `${group}.${key}`));
        expect([...watched, ...onlyByHand(UK)].sort()).toEqual(all.sort());
    });

    it('that a page already read says are checked by the app too, on each device', () => {
        const checked = UK_FIGURE_CHECKS.map(({ path }: { path: string }) => path);
        for (const path of ['gifts.forgottenAfter', 'estates.marketSharesRelief', 'property.residentialReportingDays', 'capitalGains.lossClaimYears', 'incomeTax.allowanceTaperThreshold', 'isa.lifetimeIsaBonus', 'childBenefitCharge.stepAmount', 'childBenefitCharge.stepRate']) {
            expect(checked).toContain(path);
        }
    });

    it('are reported once their page no longer has them', () => {
        const url = 'https://www.gov.uk/paying-inheritance-tax';
        const page = { url, updatedAt: '2027-04-06', figures: ['10 years', '9 months'] };
        expect(compareWithOfficialPages(UK, new Map([[url, page]]))).toEqual([{ country: 'UK', taxYear: '2026-27', path: 'estates.payWithin', registry: '6 months', official: 'not on the page', officialSource: url, officialCheckedUpTo: '2027-04-06' }]);
    });
});

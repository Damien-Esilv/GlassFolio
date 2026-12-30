/** The calculators of the State, asked again by the weekly robot (TGLA-440). They have no API: what changes in them must be said clearly. */
import { describe, expect, it, vi } from 'vitest';
import { askEstateValue, askSuccession, askUsufruct } from '../../../scripts/tax-registry/adapters/calculators.mjs';
import { ESTATE_QUESTIONS } from '../../../src/services/tax/registry/sources/simulators.mjs';

const DAY = '2027-01-04';
const inputs = (fields: Record<string, string>): string => Object.entries(fields).map(([name, value]) => `<input type="hidden" name="${name}" value="${value}">`).join('');

describe('the calculator of inheritance tax of service-public.gouv.fr', () => {
    const child = { heir: 'child', amount: 150_000 };
    const answer = { step: '2', liensParenteDirect: 'sa fille ou son fils', montantActifSuccessoral: '150 000,00', DroitsSuccessionDefinitifs: '8 194,00' };

    it('is given the case on the day of the check, and its answer is read', async () => {
        const post = vi.fn().mockResolvedValue(inputs(answer));
        expect(await askSuccession(post, child, DAY)).toBe(8_194);
        expect(post).toHaveBeenCalledWith('https://www.service-public.gouv.fr/simulateur/calcul/droits-succession', expect.objectContaining({ dateOuvertureSuccession: DAY, montantActifSuccessoral: '150000.00' }));
    });

    it('answers nothing for who pays nothing', async () => {
        expect(await askSuccession(async () => inputs({ ...answer, liensParenteDirect: 'sa femme ou son mari', DroitsSuccessionDefinitifs: '' }), { ...child, heir: 'spouse' }, DAY)).toBe(0);
    });

    it.each([
        ['asks again', { ...answer, step: '1', DroitsSuccessionDefinitifs: '' }],
        ['did not take who receives', { ...answer, liensParenteDirect: '' }],
        ['did not take the amount', { ...answer, montantActifSuccessoral: '', DroitsSuccessionDefinitifs: '-5 000,00' }],
        ['has another form', {}],
    ])('says that its form changed when it %s', async (_, fields) => {
        await expect(askSuccession(async () => inputs(fields as Record<string, string>), child, DAY)).rejects.toThrow('form changed');
    });
});

describe('the calculator of a usufruct', () => {
    it('gives the value of the usufruct, or says that its form changed', async () => {
        expect(await askUsufruct(async () => inputs({ PourcentUsufruit: '30', valeurUsufruit: '72 000,00' }), { age: 71, value: 240_000 })).toBe(72_000);
        await expect(askUsufruct(async () => inputs({ valeurUsufruit: '' }), { age: 71, value: 240_000 })).rejects.toThrow('form changed');
    });
});

describe('the checker of HMRC', () => {
    const START = '/guidance/check-inheritance-tax-due';
    const estate = { property: 600_000, homeToFamily: 400_000, money: 100_000, debts: 20_000, partner: 120_000 };

    /** A site shaped like HMRC's: one question to a page, a token in each form, a summary without a form at the end of a part. */
    function site(pages: string[], result = 'Your Inheritance Tax result is £560,000.') {
        const given: Record<string, string> = {};
        const at = (path: string): { url: string; html: string } => {
            const name = path.split('/').at(-1);
            const form = `<form method="POST" action="${START}/${path}"><input type="hidden" name="csrfToken" value="t-${name}"/><input class="x"
                name="${name === 'date-of-death' ? 'day' : name}" type="text"/></form>`;
            const body = path.startsWith('outcome') ? `<h1>Result</h1><strong>${result}</strong>` : path.startsWith('check') ? `<a href="${START}/input/property">Change</a><a href="${START}/${pages[pages.indexOf(path) + 1]}">Continue</a>` : form;
            return { url: `https://www.tax.service.gov.uk${START}/${path}`, html: `<nav><form action="/search"></form></nav><main id="main-content">${body}</main>` };
        };
        const browse = vi.fn(async (url: string, fields?: Record<string, string>) => {
            const path = url.split(`${START}/`)[1];
            if (!path) return at('start');
            if (!fields) return at(path);
            const { csrfToken, ...answers } = fields;
            expect(csrfToken).toBe(`t-${path.split('/').at(-1)}`);
            given[path] = Object.values(answers).join('/');
            // « Did they…? No » skips the amount
            const skip = answers[path.split('/').at(-1) ?? ''] === '1' && ESTATE_QUESTIONS.some(({ first, say }) => first === path && say === 'yes') ? 2 : 1;
            return at(pages[pages.indexOf(path) + skip]);
        });
        return { browse, given };
    }
    const PAGES = ESTATE_QUESTIONS.flatMap(({ first, page }) => (first ? [first, page] : [page]));
    const withSummary = [...PAGES.slice(0, 12), 'check-your-answers-assets', ...PAGES.slice(12), 'outcome/get-results-1'];

    it('is walked to its result: the amounts, 0 and « no » to the rest', async () => {
        const { browse, given } = site(withSummary);
        expect(await askEstateValue(browse, estate, DAY)).toBe(560_000);
        expect(given).toMatchObject({
            'input/date-of-death': '4/1/2027', 'input/property': '600000', 'question/descendants': '0', 'input/home-value': '400000', 'input/money': '100000', 'input/personal-items': '0',
            'input/debts': '20000', 'question/receive-gifts': '1', 'question/all-assets-left-to-spouse': '1', 'input/assets-left-to-spouse': '120000',
        });
        expect(given).not.toHaveProperty('input/gifts');
    });

    it('says that it left everything to the partner when nothing else is counted', async () => {
        const { browse, given } = site(withSummary, 'Your Inheritance Tax result is £0.');
        expect(await askEstateValue(browse, { property: 400_000, allToPartner: true }, DAY)).toBe(0);
        expect(given['question/all-assets-left-to-spouse']).toBe('0');
    });

    it('names a question the app does not know', async () => {
        const { browse } = site([...withSummary.slice(0, 5), 'input/crypto', ...withSummary.slice(5)]);
        await expect(askEstateValue(browse, estate, DAY)).rejects.toThrow('input/crypto');
    });

    it('names a question that moved, or that is no longer asked', async () => {
        const moved = withSummary.filter(page => page !== 'input/debts');
        await expect(askEstateValue(site([...moved.slice(0, 2), 'input/debts', ...moved.slice(2)]).browse, estate, DAY)).rejects.toThrow('question/descendants');
        await expect(askEstateValue(site(moved).browse, estate, DAY)).rejects.toThrow('input/debts');
    });

    it('says so when it ends without a result', async () => {
        await expect(askEstateValue(site(withSummary, 'Sorry, there is a problem').browse, estate, DAY)).rejects.toThrow('no result');
    });
});

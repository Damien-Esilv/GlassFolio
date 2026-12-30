/** « Inheritance » (Epic E60 — TGLA-433): the household's file and those of relatives, from what is owned to who receives what. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../../src/i18n';
import '../../../src/services/tax/taxI18n';

const auth = vi.hoisted(() => ({ profile: {} as object }));
const portfolio = vi.hoisted(() => ({ positions: vi.fn(), loans: vi.fn() }));
vi.mock('../../../src/context/AuthContext', () => ({ useAuth: () => ({ user: { preferences: { fiscalProfile: auth.profile } } }) }));
vi.mock('../../../src/services/portfolioService', () => ({ portfolioService: { getPositions: portfolio.positions } }));
vi.mock('../../../src/services/liabilities/liabilityService', () => ({ liabilityService: { list: portfolio.loans } }));
vi.mock('../../../src/services/db', async original => ({ ...(await original<object>()), delay: () => Promise.resolve(), isRealUserVaultActive: () => true }));

const saveBlob = vi.hoisted(() => vi.fn());
vi.mock('../../../src/services/files/saveBlob', () => ({ saveBlob, saveText: vi.fn() }));

import TaxEstate from '../../../src/pages/TaxEstate';
import { db } from '../../../src/services/db';
import { currencyService } from '../../../src/services/currencyService';
import { localDay } from '../../../src/services/portfolio/valuationHistory';
import { appStorage } from '../../../src/services/storage/appStorage';
import { ESTATE_STORAGE_KEY, estateService } from '../../../src/services/tax/estate/estateService';
import { emptyHouseholdYear, PARTNER_ID } from '../../../src/services/tax/household/household';
import { HOUSEHOLD_STORAGE_KEY } from '../../../src/services/tax/household/householdService';
import { SUCCESSION_CALCULATOR, successionFields } from '../../../src/services/tax/registry/sources/simulators.mjs';
import type { Account } from '../../../src/types/types.backend';

const year = String(new Date().getFullYear());
const FR = { jurisdiction: 'FR' } as const;
const account = (id: string, over: Partial<Account> = {}): Account => ({ id, instituteId: 'bank', name: id, type: 'investment', defaultCurrency: 'EUR', wrapperType: 'CTO', ...over } as Account);
const position = (accountId: string, marketValue: number): object => ({ id: `p-${accountId}`, symbol: accountId, instrument: accountId, accountId, marketValue, unrealizedPL: 0, currency: 'EUR', type: 'Stock' });
const household = (married: boolean): void => appStorage.setItem(HOUSEHOLD_STORAGE_KEY, JSON.stringify({
    version: 1,
    members: [...(married ? [{ id: PARTNER_ID, relation: 'partner', name: 'Camille', birthDate: '1982-05-06' }] : []), { id: 'jules', relation: 'child', name: 'Jules', birthDate: '2014-01-02' }],
    years: { [`FR:${year}`]: { ...emptyHouseholdYear(), status: married ? 'married' : 'single', birthDate: '1980-02-03', dependants: [{ memberId: 'jules', care: 'full' }] } },
}));

const show = async (url = '/tax/estate'): Promise<void> => {
    render(<MemoryRouter initialEntries={[url]}><TaxEstate /></MemoryRouter>);
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
};
const click = (name: string | RegExp): void => { fireEvent.click(screen.getByRole('button', { name })); };
const fill = (label: string | RegExp, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const card = (title: string): HTMLElement => screen.getByRole('heading', { level: 3, name: title }).closest('section') as HTMLElement;
const goTo = async (step: string): Promise<void> => {
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: new RegExp(step) }));
    await screen.findByRole('heading', { level: 2, name: step });
};
/** A folded list of solutions, with how many it holds */
const fold = (title: string): HTMLElement => screen.getByText(new RegExp(`^${title} \\(\\d+\\)$`)).closest('details') as HTMLElement;
const titlesIn = (place: HTMLElement): string[] => within(place).queryAllByRole('heading', { level: 4 }).map(({ textContent }) => textContent ?? '');
const choose = (name: RegExp): void => { fireEvent.click(screen.getByRole('radio', { name })); };
/** « €1,234 », whatever the spaces */
const figures = (element: HTMLElement): string => (element.textContent ?? '').replace(/[\u00a0\u202f]/g, ' ');

describe('TaxEstate', () => {
    beforeEach(async () => {
        await i18n.changeLanguage('en');
        auth.profile = { jurisdiction: 'FR', taxResidenceCountries: ['FR'] };
        appStorage.removeItem(ESTATE_STORAGE_KEY);
        saveBlob.mockReset();
        household(false);
        vi.spyOn(db, 'getAccounts').mockReturnValue([account('cto'), account('av', { wrapperType: 'ASSURANCE_VIE' })]);
        vi.spyOn(db, 'getInstitutes').mockReturnValue([{ id: 'bank', name: 'Bank' }] as never);
        vi.spyOn(db, 'getInstruments').mockReturnValue([]);
        vi.spyOn(db, 'getUnifiedTransactions').mockReturnValue([]);
        vi.spyOn(currencyService, 'getExchangeRates').mockResolvedValue({ EUR: 1 });
        portfolio.positions.mockResolvedValue([position('cto', 300_000), position('av', 40_000)]);
        portfolio.loans.mockResolvedValue([{ liability: { id: 'loan', name: 'Loan', currency: 'EUR' }, remainingShare: 50_000 }]);
    });
    afterEach(() => { cleanup(); vi.restoreAllMocks(); });

    it('asks for a country first', async () => {
        auth.profile = {};
        await show();
        expect(screen.getByRole('button', { name: 'Go to Settings' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation')).toBeNull();
    });

    it('explains the subject first, with where the file stands and what to do next', async () => {
        await show();
        expect(screen.getByRole('heading', { level: 2, name: 'The essentials' })).toBeInTheDocument();
        expect(figures(card('In short'))).toMatch(/Net wealth€290,000.*Tax today€30,894/);
        expect(figures(card('How much tax?'))).toMatch(/€100,000.*5%.*45%/);
        expect(card('Words to know')).toHaveTextContent('SCI');
        // The user turns 51 before the child turns 18
        expect(figures(card('In short'))).toMatch(/Next dateGiving while keeping the use: before the age of 51.*By February 2, 2031/);
        expect(screen.getByRole('link', { name: 'See all the dates' })).toHaveAttribute('href', '/tax/estate?step=savings&who=household:main#estate-dates');
        expect(screen.getByRole('link', { name: 'Read the full guide' })).toHaveAttribute('href', '/tax/guide?topic=frEstate');
        // They have not said yet what they are ready to do
        click('Prepare a plan');
        expect(await screen.findByRole('heading', { level: 2, name: 'Pay less' })).toBeInTheDocument();
        choose(/^Easy/);
        choose(/^Money or a property, for good/);
        fill('Savings to keep aside', '0');
        fireEvent.blur(screen.getByLabelText('Savings to keep aside'));
        await waitFor(async () => expect((await estateService.list(FR))[0].file.aims).toMatchObject({ keep: 0 }));
        await goTo('The essentials');
        expect(figures(card('In short'))).toMatch(/Tax with this plan, in 15 years \(at \d+\)€9,894/);
        expect(screen.queryByRole('button', { name: 'Prepare a plan' })).toBeNull();
    });

    it('sets the plan beside the tax of the same day, older gifts forgotten too', async () => {
        const [item] = await estateService.list(FR);
        await estateService.save({ ...item, file: { ...item.file, aims: { effort: 'alone', giving: 'for_good', keep: 0 }, gifts: [{ id: 'g', personId: 'jules', date: '2020-01-01', amount: 50_000 }] } });
        await show();
        expect(figures(card('In short'))).toMatch(/Tax today€40,894.*Tax without this plan, in 15 years€30,894.*Tax with this plan, in 15 years \(at \d+\)€20,394/);
    });

    it('leads to what is missing: what is owned, then who receives it', async () => {
        appStorage.removeItem(HOUSEHOLD_STORAGE_KEY);
        await show();
        click('Enter the family');
        expect(await screen.findByRole('heading', { level: 2, name: 'Family and wishes' })).toBeInTheDocument();
        click('Add a relative');
        fill('First name', 'Monique');
        click('Create the file');
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'For whom?' })).toHaveDisplayValue('Monique'));
        await goTo('The essentials');
        expect(figures(card('In short'))).toMatch(/Net wealth€0/);
        expect(card('In short')).not.toHaveTextContent('Next date');
        click('Enter what is owned');
        expect(await screen.findByRole('heading', { level: 2, name: 'What is owned' })).toBeInTheDocument();
    });

    it('starts from what the app knows, and lets the user correct it', async () => {
        await show('/tax/estate?step=assets');
        expect(figures(card('Property and accounts'))).toContain('Bank · cto');
        expect(figures(screen.getByText('Net wealth').parentElement as HTMLElement)).toContain('€290,000');

        click('Edit: Bank · cto');
        fill('Value', '320 000');
        click('Save');
        await waitFor(() => expect(figures(card('Property and accounts'))).toContain('€320,000'));
        expect(card('Property and accounts')).toHaveTextContent('corrected by you');

        click('Remove: Bank · cto');
        fireEvent.click(within(card('Property and accounts')).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit: Bank · cto' })).toBeNull());
        expect(figures(screen.getByText('Net wealth').parentElement as HTMLElement)).toContain('-€10,000');
        click('Put back: Bank · cto');
        // As the app knows it, without the correction
        await waitFor(() => expect(figures(card('Property and accounts'))).toContain('€300,000'));
        expect((await estateService.list(FR))[0].file.assets).toHaveLength(1);
    });

    it('refuses an amount that is not one, and keeps the form open', async () => {
        await show('/tax/estate?step=assets');
        click('Add something owned');
        fill('Name', 'Boat');
        fill('Value', 'a lot');
        click('Save');
        expect(await screen.findByRole('alert')).toHaveTextContent('An amount is not valid.');
        fill('Value', '12000');
        click('Save');
        await waitFor(() => expect(figures(card('Property and accounts'))).toContain('Boat'));
        expect(screen.queryByRole('alert')).toBeNull();
        // What the user added has nothing to be corrected against
        expect(card('Property and accounts')).not.toHaveTextContent('corrected by you');
    });

    it('asks what the law wants to know about each kind of thing', async () => {
        await show('/tax/estate?step=assets');
        const saved = async (): Promise<unknown> => (await estateService.list(FR))[0].file.assets.at(-1);
        click('Add something owned');
        fill('Type', 'investments');
        fill('Value', '90000');
        fill(/^Gain since it was bought/, 'a lot');
        click('Save');
        expect(await screen.findByRole('alert')).toHaveTextContent('An amount is not valid.');
        fill(/^Gain since it was bought/, '40000');
        click('Save');
        await waitFor(() => expect(figures(card('Property and accounts'))).toContain('gain: €40,000'));
        expect(await saved()).toMatchObject({ kind: 'investments', gain: 40_000 });

        // A business has no gain to enter, but a commitment
        click('Edit: Securities account and other investments');
        fill('Type', 'business');
        expect(screen.queryByLabelText(/^Gain since/)).toBeNull();
        expect(card('Property and accounts')).toHaveTextContent('each of them for 6 years');
        fireEvent.click(screen.getByRole('checkbox', { name: /^A Dutreil pact is signed/ }));
        click('Save');
        await waitFor(() => expect(card('Property and accounts')).toHaveTextContent('commitment signed'));
        expect(await saved()).toMatchObject({ kind: 'business', committed: true });
        expect(await saved()).not.toHaveProperty('gain');
        // Nothing is asked about a bank account
        click('Edit: Business');
        fill('Type', 'savings');
        expect(within(card('Property and accounts')).queryByRole('checkbox')).toBeNull();
    });

    it('lets a contract be shared between the spouse and the children, for a couple only', async () => {
        await show('/tax/estate?step=assets');
        click('Edit: Bank · av');
        expect(screen.queryByRole('checkbox', { name: /^The partner has the use of it/ })).toBeNull();
        cleanup();
        household(true);
        await show('/tax/estate?step=assets');
        click('Edit: Bank · av');
        fireEvent.click(screen.getByRole('checkbox', { name: /^The partner has the use of it/ }));
        click('Save');
        await waitFor(() => expect(card('Life insurance and pensions')).toHaveTextContent('shared clause'));
        expect((await estateService.list(FR))[0].file.contracts[0]).toMatchObject({ split: true });
        // A PER held as a securities account is in the estate: it names nobody
        click('Edit: Bank · av');
        fill('Type', 'pension_account');
        expect(screen.queryByRole('checkbox', { name: /^The partner has the use of it/ })).toBeNull();
    });

    it('says what belongs to each of the couple', async () => {
        household(true);
        await show('/tax/estate?step=assets');
        // Married without a contract: half of 300 000 € less half of the loan, and the contract is in one name
        const summary = screen.getByRole('list', { name: 'Net wealth' });
        expect(figures(summary)).toMatch(/You€165,000.*Camille€125,000/);
        click('Edit: Bank · cto');
        fill('Whose', 'partner');
        click('Save');
        await waitFor(() => expect(figures(summary)).toMatch(/You€15,000.*Camille€275,000/));
        expect(screen.getByRole('combobox', { name: 'For whom?' })).toHaveTextContent('YouCamille');
    });

    it('opens a file for a relative, apart from the wealth of the user', async () => {
        await show('/tax/estate?step=assets');
        click('Add a relative');
        click('Create the file');
        expect(await screen.findByRole('alert')).toHaveTextContent('Enter a first name.');
        fill('First name', 'Monique');
        fill('This person is', 'parent');
        click('Create the file');
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'For whom?' })).toHaveDisplayValue('Monique'));
        expect(card('Property and accounts')).toHaveTextContent('Nothing yet.');

        click('Add something owned');
        fill('Name', 'House');
        fill('Type', 'home');
        fill('Value', '251500');
        click('Save');
        await waitFor(() => expect(figures(card('Property and accounts'))).toContain('€251,500'));
        await goTo('Who receives what');
        // 251 500 € of a house, 5 % of furniture and 1 500 € of funeral: 262 575 € − 100 000 €
        expect(figures(document.body)).toContain('You would receive €250,000 and the tax would be €30,709. You would keep €219,291.');

        fireEvent.change(screen.getByRole('combobox', { name: 'For whom?' }), { target: { value: 'household:main' } });
        await goTo('What is owned');
        expect(figures(card('Property and accounts'))).not.toContain('House');
        const [mine, hers] = await estateService.list(FR);
        expect([mine.file.assets.length, hers.file.assets.length]).toEqual([1, 1]);

        fireEvent.change(screen.getByRole('combobox', { name: 'For whom?' }), { target: { value: `${hers.id}:main` } });
        click("Delete Monique's file");
        fireEvent.click(within(card('This file')).getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'For whom?' })).not.toHaveTextContent('Monique'));
        expect(await estateService.list(FR)).toHaveLength(1);
    });

    it('goes back to what the app knows', async () => {
        await show('/tax/estate?step=assets');
        expect(screen.queryByRole('heading', { name: 'This file' })).toBeNull();
        click('Edit: Bank · cto');
        fill('Value', '1');
        click('Save');
        await screen.findByRole('heading', { name: 'This file' });
        click('Erase my corrections');
        fireEvent.click(within(card('This file')).getByRole('button', { name: 'Delete' }));
        await waitFor(() => expect(figures(card('Property and accounts'))).toContain('€300,000'));
    });

    it('takes the family, the wishes and the gifts, then shares the estate', async () => {
        await show('/tax/estate?step=family');
        expect(figures(card('Family'))).toContain('Jules');
        fill('Family situation', 'married');
        fireEvent.change(await screen.findByLabelText("Partner's first name"), { target: { value: 'Alex' } });
        fireEvent.blur(screen.getByLabelText("Partner's first name"));
        await waitFor(() => expect(screen.getByRole('combobox', { name: 'For whom?' })).toHaveTextContent('Alex'));
        fireEvent.change(screen.getByLabelText('Date of birth: Alex'), { target: { value: '1984-01-01' } });
        fireEvent.blur(screen.getByLabelText('Date of birth: Alex'));

        click('Add a person');
        fill('First name', 'Lina');
        fill('Child of', 'both');
        click('Save');
        await waitFor(() => expect(figures(card('Family'))).toContain('Lina'));

        click('Add a gift');
        // Some gifts never count: they are not to be entered here
        expect(screen.getByLabelText(/^Family gift of money/)).toHaveAccessibleDescription(/new home/);
        fill('To whom', (await estateService.list(FR))[0].file.people.find(({ name }) => name === 'Lina')?.id ?? '');
        fill('Date of the gift', `${Number(year) - 2}-03-04`);
        fill('Amount', '10000');
        click('Save');
        await waitFor(() => expect(figures(card('Gifts already made'))).toContain('€10,000'));

        fill('Share left to the partner', 'usufruct');
        await waitFor(async () => expect((await estateService.list(FR))[0].file.wishes.main?.partner).toBe('usufruct'));
        await goTo('Who receives what');
        const first = screen.getByRole('heading', { level: 3, name: 'First death: You' }).closest('section') as HTMLElement;
        expect(within(first).getAllByRole('heading', { level: 4 }).map(({ textContent }) => textContent)).toEqual(['Alex', 'Jules', 'Lina']);
        expect(screen.getByRole('heading', { level: 3, name: 'Second death: Alex' })).toBeInTheDocument();

        fireEvent.change(screen.getByRole('combobox', { name: 'For whom?' }), { target: { value: 'household:partner' } });
        expect(await screen.findByRole('heading', { level: 3, name: 'First death: Alex' })).toBeInTheDocument();
    });

    describe('the calculator of the State', () => {
        const official = (): HTMLElement => card('Check with the official website');
        afterEach(() => { delete window.glassfolioDesktop; });

        it('opens already filled in, without any name, and says what it should find', async () => {
            await show('/tax/estate?step=shares');
            expect(figures(official())).toMatch(/Jules.*€263,500.*€30,894/);
            expect(official()).not.toHaveTextContent('in all');
            // What leaves the app, and where it goes, before the click
            expect(official()).toHaveTextContent(/service-public\.gouv\.fr.*No name is sent/);
            const form = within(official()).getByRole('button', { name: 'Open it filled in: Jules' }).closest('form') as HTMLFormElement;
            expect(form).toHaveAttribute('action', SUCCESSION_CALCULATOR);
            expect(form).toHaveAttribute('method', 'post');
            expect(form).toHaveAttribute('target', '_blank');
            expect(form).toHaveAttribute('rel', 'noopener noreferrer');
            const sent = Object.fromEntries(new FormData(form));
            expect(sent).toEqual(successionFields({ heir: 'child', amount: 263_500, day: localDay() }));
            expect(JSON.stringify(sent)).not.toContain('Jules');
        });

        it('is only linked in the desktop app, which opens it empty in the browser', async () => {
            window.glassfolioDesktop = {} as never;
            await show('/tax/estate?step=shares');
            expect(official().querySelector('form')).toBeNull();
            expect(official()).not.toHaveTextContent('No name is sent');
            expect(figures(official())).toMatch(/Jules.*€263,500.*€30,894/);
            expect(within(official()).getByRole('link', { name: 'Open the official website' })).toHaveAttribute('href', SUCCESSION_CALCULATOR);
        });

        it('says why the app finds more, when past gifts count as well', async () => {
            const [item] = await estateService.list(FR);
            await estateService.save({ ...item, file: { ...item.file, gifts: [{ id: 'g', personId: 'jules', date: `${Number(year) - 2}-05-01`, amount: 100_000 }] } });
            await show('/tax/estate?step=shares');
            expect(figures(official())).toMatch(/Jules.*€263,500.*€30,894.*With past gifts and life insurance, the app finds €50,894 in all\./);
        });

        it('has nothing to check when nobody pays', async () => {
            portfolio.positions.mockResolvedValue([position('cto', 60_000)]);
            await show('/tax/estate?step=shares');
            expect(official()).toHaveTextContent('there is nothing to check here');
            expect(within(official()).getByRole('link', { name: 'Open the official website' })).toBeInTheDocument();
        });

        const inTheUnitedKingdom = (): void => {
            auth.profile = { jurisdiction: 'UK', subdivisionId: 'england', taxResidenceCountries: ['UK'] };
            vi.mocked(currencyService.getExchangeRates).mockResolvedValue({ EUR: 1, GBP: 1 });
        };

        it('says yes or no first, where it asks a question before an amount', async () => {
            inTheUnitedKingdom();
            const [item] = await estateService.list({ jurisdiction: 'UK' });
            const file = { ...item.file, union: 'married' as const, partner: { name: 'Alex' } };
            const legacies = (amount: number) => ({ main: { partner: 'nothing' as const, legacies: [{ id: 'l', personId: 'partner', amount }] } });
            await estateService.save({ ...item, file: { ...file, wishes: legacies(100_000) } });
            await show('/tax/estate?step=shares');
            expect(within(official()).getAllByRole('listitem').map(line => figures(line))).toContainEqual(expect.stringMatching(/^Left to the spouse or civil partnerNo, then £100,000/));
            cleanup();
            await estateService.save({ ...item, file: { ...file, wishes: { main: { partner: 'everything' as const } } } });
            await show('/tax/estate?step=shares');
            expect(within(official()).getAllByRole('listitem').map(line => figures(line))).toContain('Everything is left to the spouse or civil partnerYes');
        });

        it('has its questions answered in the United Kingdom, to copy one after the other', async () => {
            const writeText = vi.fn().mockResolvedValue(undefined);
            Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
            inTheUnitedKingdom();
            await show('/tax/estate?step=shares');
            expect(within(official()).getAllByRole('listitem').map(line => figures(line))).toEqual([expect.stringMatching(/^Date of the death/), expect.stringMatching(/^Stocks and shares.*£340,000/), expect.stringMatching(/^Other debts.*£50,000/)]);
            click('Copy: Stocks and shares, business included');
            expect(writeText).toHaveBeenCalledWith('340000');
            expect(figures(official())).toMatch(/Value it should find£290,000/);
            expect(official().querySelector('form')).toBeNull();
            expect(within(official()).getByRole('link', { name: 'Open the official website' })).toHaveAttribute('href', 'https://www.tax.service.gov.uk/guidance/check-inheritance-tax-due');
        });
    });

    it('leaves something to someone by a will', async () => {
        await show('/tax/estate?step=family');
        click('Add a person');
        fill('First name', 'Noa');
        fill('Family tie', 'friend');
        click('Save');
        await waitFor(() => expect(figures(card('Family'))).toContain('Noa'));
        click('Add a legacy');
        click('Save');
        expect(await screen.findByRole('alert')).toHaveTextContent('Choose a person.');
        fill('To whom', (await estateService.list(FR))[0].file.people.find(({ name }) => name === 'Noa')?.id ?? '');
        fill('What', 'share');
        fill('Share (%)', '10');
        click('Save');
        await waitFor(() => expect(card('Legacies')).toHaveTextContent('10% of the estate'));
        expect((await estateService.list(FR))[0].file.wishes.main?.legacies).toMatchObject([{ share: 0.1 }]);
        // Without the person, the legacy goes too
        click('Remove: Noa');
        fireEvent.click(within(card('Family')).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(card('Legacies')).toHaveTextContent('Nothing yet.'));
    });

    it('names the people a contract pays, and wants all of it given', async () => {
        await show('/tax/estate?step=assets');
        click('Edit: Bank · av');
        fill('Who receives it?', 'chosen');
        fill('Jules', '80');
        click('Save');
        expect(await screen.findByRole('alert')).toHaveTextContent('The shares must add up to 100.');
        fill('Jules', '100');
        click('Save');
        await waitFor(() => expect(card('Life insurance and pensions')).toHaveTextContent('For: Jules'));
        expect((await estateService.list(FR))[0].file.contracts[0].beneficiaries).toEqual([{ personId: 'jules', share: 1 }]);
    });

    it('compares ways to pay less, the most useful first, and saves nothing', async () => {
        await show('/tax/estate?step=savings');
        expect(figures(screen.getByText('Tax today').parentElement as HTMLElement)).toContain('€30,894');
        expect(fold('For this file')).toHaveAttribute('open');
        // Paying later saves nothing: it comes last
        expect(titlesIn(fold('For this file'))).toEqual(['Give a securities account and keep its income: Bank · cto', 'Give now, without tax', 'Make an inventory of the furniture', 'Pay the duties in several times']);
        const gift = within(fold('For this file')).getByRole('heading', { level: 4, name: 'Give now, without tax' }).closest('article') as HTMLElement;
        // 100 000 € and the 5 % of furniture added to them, at 20 %
        expect(figures(gift)).toMatch(/Easy.*Saves €21,000.*Counts after 15 years/);
        expect(figures(gift)).toMatch(/For: Jules€100,000.*Tax with this choice, in 15 years€9,894/);
        fireEvent.click(within(gift).getByRole('button', { name: 'How to do it' }));
        expect(within(gift).getAllByRole('listitem').length).toBeGreaterThan(1);
        expect(within(gift).getByRole('link', { name: 'Official source' })).toHaveAttribute('href', expect.stringMatching(/^https:/));
        expect(appStorage.getItem(ESTATE_STORAGE_KEY)).toBeNull();
    });

    it('lists everything else the law allows, by the effort it takes', async () => {
        await show('/tax/estate?step=savings');
        expect(fold('The other solutions')).not.toHaveAttribute('open');
        const all = titlesIn(fold('The other solutions'));
        expect(all).not.toContain('Give now, without tax');
        const level = (name: string): HTMLElement => within(screen.getByRole('group', { name: 'Level' })).getByRole('button', { name });
        expect(level('All')).toHaveAttribute('aria-pressed', 'true');
        fireEvent.click(level('Hard'));
        expect(level('Hard')).toHaveAttribute('aria-pressed', 'true');
        const hard = titlesIn(fold('The other solutions'));
        expect(hard.length).toBeGreaterThan(1);
        expect(hard.length).toBeLessThan(all.length);
        expect(within(fold('The other solutions')).getAllByText('Hard')).toHaveLength(hard.length);
        // Nothing hard fits these figures
        expect(screen.queryByText(/^For this file/)).toBeNull();
    });

    it('says when a gift is possible again, with what it is worth, and what is missing to know more', async () => {
        const [item] = await estateService.list(FR);
        // Forgotten after fifteen years: on the last day of next year
        const gifts = [{ id: 'g', personId: 'jules', date: `${Number(year) - 14}-12-31`, amount: 100_000 }];
        await estateService.save({ ...item, file: { ...item.file, gifts } });
        await show('/tax/estate?step=savings');
        const [first] = within(card('The next dates')).getAllByRole('listitem');
        expect(figures(first)).toMatch(/^Tax-free gift for Jules: possible again.*€100,000 can be given again without tax/);
        expect(figures(first)).toMatch(/Possible saving: €21,000, which counts after 15 years.*Tax if a death happens: €50,894 before that date, €30,894 after it.*From December 31, \d{4}/);
        expect(within(first).getByRole('link', { name: 'Official page' })).toHaveAttribute('href', expect.stringMatching(/^https:/));
        // Someone else's reminders are on the tax page, where they can be ticked
        expect(within(first).queryByRole('button')).toBeNull();
        expect(card('The next dates')).not.toHaveTextContent('A date of birth is missing');
        await goTo('Family and wishes');
        fireEvent.change(screen.getByLabelText('Date of birth: You'), { target: { value: '' } });
        fireEvent.blur(screen.getByLabelText('Date of birth: You'));
        await waitFor(async () => expect((await estateService.list(FR))[0].file.main.birthDate).toBeUndefined());
        await goTo('Pay less');
        expect(card('The next dates')).toHaveTextContent('A date of birth is missing');
    });

    it('says what each kind of asset adds to the tax, the trap to avoid and what can be done with it', async () => {
        await show('/tax/estate?step=savings');
        const kind = (name: string): HTMLElement => within(card('Asset by asset')).getByText(name).closest('details') as HTMLElement;
        const shares = kind('Securities account and other investments');
        expect(shares).not.toHaveAttribute('open');
        expect(figures(shares)).toMatch(/€300,000.*Adds €30,894 of tax/);
        expect(shares).toHaveTextContent(/At the death.*wipes out the tax on gains.*The trap to avoid.*Selling just before giving/);
        expect(figures(shares)).toMatch(/What can be done.*Give now, without taxSaves €21,000 · Counts after 15 years/);
        expect(within(shares).getByRole('link', { name: 'Official source' })).toHaveAttribute('href', expect.stringMatching(/^https:/));
        // €40,000 of life insurance go to the child without tax
        expect(figures(kind('Life insurance'))).toMatch(/€40,000.*Adds no tax/);
        // What the file does not hold is explained too, without figures
        const others = fold('The other kinds of assets');
        expect(others).not.toHaveAttribute('open');
        expect(within(others).getByText('Business').closest('details')).toHaveTextContent(/At the death.*Dutreil/);
        expect(others.textContent).not.toMatch(/Adds/);
    });

    it('asks what they are ready to do, then says what to do and what is left out', async () => {
        await show('/tax/estate?step=savings');
        const plan = (): HTMLElement => screen.getByRole('region', { name: 'The plan' });
        expect(plan()).toHaveTextContent('Answer the questions to get a detailed plan.');
        // There is nobody else to protect
        expect(screen.queryByRole('group', { name: 'What matters most' })).toBeNull();
        choose(/^Easy/);
        choose(/^Nothing/);
        await waitFor(() => expect(plan()).toHaveTextContent('With these choices, no step lowers the tax.'));
        expect(figures(fold('What the plan leaves out'))).toMatch(/Give now, without taxMeans giving more · Saves €21,000.*Make an inventory of the furnitureTakes more effort · Saves up to €3,000/);
        // Everything the file allows is in the plan, or left out of it: the list is folded
        expect(fold('For this file')).not.toHaveAttribute('open');

        choose(/^Money or a property, for good/);
        await waitFor(() => expect(plan()).toHaveTextContent('One last answer'));
        const keep = (value: string): void => {
            fill('Savings to keep aside', value);
            fireEvent.blur(screen.getByLabelText('Savings to keep aside'));
        };
        keep('plenty');
        expect(await screen.findByRole('alert')).toHaveTextContent('An amount is not valid.');
        keep('0');
        await waitFor(() => expect(figures(plan())).toMatch(/Saves €21,000.*Tax with this plan, in 15 years \(at \d+\)€9,894.*Tax if the death came in a year€29,894/));
        const step = within(plan()).getByRole('heading', { level: 4, name: '1. Give now, without tax' }).closest('article') as HTMLElement;
        expect(within(step).getByRole('button', { name: 'How to do it' })).toHaveAttribute('aria-expanded', 'true');
        expect((await estateService.list(FR))[0].file.aims).toEqual({ effort: 'alone', giving: 'for_good', keep: 0 });

        // Everything is needed: nothing is given
        keep('250 000');
        await waitFor(() => expect(figures(fold('What the plan leaves out'))).toMatch(/Give now, without taxUses the savings to keep/));
    });

    it('asks a couple whether the partner comes first', async () => {
        household(true);
        portfolio.positions.mockResolvedValue([position('cto', 900_000)]);
        await show('/tax/estate?step=savings');
        expect(screen.getByRole('radio', { name: /^Pay the least tax/ })).toBeChecked();
        choose(/^Leave the most to the partner/);
        await waitFor(() => expect(screen.getByRole('radio', { name: /^Leave the most to the partner/ })).toBeChecked());
        expect((await estateService.list(FR))[0].file.aims).toEqual({ first: 'partner' });
    });

    it('opens the person a link names, and keeps them from one step to the next', async () => {
        household(true);
        portfolio.positions.mockResolvedValue([position('cto', 900_000)]);
        await show('/tax/estate?step=savings&who=household:partner');
        const who = (): HTMLElement => screen.getByRole('combobox', { name: 'For whom?' });
        expect(who()).toHaveDisplayValue('Camille');
        // Both of a couple give: the sums are what they give together
        const gift = screen.getByRole('heading', { level: 4, name: 'Give now, without tax' }).closest('article') as HTMLElement;
        expect(figures(gift)).toMatch(/Given byCamille, You.*For: Jules€200,000/);
        await goTo('Who receives what');
        expect(who()).toHaveDisplayValue('Camille');
        expect(screen.getByRole('heading', { level: 3, name: 'First death: Camille' })).toBeInTheDocument();
    });

    it('has nothing to propose without any tax, nor once the death has happened', async () => {
        portfolio.positions.mockResolvedValue([position('cto', 60_000)]);
        await show('/tax/estate?step=savings');
        expect(screen.getByText('There is no tax to pay with these figures.')).toBeInTheDocument();
        expect(screen.queryAllByRole('radio')).toEqual([]);
        await goTo('Who receives what');
        fireEvent.change(screen.getByLabelText('Date of the death'), { target: { value: '2024-01-01' } });
        fireEvent.blur(screen.getByLabelText('Date of the death'));
        await waitFor(async () => expect((await estateService.list(FR))[0].file.day).toBe('2024-01-01'));
        await goTo('Pay less');
        expect(screen.getByText(/The death has already happened/)).toBeInTheDocument();
        // What the heirs can still choose
        expect(titlesIn(document.body)).toEqual(['Make an inventory of the furniture', 'Refuse an inheritance and leave it to your children', 'Pay the duties in several times']);
        expect(screen.queryAllByRole('radio')).toEqual([]);
    });

    it('works out what the heirs can still choose', async () => {
        await show('/tax/estate?step=shares');
        fireEvent.change(screen.getByLabelText('Date of the death'), { target: { value: `${year}-01-02` } });
        fireEvent.blur(screen.getByLabelText('Date of the death'));
        await waitFor(async () => expect((await estateService.list(FR))[0].file.day).toBe(`${year}-01-02`));
        await goTo('Pay less');
        expect(titlesIn(document.body)).toEqual(['Make an inventory of the furniture', 'Pay the duties in several times', 'Refuse an inheritance and leave it to your children']);
        const choice = (title: string): string => figures(screen.getByRole('heading', { level: 4, name: title }).closest('article') as HTMLElement);
        expect(choice('Make an inventory of the furniture')).toMatch(/Saves up to €\d/);
        expect(choice('Pay the duties in several times')).toMatch(/3 payments of about €10,298/);
    });

    it('lists what to do after a death, with the dates once the day is known', async () => {
        await show('/tax/estate?step=after');
        const task = (title: string): HTMLElement => screen.getByRole('heading', { level: 3, name: title }).closest('li') as HTMLElement;
        expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Report the death to the town hall');
        expect(task('Declare the estate and pay the tax')).toHaveTextContent('Within 6 months');
        expect(task('Declare the estate and pay the tax')).not.toHaveTextContent('By ');
        expect(within(task('Declare the estate and pay the tax')).getByRole('link')).toHaveAttribute('href', expect.stringMatching(/^https:/));

        fireEvent.change(screen.getByLabelText('Date of the death'), { target: { value: '2024-01-31' } });
        fireEvent.blur(screen.getByLabelText('Date of the death'));
        await waitFor(() => expect(task('Declare the estate and pay the tax')).toHaveTextContent(/Jul(y)? 31, 2024/));
        expect(task('Declare the estate and pay the tax')).toHaveTextContent('date has passed');
        expect((await estateService.list(FR))[0].file.day).toBe('2024-01-31');
    });

    it('saves the file of the person shown as a document, to keep or to take to the notaire', async () => {
        household(true);
        await show('/tax/estate?who=household:partner');
        click('Download PDF');
        await waitFor(() => expect(saveBlob).toHaveBeenCalled());
        const [blob, name] = saveBlob.mock.calls[0] as [Blob, string];
        expect(name).toBe('glassfolio-estate-fr-camille.pdf');
        expect(await blob.slice(0, 5).text()).toBe('%PDF-');
    });

    it('works out another day, and keeps it', async () => {
        await show('/tax/estate?step=shares');
        const day = screen.getByLabelText('Date of the death');
        fireEvent.change(day, { target: { value: '2040-01-01' } });
        fireEvent.blur(day);
        await waitFor(async () => expect((await estateService.list(FR))[0].file.day).toBe('2040-01-01'));
        click('Back to today');
        await waitFor(async () => expect((await estateService.list(FR))[0].file).not.toHaveProperty('day'));
    });

    it('asks in the United Kingdom only what counts there', async () => {
        auth.profile = { jurisdiction: 'UK', subdivisionId: 'wales', taxResidenceCountries: ['UK'] };
        await show('/tax/estate?step=family');
        expect(screen.queryByLabelText('Marriage contract')).toBeNull();
        fill('Family situation', 'widowed');
        const unused = await screen.findByLabelText('Unused general threshold (%)');
        fireEvent.change(unused, { target: { value: '100' } });
        fireEvent.blur(unused);
        await waitFor(async () => expect((await estateService.list({ jurisdiction: 'UK', subdivisionId: 'wales' }))[0].file.unusedBands).toEqual({ threshold: 1, home: 0 }));
        click('Add a person');
        expect(screen.queryByLabelText(/disability/i)).toBeNull();
    });
});

import { describe, expect, it } from 'vitest';
import { APP_ADDRESSES, APP_PAGES, CASHFLOW_SECTIONS } from '../../../src/appPages';
import { CASHFLOW_PAGES } from '../../../src/config/cashflowPages';

describe('pages of the app by address (TGLA-443)', () => {
    it('has a page for each tab of the cash flow, and no other', () => {
        expect(Object.keys(CASHFLOW_SECTIONS)).toEqual(CASHFLOW_PAGES.map(({ path }) => path));
    });

    it('names each address once', () => {
        expect(new Set(APP_ADDRESSES).size).toBe(APP_ADDRESSES.length);
        expect(APP_ADDRESSES.filter(address => address in APP_PAGES)).toEqual(Object.keys(APP_PAGES));
    });
});

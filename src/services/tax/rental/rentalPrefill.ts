/**
 * First figures of a rental sheet (Epic E57 — TGLA-398), from what the app already knows of a property of the portfolio:
 * the rents of the tenant named on it, the interest of the loans linked to it, and what it cost. Everything stays to be
 * checked by the user, and what is not known is left empty. Neutral: the country says what counts.
 */
import type { Instrument } from '../../../types';
import { cashflowService } from '../../cashflow/cashflowService';
import { containsWords, normalizeText } from '../../cashflow/text';
import { db } from '../../db';
import { liabilityService } from '../../liabilities/liabilityService';
import { realEstateDetailsOf } from '../../portfolio/realEstate';
import { getJurisdiction, type JurisdictionId } from '../jurisdictions';
import { loanCostsOf, type RentalAmounts, type RentalField, type RentalKind, type RentalOrigin, type RentalYear } from './rentalYear';
import { rentalYearService } from './rentalYearService';

export interface RentalStart {
    name: string;
    kind: RentalKind;
    /** Property of the portfolio, when it is there */
    instrumentId?: string;
    amounts: RentalAmounts;
    origins: Partial<Record<RentalField, RentalOrigin>>;
    operationIds: string[];
}

const DAY_MS = 86_400_000;
const round2 = (value: number): number => Math.round(value * 100) / 100;
const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

const quantityHeld = (instrumentId: string): number =>
    db.getPositions().filter(position => position.instrumentId === instrumentId).reduce((sum, { quantity }) => sum + Number(quantity), 0);

/** What the user paid for the property, notary fees included, for the share bought. */
function priceOf(instrumentId: string, notaryFees: number): number {
    const purchases = db.getUnifiedTransactions().filter(tx => tx.instrumentId === instrumentId && tx.type === 'BUY');
    return round2(purchases.reduce((sum, tx) => sum + Number(tx.quantity) * (Number(tx.priceUnit) + notaryFees), 0));
}

/** Null when the property has no rents to declare in that country. */
export async function prefillRental(jurisdiction: JurisdictionId, taxYear: string, instrumentId: string): Promise<RentalStart | null> {
    const module = getJurisdiction(jurisdiction);
    const window = module.taxYear.window(taxYear);
    const instrument = db.getInstruments().find(({ id }) => id === instrumentId);
    const details = realEstateDetailsOf(instrument);
    const kind = module.rentalKindOf(details);
    if (!window || !instrument || !details || !kind) return null;

    const fields = module.rentalFields(kind);
    const start: RentalStart = { name: instrument.name, kind, instrumentId, amounts: {}, origins: {}, operationIds: [] };
    const fill = (field: RentalField, amount: number, origin: RentalOrigin): void => {
        if (amount <= 0 || !fields.includes(field)) return;
        start.amounts[field] = round2(amount);
        start.origins[field] = origin;
    };

    // The payments of a company mix income and capital: only its yearly statement says what to declare
    const payerOf = (item: Instrument): string => normalizeText(realEstateDetailsOf(item)?.tenancy?.bankLabel ?? '');
    const tenant = kind === 'scpi' ? '' : payerOf(instrument);
    // An agent named on two homes pays for both: only the user can tell the rents apart
    if (tenant && !db.getInstruments().some(item => item.id !== instrumentId && payerOf(item) === tenant)) {
        const used = new Set(rentalYearService.ofYear(jurisdiction, taxYear).flatMap(({ operationIds }) => operationIds ?? []));
        const operations = await cashflowService.listOperations({ start: window.start, end: dayAfter(window.end), currency: module.currency });
        const rents = operations.filter(({ id, date, amount, rawLabel, excluded }) =>
            !excluded && amount > 0 && !used.has(id) && date.slice(0, 10) <= window.end && containsWords(normalizeText(rawLabel), tenant));
        const { monthlyRent = 0, monthlyCharges = 0 } = details.tenancy ?? {};
        const rentShare = module.rentalChargesApart(kind) && monthlyRent > 0 ? monthlyRent / (monthlyRent + monthlyCharges) : 1;
        fill('rents', rents.reduce((sum, { amount }) => sum + amount, 0) * rentShare, 'cashflow');
        if (start.amounts.rents) start.operationIds = rents.map(({ id }) => id).reverse();
    }

    const loans = (await liabilityService.list()).map(({ liability }) => liability).filter(loan => loan.linkedInstrumentId === instrumentId && loan.currency === module.currency);
    const costs = loans.map(loan => loanCostsOf(loan, window));
    fill('loanInterest', costs.reduce((sum, { interest }) => sum + interest, 0), 'loan');
    fill('loanInsurance', costs.reduce((sum, { insurance }) => sum + insurance, 0), 'loan');
    if (instrument.denominationCurrency === module.currency) fill('propertyPrice', priceOf(instrumentId, details.notaryFees ?? 0), 'portfolio');
    return start;
}

/** A sheet of the year, or a let property that has none yet. */
export type RentalSource = RentalStart & { key: string; recorded: boolean };

const sheetOf = ({ id, name, kind, instrumentId, amounts, origins, operationIds }: RentalYear): RentalSource =>
    ({ key: id, recorded: true, name, kind, ...(instrumentId ? { instrumentId } : {}), amounts, origins: origins ?? {}, operationIds: operationIds ?? [] });

/** Everything let that year: the sheets already filled in, then the properties held without one. */
export async function rentalStarts(jurisdiction: JurisdictionId, taxYear: string): Promise<RentalSource[]> {
    const sheets = await rentalYearService.list(jurisdiction, taxYear);
    const recorded = new Set(sheets.map(({ instrumentId }) => instrumentId));
    const candidates = db.getInstruments().filter(({ id }) => !recorded.has(id) && quantityHeld(id) > 0);
    const starts = await Promise.all(candidates.map(({ id }) => prefillRental(jurisdiction, taxYear, id)));
    return [...sheets.map(sheetOf), ...starts.flatMap(start => (start?.instrumentId ? [{ ...start, key: `property:${start.instrumentId}`, recorded: false }] : []))];
}

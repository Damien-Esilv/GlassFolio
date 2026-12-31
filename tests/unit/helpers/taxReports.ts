/** The report of a journal written in a test, prepared the way the report service does (TGLA-449). */
import type { CryptoPriceLookup } from '../../../src/services/tax/engine/cryptoRows';
import type { TaxReport } from '../../../src/services/tax/engine/report';
import { taxInput, type RateLookup, type TaxComputationInput, type TaxJournal } from '../../../src/services/tax/engine/transactions';
import { computeFrReport } from '../../../src/services/tax/jurisdictions/fr/compute';
import { computeUkReport } from '../../../src/services/tax/jurisdictions/uk/compute';

interface WrittenJournal extends TaxJournal {
    rateLookup?: RateLookup;
    cryptoPriceAt?: CryptoPriceLookup;
}

const prepared = ({ rateLookup, cryptoPriceAt, ...journal }: WrittenJournal, currency: string): TaxComputationInput =>
    ({ ...taxInput(journal, currency, rateLookup), ...(cryptoPriceAt ? { cryptoPriceAt } : {}) });

export const frReport = (journal: WrittenJournal, options: Parameters<typeof computeFrReport>[1]): TaxReport => computeFrReport(prepared(journal, 'EUR'), options);
export const ukReport = (journal: WrittenJournal, options: Parameters<typeof computeUkReport>[1]): TaxReport => computeUkReport(prepared(journal, 'GBP'), options);

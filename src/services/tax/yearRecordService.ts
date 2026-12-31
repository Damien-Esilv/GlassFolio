/**
 * Something that earns money, year by year (Epic E58 — TGLA-381, shared since E63 — TGLA-413): one record per let
 * property or business and tax year, of a kind its country knows, with the figures its return needs. The two services
 * only differ by what they ask for.
 */
import { delay } from '../db';
import type { TaxJurisdictionModule } from './jurisdictions/types';
import { getJurisdiction, type JurisdictionId } from './jurisdictions';
import type { TaxYearWindow } from './core/taxYear';
import { cleanAmounts } from './yearAmounts';
import { yearStore } from './yearStore';

/** What a country says about the records it keeps */
type CountryRecords = Pick<TaxJurisdictionModule, 'rentalKinds' | 'business'>;

export interface KindedYearRecord {
    id: string;
    jurisdiction: JurisdictionId;
    taxYear: string;
    name: string;
    kind: string;
    amounts: object;
    updatedAt: string;
}

export type YearRecordInput<T extends KindedYearRecord> = Omit<T, 'id' | 'updatedAt'> & { id?: string };
export type YearRecordError = 'invalid_name' | 'invalid_kind' | 'invalid_year' | 'invalid_amount';
export type YearRecordResult<T, E extends string = never> = { success: true; record: T } | { success: false; error: YearRecordError | E };

const MAX_NAME = 80;

export function yearRecordService<T extends KindedYearRecord, E extends string = never>({ key, kinds, kindsOf, fieldsOf, check, demo }: {
    key: string;
    /** Every kind of every country: what a stored record may be */
    kinds: readonly T['kind'][];
    kindsOf(module: CountryRecords): readonly T['kind'][];
    fieldsOf(module: CountryRecords, kind: T['kind']): readonly string[];
    /** What else is wrong with it */
    check?(input: YearRecordInput<T>, module: CountryRecords, window: TaxYearWindow): E | null;
    demo?: () => T[] | undefined;
}) {
    const store = yearStore<T>(key, item => kinds.includes(item.kind) && typeof item.amounts === 'object' && item.amounts !== null, demo);
    return {
        read: store.read,
        ofYear: (jurisdiction: JurisdictionId, taxYear: string): T[] => store.ofYear(jurisdiction, taxYear),

        async list(jurisdiction: JurisdictionId, taxYear: string): Promise<T[]> {
            await delay(100);
            return store.ofYear(jurisdiction, taxYear);
        },

        async save(input: YearRecordInput<T>): Promise<YearRecordResult<T, E>> {
            await delay(150);
            const name = input.name.trim().slice(0, MAX_NAME);
            if (!name) return { success: false, error: 'invalid_name' };
            const module = getJurisdiction(input.jurisdiction);
            if (!kindsOf(module).includes(input.kind)) return { success: false, error: 'invalid_kind' };
            const window = module.taxYear.window(input.taxYear);
            if (!window) return { success: false, error: 'invalid_year' };
            const amounts = cleanAmounts(input.amounts as Record<string, number>);
            const fields = fieldsOf(module, input.kind);
            if (!amounts || Object.keys(amounts).some(field => !fields.includes(field))) return { success: false, error: 'invalid_amount' };
            const wrong = check?.(input, module, window);
            if (wrong) return { success: false, error: wrong };
            const record = { ...input, id: input.id ?? crypto.randomUUID(), name, amounts, updatedAt: new Date().toISOString() } as unknown as T;
            store.put(record);
            return { success: true, record };
        },

        async remove(id: string): Promise<boolean> {
            await delay(100);
            return store.remove(id);
        },
    };
}

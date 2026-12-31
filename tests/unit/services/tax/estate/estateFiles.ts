/** Files the estate tests start from (Epic E60 — TGLA-430). */
import type { DeathEstimate, EstateAsset, EstateFile, EstatePerson, EstateRelation, HeirEstimate } from '../../../../../src/services/tax/estate/estate';

/** The day of the death in every test that does not say otherwise */
export const DAY = '2026-06-15';

export const estateFile = (over: Partial<EstateFile> = {}): EstateFile => ({
    jurisdiction: 'FR', main: { birthDate: '1956-05-12' }, union: 'single', people: [], assets: [], debts: [], contracts: [], gifts: [], wishes: {}, ...over,
});

export const person = (id: string, relation: EstateRelation, over: Partial<EstatePerson> = {}): EstatePerson => ({ id, name: id, relation, ...over });
export const child = (id: string, over: Partial<EstatePerson> = {}): EstatePerson => person(id, 'child', { of: 'both', ...over });
export const asset = (id: string, value: number, over: Partial<EstateAsset> = {}): EstateAsset => ({ id, kind: 'savings', label: id, value, ...over });

/** An estate of exactly this much in France: an inventory without furniture, and what the funeral takes off added back */
export const worth = (amount: number): EstateAsset[] => [asset('cash', amount + 1_500), asset('furniture', 0, { kind: 'movables' })];

export const heir = (estimate: DeathEstimate, id: string): HeirEstimate | undefined => estimate.heirs.find(({ personId }) => personId === id);
export const totals = (estimate: DeathEstimate): Record<string, number> => Object.fromEntries(estimate.heirs.map(({ personId, total }) => [personId, total]));
export const taxes = (estimate: DeathEstimate): Record<string, number> => Object.fromEntries(estimate.heirs.map(({ personId, tax }) => [personId, tax]));
export const received = (estimate: DeathEstimate, id: string, key: string): number | undefined => heir(estimate, id)?.received.find(line => line.key === key)?.amount;
export const step = (estimate: DeathEstimate, id: string, key: string): number | undefined => heir(estimate, id)?.steps.find(line => line.key === key)?.amount;
export const figure = (estimate: DeathEstimate, key: string): number | undefined => estimate.figures.find(line => line.key === key)?.amount;
export const notes = (estimate: DeathEstimate): string[] => estimate.notes.map(({ key }) => key);

/** What each kind of thing, and of contract, adds to the tax of an estate (Epic E60 — TGLA-441). */
import { round2 } from '../engine/report';
import { estimateEstate, totalTax, type EstateAssetKind, type EstateContractKind, type EstateFile, type EstateSide, type EstateSpec } from './estate';
import { sum } from './family';

export type EstateKind = EstateAssetKind | EstateContractKind;

export interface KindWeight {
    kind: EstateKind;
    value: number;
    /** What the tax would be less without it. Each kind is worked out alone: together, they do not come to the tax. */
    tax: number;
}

/** The file without a kind of thing and the loans on it. Worth nothing, not missing: furniture nobody listed counts for a flat rate. */
function withoutKind(file: EstateFile, kind: EstateKind): EstateFile {
    const gone = new Set(file.assets.filter(asset => asset.kind === kind).map(({ id }) => id));
    return {
        ...file,
        assets: file.assets.map(asset => (gone.has(asset.id) ? { ...asset, value: 0, gain: 0 } : asset)),
        debts: file.debts.filter(({ assetId = '' }) => !gone.has(assetId)),
        contracts: file.contracts.filter(contract => contract.kind !== kind),
    };
}

/** What a file holds, by kind: what weighs most on the tax first. */
export function kindWeights(spec: EstateSpec, file: EstateFile, side: EstateSide, day: string): KindWeight[] {
    const taxOf = (changed: EstateFile): number => totalTax(estimateEstate(spec, changed, side, day));
    const today = taxOf(file);
    const owned = [...file.assets, ...file.contracts];
    return [...new Set<EstateKind>(owned.map(({ kind }) => kind))]
        .map(kind => ({ kind, value: sum(owned.filter(one => one.kind === kind).map(({ value }) => value)), tax: Math.max(0, round2(today - taxOf(withoutKind(file, kind)))) }))
        .filter(({ value }) => value > 0)
        .sort((one, other) => other.tax - one.tax || other.value - one.value);
}

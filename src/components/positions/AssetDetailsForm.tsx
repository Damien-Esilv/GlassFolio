/**
 * The facts of an asset held outside the market, for "Add an asset" and "Edit the asset": one state per kind of
 * details (switching type keeps what was typed), the check that builds the details, and the fields to show.
 */
import React, { useMemo, useState } from 'react';
import type { AssetDetails, Instrument, InstrumentType } from '../../types';
import { buildMetalDetails, metalDetailsOf } from '../../services/portfolio/metalValuation';
import { buildRealEstateDetails, realEstateDetailsOf } from '../../services/portfolio/realEstate';
import { buildCollectibleDetails, collectibleDetailsOf } from '../../services/portfolio/collectibles';
import { buildVehicleDetails, vehicleDetailsOf } from '../../services/portfolio/vehicleValuation';
import { buildPrivateEquityDetails, privateEquityDetailsOf } from '../../services/portfolio/privateAssets';
import { MetalDetailsFields, metalInputFrom } from './MetalDetailsFields';
import { RealEstateDetailsFields, realEstateInputFrom } from './RealEstateDetailsFields';
import {
    CollectibleDetailsFields, PrivateEquityDetailsFields, VehicleDetailsFields, collectibleInputFrom, privateEquityInputFrom, vehicleInputFrom,
} from './ObjectDetailsFields';

type DetailsKind = AssetDetails['kind'];
type BuiltDetails = { ok: true; details: AssetDetails } | { ok: false; error: string };

export function useAssetDetailsForm(type: InstrumentType, instrument?: Pick<Instrument, 'details'>) {
    // Weight and fineness of a precious metal, what its reference price applies to (TGLA-277)
    const [metal, setMetal] = useState(() => metalInputFrom(metalDetailsOf(instrument)));
    // Kind, commune and area of a property (TGLA-278)
    const [property, setProperty] = useState(() => realEstateInputFrom(realEstateDetailsOf(instrument)));
    // Category, brand and model of an object; make, year, mileage and curve of a vehicle (TGLA-280)
    const [object, setObject] = useState(() => collectibleInputFrom(collectibleDetailsOf(instrument)));
    const [vehicle, setVehicle] = useState(() => vehicleInputFrom(vehicleDetailsOf(instrument)));
    // Kind, company and valuation basis of an unlisted holding (TGLA-281)
    const [holding, setHolding] = useState(() => privateEquityInputFrom(privateEquityDetailsOf(instrument)));

    /** The checked details of the chosen type; null for a type without details. */
    const built = useMemo((): BuiltDetails | null => {
        const builders: Record<DetailsKind, () => BuiltDetails> = {
            precious_metal: () => buildMetalDetails(metal),
            real_estate: () => buildRealEstateDetails(property),
            collectible: () => buildCollectibleDetails(object),
            vehicle: () => buildVehicleDetails(vehicle),
            private_equity: () => buildPrivateEquityDetails(holding),
        };
        return type in builders ? builders[type as DetailsKind]() : null;
    }, [type, metal, property, object, vehicle, holding]);

    return { type, built, metal, setMetal, property, setProperty, object, setObject, vehicle, setVehicle, holding, setHolding };
}

interface AssetDetailsFieldsProps {
    form: ReturnType<typeof useAssetDetailsForm>;
    fieldClass: string;
    labelClass: string;
    currency: string;
    /** Notary fees and works of a property: asked with its purchase only */
    showPropertyCosts: boolean;
}

/** The fields of the chosen type; nothing for a type without details. */
export const AssetDetailsFields: React.FC<AssetDetailsFieldsProps> = ({ form, fieldClass, labelClass, currency, showPropertyCosts }) => {
    const shared = { fieldClass, labelClass };
    const fields: Record<DetailsKind, () => React.ReactElement> = {
        precious_metal: () => <MetalDetailsFields value={form.metal} onChange={form.setMetal} currency={currency} {...shared} />,
        real_estate: () => <RealEstateDetailsFields value={form.property} onChange={form.setProperty} showCosts={showPropertyCosts} currency={currency} {...shared} />,
        collectible: () => <CollectibleDetailsFields value={form.object} onChange={form.setObject} currency={currency} {...shared} />,
        vehicle: () => <VehicleDetailsFields value={form.vehicle} onChange={form.setVehicle} {...shared} />,
        private_equity: () => <PrivateEquityDetailsFields value={form.holding} onChange={form.setHolding} {...shared} />,
    };
    return form.type in fields ? fields[form.type as DetailsKind]() : null;
};

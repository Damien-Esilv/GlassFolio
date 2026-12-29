/** Let properties of the year, one line each (Epic E58 — TGLA-384). */
import React from 'react';
import type { RentalKind, RentalYear } from '../../../services/tax/rental/rentalYear';
import { rentalYearService } from '../../../services/tax/rental/rentalYearService';
import { RentalForm } from './RentalForm';
import { YearRecordsPanel, type YearRecordsProps } from './YearRecordsPanel';

export const RentalPanel: React.FC<YearRecordsProps & { properties: ReadonlyArray<{ id: string; name: string; kind?: RentalKind }> }> = ({ properties, ...props }) => (
    <YearRecordsPanel<RentalYear> {...props} texts="rental" service={rentalYearService} amountOf={({ amounts }) => amounts.rents ?? 0}
        suggested={rentals => properties.filter(({ id }) => !rentals.some(({ instrumentId }) => instrumentId === id))
            .map(({ id, name, kind }) => ({ key: id, name, initial: { instrumentId: id, name, ...(kind ? { kind } : {}) } }))}
        form={(form, rentals) => <RentalForm key={form.initial.id ?? form.initial.instrumentId ?? 'new'} {...form} properties={properties} rentals={rentals} />} />
);

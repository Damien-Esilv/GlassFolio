/** Businesses of the year, one line each (Epic E63 — TGLA-413). */
import React from 'react';
import { receiptsOf, type BusinessYear } from '../../../services/tax/business/businessYear';
import { businessYearService } from '../../../services/tax/business/businessYearService';
import { BusinessForm } from './BusinessForm';
import { YearRecordsPanel, type YearRecordsProps } from './YearRecordsPanel';

export const BusinessPanel: React.FC<YearRecordsProps> = props => (
    <YearRecordsPanel<BusinessYear> {...props} texts="business" service={businessYearService} amountOf={receiptsOf} form={form => <BusinessForm key={form.initial.id ?? 'new'} {...form} />} />
);

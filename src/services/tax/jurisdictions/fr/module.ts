/**
 * France (Epic E55 — TGLA-352): income year = calendar year, declared the next spring; the department sets the
 * online deadline (three zones).
 */
import { z } from '../../../../config/zodRuntime';
import { TAX_COUNTRIES } from '../../../../constants/taxCountries';
import type { FrTaxProfile } from '../../../../types';
import { isLet } from '../../../portfolio/realEstate';
import { listRegistryTaxYears } from '../../registry/loadRegistry';
import { taxYearContaining, taxYearWindow, taxYearsUntil } from '../../core/taxYear';
import type { Deadline, TaxJurisdictionModule } from '../types';
import { frBusiness } from './business';
import { computeFrenchTaxCalendar } from './calendar';
import { buildFrGuide } from './guide';
import { computeFrReport } from './compute';
import { FR_FORM_URLS } from './formLinks';
import { frDeclaration } from './declaration';
import { frEstate } from './estate';
import { frEstateDates } from './estateDates';
import { frEstateKinds } from './estateKinds';
import { frEstateLevers } from './estateLevers';
import { frEstateTasks } from './estateTasks';
import { frEstateWays } from './estateWays';
import { frHousehold } from './household';
import { buildFrLevers } from './levers';
import { simulateFrGain } from './simulateGain';
import { FRENCH_DEPARTMENTS, getTaxZoneForDepartment } from './subdivisions';
import { frWhatIf } from './whatIf';
import { frReminders } from './reminders';
import { frWindfalls } from './windfalls';

const FAMILY_STATUSES = ['single', 'married', 'pacs', 'divorced', 'widowed'] as const;
const FISCAL_SHARES = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5] as const;
/** Years of origin offered for carried losses: the ten years a loss can be used (the engine applies the registry's limit) */
const LOSS_ENTRY_YEARS = 10;

export const FrTaxProfileSchema = z.object({
    familyStatus: z.enum(FAMILY_STATUSES).optional(),
    fiscalShares: z.number().min(1).max(10).refine(value => Number.isInteger(value * 4), 'Shares go by quarters'),
    otherTaxableIncome: z.number().nonnegative().finite(),
    hasOpted2OP: z.boolean(),
    lossCarryforwards: z.record(z.string().regex(/^\d{4}$/), z.number().nonnegative().finite()).optional(),
    lossCarryforwardsAsOf: z.string().regex(/^\d{4}$/).optional(),
}).strict() satisfies z.ZodType<FrTaxProfile>;

export const FR_PROFILE_DEFAULTS: FrTaxProfile = { fiscalShares: 1, otherTaxableIncome: 0, hasOpted2OP: false };

function frenchDeadlines(taxYear: string, departmentId?: string): Deadline[] {
    const calendar = computeFrenchTaxCalendar(taxYear);
    const zone = getTaxZoneForDepartment(departmentId);
    const online = zone === 'zone_1' ? calendar.zoneDeadlines.zone1 : zone === 'zone_2' ? calendar.zoneDeadlines.zone2 : calendar.zoneDeadlines.zone3;
    const deadlines: Deadline[] = [
        { id: 'year_end', date: calendar.yearEndDeadline, labelKey: 'tax:jurisdictions.deadlines.fr.yearEnd' },
        { id: 'statements', date: calendar.ifuReceptionEnd, labelKey: 'tax:jurisdictions.deadlines.fr.statements' },
        { id: 'opening', date: calendar.declarationOpening, labelKey: 'tax:jurisdictions.deadlines.fr.opening' },
        { id: 'paper', date: calendar.paperDeclarationDeadline, labelKey: 'tax:jurisdictions.deadlines.fr.paper' },
        { id: 'online', date: online, labelKey: 'tax:jurisdictions.deadlines.fr.online' },
        { id: 'notice', date: calendar.taxNoticeDate, labelKey: 'tax:jurisdictions.deadlines.fr.notice' },
    ];
    return deadlines.sort((a, b) => a.date.localeCompare(b.date));
}

export const frenchJurisdiction: TaxJurisdictionModule<FrTaxProfile> = {
    id: 'FR',
    available: true,
    currency: TAX_COUNTRIES.FR.currency,
    labelKey: 'tax:jurisdictions.FR',
    subdivision: {
        kind: 'department',
        labelKey: 'tax:settings.department',
        infoKey: 'tax:settings.departmentInfo',
        affects: ['calendar'],
        options: () => FRENCH_DEPARTMENTS.map(department => ({ id: department.code, label: `${department.code} - ${department.name}` })),
        badgeKey: id => `tax:jurisdictions.frZones.${getTaxZoneForDepartment(id)}`,
    },
    taxYear: {
        containing: dateIso => taxYearContaining('FR', dateIso),
        window: label => taxYearWindow('FR', label),
        supported: todayIso => {
            const known = listRegistryTaxYears('FR');
            return [...new Set([...known, ...taxYearsUntil('FR', known[0] ?? taxYearContaining('FR', todayIso), todayIso)])].sort();
        },
    },
    profile: {
        schema: FrTaxProfileSchema,
        defaults: FR_PROFILE_DEFAULTS,
        fields: [
            {
                key: 'familyStatus', kind: 'select', group: 'required', allowEmpty: true,
                labelKey: 'tax:settings.familyStatus', infoKey: 'tax:settings.familyStatusInfo',
                options: FAMILY_STATUSES.map(status => ({ value: status, labelKey: `tax:settings.familyStatusOptions.${status}` })),
            },
            { key: 'fiscalShares', kind: 'number_choice', group: 'required', options: FISCAL_SHARES, labelKey: 'tax:settings.fiscalShares', infoKey: 'tax:settings.fiscalSharesInfo' },
            { key: 'hasOpted2OP', kind: 'toggle', group: 'optional', labelKey: 'tax:settings.hasOpted2OP', infoKey: 'tax:settings.hasOpted2OPInfo' },
            {
                key: 'lossCarryforwards', kind: 'year_amounts', group: 'optional', asOfKey: 'lossCarryforwardsAsOf', years: LOSS_ENTRY_YEARS,
                labelKey: 'tax:settings.lossCarryforwards', infoKey: 'tax:settings.lossCarryforwardsInfo', asOfLabelKey: 'tax:settings.lossCarryforwardsAsOf',
            },
        ],
    },
    earnedIncome: {
        kinds: ['salary', 'unemployment', 'pension', 'other'],
        natures: { salary: ['ordinary', 'student_job', 'apprenticeship', 'internship'], pension: ['ordinary', 'disability', 'support'] },
        actualExpenses: true,
        documents: ['fr_payslip'],
        amountHintKey: 'tax:earnedIncome.amountHint.netTaxable',
    },
    household: frHousehold,
    declaration: frDeclaration,
    windfalls: frWindfalls,
    estate: { ...frEstate, kinds: frEstateKinds, ways: frEstateWays, levers: frEstateLevers, dates: frEstateDates, tasks: frEstateTasks },
    reminders: frReminders,
    whatIf: frWhatIf,
    business: frBusiness,
    rentalKinds: ['unfurnished', 'longTerm', 'touristClassified', 'touristUnclassified', 'scpi'],
    // A holiday home is classified only once the town's tourist office says so
    rentalKindOf: details => {
        // Income of parts held in life insurance or in bare ownership is not the holder's rent
        if (details?.nature === 'scpi') return details.scpi?.holding === undefined || details.scpi.holding === 'direct' ? 'scpi' : null;
        if (!isLet(details)) return null;
        return details?.letting === 'furnished' ? 'longTerm' : details?.letting === 'tourist' ? 'touristUnclassified' : 'unfurnished';
    },
    // Charges paid back by the tenant are receipts of a furnished letting (BIC), not of a bare one
    rentalChargesApart: kind => kind === 'unfurnished',
    // The price of a furnished property sets its yearly depreciation; losses of earlier years only follow a bare one
    rentalFields: kind => (kind === 'scpi' ? ['rents', 'otherCosts', 'loanInterest', 'loanInsurance', 'foreignIncome', 'earlierLosses'] : ['rents', 'management', 'insurance', 'repairs', 'energyWorks', 'propertyTax', 'condominium', 'otherCosts', 'loanInterest', 'loanInsurance', kind === 'unfurnished' ? 'earlierLosses' : 'propertyPrice']),
    wrappers: [
        { id: 'CTO', labelKey: 'tax:jurisdictions.wrappers.CTO', treatment: 'taxable' },
        { id: 'PEA', labelKey: 'tax:jurisdictions.wrappers.PEA', treatment: 'favoured' },
        { id: 'PEA_PME', labelKey: 'tax:jurisdictions.wrappers.PEA_PME', treatment: 'favoured' },
        { id: 'ASSURANCE_VIE', labelKey: 'tax:jurisdictions.wrappers.ASSURANCE_VIE', treatment: 'favoured' },
        { id: 'PER', labelKey: 'tax:jurisdictions.wrappers.PER', treatment: 'deferred' },
        { id: 'LIVRET', labelKey: 'tax:jurisdictions.wrappers.LIVRET', treatment: 'exempt' },
    ],
    forms: [
        { id: '2042', titleKey: 'tax:jurisdictions.forms.fr2042', officialUrl: FR_FORM_URLS['2042'] },
        { id: '2042-C', titleKey: 'tax:jurisdictions.forms.fr2042C', officialUrl: FR_FORM_URLS['2042-C'] },
        { id: '2074', titleKey: 'tax:jurisdictions.forms.fr2074', officialUrl: FR_FORM_URLS['2074'] },
        { id: '2086', titleKey: 'tax:jurisdictions.forms.fr2086', officialUrl: FR_FORM_URLS['2086'] },
        { id: '2091-SD', titleKey: 'tax:jurisdictions.forms.fr2091', officialUrl: FR_FORM_URLS['2091'] },
        { id: '2092-SD', titleKey: 'tax:jurisdictions.forms.fr2092', officialUrl: FR_FORM_URLS['2092'] },
        { id: '2044', titleKey: 'tax:jurisdictions.forms.fr2044', officialUrl: FR_FORM_URLS['2044'] },
        { id: '2042-C-PRO', titleKey: 'tax:jurisdictions.forms.fr2042CPro', officialUrl: FR_FORM_URLS['2042-C-PRO'] },
        { id: '2042-RICI', titleKey: 'tax:jurisdictions.forms.fr2042Rici', officialUrl: FR_FORM_URLS['2042-RICI'] },
        { id: '2042-IOM', titleKey: 'tax:jurisdictions.forms.fr2042Iom', officialUrl: FR_FORM_URLS['2042-IOM'] },
        { id: '2042-IFI', titleKey: 'tax:jurisdictions.forms.fr2042Ifi', officialUrl: FR_FORM_URLS['2042-IFI'] },
        { id: '3916', titleKey: 'tax:jurisdictions.forms.fr3916', officialUrl: FR_FORM_URLS['3916'] },
    ],
    calendar: frenchDeadlines,
    compute: computeFrReport,
    simulateGain: simulateFrGain,
    levers: buildFrLevers,
    guide: buildFrGuide,
};

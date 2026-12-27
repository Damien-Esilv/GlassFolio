/** Official page of each form of the British return, where its latest version and its notes are. */
const PUBLICATIONS = 'https://www.gov.uk/government/publications/self-assessment-';

export const UK_FORM_URLS = {
    SA100: `${PUBLICATIONS}tax-return-sa100`,
    SA102: `${PUBLICATIONS}employment-sa102`,
    SA103S: `${PUBLICATIONS}self-employment-short-sa103s`,
    SA103F: `${PUBLICATIONS}self-employment-full-sa103f`,
    SA104S: `${PUBLICATIONS}partnership-short-sa104s`,
    SA105: `${PUBLICATIONS}uk-property-sa105`,
    SA106: `${PUBLICATIONS}foreign-sa106`,
    SA107: `${PUBLICATIONS}trusts-etc-sa107`,
    SA108: `${PUBLICATIONS}capital-gains-summary-sa108`,
    SA109: `${PUBLICATIONS}residence-remittance-basis-etc-sa109`,
} as const;
export type UkFormId = keyof typeof UK_FORM_URLS;

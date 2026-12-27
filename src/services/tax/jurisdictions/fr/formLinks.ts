/**
 * Official page of each French form (Epic E55): the filled forms and the country's list of forms open the same one.
 * The 2042-C, 2042-C-PRO, 2042-RICI and 2042-IOM are published on the page of the 2042.
 */
const FORMS = 'https://www.impots.gouv.fr/formulaire';
const INCOME_RETURN = `${FORMS}/2042/declaration-des-revenus`;

export const FR_FORM_URLS: Readonly<Record<string, string>> = {
    '2042': INCOME_RETURN,
    '2042-C': INCOME_RETURN,
    '2042-C-PRO': INCOME_RETURN,
    '2042-RICI': INCOME_RETURN,
    '2042-IOM': INCOME_RETURN,
    '2042-IFI': 'https://www.service-public.gouv.fr/particuliers/vosdroits/F138',
    '2044': `${FORMS}/2044/declaration-des-revenus-fonciers`,
    '2074': `${FORMS}/2074/declaration-des-plus-ou-moins-values-realisee`,
    '2086': `${FORMS}/2086/declaration-des-plus-ou-moins-values-de-cessions-dactifs-numeriques`,
    '2091': `${FORMS}/2091-sd/taxe-forfaitaire-sur-les-cessions-ou-exportations-de-metaux-precieux`,
    '2092': `${FORMS}/2092-sd/declaration-doption-pour-le-regime-general-de-taxation-des-plus-values`,
    '3916': `${FORMS}/3916/declaration-par-un-resident-dun-compte-letranger-ou-dun-contrat-de-capitalisation-o`,
};

/**
 * Texts of the loans section (Epic E09), registered when the section loads so they stay out of the main bundle.
 */
import i18n from '../../i18n';
import liabilitiesEN from '../../../locales/en/liabilities.json';
import liabilitiesFR from '../../../locales/fr/liabilities.json';

export const LIABILITIES_NAMESPACE = 'liabilities';

export function registerLiabilitiesTexts(): void {
    if (!i18n.hasResourceBundle('en', LIABILITIES_NAMESPACE)) i18n.addResourceBundle('en', LIABILITIES_NAMESPACE, liabilitiesEN, true, true);
    if (!i18n.hasResourceBundle('fr', LIABILITIES_NAMESPACE)) i18n.addResourceBundle('fr', LIABILITIES_NAMESPACE, liabilitiesFR, true, true);
}

registerLiabilitiesTexts();

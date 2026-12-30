/**
 * Texts of the estates, registered by what shows them: the page, the PDF and the AI tools. They stay out of the main
 * bundle and of the public site (Epic E60 — TGLA-433).
 */
import i18n from '../../../i18n';
import estateEN from '../../../../locales/en/estate.json';
import estateFR from '../../../../locales/fr/estate.json';

const ESTATE_NAMESPACE = 'estate';

if (!i18n.hasResourceBundle('en', ESTATE_NAMESPACE)) i18n.addResourceBundle('en', ESTATE_NAMESPACE, estateEN, true, true);
if (!i18n.hasResourceBundle('fr', ESTATE_NAMESPACE)) i18n.addResourceBundle('fr', ESTATE_NAMESPACE, estateFR, true, true);

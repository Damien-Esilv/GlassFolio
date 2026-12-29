/**
 * Texts of the tax section, registered by the app (App.tsx): the settings, the alerts and the assistant use them too.
 * They stay out of the public site, which shows none of them (Epic E55).
 */
import i18n from '../../i18n';
import taxEN from '../../../locales/en/tax.json';
import taxFR from '../../../locales/fr/tax.json';

const TAX_NAMESPACE = 'tax';

if (!i18n.hasResourceBundle('en', TAX_NAMESPACE)) i18n.addResourceBundle('en', TAX_NAMESPACE, taxEN, true, true);
if (!i18n.hasResourceBundle('fr', TAX_NAMESPACE)) i18n.addResourceBundle('fr', TAX_NAMESPACE, taxFR, true, true);

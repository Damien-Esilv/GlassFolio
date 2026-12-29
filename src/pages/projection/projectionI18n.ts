/**
 * Texts of the wealth projection page (Epic E43), registered when the page loads so they stay out of the main bundle.
 */
import i18n from '../../i18n';
import projectionEN from '../../../locales/en/projection.json';
import projectionFR from '../../../locales/fr/projection.json';

export const PROJECTION_NAMESPACE = 'projection';

export function registerProjectionTexts(): void {
    if (!i18n.hasResourceBundle('en', PROJECTION_NAMESPACE)) i18n.addResourceBundle('en', PROJECTION_NAMESPACE, projectionEN, true, true);
    if (!i18n.hasResourceBundle('fr', PROJECTION_NAMESPACE)) i18n.addResourceBundle('fr', PROJECTION_NAMESPACE, projectionFR, true, true);
}

registerProjectionTexts();

import { useTranslation } from 'react-i18next';
import { householdService } from '../services/tax/household/householdService';
import { personName } from '../services/tax/household/personName';

/** What a person of the household is called on the page. */
export function usePersonName(): (id: string) => string {
    const { t } = useTranslation();
    return id => personName(id, householdService.members(), t);
}

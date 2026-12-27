/** What follows a change in the family in France: the withholding rate is told within 60 days (CGI, art. 204 I). */
import type { RemindersSpec } from '../../reminders/reminders';

const REPORTED_WITHIN = { days: 60 };
const FAMILY_URL = 'https://www.impots.gouv.fr/particulier/votre-situation-de-famille';

export const frReminders: RemindersSpec = {
    events: {
        union: { key: 'frUnion', within: REPORTED_WITHIN, officialUrl: FAMILY_URL },
        separation: { key: 'frSeparation', within: REPORTED_WITHIN, officialUrl: 'https://www.impots.gouv.fr/particulier/je-me-separe' },
        death: { key: 'frDeath', within: REPORTED_WITHIN, officialUrl: FAMILY_URL },
        birth: { key: 'frBirth', within: REPORTED_WITHIN, officialUrl: FAMILY_URL },
    },
    returns: [
        // From the day notices arrive until the return can no longer be corrected online
        { key: 'frNoticeArrived', deadline: 'notice', before: 0, after: 128, applies: ({ complete, duty }, { hasNotice }) => complete && duty.status !== 'attached' && !hasNotice },
    ],
};

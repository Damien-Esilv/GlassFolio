/** What follows a change in the family in the United Kingdom, and the dates of Self Assessment people miss. */
import type { RemindersSpec } from '../../reminders/reminders';

export const ukReminders: RemindersSpec = {
    events: {
        // No legal date: the allowance is taken back to the start of the tax year
        separation: { key: 'ukSeparation', officialUrl: 'https://www.gov.uk/marriage-allowance/if-your-circumstances-change' },
        death: { key: 'ukDeath', officialUrl: 'https://www.gov.uk/after-a-death/organisations-you-need-to-contact-and-tell-us-once' },
        // Child Benefit is paid for the three months before the claim, no more
        birth: { key: 'ukBirth', within: { months: 3 }, officialUrl: 'https://www.gov.uk/child-benefit/how-to-claim' },
    },
    returns: [
        { key: 'ukRegister', deadline: 'register', before: 30, after: 0, applies: ({ duty }) => duty.status === 'ukRequired', officialUrl: 'https://www.gov.uk/register-for-self-assessment' },
        {
            key: 'ukSecondPayment', deadline: 'payment_on_account', before: 30, after: 0, applies: ({ tax }) => (tax.paymentsOnAccount ?? 0) > 0,
            amount: ({ tax }) => tax.paymentsOnAccount ?? 0, officialUrl: 'https://www.gov.uk/understand-self-assessment-bill/payments-on-account',
        },
    ],
};

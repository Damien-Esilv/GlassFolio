/** The shortcut to the mailbox after a code is sent (TGLA-408). */
import { describe, expect, it } from 'vitest';
import { mailboxFor } from '../../../src/config/mailboxes';

describe('mailboxFor', () => {
    it.each([
        ['someone@gmail.com', 'Gmail', 'https://mail.google.com/'],
        ['someone@GoogleMail.com', 'Gmail', 'https://mail.google.com/'],
        ['someone@hotmail.fr', 'Outlook', 'https://outlook.live.com/mail/'],
        ['someone@live.co.uk', 'Outlook', 'https://outlook.live.com/mail/'],
        ['someone@me.com', 'iCloud Mail', 'https://www.icloud.com/mail'],
        ['someone@yahoo.co.uk', 'Yahoo Mail', 'https://mail.yahoo.com/'],
        ['someone@protonmail.com', 'Proton Mail', 'https://mail.proton.me/'],
        ['someone@wanadoo.fr', 'Orange', 'https://messagerie.orange.fr/'],
        ['someone@free.fr', 'Free', 'https://webmail.free.fr/'],
    ])('%s opens %s', (email, name, url) => {
        expect(mailboxFor(email)).toEqual({ name, url });
    });

    it('offers nothing for an address it does not know, look-alikes included', () => {
        for (const email of ['me@my-company.com', 'me@gmail.com.example.org', 'me@live.example.com', 'me@notgmail.com', 'gmail.com', '']) {
            expect(mailboxFor(email), email).toBeNull();
        }
    });

    it('never puts the address in the link', () => {
        expect(mailboxFor('secret.name@gmail.com')?.url).not.toContain('secret');
    });
});

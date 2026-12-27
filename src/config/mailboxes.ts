/**
 * Where to read the email just sent (TGLA-408): one entry per mailbox, with the domains of its addresses. The link
 * opens the mailbox and says nothing about the user. An unknown domain gets no link rather than a guess.
 * Addresses checked on 2026-12-27.
 */
export interface Mailbox {
    name: string;
    url: string;
}

const MAILBOXES: ReadonlyArray<Mailbox & { domains: RegExp }> = [
    { name: 'Gmail', url: 'https://mail.google.com/', domains: /^(gmail|googlemail)\.com$/ },
    { name: 'Outlook', url: 'https://outlook.live.com/mail/', domains: /^(outlook|hotmail|live|msn)\.(com|[a-z]{2}|co\.[a-z]{2})$/ },
    { name: 'iCloud Mail', url: 'https://www.icloud.com/mail', domains: /^(icloud|me|mac)\.com$/ },
    { name: 'Yahoo Mail', url: 'https://mail.yahoo.com/', domains: /^(yahoo\.(com|[a-z]{2}|co\.[a-z]{2})|ymail\.com)$/ },
    { name: 'Proton Mail', url: 'https://mail.proton.me/', domains: /^(proton\.me|protonmail\.com|pm\.me)$/ },
    { name: 'Orange', url: 'https://messagerie.orange.fr/', domains: /^(orange|wanadoo)\.fr$/ },
    { name: 'Free', url: 'https://webmail.free.fr/', domains: /^free\.fr$/ },
    { name: 'SFR', url: 'https://webmail.sfr.fr/', domains: /^(sfr|neuf)\.fr$/ },
    { name: 'La Poste', url: 'https://www.laposte.net/accueil', domains: /^laposte\.net$/ },
    { name: 'Fastmail', url: 'https://app.fastmail.com/', domains: /^fastmail\.com$/ },
];

export function mailboxFor(email: string): Mailbox | null {
    const at = email.lastIndexOf('@');
    if (at < 1) return null;
    const domain = email.slice(at + 1).trim().toLowerCase();
    const found = MAILBOXES.find(mailbox => mailbox.domains.test(domain));
    return found ? { name: found.name, url: found.url } : null;
}

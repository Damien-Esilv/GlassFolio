/**
 * Legal documents guardrails (E15): required GDPR / LCEN sections, no leaked interpolation tokens,
 * no "open-source" claim for a non-commercial licence, and a storage inventory that cannot drift.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LEGAL_CONTACT_EMAIL, SUBPROCESSOR_IDS } from '../../../src/config/legal';
import { AI_AND_MARKET_ORIGINS, CONNECTOR_DIRECT_ORIGINS, FORM_ORIGINS, PUBLIC_DATA_ORIGINS, RELEASE_CHECK_ORIGINS, TAX_RATE_ORIGINS, USER_KEY_ORIGINS } from '../../../server/securityHeaders.mjs';
import { RELAY_PROVIDERS } from '../../../server/connectorRelaySpec.mjs';

type Section = { id: string; title: string; paragraphs?: string[]; items?: string[]; table?: string };
type LegalLocale = {
  legalNotice: { sections: Section[] };
  privacy: { sections: Section[]; subprocessors: Record<string, unknown> };
  terms: { sections: Section[] };
  cookies: { rows: Record<string, { key: string }> };
};

const root = process.cwd();
const readLocale = (lang: 'fr' | 'en'): LegalLocale => JSON.parse(readFileSync(resolve(root, `locales/${lang}/legal.json`), 'utf-8'));
const ids = (sections: Section[]) => sections.map(section => section.id);

/** The services the app calls on behalf of the user, by host, as the privacy policy names them. */
const SERVICE_NAMES: Record<string, string> = {
  'api.openai.com': 'OpenAI',
  'api.anthropic.com': 'Anthropic',
  'api.groq.com': 'Groq',
  'openrouter.ai': 'OpenRouter',
  'generativelanguage.googleapis.com': 'Gemini',
  'api.coingecko.com': 'CoinGecko',
  'coins.llama.fi': 'DefiLlama',
  'data-api.ecb.europa.eu': 'BCE|ECB',
  'blockstream.info': 'Blockstream',
  'publicnode.com': 'PublicNode',
  'blockscout.com': 'Blockscout',
  'explorer.optimism.io': 'Optimism',
  'api.routescan.io': 'Routescan',
  'gateway.liquify.com': 'Liquify',
  'geo.api.gouv.fr': 'geo.api.gouv.fr',
  'tabular-api.data.gouv.fr': 'data.gouv.fr',
  'bdm.insee.fr': 'Insee',
  'api.fr.openfisca.org': 'OpenFisca',
  'www.gov.uk': 'GOV.UK',
  'api.watchcharts.com': 'WatchCharts',
  'api.etherscan.io': 'Etherscan',
  'api.github.com': 'GitHub',
  'api.snaptrade.com': 'SnapTrade',
  'api.openfigi.com': 'OpenFIGI',
  'api.mainnet-beta.solana.com': 'Solana',
  'query1.finance.yahoo.com': 'Yahoo Finance',
};
const CALLED_HOSTS: string[] = [
  ...AI_AND_MARKET_ORIGINS, ...CONNECTOR_DIRECT_ORIGINS, ...PUBLIC_DATA_ORIGINS, ...TAX_RATE_ORIGINS, ...USER_KEY_ORIGINS, ...RELEASE_CHECK_ORIGINS,
  ...Object.values(RELAY_PROVIDERS).map(provider => provider.origin),
].map(origin => new URL(origin).hostname);

describe.each(['fr', 'en'] as const)('legal documents (%s)', (lang) => {
  const locale = readLocale(lang);
  const raw = readFileSync(resolve(root, `locales/${lang}/legal.json`), 'utf-8');

  it('privacy policy says what the return page records, about whom, and that documents are not kept (TGLA-386)', () => {
    const items = locale.privacy.sections.find(section => section.id === 'data')?.items ?? [];
    const item = items.find(text => (lang === 'fr' ? /déclaration/ : /tax return/).test(text)) ?? '';
    const words = lang === 'fr' ? ['conjoint', 'enfants', 'dates de naissance', 'invalidité', 'jamais conservé', 'coffre'] : ['partner', 'children', 'dates of birth', 'disability', 'never kept', 'vault'];
    words.forEach(word => expect(item).toContain(word));
  });

  it('privacy policy says what an inheritance file records about relatives, and what the official calculator receives on a click (TGLA-439)', () => {
    const itemsOf = (id: string): string[] => locale.privacy.sections.find(section => section.id === id)?.items ?? [];
    const file = itemsOf('data').find(text => (lang === 'fr' ? /« Héritage »/ : /“Inheritance”/).test(text)) ?? '';
    const recorded = lang === 'fr' ? ['proche', 'dates de naissance', 'handicap', 'décès', 'volontés', 'coffre'] : ['relative', 'dates of birth', 'disability', 'death', 'wishes', 'vault'];
    recorded.forEach(word => expect(file).toContain(word));
    expect(FORM_ORIGINS.length).toBeGreaterThan(0);
    FORM_ORIGINS.map(origin => new URL(origin).hostname.replace(/^www\./, '')).forEach(host => {
      const sent = itemsOf('external').find(text => text.includes(host)) ?? '';
      const words = lang === 'fr' ? ['part', 'lien de parenté', 'handicap', 'date du décès', 'adresse IP', 'votre clic', 'aucun nom'] : ['share', 'family tie', 'disability', 'date of the death', 'IP address', 'you click', 'no name'];
      words.forEach(word => expect(sent, host).toContain(word));
      expect(JSON.stringify(locale.privacy.subprocessors), host).toContain(host);
    });
  });

  it('privacy policy covers every GDPR Art. 13 topic', () => {
    expect(ids(locale.privacy.sections)).toEqual(expect.arrayContaining([
      'controller', 'data', 'purposes', 'recipients', 'transfers', 'retention', 'rights', 'security', 'minors', 'changes',
    ]));
    const rights = locale.privacy.sections.find(section => section.id === 'rights');
    expect((rights?.items ?? []).length).toBeGreaterThanOrEqual(6);
  });

  it('lists every configured processor with name, purpose and location', () => {
    SUBPROCESSOR_IDS.forEach(id => {
      const entry = locale.privacy.subprocessors[id] as Record<string, string>;
      expect(entry?.name).toBeTruthy();
      expect(entry?.purpose).toBeTruthy();
      expect(entry?.location).toBeTruthy();
    });
  });

  it('names every outside service the app calls', () => {
    const policy = locale.privacy.sections
      .filter(section => section.id === 'external' || section.id === 'data')
      .flatMap(section => [...(section.paragraphs ?? []), ...(section.items ?? [])])
      .join('\n');
    CALLED_HOSTS.forEach(host => {
      const name = Object.entries(SERVICE_NAMES).find(([suffix]) => host === suffix || host.endsWith(`.${suffix}`))?.[1];
      expect(name, `${host} has no name: add it here and to the privacy policy`).toBeDefined();
      expect(policy, host).toMatch(new RegExp(name ?? ''));
    });
  });

  it('says who receives the addresses of a crypto wallet', () => {
    const wallets = locale.privacy.sections.find(section => section.id === 'external')?.items?.find(item => /Blockstream/.test(item)) ?? '';
    ['Blockstream', 'PublicNode', 'Blockscout', 'Routescan', 'Liquify', 'Etherscan', 'Solana'].forEach(name => expect(wallets).toContain(name));
    expect(wallets).toMatch(lang === 'fr' ? /adresses publiques/ : /public addresses/);
  });

  it('terms cover account loss, eligibility, liability, termination and governing law', () => {
    expect(ids(locale.terms.sections)).toEqual(expect.arrayContaining([
      'eligibility', 'account', 'disclaimer', 'liability', 'termination', 'changes', 'law',
    ]));
  });

  it('legal notice identifies publisher, hosts and licence', () => {
    expect(ids(locale.legalNotice.sections)).toEqual(expect.arrayContaining(['publisher', 'hosting', 'ip', 'law']));
  });

  it('never claims open-source for the non-commercial licence', () => {
    // The only allowed mention is the sentence that explicitly says the licence is NOT OSI open-source.
    const withoutOsiDisclaimer = raw.replace(/[^.]*\bOSI\b[^.]*\./g, '');
    expect(withoutOsiDisclaimer.toLowerCase()).not.toMatch(/open[- ]?source/);
    expect(raw).toContain('PolyForm Noncommercial 1.0.0');
  });

  it('uses interpolation variables only for known tokens', () => {
    const tokens = new Set([...raw.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]));
    tokens.forEach(token => expect(['email', 'version', 'date']).toContain(token));
    expect(raw).not.toContain(LEGAL_CONTACT_EMAIL);
  });
});

describe('storage inventory in the Cookies tab', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap(entry => {
      if (['node_modules', 'dist', 'tests', 'locales'].includes(entry)) return [];
      const full = join(dir, entry);
      return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(entry) ? [full] : [];
    });

  const usedKeys = (): Set<string> => {
    const keys = new Set<string>();
    ['src'].forEach(folder => {
      walk(resolve(root, folder)).forEach(file => {
        const source = readFileSync(file, 'utf-8');
        for (const match of source.matchAll(/['"`](gf_[a-z0-9_]+)['"`]/g)) keys.add(match[1]);
      });
    });
    return keys;
  };

  it('documents every gf_* storage key written by the app', () => {
    const documented = (['fr', 'en'] as const).map(lang =>
      Object.values(readLocale(lang).cookies.rows).map(row => row.key).join(' ')
    );
    // `gf_totp_enrolled` is only read to clean up a legacy flag; it is never written anymore.
    const legacyCleanupOnly = new Set(['gf_totp_enrolled']);
    usedKeys().forEach(key => {
      if (legacyCleanupOnly.has(key)) return;
      documented.forEach(text => expect(text, `${key} missing from the cookies inventory`).toContain(key));
    });
  });
});

<div align="center">

<img src="public/logo.svg" alt="GlassFolio" width="96" height="96" />

# GlassFolio

**Your wealth, encrypted on your side. Self-hosted or in the cloud.**

A wealth dashboard that keeps your data encrypted, prepares your tax return with a modular tax engine (French and UK rules built in), and runs on your own machine or in the managed cloud.

[![CI](https://img.shields.io/github/actions/workflow/status/Damien-Esilv/GlassFolio/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/Damien-Esilv/GlassFolio/actions/workflows/ci.yml)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)
[![Node 22](https://img.shields.io/badge/node-22.x-339933?logo=nodedotjs&logoColor=white)](package.json)
[![Desktop](https://img.shields.io/badge/desktop-macOS%20%7C%20Windows%20%7C%20Linux-informational?logo=electron&logoColor=white)](#-desktop-app)
[![Docker](https://img.shields.io/badge/self--host-Docker-2496ED?logo=docker&logoColor=white)](#-self-hosting-with-docker)
[![i18n: EN | FR](https://img.shields.io/badge/i18n-EN%20%7C%20FR-informational)](locales)

**English** · [Français](README.fr.md)

[**Website**](https://glassfolio.dev) · [**Desktop app**](#-desktop-app) · [**Self-host**](#-self-hosting-with-docker) · [**Roadmap**](https://glassfolio.dev/roadmap) · [**Changelog**](https://glassfolio.dev/changelog)

[Features](https://glassfolio.dev/en/features) · [Sync](https://glassfolio.dev/en/sync) · [Security](https://glassfolio.dev/en/security) · [AI](https://glassfolio.dev/en/ai) · [Local or cloud](https://glassfolio.dev/en/local-cloud) · [FAQ](https://glassfolio.dev/en/faq)

<br />

<img src="public/screenshots/readme-hero.webp" alt="GlassFolio dashboard in front of the cash flow overview and its Sankey diagram" width="960" />

</div>

---

## Why GlassFolio

1. **Encrypted before it leaves your browser.** Transactions, holdings, goals and secrets live in a client-side vault: AES-256-GCM, with keys derived from your master password through PBKDF2 (600,000 iterations) and HKDF. A server only ever sees ciphertext.
2. **Desktop, self-hosted or cloud, your choice.** Install the desktop app on Mac, Windows or Linux, or start a hardened Docker container on your own machine or NAS with one command: no account and no telemetry either way. Or use the managed cloud version: nothing to install, synced across your devices. Same app, same encryption.
3. **A tax engine per country.** France and the United Kingdom are built in: compare the flat tax (PFU) with the progressive scale on your real numbers, and copy the boxes of forms 2042, 2042-C, 2086 and 3916, or SA100 and SA108. Rules are isolated by jurisdiction so new countries can be added.
4. **An AI assistant that asks first.** Ask questions about your portfolio in plain language, with a local model (Ollama) or your own API key. 65 tools are exposed to the in-app assistant and to external MCP clients, and every action that changes financial data needs your explicit approval.
5. **Bring your history, then keep it current.** Import CSV exports from your brokers and banks with column mapping, a live preview, duplicate protection and one-click rollback. Or let your brokers, crypto wallets and French banks sync on their own, read-only.
6. **See where your money goes.** A cash flow section follows your income and spending: a Sankey of your month, categories, recurring payments, budgets and an end-of-month forecast.

## ✨ Features

### Portfolio and markets
- Multi-asset tracking: equities, ETFs, crypto, cash and savings, grouped by asset class, institution and account (PEA, CTO, life insurance, wallets…).
- Positions with quantity, average cost, valuation and unrealized gains, plus realized vs unrealized P&L.
- Market prices from Yahoo Finance and CoinGecko, multi-currency conversion, graceful offline fallback.
- Full transaction ledger (buys, sells, dividends, fees, deposits, withdrawals) with filters and search.

### Cash flow
- Overview of the month: cash available, money in and out, savings rate, and month-after-month bars.
- A Sankey diagram from your income to taxes, savings and each spending category.
- Categories with sub-categories and rules (word, amount, account), a distribution view, and a full list of operations to recategorise, edit or add by hand.
- Recurring payments and subscriptions detected over six months, with a calendar of the month and alerts on a new subscription or a price rise.
- Monthly budgets per category with gauges and an alert when one is exceeded, and an end-of-month balance forecast (coming operations, expected recurring payments, average variable spending).
- The AI assistant proposes categories for uncategorised operations, and you approve them.
- Bank operations come from Woob, or from a dedicated import: CSV (debit/credit columns, category), OFX, a PDF statement read by the assistant, or manual entry.

More on the [features page](https://glassfolio.dev/en/features).

### Automatic sync
- **Brokers and exchanges** through SnapTrade Personal, with your own SnapTrade API keys: Interactive Brokers, Trading 212, DEGIRO, eToro, Binance, Kraken, Coinbase and the others you link on SnapTrade's portal. Requests are signed in your browser; the key never leaves it.
- **Crypto wallets**, read-only: balances and operations from public addresses on Bitcoin (or an xpub, ypub, zpub), Ethereum, Arbitrum, Base, Optimism, Polygon, Avalanche, Solana and THORChain. Nothing that can spend is ever asked.
- **French banks** through [Woob](https://woob.tech) (open source), on your own machine: positions of your PEA, securities account, life insurance and PER, the balance of your current and savings accounts, and the operations of all but the insurance contracts when the bank gives them. Woob runs only in the [desktop app](#-desktop-app) and in [Docker](#french-banks-woob-optional), not in the cloud version.
- Syncs run in your open, unlocked tab: keys and addresses stay encrypted in your vault, never stored on a server. Each sync goes through the same path as an import (duplicate protection, rollback).

More on the [sync page](https://glassfolio.dev/en/sync).

### Analytics
- Performance over time, benchmark comparison and rebased (base 100) curves, with up to 8 series that never clash with gain/loss colors.
- ETF fee analysis: ongoing costs and their compounding effect over decades, plus side-by-side ETF comparison.
- Financial goals with progress tracking, and an investor progression system (ranks, quests, streaks).

### Tax engine
- **France** and the **United Kingdom** (Scotland included), each with its own rules, tax years, forms and deadlines. New jurisdictions plug into the same pipeline.
- Every rate comes from a versioned registry that names its official source, checked against OpenFisca and GOV.UK every week. Rates ship with each version: the app downloads none.
- Declaration assistant: the boxes to copy (**2042**, **2042-C**, **2086**, **3916**…, or **SA100**, **SA108**, **SA106**), each figure explained step by step, what is missing, and a PDF, CSV or JSON export.
- Self-employment in both countries: micro-entreprise or accounts in France, sole trader or partner in the United Kingdom, with the cheapest scheme worked out.
- PFU vs progressive scale, crypto gains on the whole portfolio (France), same-day, 30-day and Section 104 matching (United Kingdom).
- Payslips, P60 and P45 read on your device; levers to pay less sorted by what you hold; a guide with its official sources.
- Cost basis computed on a shared ledger, with a selectable method.

> GlassFolio gives estimates and educational guidance. It is not certified tax or investment advice.

### Import and backup
- Presets that auto-detect Binance, Bitget, Bitpanda, BoursoBank, Trade Republic, Coinbase, Kraken, Revolut and GlassFolio exports, and a column-first mapping step for anything else.
- History mode and snapshot mode, a dedicated cash import, duplicate detection and per-batch rollback.
- Full JSON backup, and a merge wizard that previews changes before touching your data.

### AI and MCP
- In-app assistant with streaming, visible reasoning blocks and approval cards for sensitive actions.
- Local models through Ollama (no data leaves your machine), or OpenAI, Anthropic, Google Gemini, OpenRouter and Groq with keys stored in your encrypted vault.
- Guardrails redact secrets (keys, recovery codes, TOTP seeds) before anything reaches a model.
- An [MCP bridge](mcp-server/index.mjs): Claude Code, Codex, Cursor, Antigravity and other MCP clients call the tools of the app on your own data, through your open and unlocked tab, and every change waits for your approval. A local server (Docker or `npm run dev`) includes it at `/mcp`; for GlassFolio online, start it on your computer with `npm run mcp -- serve`. See the [documentation](https://glassfolio.dev/en/docs).

### Security and privacy
- Passwords checked against NIST SP 800-63B guidance, TOTP two-factor authentication with backup codes, WebAuthn passkeys, and an emergency recovery key.
- Encrypted secrets vault and an encrypted, append-only security audit log.
- Strict Content-Security-Policy (`script-src 'self'`, Trusted Types), no third-party script.

### Experience
- Thirteen themes: light, dark and night, plus ten unlocked as you level up. English and French, 26 translation namespaces.
- Semantic color tokens everywhere: one change to a token cascades to every screen and chart.

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="public/screenshots/en/dashboard.webp" alt="Dashboard" /><br /><sub><b>Dashboard</b>: net worth, allocation, cash flow and budgets</sub></td>
    <td width="50%"><img src="public/screenshots/en/positions.webp" alt="Positions" /><br /><sub><b>Positions</b>: holdings by account and asset class</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/en/cashflow.webp" alt="Cash flow" /><br /><sub><b>Cash flow</b>: money in and out, savings rate, month after month</sub></td>
    <td width="50%"><img src="public/screenshots/en/cashflow-flows.webp" alt="Cash flow Sankey" /><br /><sub><b>Flows</b>: from your income to taxes, savings and spending</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/en/analytics.webp" alt="Performance" /><br /><sub><b>Performance</b>: benchmark comparison over time</sub></td>
    <td width="50%"><img src="public/screenshots/en/fees.webp" alt="Fees" /><br /><sub><b>Fees</b>: yearly and compounded cost of each fund</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/en/tax.webp" alt="Tax engine" /><br /><sub><b>Tax engine</b>: PFU vs progressive scale, Cerfa assistant</sub></td>
    <td width="50%"><img src="public/screenshots/en/import.webp" alt="Import" /><br /><sub><b>Import</b>: broker presets, column mapping, live preview</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/en/connections.webp" alt="Connections" /><br /><sub><b>Connections</b>: brokers, crypto wallets and French banks synced read-only</sub></td>
    <td width="50%"><img src="public/screenshots/en/ai-assistant.webp" alt="AI assistant" /><br /><sub><b>AI assistant</b>: questions answered from your data</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/en/progress.webp" alt="Progress" /><br /><sub><b>Progress</b>: savings goals, ranks and quests</sub></td>
  </tr>
</table>

## 🖥️ Desktop app

GlassFolio also ships as a real desktop app for macOS, Windows and Linux (Electron): its own window, no Docker and no terminal. It runs the same local server as the Docker image, on a fixed loopback port (`3790`, so it can run next to Docker), and keeps your vault in the app's data folder. The web app, its CSP, the vault API, the market-data proxy and the MCP bridge are unchanged.

- **Install**: download the installer of your system from the [latest release](https://github.com/Damien-Esilv/GlassFolio/releases/latest) (or the [download page](https://glassfolio.dev/download)): `GlassFolio-mac-arm64.dmg` / `GlassFolio-mac-x64.dmg`, `GlassFolio-win-x64.exe`, `GlassFolio-linux-x64.AppImage` / `.deb`. Each release lists the SHA-256 of every file in `SHA256SUMS.txt`.
- **First launch**: the app is not signed with a paid developer certificate yet, so the system asks for a one-time confirmation. macOS: System Settings > Privacy & Security > "Open Anyway" (right-click > Open on macOS 14 and earlier). Windows: "More info" > "Run anyway". Linux AppImage: `chmod +x` it first.
- **Updates**: at start-up and every few hours (switch it off in Settings > Desktop app) the app asks GitHub for the latest release and offers it; nothing is installed without your click. The update manifest is signed (ed25519) and every download is checked against its SHA-512 before being installed. On macOS, where there is no Apple signature to rely on, the app downloads the new version itself, swaps itself and restarts.
- **Build it yourself**: `npm run desktop:install`, then `npm run desktop:dev` (run) or `npm run desktop:dist` (installers in `desktop/release/`).
- **Releasing** (maintainer): run `npm --prefix desktop run generate-update-key` once, commit the printed public key in `desktop/update-public-key.mjs` and store the private key as the GitHub secret `UPDATE_SIGNING_KEY`. Pushing a tag `vX.Y.Z` runs the `Desktop app` workflow, which builds the three platforms and fills a **draft** release for you to review and publish.

## 🐳 Self-hosting with Docker

Docker runs two containers: the app (server, interface, MCP bridge) and its French banks worker (Woob), which stays idle until you link a bank. Your vault records are stored on a Docker volume. Two ways to get them, same result:

### Quick start: the published images (no clone, no Node.js)

Each GitHub release publishes the images on GitHub Container Registry, each for Intel/AMD and ARM (Apple Silicon, Raspberry Pi): Docker picks the one of your machine.

```bash
mkdir glassfolio && cd glassfolio
curl -fsSLO https://github.com/Damien-Esilv/GlassFolio/releases/latest/download/compose.yaml
docker compose up -d
```

Open <http://localhost:3780>, create your master password, and you are in.

Everything comes from one package, [`ghcr.io/damien-esilv/glassfolio`](https://github.com/Damien-Esilv/GlassFolio/pkgs/container/glassfolio), and the compose file pulls both of its images: there is nothing to choose.

| Tag | What it is |
|---|---|
| `latest`, `X.Y`, `X.Y.Z` | The app: server, interface, MCP bridge. |
| `latest-woob`, `X.Y-woob`, `X.Y.Z-woob` | The French banks worker (Woob), idle until you link a bank. |

To freeze an install, set `GLASSFOLIO_VERSION=1.1.0`, or a whole reference with its digest in `GLASSFOLIO_IMAGE` and `GLASSFOLIO_WOOB_IMAGE` (the digests are listed in the release workflow). The images are signed with cosign (keyless), with an SBOM and the build provenance attached:

```bash
cosign verify ghcr.io/damien-esilv/glassfolio:latest \
  --certificate-identity-regexp '^https://github.com/Damien-Esilv/GlassFolio/.github/workflows/docker-publish.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

### Or build the images yourself

```bash
git clone https://github.com/Damien-Esilv/GlassFolio.git && cd GlassFolio && npm run docker:up
```

`npm run docker:up` (Node 22 on the host) checks your network settings, builds both images from the source on your machine and starts the same two containers.

To explore the demo account instead, start with `GLASSFOLIO_DEMO=1` before the start command: the app opens directly on the demo (it is never offered otherwise).

```bash
docker compose logs -f glassfolio   # follow the logs (or npm run docker:logs)
docker compose down                 # stop the containers (your data is kept)
npm run docker:smoke                # from the source: build a throw-away container and verify it end to end
```

### Configuration

Set these variables in a `.env` file next to `compose.yaml` (or in `docker/docker.env` when you build from the source), or in your shell. Secrets such as the access token belong in your shell, never in a file.

To change the local port (for example if `3780` is already in use), set `GLASSFOLIO_PORT`, or pass it inline:

```bash
GLASSFOLIO_PORT=8080 docker compose up -d
```

| Variable | Default | Purpose |
|---|---|---|
| `GLASSFOLIO_PORT` | `3780` | Host port the app is published on. |
| `GLASSFOLIO_BIND` | `127.0.0.1` | Host address to listen on. Anything other than loopback exposes GlassFolio to your network and requires a token. |
| `GLASSFOLIO_DATA` | named volume `glassfolio-data` | Host folder to store data in instead of the volume (must be writable by uid 1000). |
| `GLASSFOLIO_ALLOWED_HOSTS` | empty | Comma-separated domain names allowed to reach the vault API when you use a reverse proxy. `localhost` and IP addresses always work. |
| `GLASSFOLIO_ACCESS_TOKEN` | empty | Login password (HTTP Basic, user `glassfolio`). At least 16 characters, required when `GLASSFOLIO_BIND` is not loopback. |
| `GLASSFOLIO_CSP_CONNECT_SRC` | empty | Extra origins the page may call, space-separated (for example a remote Ollama). |

### Exposing it on your network

GlassFolio refuses to start on a non-loopback address without a token (the app itself checks it, and so does `npm run docker:up`):

```bash
GLASSFOLIO_BIND=0.0.0.0 GLASSFOLIO_ACCESS_TOKEN=$(openssl rand -hex 16) docker compose up -d
```

The browser then asks once for a login: user `glassfolio`, password = the token. The `/health` endpoint stays open for the container health check. HTTP Basic is not encrypted, so on an untrusted network put a TLS reverse proxy in front and list its domain in `GLASSFOLIO_ALLOWED_HOSTS`.

### Your data, backups and restore

In local mode the server volume is the source of truth: the vault records are stored there, end-to-end encrypted. The browser keeps only preferences (theme, language, consent), so clearing the cache or opening another browser loses nothing. Just unlock the vault with your master password. If two browsers edit at the same moment, the last write per record wins.

Docker Compose prefixes the volume with the project name: `glassfolio` with `compose.yaml`, and the folder name in lowercase when you build from the source (`glassfolio` if you cloned into `GlassFolio`). Check yours with `docker volume ls`.

```bash
# Back up
docker run --rm -v glassfolio_glassfolio-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/glassfolio-data.tgz -C /data .
```

```bash
# Restore into the same volume (stop the containers first)
docker compose down
docker run --rm -v glassfolio_glassfolio-data:/data -v "$PWD":/backup alpine \
  sh -c "cd /data && tar xzf /backup/glassfolio-data.tgz"
docker compose up -d
```

The archive only contains encrypted records, but it is still your financial data: store it accordingly. The app also offers a full JSON backup in the settings.

### Updating

```bash
docker compose pull && docker compose up -d   # published images
git pull && npm run docker:up                 # built from the source
```

The containers are replaced; the data volumes are untouched. Every release is published only after both images passed a start-up test together (healthy containers, the app reaching the bank worker, data kept across a container replacement).

### Rolling back to a previous version

Every published version stays available, and an update never touches your data volumes. Before updating, back up the data volume (see above). If a new version misbehaves, go back to the previous one:

```bash
GLASSFOLIO_VERSION=1.1.0 docker compose up -d
```

To stay on that version, write `GLASSFOLIO_VERSION=1.1.0` in the `.env` file next to `compose.yaml`: `docker compose pull` then keeps it until you change it. If the data itself must be restored, restore the backup as shown above. Built from the source, check out the release tag instead: `git checkout v1.1.0 && npm run docker:up`.

There is no automatic rollback: Docker Compose restarts a container that stops, but never changes its version on its own, so you stay in control of what runs.

### Local AI with Ollama

In Settings, choose the Ollama provider and enter its address (`http://localhost:11434` by default). The call is made by your browser, so Ollama must allow the app origin (set `OLLAMA_ORIGINS`, for example `OLLAMA_ORIGINS=http://localhost:3780`). If Ollama runs on another machine, add its origin with `GLASSFOLIO_CSP_CONNECT_SRC=https://ollama.example.com`. The helper `npm run ollama:proxy` starts a small local CORS proxy on port 11435 if you need one.

### French banks (Woob)

BoursoBank, Fortuneo and other French banks are read by [Woob](https://woob.tech) (open source), from your own machine: positions of your PEA, securities account, life insurance and PER, the balance of your current and savings accounts, and the operations of all but the insurance contracts when the bank gives them. The bank worker starts with the app in both ways above, nothing to add; it stays idle until you link a bank.

Then link your bank in Settings > Connections. Your bank credentials stay encrypted in your vault and are only passed to the worker for the time of a sync; the worker keeps the bank session (cookies) in the `glassfolio-woob` volume. Its port is never published: only the GlassFolio container reaches it, with a token it writes on first start. The desktop app ships the same worker, nothing to install.

- **Banks**: every bank module of Woob that loads (84 today, from BoursoBank and Crédit Agricole to La Banque Postale and the life insurers), each with the form its module describes. BoursoBank is tested on a real account; the others are marked "not verified".
- **Updates**: Woob is pinned to a commit (`companions/woob/woob-source.json`). Every Monday the `Woob weekly bump` workflow proposes the latest commit in a pull request once the worker tests pass on it. Settings > Connections > Advanced can switch a machine to Woob's latest bank modules, downloaded from gitlab.com and not checked by GlassFolio (off by default, behind a warning).

### Without the French banks

The bank worker is a module: it comes with the default commands above, and if you do not want it, start the app container alone. Nothing else changes; Settings > Connections then says the French banks are not available.

```bash
docker compose up -d glassfolio                                              # published images
docker compose --env-file docker/docker.env up -d --build glassfolio         # built from the source
```

Name `glassfolio` in every later command too (`docker compose pull glassfolio`, `docker compose up -d glassfolio`): a plain `docker compose up -d` starts the worker again. To remove a worker you already started: `docker compose rm -sf woob`.

### Container hardening

- Read-only root filesystem, `/tmp` on tmpfs, `cap_drop: ALL`, `no-new-privileges`.
- Runs as the non-root `node` user, with 512 MB memory and 128 process limits.
- Base image pinned by digest, health check built in.
- Published images signed with cosign (keyless), with an SBOM and the build provenance attached, and published only after a start-up test of both containers together.
- Supply chain checked in CI/CD: every run verifies the SHA pins (Docker digests, GitHub Actions commits, npm lockfile integrity), then builds the image and smoke-tests it, data persistence included.
- Binds to `127.0.0.1` by default; network exposure requires an access token.
- A strict CSP and security headers are sent by the server itself.

## ☁️ Local vs Cloud

GlassFolio is built once and ships in two modes.

| | **Local** (desktop app / Docker / `npm run dev`) | **Cloud** ([glassfolio.dev](https://glassfolio.dev)) |
|---|---|---|
| Where data lives | Vault records on your server volume, the source of truth | Encrypted vault stored in Supabase |
| Accounts | Master password, with TOTP (and backup codes) and passkeys inside the vault | Supabase Auth, email verification, TOTP and passkeys |
| Access control | Optional HTTP Basic token on the container | Row Level Security per user |
| Automatic sync | Brokers (SnapTrade), crypto wallets and French banks (Woob) | Brokers (SnapTrade) and crypto wallets |
| Who can read your data | Whoever has your password and your volume | Nobody else: the server only holds ciphertext |

The [showcase site](https://glassfolio.dev) presents the project and links to the hosted app.

## 💻 Development

Requirements: **Node 22.x** and npm.

```bash
git clone https://github.com/Damien-Esilv/GlassFolio.git
cd GlassFolio
npm install
npm run dev        # http://localhost:3780 (local mode)
```

To try it without entering data, start it with `npm run dev:demo` (or `GLASSFOLIO_DEMO=1 npm run docker:up`): the app opens on the demo account. A normal launch offers no demo. Sample broker and bank statement files are in [`test-data/`](test-data/README.md).

| Script | Purpose |
|---|---|
| `npm run dev` / `dev:demo` / `dev:cloud` | Dev server in local mode / local mode on the demo account / cloud (Supabase) mode |
| `npm run build` | Production build (`build:local`, `build:app`, `build:showcase` for specific targets) |
| `npm run preview` | Preview the production build |
| `npm run mcp` | Start the MCP bridge (stdio; `-- serve` for HTTP) |
| `npm run mcp:catalog` | Regenerate `mcp-server/tools.json` after changing an AI tool |
| `npm run docker:up` / `docker:down` / `docker:logs` / `docker:smoke` | Self-hosting helpers |
| `npm run desktop:install` / `desktop:dev` / `desktop:pack` / `desktop:dist` / `desktop:smoke` | Desktop app: install its dependencies, run it, package a folder, build installers, smoke-test it |
| `npm run woob:setup` | French banks in development: builds `.woob-runtime/` (Python 3.11–3.13 required, Woob at its pinned commit, every bank module); run it again after a Woob bump, then restart `npm run dev` |

## ✅ Quality and security

Six gates must pass locally before a merge, and CI runs them on every push:

```bash
npm run check:types && npm run lint && npm run check:i18n && npm run check:standards && npm run test:security && npm test
```

| Gate | What it protects |
|---|---|
| `check:types` | Strict TypeScript |
| `lint` | ESLint, including a rule against hardcoded UI text |
| `check:i18n` | Every key exists in both English and French |
| `check:standards` | Design tokens, architecture invariants, security headers, supply chain, no personal paths |
| `test:security` | Vault encryption, authentication, AI guardrails |
| `npm test` | Unit and integration tests (Vitest) |

Security design choices:
- **CSP**: `script-src 'self'`, no inline script, no `eval`. The headers come from a single source, `server/securityHeaders.mjs`, shared by Docker and Vercel and verified by tests and a post-deploy smoke check.
- **Trusted Types**: raw HTML is never injected; sinks go through named policies.
- **Supply chain**: Docker image pinned by digest, GitHub Actions pinned by commit SHA, npm packages checked against lockfile integrity hashes.

Found a vulnerability? Please follow the [security policy](.github/SECURITY.md) and do not open a public issue.

## 🧱 Tech stack and architecture

React 19, TypeScript, Vite, React Router, Tailwind CSS (colors from CSS variables per theme), Recharts, i18next, Zod, Web Crypto API, Supabase (cloud mode), a dependency-free Node server for Docker, Vitest.

```
src/
├── pages/        Routed screens (dashboard, positions, tax, import…)
├── components/   Reusable UI and security dialogs
├── context/      Auth, data, themes and preferences
├── services/     Data layer: repositories, encrypted storage, import, tax, AI tools, security
└── types/        Shared TypeScript types
server/           Zero-dependency Node runtime for Docker (static files, vault API, market proxy)
mcp-server/       Standalone MCP server
locales/          English and French translations
supabase/         Cloud-mode migrations and edge functions
```

Components never touch storage directly: they go through `src/services/`, which writes encrypted records either to the server volume (local mode) or to Supabase (cloud mode).

## 🤝 Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: it explains how contributions are accepted and what must pass before a pull request. Project conventions are in [AGENTS.md](AGENTS.md) and [AI_CODING_STANDARDS.md](AI_CODING_STANDARDS.md).

## 📄 License

GlassFolio is **source-available** under the [PolyForm Noncommercial License 1.0.0](LICENSE). It is not open source in the OSI sense.

- You can download, run, study and modify it for any **non-commercial** purpose, including personal use and self-hosting.
- You cannot use it commercially or sell it, modified or not.
- The author keeps the intellectual property.

## 🎮 Cheat code

Themes unlock as you level up. In a hurry? Open Settings, click anywhere outside a text field and press:

<kbd>↑</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> <kbd>←</kbd> <kbd>→</kbd> <kbd>B</kbd> <kbd>A</kbd>

- **On a phone**: in Settings > Preferences, tap the "Unlockable Color Themes" title 7 times in a row.
- **What it does**: every theme is unlocked on this device. Your level, your XP and your data do not change.
- **To undo it**: Settings > Preferences, "Back to my level". Only the themes of your real level stay; if you were using one above it, GlassFolio goes back to Light or Midnight Blue. The code stays written there in case you want it again.

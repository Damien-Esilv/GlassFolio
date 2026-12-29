# AGENTS — GlassFolio (source de vérité)

Ce fichier est la **source de vérité** pour les agents IA intervenant sur ce dépôt.

## Prime directive

Avant d'écrire ou modifier du code, **lire et respecter** `AI_CODING_STANDARDS.md`.
En cas de conflit entre des règles, `AI_CODING_STANDARDS.md` prime.

---

## Contexte projet

- **Type** : Application web frontend (Vite + React). Pas de backend à ce stade.
- **Objectif** : Dashboard financier « premium » (portefeuille, transactions, positions, objectifs), **offline-first** et prêt pour une future migration InstantDB.
- **Contraintes clés** : multi-thèmes (Light/Dark/Midnight, plus Corail, Ciel citron, Papier saumon, Forêt, Vermillon nuit, Cramoisi, Café crème, Vermillon, Sakura et Améthyste à débloquer ; catalogue et clair/sombre dans `src/constants/themeCatalog.ts`), i18n FR/EN, zéro hardcoding (texte + visuel), typage strict.

## Stack technique (réelle)

- **Frontend** : React, React Router, TypeScript, Vite.
- **UI / Theming** : Tailwind 4 **compilé au build** (`@tailwindcss/postcss` ; `src/index.css` importe Tailwind et charge `tailwind.config.ts` par `@config` ; règles globales en `@layer base/components` pour que les utilitaires gagnent ; aucun script tiers) + **classes sémantiques** mappées sur variables CSS.
- **i18n** : `i18next` + `react-i18next`, traductions dans `locales/`.
- **Charts** : Recharts. **Icons** : lucide-react.
- **Data** : couche `src/services/` + `src/services/db.ts` (mock `localStorage`) avec **délai artificiel** à conserver.
- **Cible (non implémentée)** : déploiement Vercel + InstantDB, sans API REST lourde.
- **Vercel** : deux projets sur le même dépôt et le même `vercel.json`. `glassfolio-showcase` sert le site public prérendu (`glassfolio.dev`, test : `dev-showcase.glassfolio.dev`) ; `glassfolio-app` sert l'application (`app.glassfolio.dev`, test : `dev-app.glassfolio.dev`). `scripts/vercel-build.mjs` choisit le build selon le projet. Les pages publiques se déclarent dans `src/config/publicRoutes.ts`, leurs textes SEO dans `locales/{en,fr}/seo.json`. La redirection entre `www` et l'apex se règle uniquement dans les domaines Vercel.

## Structure du repo (actuelle)

```
GlassFolio/
├── src/
│   ├── main.tsx, App.tsx, ShowcaseApp.tsx   # Points d'entrée
│   ├── pages/       # Pages routées (Dashboard, Portfolio, Transactions, …)
│   ├── components/  # Composants UI réutilisables (Layout, cards, boutons, …)
│   ├── context/     # Auth/Data context (thèmes, préférences, auth)
│   ├── hooks/       # Hooks React
│   ├── utils/       # Utilitaires (ex: CSV)
│   ├── services/    # Couche data (db.ts + services)
│   └── types/       # Interfaces TypeScript (barrel : src/types/index.ts)
├── server/          # Runtime Node sans dépendance (serveur Docker, proxy Yahoo, coffre local, pont Woob)
├── companions/woob/ # Worker Python des banques françaises (Woob épinglé, dépendances avec empreintes, pytest)
├── desktop/         # Application de bureau (Electron) : lance server/ sur localhost:3790, mises à jour signées, installateurs
├── docker/          # Dockerfiles (app, Woob) et compose.yaml des images publiées (+ docker-compose.yml à la racine pour construire depuis le code)
├── locales/         # Traductions i18n (en/, fr/)
├── test-data/       # Fichiers d'exemple (investments/ : historiques, snapshots, exports courtiers ; bank/ : relevés du cash flow), lus par nom via tests/fixtures/testData.ts
├── tailwind.config.ts / postcss.config.js  # Build Tailwind (couleurs = variables CSS)
└── index.html       # Point d'entrée HTML (méta, JSON-LD) — aucun script tiers
```

> ℹ️ Il n'y a plus de dossier `docs/` dans ce dépôt. Toute la documentation projet (features, ADRs, sessions IA, codemaps) est centralisée dans le coffre Obsidian global accessible via le serveur MCP `obsidian`.

---

## Règles non négociables (résumé opérationnel)

Les détails complets sont dans `AI_CODING_STANDARDS.md`.

- **Zéro texte UI en dur** : tout texte visible passe par i18n (`t('namespace:key')`) et doit exister en `locales/en` + `locales/fr`.
- **Zéro valeur visuelle codée en dur & Tokens sémantiques d'intention** :
  - Pas de hex, raw RGB/RGBA, ni classes Tailwind brutes (`text-emerald-*`, `bg-rose-*`, `text-amber-*`, etc.) dans les `.tsx`.
  - Utiliser obligatoirement les tokens d'intention `positive`, `negative`, `warning`, `neutral`, `brand` (`THEME_INTENT` de `src/constants/themeTokens.ts`) et les micro-composants `<TrendValue>` / `<TrendBadge>`.
  - Pour les comparatifs multi-courbes et dashboards comparatifs (jusqu'à 8 couleurs sans confusion avec les gains/pertes), utiliser `CHART_SERIES_PALETTE` via `getComparisonSeriesTokens(index)` ou `getAssetStableColor(symbol)`.
  - Pour le cash flow (catégories de dépenses, rôles entrées/sorties/disponible/épargne, dégradé des tranches de montant), utiliser la palette dédiée `src/constants/cashflowPalette.ts` (`--color-cashflow-*`, déclarées dans les 13 thèmes) et `getCashflowCategoryTokens(categoryId)` ; une hausse de dépenses s'affiche avec `TrendBadge goodDirection="down"`.
  - Toute modification de `--color-positive` dans `src/index.css` doit cascader sur l'ensemble des écrans sans contradiction sémantique.
- **Cohérence avec la page existante** : avant de modifier une page, l'analyser et reprendre ce qu'elle fait déjà (cartes, titres, liens « See all », boutons, espacements) pour un rendu uniforme (`AI_CODING_STANDARDS.md` §1.5).
- **Form elements** : respecter le pattern `bg-subtle text-primary border-subtle focus:ring-primary focus:border-primary`.
- **Data access** : les composants/pages ne touchent jamais `localStorage` directement ; passer par `src/services/`.
- **Mode local = serveur source de vérité** : en mode local (Docker / `npm run dev`), les clés `glassfolio_*`, `gf_vault_header` et `gf_manual_price_history` sont persistées sur le serveur (`isServerPersistedKey` + liste blanche `server/localVault.mjs`, vérifiées par un test). Une nouvelle donnée utilisateur doit donc utiliser le préfixe `glassfolio_` ; seules les préférences d'appareil (thème, langue, consentement, état UI) restent dans le navigateur.
- **CSP & en-têtes de sécurité** : source unique `server/securityHeaders.mjs` (Docker + `vercel.json` généré par `npm run security:headers`, vérifié par `check:standards` et par le smoke post-déploiement). `script-src 'self'` : aucun script tiers, aucun `unsafe-eval`. Tout nouvel hôte appelé par l'app (API, images) doit être ajouté à la liste de ce fichier (un test scanne `src/` et échoue sinon).
- **Trusted Types** : la CSP exige `require-trusted-types-for 'script'`. Jamais de `innerHTML`/`dangerouslySetInnerHTML` avec une chaîne brute : passer par une politique nommée de `src/services/security/trustedTypes.ts` (liste des noms dans `TRUSTED_TYPES_POLICIES`, vérifiée par test). Le SVG du QR TOTP est toujours dessiné localement, jamais pris tel quel d'un serveur.
- **Exposition réseau Docker** : `GLASSFOLIO_BIND` hors loopback exige `GLASSFOLIO_ACCESS_TOKEN` (≥ 16 car., HTTP Basic, utilisateur `glassfolio`) ; `docker:up` refuse sinon, et le serveur lui-même refuse de démarrer (`PUBLISHED_BIND` passé par les deux fichiers compose, `server/networkExposure.mjs`).
- **Images Docker publiées** : chaque release publiée à la main lance `docker-publish.yml`, qui construit un seul paquet `ghcr.io/damien-esilv/glassfolio` (amd64 + arm64) : l'app sous `latest` / `X.Y.Z`, le worker Woob sous les mêmes étiquettes suivies de `-woob`, les signe (cosign sans clé, SBOM, provenance) et joint `docker/compose.yaml` à la release. Les deux fichiers compose (`docker/compose.yaml` pour les images publiées, `docker-compose.yml` pour construire depuis le code) lancent les deux mêmes conteneurs, Woob compris, avec le même durcissement (`tests/unit/server/publishedImages.test.ts`).
- **Application de bureau** (`desktop/`) : Electron enveloppe le **même serveur local** (`server/docker-server.mjs`) et charge `http://localhost:<port>` (port fixe 3790, hôte `localhost`, jamais `file://` ni un schéma personnalisé : la CSP, les gardes d'origine du coffre et du pont MCP en dépendent). Aucune logique métier dans `desktop/` ; l'interface passe par `window.glassfolioDesktop` (`src/services/desktop/`). Les mises à jour sont détectées par un manifeste signé ed25519 (`update-manifest.json`, clé publique dans `desktop/update-public-key.mjs`, clé privée = secret `UPDATE_SIGNING_KEY`). Pas de compte Apple Developer : sur macOS la mise à jour est guidée (`desktop/lib/macUpdater.mjs`). Les boutons de téléchargement du site sont pilotés par `DESKTOP_INSTALLERS_PUBLISHED` dans `src/config/downloads.ts` : ne le passer à `true` qu'une fois les installateurs publiés sur la release. Aucun tag ni release GitHub sans demande explicite de l'utilisateur.
- **Banques françaises (Woob)** : un worker Python (`companions/woob/`) lancé par le serveur local (`server/woobBridge.mjs`, routes `/api/woob/*`), embarqué dans l'appli de bureau (`desktop/woob-runtime.json`, `desktop/scripts/prepare-woob-runtime.mjs`) et en Docker (second conteneur, démarré avec l'app). Jamais dans l'app en ligne. Les identifiants bancaires restent chiffrés dans le coffre et ne transitent qu'en mémoire ; seule la double authentification déclenchée par l'utilisateur (« Se connecter », « Se reconnecter ») peut envoyer un code, les synchros ne sont jamais interactives. Les banques proposées sont tous les modules bancaires de Woob qui se chargent (`glassfolio_woob/catalog.py`, formulaire tiré du `CONFIG` de chaque module) ; l'app ne garde que des notes (`src/config/woobBanks.ts` : banque vérifiée, limites connues, nom actuel). Les opérations des comptes courants et livrets (cash flow, `cashHistory` de la connexion) sont lues dans la même session que les soldes : 12 mois à la connexion ou reconnexion, puis la zone vivante des 45 derniers jours, rapprochée sans jamais effacer ce qui est plus ancien (`src/services/connectors/cashHistory.ts`) ; les opérations à venir restent hors du journal (`glassfolio_cashflow_upcoming`). Woob est épinglé par commit (`woob-source.json`) : le workflow `woob-bump.yml` propose chaque lundi le dernier commit dans une PR, jamais fusionnée seule ; l'option avancée « modules les plus récents » (désactivée par défaut, avertissement à accepter) n'est jamais proposée aux outils IA. Une nouvelle dépendance Python de Woob ou d'un module bancaire se déclare dans `companions/woob/requirements.in`, se reverrouille avec empreintes et se vérifie sur les 4 cibles de l'appli de bureau.
- **Chaîne d'approvisionnement** : image Docker épinglée par digest, GitHub Actions épinglées par SHA de commit, paquets npm par intégrité du lockfile, paquets Python par empreinte (`companions/woob/requirements*.lock`), Woob par commit et Python embarqué par SHA-256 ; `npm run check:supply-chain` doit rester vert.
- **Dates** : stocker/transporter en **ISO 8601 string** ; ne pas persister de `Date` brute dans le mock DB.
- **Typage strict** : pas de `any` ; types explicites, retours explicites sur les services.
- **Latence simulée** : ne pas supprimer le `delay(ms)` des services/mock DB.
- **AI-First & Compatibilité MCP Systématique** :
  - **Toute nouvelle fonctionnalité ou entité métier** (ex: emprunts, actifs, alertes, budgets) **DOIT obligatoirement** déclarer ses outils IA correspondants dans `src/services/ai/tools/` et les enregistrer dans `aiToolRegistry`.
  - **Human-in-the-loop obligatoire** : Toute action provoquant une modification ou création de données financières réelles **DOIT** définir `requiresConfirmation: true` afin d'exiger une validation explicite de l'utilisateur avant exécution.
  - **Objectif zéro rétro-ingénierie** : Tout nouveau développement doit être immédiatement exploitable par l'assistant In-App et les clients MCP externes (Claude Code, Codex, Cursor, Antigravity, Claude Desktop) dès son implémentation.
  - **Trois modes d'exécution IA** (`supervised`, `read_only`, `autonomous`) : la règle unique est `src/services/ai/executionPolicy.ts`, utilisée par l'assistant intégré (tout fournisseur, Ollama compris) et par le pont MCP. Le mode `autonomous` est un choix explicite de l'utilisateur (avertissement à l'activation, jamais restauré depuis une sauvegarde) : il ne change pas `requiresConfirmation` des outils, et les actions sur le compte listées dans `ALWAYS_CONFIRM_TOOLS` demandent toujours confirmation.
  - **Clients MCP** : la liste des clients IA affichés dans les réglages et la documentation est `src/config/mcpClients.json` ; en ajouter un = ajouter une entrée (un test vérifie le schéma), sans code.
  - **Pont MCP** : les clients MCP appellent les outils de `aiToolRegistry` via le pont `mcp-server/` (HTTP `/mcp` dans le serveur local, ou `node mcp-server/index.mjs serve|stdio`), qui les relaie à l'onglet ouvert et déverrouillé (`src/services/mcpBridge/`) : le coffre reste chiffré, rien n'est lu côté serveur. Après tout ajout ou modification d'un outil, lancer `npm run mcp:catalog` pour régénérer `mcp-server/tools.json` (`tests/unit/mcp/catalog.test.ts` échoue sinon) ; la documentation `/docs` en dérive.

---

## Workflow agent (low-token)

### Priorité de contexte

1. Lire `AI_CODING_STANDARDS.md` (règles techniques) + ce fichier (règles projet).
2. **MCP `memory`** (`glassfolio.json`) — mémoire persistante inter-sessions. Fichier : `$HOME/Developpement/memory/glassfolio.json` (ou via `MEMORY_FILE_PATH`). Contient le graphe d'entités, relations et observations du projet. Interroger `read_graph` ou `search_nodes` avant toute exploration de code.
3. **MCP `obsidian`** — coffre global (`$HOME/Developpement/brain`) : lire les specs de features, ADRs, sessions IA et codemaps dans le dossier `GlassFolio/`.
4. **Explorer le code en ciblé** : `grep_search` / recherche par symbole avant d'ouvrir de gros fichiers.
5. N'ouvrir des fichiers bruts que pour un détail précis et uniquement les portions pertinentes.

### Utilisation du MCP Obsidian

Le coffre s'appelle `brain`. Les notes GlassFolio sont dans le sous-dossier `GlassFolio/` :

| Dossier | Contenu | Quand le consulter |
|---|---|---|
| `GlassFolio/00-Index/` | Vue d'ensemble projet, stack, contraintes | Début de session |
| `GlassFolio/01-Architecture/` | Architecture système, data flow | Avant tout changement structural |
| `GlassFolio/02-Features/` | Specs features (FEAT-KEY-Name.md) | Pour comprendre le périmètre d'une feature |
| `GlassFolio/03-Decisions/` | ADRs (décisions d'architecture) | Avant de choisir une approche technique |
| `GlassFolio/04-Relationships/` | MOC, dépendances modules | Pour comprendre l'impact d'un changement |
| `GlassFolio/05-Sessions-IA/` | Logs de sessions (écriture après PR majeure) | Pour retrouver des décisions passées |
| `GlassFolio/06-Summaries/` | Codemaps pages/components/services | Alternative rapide à la lecture de code |

### Protocole maintenance documentaire & Notion MCP (Règle d'Ingénierie Stricte)

L'espace Notion est un reflet contractuel et professionnel de l'état du code source. Tout agent IA intervenant sur le dépôt doit **obligatoirement** respecter les règles suivantes à chaque session ou PR (> 3 fichiers) :

1. **Moments de Synchronisation Notion (Étape Pré-Commit Obligatoire)** :
   - **Pendant la phase exploratoire ou itérative** : Ne pas polluer Notion à chaque micro-changement qui pourrait être annulé ou retravaillé en cours de route.
   - **AVANT de commiter et pusher (Point de Validation Définitif)** :
     - Dès que l'utilisateur valide le résultat ou demande de commiter/pusher, l'agent IA **doit obligatoirement mettre à jour Notion AVANT de créer le commit Git**.
     - **Harmonisation et complétude** : Si l'utilisateur a créé manuellement des tâches ou epics avec seulement un titre sommaire et des colonnes vides, l'IA a pour consigne explicite de les **réécrire pour un rendu clair, précis et professionnel**, et de **remplir 100% des colonnes manquantes**.
     - Si de nouvelles tâches ou sous-tâches ont été réalisées, les insérer dans `Database - Tâches` et les rattacher à l'Epic et au Sprint actif.

2. **Règle du Zéro Omission sur les colonnes Notion** :
   - Toute tâche créée ou mise à jour dans `Database - Tâches` doit **remplir 100% de ses colonnes** :
     - `Tasks` (Titre clair, rédigé professionnellement)
     - `ID of tasks` (Code unique formaté `TGLA-xxx`)
     - `Type` (`Fonctionnalité`, `Architecture`, `Sécurité`, `Qualité`, `Test`, `Bug`, `Autre`)
     - `Statut` (`En cours`, `Fait`, `Prêt à commencer`, `Bloqué`)
     - `Priorité` (`Critique`, `Élevée`, `Moyenne`, `Faible`, `Meilleur effort`) — **INTERDICTION ABSOLUE de laisser sur `Manquant`**.
     - `Epic` (Liaison bidirectionnelle obligatoire vers l'Epic parent)
     - `Sprint` (Liaison bidirectionnelle obligatoire vers le Sprint adéquat)
     - `Admin` (Assignation `Damien`)
   - Le corps Markdown de la fiche de tâche **doit obligatoirement inclure la section `### 🔗 Traçabilité Git & Software Engineering`** (hashes de commits, nom de la branche, et résultat des tests CI).

3. **Traçabilité Multi-Tâches & Epics dans Git** :
   - **Lorsqu'un commit ou une PR couvre plusieurs tâches (`TGLA-xxx`) ou un Epic entier** :
     - Le message de commit / description de PR **doit obligatoirement citer tous les identifiants** (ex: `feat(epic-21): complete settings overhaul (TGLA-083, TGLA-084, TGLA-085)`).
     - Dans le corps du commit ou de la PR, lister explicitement :
       ```markdown
       Closes TGLA-083
       Closes TGLA-084
       Closes TGLA-085
       ```
     - Le workflow `notion-sync` scannera l'ensemble de ces identifiants et passera automatiquement chaque tâche à `Fait` sur Notion avec le lien du commit/PR.
   - **Mise à jour en direct pendant le développement** :
     - Lorsque l'Epic est achevé et mergé sur `main`, la `Phase` de l'Epic parent dans `Database - Epics` doit être basculée sur `Done` / `Version définitive`.

4. **Gouvernance des Sprints & Epics** :
   - **Sprint actif obligatoire** : Tout développement doit être rattaché à un Sprint dont `Sprint actif = true`.
   - **Démarrage d'un nouvel Epic / Gros Chantier** : Si aucun sprint actif ne correspond au chantier, créer un nouveau Sprint dans `Database - Sprints` avec :
     - `Name`, `Monday Groups`, `Objectifs du sprint`, `Date de début`, `Date de fin`, `Échéancier du sprint`, `Terminé ? = false`, `Sprint actif = true`.
     - Désactiver (`Sprint actif = false`) le sprint précédent si applicable.
   - **Clôture de Sprint** : Dès que l'ensemble des tâches d'un sprint actif sont terminées et validées par la CI (`npm test`, `npm run check:types`, `npm run check:i18n`), marquer le sprint avec `Terminé ? = true` et `Sprint actif = false`.
   - **Échéanciers & Dates sur les Epics** : Renseigner systématiquement `Échéancier planifié` (start / end) sur les Epics, et basculer la `Phase` à `Done` ou `Version définitive` à la livraison. Pour les Epics en étude, maintenir la phase `Phase d'étude` avec dates prévisionnelles et priorités explicites.

5. **Maintenance des Bugs & Retouches UI vs Consolidation Git** :
   - Les micro-ajustements UI (boutons, marges, fixes cosmétiques) vont dans `Database - Bugs` (`Amélioration / Retouche UI`).
   - Tout bug résolu par un fix ou vérifié conforme en CI doit être immédiatement passé à `Corrigé` dans Notion.
   - **Consolidation Git vs Suivi des Tâches** :
     - Pendant les itérations sur la branche de feature, des commits de fix peuvent exister (`fix: adjust padding`, `fix: typo`).
     - Lors du merge ou squash final sur `main`, pour garder un arbre git épuré tout en préservant le suivi :
       - Le commit consolidé ou la PR conserve dans son message l'identifiant des bugs ou tâches corrigés (ex: `feat(settings): ... (closes TGLA-083, fixes BUG-12)`).
       - Ainsi, `notion-sync` et l'historique Notion conservent 100% de la traçabilité même si les commits intermédiaires ont été condensés.
- **Nouvelle feature structurante** : créer/mettre à jour `FEAT-[KEY]-[nom].md` dans `02-Features/`.
- **Choix architectural** : créer un `ADR-[date]-[titre].md` dans `03-Decisions/`.
- **Changement API d'un service** : mettre à jour le codemap correspondant dans `06-Summaries/`.

### Protocole maintenance MCP Memory (`glassfolio.json`)

Le graphe Memory persisté dans `$HOME/Developpement/memory/glassfolio.json` doit être maintenu à jour :

- **Nouveau module/service/page/composant** : `create_entities` avec type, fichier source, exports, dépendances.
- **Nouvelle dépendance entre modules** : `create_relations` (ex: `PageX depends_on ServiceY`).
- **Modification d'API ou d'interface** : `add_observations` sur l'entité concernée.
- **Suppression de module** : `delete_entities` ou `delete_relations` pour les entrées obsolètes.
- **Après changements majeurs** : `read_graph` pour vérifier la cohérence du graphe.

> ⚠️ Ne jamais lire, modifier ou créer d'autres fichiers dans `$HOME/Developpement/memory/` — seul `glassfolio.json` est géré par ce projet.

### Protocole Git, Branching & DevSecOps (SDLC)

Cycle de vie de développement logiciel (SDLC) du projet, pour garantir la traçabilité et l'auditabilité de chaque livraison :

1. **Deux branches permanentes : `develop` (test) et `main` (production)** :
   - `develop` est rattachée sur Vercel à un domaine de branche **stable** (`dev-showcase.glassfolio.dev` et `dev-app.glassfolio.dev`) : c'est l'environnement de test en conditions réelles (Google OAuth, Turnstile, Supabase y sont déclarés une seule fois). **Elle n'est jamais supprimée.**
   - `main` est une branche protégée réservée exclusivement aux versions de production, alimentée uniquement depuis `develop`.
   - **Interdiction formelle de commiter directement sur `develop` ou `main`** : on y entre uniquement par une **pull request** : branche de travail vers `develop`, ou `develop` vers `main` (promotion).
   - **Toute fusion passe par une pull request GitHub** (depuis le 18/12/2026), **uniquement lorsque l'utilisateur demande clairement le merge** ; jamais de `git merge` + `git push` direct vers `develop` ou `main`. Le push d'une branche de travail sur `origin` reste libre.
     - **Vers `develop`** : l'agent ouvre la PR, attend que sa CI soit verte, puis **la fusionne lui-même** avec `gh pr merge <n> --merge --subject "merge: integrate <branche> into develop" --delete-branch`. CI rouge = pas de fusion : corriger, repousser, attendre.
     - **Vers `main` (production)** : l'agent prépare et ouvre la PR, attend la CI, puis **s'arrête** : c'est l'utilisateur qui fusionne (la protection de `main` exige une validation). Jamais de `gh pr merge --admin` ni d'autre contournement de cette protection.
   - **Aucune attribution IA** : jamais de ligne `Co-Authored-By: Claude …` (ni d'un autre assistant) dans les commits, ni de mention « Generated with … » dans les PR. Le dépôt est public : seul l'utilisateur apparaît comme contributeur.
   - Toute tâche (`TGLA-XXX`), refactorisation ou correction **doit obligatoirement démarrer par la création et la bascule sur une branche dédiée, créée depuis `develop` à jour** (depuis `main` seulement pour un hotfix de production) :
     - `feat/tgla-XXX-<short-slug>`
     - `fix/tgla-XXX-<short-slug>`
     - `chore/tgla-XXX-<short-slug>`

2. **Gestion des Branches, Consolidation des Commits & Zéro Pollution Distante** :
   - Tout commit sur la branche de travail doit suivre le standard Conventional Commits : `feat(scope): message`, `fix(scope): message`, `test(scope): message`, etc.
   - **Cycle d'itération sur la branche** : L'IA a l'entière liberté de créer des commits intermédiaires ou correctifs sur la branche dédiée afin de valider localement et déclencher les workflows CI GitHub Actions.
   - **Consolidation obligatoire avant merge dans `develop` (Squash en 1 seul commit avec traçabilité Notion complète)** :
     - Le squash vaut pour **toutes** les branches de travail, grosses features comme micro-corrections : chacune entre dans `develop` sous la forme d'un seul commit. C'est ce qui rend ensuite une feature promouvable seule vers `main` (cf. point 5).
     - Lorsque l'utilisateur demande explicitement le merge dans `develop`, l'ensemble des commits intermédiaires, micro-ajustements cosmétiques ou essais de la branche de feature doivent impérativement être **consolidés / squashe en un seul commit atomique et auto-suffisant** représentant la livraison complète et fonctionnelle.
     - **Préservation intégrale des identifiants Notion dans le message de commit consolidé** :
       - Le titre et le corps du commit squashed unique **DOIVENT impérativement citer TOUS les identifiants de tâches (`TGLA-xxx`) et bugs (`BUG-xxx`)** concernés par la branche :
         ```gitcommit
         feat(epic-XX): description synthétique de la fonctionnalité (TGLA-097, TGLA-098, TGLA-099, TGLA-100)

         Closes TGLA-097
         Closes TGLA-098
         Closes TGLA-099
         Closes TGLA-100
         ```
       - Le workflow CI GitHub Actions `notion-sync` (`scripts/notion-sync.mjs`) extrait automatiquement l'ensemble de ces clés `TGLA-*`, passe chacune de ces tâches à `Fait` dans Notion et lie directement l'URL et le hash du commit squashed final.
       - Ainsi, **l'historique Git sur `main` reste 100% linéaire et propre**, et **100% de la traçabilité Notion est préservée** vers ce commit de livraison unique.
     - **Nouveautés publiques (changelog) : uniquement à la promotion vers `main`, jamais à l'intégration dans `develop`** : les commits squashés de `develop` ne touchent ni `src/constants/changelog.ts` ni `locales/{en,fr}/changelog.json` ni `src/constants/roadmap.ts` (on itère, on ajuste, on corrige sans créer de version). C'est le commit de promotion qui rédige les nouveautés : tant que la release en cours n'est pas publiée, **on enrichit sa version existante** (la plus haute du changelog) au lieu d'en ouvrir une nouvelle ; une nouvelle version n'est créée que si l'utilisateur annonce une nouvelle release. Les points forts sont typés `new`/`improved` et rédigés pour l'utilisateur (bénéfices, pas de détail technique ni de correctif de sécurité). `tests/unit/constants/changelog.test.ts` vérifie l'ordre, l'unicité des versions et la parité EN/FR. La page `/roadmap` (`src/constants/roadmap.ts`) se met à jour au même moment, sans jamais y lister de sujet sécurité.
     - **Forme du merge (pull request)** : lorsque l'utilisateur demande de « merger », l'agent :
       1. rebase la branche sur `develop` à jour et **squashe ses commits en un seul** (même message que ci-dessus, tous les `TGLA-xxx` / `BUG-xxx` et les lignes `Closes`), puis la repousse (`git push --force-with-lease`, autorisé sur une branche de travail uniquement) ;
       2. ouvre la PR vers `develop` : titre = titre du commit squashé, corps = modèle de PR rempli (résumé, tâches `Closes TGLA-xxx`, 6 gates, captures si l'interface change) ;
       3. attend que la CI de la PR soit verte, met Notion à jour (lien de la PR et hash du commit), puis fusionne la PR (commande ci-dessus) et constate que `develop` contient le commit de merge ; la CI de `develop` qui suit doit être verte, elle aussi.
     - La fusion se fait toujours en **commit de merge** (`--merge`, « Create a merge commit ») (jamais « Squash and merge » ni « Rebase and merge » : la branche n'a déjà qu'un commit, et la promotion vers `main` reprend ce commit tel quel). Résultat sur `develop` : un commit de merge dont le second parent est l'unique commit de la feature. **Jamais de fast-forward.**
     - Une branche empilée sur une autre (ex. epic qui dépend d'un epic non fusionné) attend que la première PR soit fusionnée, puis est rebasée sur `develop` avant d'ouvrir sa propre PR.
   - **Nettoyage drastique des branches distantes** : dès que la PR est fusionnée, la branche distante est supprimée (`--delete-branch` de `gh pr merge`, ou `git push origin --delete <branch>` pour une PR fusionnée par l'utilisateur). Seules `main` et `develop` sont permanentes ; aucune branche orpheline ou obsolète ne doit polluer le dépôt distant.

3. **Garantie 6-Gates Pré-Merge (Local)** :
   - Avant d'ouvrir une PR, les 6 gates doivent impérativement passer à 100% en local :
     - `npm run check:types`
     - `npm run lint`
     - `npm run check:i18n`
     - `npm run check:standards`
     - `npm run test:security`
     - `npm test`

4. **Attente & Validation Obligatoire de la CI/CD GitHub Actions (Distant)** :
   - Dès qu'un commit ou une PR est poussé sur GitHub (`git push`), l'agent IA **a l'obligation stricte d'attendre et vérifier l'exécution des workflows GitHub Actions**.
   - Il est formellement interdit de clore une intervention tant que les checks CI distants ne sont pas terminés et passés avec succès (`success` / vert).
   - En cas d'échec du runner distant (différence d'environnement, timeout, cache), l'agent doit inspecter les logs, corriger le code sur la branche, re-pousser et attendre à nouveau la validation complète de la CI.

5. **Promotion `develop` → `main` (production)** :
   - Uniquement sur demande explicite de l'utilisateur, et uniquement pour du travail **déjà testé sur `dev-showcase.glassfolio.dev` et `dev-app.glassfolio.dev`**.
   - **Tout `develop` est prêt** : une branche `release/vX.Y.Z` issue de `develop` porte le commit du changelog et de la roadmap, puis une **PR `release/vX.Y.Z` → `main`** titrée `merge: promote develop into main (vX.Y.Z)`, que l'utilisateur fusionne lui-même avec « Create a merge commit ». **Jamais de squash de `develop`** (les deux branches divergeraient durablement).
   - **Seulement certaines features sont prêtes** : chaque feature étant un commit unique sur `develop`, la reprendre avec `git cherry-pick -x <hash>` sur une branche `release/…` issue de `main`, puis PR vers `main`. Citer les `TGLA-xxx` / `BUG-xxx` correspondants dans la PR.
   - **Resynchronisation obligatoire** : juste après, une PR `main` → `develop` titrée `merge: resync main into develop`, que l'agent fusionne avec un commit de merge une fois sa CI verte, pour éviter toute dérive ; un hotfix fait sur `main` suit le même chemin.
   - Les 6 gates locales et la CI distante doivent être vertes avant la promotion ; la synchro Notion et le changelog public (voir règle ci-dessus) se font à ce moment-là.

### Règles tokens / latence

- Toujours préférer une requête MCP structurée à la lecture brute de fichiers.
- Interroger `memory` en premier, puis `obsidian`, puis le code source si la réponse n'y est pas.
- **Changements minimaux** : éviter les refactors esthétiques (renommages, formatage massif) non demandés.
- **Validation** : après changement, vérifier TypeScript et cohérence i18n (clés EN+FR).

---

## Zones sensibles

| Zone | Pourquoi | Règle |
|------|----------|-------|
| `AI_CODING_STANDARDS.md` | Référence architecturale | Toujours prioritaire |
| `src/index.css` + `tailwind.config.ts` | Tokens (variables CSS par thème) ; `tailwind.config.ts` en dérive **automatiquement** (`--color-x`→`bg-x`/`text-x`/…, `--text-x`, `--bg-x`, `--border-x`) | Déclarer une couleur **une seule fois**, comme variable dans `src/index.css` (dans `:root` et les thèmes) ; ne jamais la lister dans `tailwind.config.ts` (test `tailwindTheme`) |
| `index.html` | Entrée HTML | Aucun `<script src>` tiers (vérifié par test) |
| `locales/` | Source de vérité des textes | Ne jamais supprimer une clé sans rechercher ses usages |
| `src/services/` | Contrat data & futur InstantDB | Ne pas casser les interfaces ; pas de `localStorage` depuis les composants |
| `src/context/AuthContext.tsx` | Gestion thèmes + préférences | Respecter le mécanisme `data-theme` + `.dark` |

---

## Commandes de développement
 
- `npm install` : installer les dépendances (installe automatiquement le hook pre-commit)
- `npm run dev` : lancer le serveur local (port 3000)
- `npm run check:theming` : valider la conformité des tokens visuels et micro-primitives
- `npm run check:standards` : valider l'ensemble des standards visuels, d'architecture, de sécurité et zéro fuite de chemin
- `npm run check:types` : validation TypeScript stricte (tsc)
- `npm run check:i18n` : contrôle d'exhaustivité des clés i18n FR/EN
- `npm run desktop:dev` / `desktop:dist` / `desktop:smoke` : application de bureau (`desktop/`, dépendances propres : `npm run desktop:install`)
- `npm run precommit:check` : bouclier de sécurité local exécuté avant chaque git commit
- `npm run test:security` : exécuter les tests de sécurité (Vault E2EE, guardrails AI, RBAC)
- `npm test` : exécuter la suite de tests unitaires (Vitest)
- `npm run build` : build de prod
- `npm run preview` : prévisualisation du build

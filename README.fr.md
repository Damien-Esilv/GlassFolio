<div align="center">

<img src="public/logo.svg" alt="GlassFolio" width="96" height="96" />

# GlassFolio

**Votre patrimoine, chiffré de votre côté. Auto-hébergé ou dans le cloud.**

Un tableau de bord patrimonial qui garde vos données chiffrées, prépare votre déclaration avec un moteur fiscal modulaire (règles françaises et britanniques intégrées) et tourne sur votre machine ou dans le cloud géré.

[![CI](https://img.shields.io/github/actions/workflow/status/Damien-Esilv/GlassFolio/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/Damien-Esilv/GlassFolio/actions/workflows/ci.yml)
[![Licence : PolyForm Noncommercial](https://img.shields.io/badge/licence-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)
[![Node 22](https://img.shields.io/badge/node-22.x-339933?logo=nodedotjs&logoColor=white)](package.json)
[![Bureau](https://img.shields.io/badge/bureau-macOS%20%7C%20Windows%20%7C%20Linux-informational?logo=electron&logoColor=white)](#-application-de-bureau)
[![Docker](https://img.shields.io/badge/auto--h%C3%A9bergement-Docker-2496ED?logo=docker&logoColor=white)](#-auto-hébergement-avec-docker)
[![i18n : EN | FR](https://img.shields.io/badge/i18n-EN%20%7C%20FR-informational)](locales)

[English](README.md) · **Français**

[**Site**](https://glassfolio.dev) · [**Application de bureau**](#-application-de-bureau) · [**Auto-héberger**](#-auto-hébergement-avec-docker) · [**Feuille de route**](https://glassfolio.dev/roadmap) · [**Nouveautés**](https://glassfolio.dev/changelog)

[Fonctionnalités](https://glassfolio.dev/fr/features) · [Synchronisation](https://glassfolio.dev/fr/sync) · [Sécurité](https://glassfolio.dev/fr/security) · [IA](https://glassfolio.dev/fr/ai) · [Local ou cloud](https://glassfolio.dev/fr/local-cloud) · [FAQ](https://glassfolio.dev/fr/faq)

<br />

<img src="public/screenshots/readme-hero.webp" alt="Tableau de bord GlassFolio devant la vue d'ensemble du cash flow et son diagramme de Sankey" width="960" />

</div>

---

## Pourquoi GlassFolio

1. **Chiffré avant de quitter votre navigateur.** Transactions, positions, objectifs et secrets vivent dans un coffre côté client : AES-256-GCM, avec des clés dérivées de votre mot de passe maître par PBKDF2 (600 000 itérations) et HKDF. Un serveur ne voit jamais que du texte chiffré.
2. **Bureau, auto-hébergé ou cloud, à vous de choisir.** Installez l'application de bureau sur Mac, Windows ou Linux, ou démarrez un conteneur Docker durci sur votre machine ou votre NAS en une commande : sans compte ni télémétrie dans les deux cas. Ou utilisez la version cloud gérée : rien à installer, synchronisée sur vos appareils. Même application, même chiffrement.
3. **Un moteur fiscal par pays.** La France et le Royaume-Uni sont intégrés : comparez le PFU et le barème progressif sur vos chiffres réels, et recopiez les cases des formulaires 2042, 2042-C, 2086 et 3916, ou SA100 et SA108. Les règles sont isolées par juridiction pour accueillir de nouveaux pays.
4. **Un assistant IA qui demande d'abord.** Interrogez votre portefeuille en langage naturel, avec un modèle local (Ollama) ou votre propre clé d'API. 65 outils sont exposés à l'assistant intégré et aux clients MCP externes, et toute action qui modifie des données financières exige votre approbation explicite.
5. **Importez votre historique, puis gardez-le à jour.** Importez les exports CSV de vos courtiers et banques avec mappage des colonnes, aperçu en direct, protection contre les doublons et annulation en un clic. Ou laissez vos courtiers, wallets crypto et banques françaises se synchroniser seuls, en lecture seule.
6. **Voyez où va votre argent.** Une section cash flow suit vos revenus et vos dépenses : un Sankey de votre mois, des catégories, les paiements récurrents, des budgets et une prévision de fin de mois.

## ✨ Fonctionnalités

### Portefeuille et marchés
- Suivi multi-actifs : actions, ETF, crypto, liquidités et épargne, regroupés par classe d'actifs, établissement et compte (PEA, CTO, assurance-vie, wallets…).
- Positions avec quantité, prix de revient moyen, valorisation et plus-values latentes, ainsi que P&L réalisé et non réalisé.
- Cours de marché via Yahoo Finance et CoinGecko, conversion multi-devises, repli hors ligne propre.
- Registre complet des transactions (achats, ventes, dividendes, frais, dépôts, retraits) avec filtres et recherche.

### Cash flow
- Vue d'ensemble du mois : cash disponible, entrées et sorties, taux d'épargne et barres mois après mois.
- Un diagramme de Sankey de vos revenus jusqu'aux impôts, à l'épargne et à chaque catégorie de dépense.
- Des catégories avec sous-catégories et règles (mot, montant, compte), une vue de la répartition, et la liste complète des opérations à recatégoriser, modifier ou saisir à la main.
- Paiements récurrents et abonnements détectés sur six mois, avec un calendrier du mois et des alertes à chaque nouvel abonnement ou hausse de prix.
- Budgets mensuels par catégorie avec jauges et alerte de dépassement, et une prévision du solde de fin de mois (opérations à venir, récurrents attendus, dépense variable moyenne).
- L'assistant IA propose une catégorie pour les opérations non classées, et vous validez.
- Les opérations bancaires viennent de Woob, ou d'un import dédié : CSV (colonnes débit/crédit, catégorie), OFX, relevé PDF lu par l'assistant, ou saisie manuelle.

Plus de détails sur la [page des fonctionnalités](https://glassfolio.dev/fr/features).

### Synchronisation automatique
- **Courtiers et plateformes d'échange** via SnapTrade Personal, avec vos propres clés d'API SnapTrade : Interactive Brokers, Trading 212, DEGIRO, eToro, Binance, Kraken, Coinbase et les autres que vous reliez sur le portail de SnapTrade. Les requêtes sont signées dans votre navigateur ; la clé ne le quitte jamais.
- **Wallets crypto**, en lecture seule : soldes et opérations à partir des adresses publiques Bitcoin (ou une xpub, ypub, zpub), Ethereum, Arbitrum, Base, Optimism, Polygon, Avalanche, Solana et THORChain. Rien qui permette de dépenser n'est jamais demandé.
- **Banques françaises** via [Woob](https://woob.tech) (open source), sur votre propre machine : positions de votre PEA, compte-titres, assurance-vie et PER, solde et opérations de vos comptes courants et livrets. Woob tourne uniquement dans l'[application de bureau](#-application-de-bureau) et dans [Docker](#banques-françaises-woob-optionnel), pas dans la version cloud.
- Les synchronisations tournent dans votre onglet ouvert et déverrouillé : clés et adresses restent chiffrées dans votre coffre, jamais stockées sur un serveur. Chaque synchronisation passe par le même chemin qu'un import (protection contre les doublons, annulation).

Plus de détails sur la [page synchronisation](https://glassfolio.dev/fr/sync).

### Analyses
- Performance dans le temps, comparaison à des indices et courbes rebasées (base 100), jusqu'à 8 séries dont les couleurs ne se confondent jamais avec celles des gains et pertes.
- Analyse des frais d'ETF : coûts récurrents et effet cumulé sur plusieurs décennies, plus comparaison d'ETF côte à côte.
- Objectifs financiers avec suivi de progression, et système de progression d'investisseur (rangs, quêtes, séries).

### Moteur fiscal
- La **France** et le **Royaume-Uni** (Angleterre, pays de Galles, Irlande du Nord), chacun avec ses règles, ses années fiscales, ses formulaires et ses échéances. De nouvelles juridictions s'ajoutent au même pipeline.
- Chaque taux vient d'un registre versionné qui cite sa source officielle, comparé chaque semaine à OpenFisca et GOV.UK. Les taux sont livrés avec chaque version : l'app n'en télécharge aucun.
- Aide déclarative : les cases à recopier (**2042**, **2042-C**, **2086**, **3916**…, ou **SA100**, **SA108**, **SA106**), chaque chiffre expliqué pas à pas, ce qui manque, et un export PDF, CSV ou JSON.
- PFU ou barème progressif, plus-values crypto sur l'ensemble du portefeuille (France), rattachement du jour même, des 30 jours et Section 104 (Royaume-Uni).
- Fiches de paie, P60 et P45 lus sur votre appareil ; pistes pour payer moins triées selon ce que vous détenez ; un guide avec ses sources officielles.
- Prix de revient calculé sur un registre commun, avec une méthode au choix.

> GlassFolio fournit des estimations et un accompagnement pédagogique. Ce n'est pas un conseil fiscal ou en investissement certifié.

### Import et sauvegarde
- Préréglages qui détectent automatiquement les exports Binance, Bitget, Bitpanda, BoursoBank, Trade Republic, Coinbase, Kraken, Revolut et GlassFolio, et une étape de mappage par colonne pour tout le reste.
- Mode historique et mode instantané (snapshot), import de liquidités dédié, détection des doublons et annulation par lot.
- Sauvegarde JSON complète, et assistant de fusion qui prévisualise les changements avant de toucher à vos données.

### IA et MCP
- Assistant intégré avec streaming, blocs de raisonnement visibles et cartes d'approbation pour les actions sensibles.
- Modèles locaux via Ollama (aucune donnée ne quitte votre machine), ou OpenAI, Anthropic, Google Gemini, OpenRouter et Groq avec des clés stockées dans votre coffre chiffré.
- Des garde-fous masquent les secrets (clés, codes de récupération, graines TOTP) avant que quoi que ce soit n'atteigne un modèle.
- Un [pont MCP](mcp-server/index.mjs) : Claude Code, Codex, Cursor, Antigravity et les autres clients MCP appellent les outils de l'application sur vos propres données, via votre onglet ouvert et déverrouillé, et chaque modification attend votre accord. Un serveur local (Docker ou `npm run dev`) l'inclut sur `/mcp` ; pour GlassFolio en ligne, lancez-le sur votre ordinateur avec `npm run mcp -- serve`. Voir la [documentation](https://glassfolio.dev/fr/docs).

### Sécurité et confidentialité
- Mots de passe évalués selon les recommandations NIST SP 800-63B, double authentification TOTP avec codes de secours, passkeys WebAuthn et clé de récupération d'urgence.
- Coffre de secrets chiffré et journal d'audit de sécurité chiffré en ajout seul.
- Content-Security-Policy stricte (`script-src 'self'`, Trusted Types), aucun script tiers.

### Expérience
- Treize thèmes : clair, sombre et nuit, plus dix débloqués en progressant. Anglais et français, 26 espaces de noms de traduction.
- Des jetons de couleur sémantiques partout : modifier un jeton se répercute sur tous les écrans et graphiques.

## 📸 Captures d'écran

<table>
  <tr>
    <td width="50%"><img src="public/screenshots/fr/dashboard.webp" alt="Tableau de bord" /><br /><sub><b>Tableau de bord</b> : patrimoine, répartition, cash flow et budgets</sub></td>
    <td width="50%"><img src="public/screenshots/fr/positions.webp" alt="Positions" /><br /><sub><b>Positions</b> : lignes par compte et classe d'actifs</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/fr/cashflow.webp" alt="Cash flow" /><br /><sub><b>Cash flow</b> : entrées et sorties, taux d'épargne, mois après mois</sub></td>
    <td width="50%"><img src="public/screenshots/fr/cashflow-flows.webp" alt="Sankey du cash flow" /><br /><sub><b>Flux</b> : de vos revenus aux impôts, à l'épargne et aux dépenses</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/fr/analytics.webp" alt="Performance" /><br /><sub><b>Performance</b> : comparaison à un indice dans le temps</sub></td>
    <td width="50%"><img src="public/screenshots/fr/fees.webp" alt="Frais" /><br /><sub><b>Frais</b> : coût annuel et cumulé de chaque fonds</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/fr/tax.webp" alt="Moteur fiscal" /><br /><sub><b>Moteur fiscal</b> : PFU ou barème, assistant Cerfa</sub></td>
    <td width="50%"><img src="public/screenshots/fr/import.webp" alt="Import" /><br /><sub><b>Import</b> : formats de courtiers, mappage des colonnes, aperçu en direct</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/fr/connections.webp" alt="Connexions" /><br /><sub><b>Connexions</b> : courtiers, wallets crypto et banques françaises synchronisés en lecture seule</sub></td>
    <td width="50%"><img src="public/screenshots/fr/ai-assistant.webp" alt="Assistant IA" /><br /><sub><b>Assistant IA</b> : réponses tirées de vos données</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="public/screenshots/fr/progress.webp" alt="Progression" /><br /><sub><b>Progression</b> : objectifs d'épargne, rangs et quêtes</sub></td>
  </tr>
</table>

## 🖥️ Application de bureau

GlassFolio existe aussi en vraie application de bureau pour macOS, Windows et Linux (Electron) : sa propre fenêtre, sans Docker ni terminal. Elle lance le même serveur local que l'image Docker, sur un port de boucle locale fixe (`3790`, pour pouvoir tourner à côté de Docker), et garde votre coffre dans le dossier de données de l'application. L'application web, sa CSP, l'API du coffre, le proxy de cours et le pont MCP restent inchangés.

- **Installer** : téléchargez l'installateur de votre système depuis la [dernière version](https://github.com/Damien-Esilv/GlassFolio/releases/latest) (ou la [page de téléchargement](https://glassfolio.dev/fr/download)) : `GlassFolio-mac-arm64.dmg` / `GlassFolio-mac-x64.dmg`, `GlassFolio-win-x64.exe`, `GlassFolio-linux-x64.AppImage` / `.deb`. Chaque version liste le SHA-256 de chaque fichier dans `SHA256SUMS.txt`.
- **Première ouverture** : l'application n'est pas encore signée avec un certificat développeur payant, le système demande donc une confirmation unique. macOS : Réglages Système > Confidentialité et sécurité > « Ouvrir quand même » (clic droit > Ouvrir sur macOS 14 et antérieur). Windows : « Informations complémentaires » > « Exécuter quand même ». AppImage Linux : faites d'abord un `chmod +x`.
- **Mises à jour** : au démarrage puis toutes les quelques heures (désactivable dans Réglages > Application de bureau), l'application demande à GitHub la dernière version et vous la propose ; rien n'est installé sans votre clic. Le manifeste de mise à jour est signé (ed25519) et chaque téléchargement est comparé à son SHA-512 avant installation. Sur macOS, où aucune signature Apple n'est disponible, l'application télécharge elle-même la nouvelle version, se remplace et redémarre.
- **La construire vous-même** : `npm run desktop:install`, puis `npm run desktop:dev` (lancer) ou `npm run desktop:dist` (installateurs dans `desktop/release/`).
- **Publier** (mainteneur) : lancez une fois `npm --prefix desktop run generate-update-key`, commitez la clé publique affichée dans `desktop/update-public-key.mjs` et stockez la clé privée dans le secret GitHub `UPDATE_SIGNING_KEY`. Pousser un tag `vX.Y.Z` lance le workflow `Desktop app`, qui construit les trois plateformes et remplit une version **brouillon** à relire puis publier.

## 🐳 Auto-hébergement avec Docker

Docker fait tourner deux conteneurs : l'application (serveur, interface, pont MCP) et son module des banques françaises (Woob), qui reste inactif tant que vous ne reliez pas de banque. Les enregistrements de votre coffre sont stockés sur un volume Docker. Deux façons de les obtenir, même résultat :

### Démarrage rapide : les images publiées (ni clone ni Node.js)

Chaque version GitHub publie les images sur GitHub Container Registry, chacune pour Intel/AMD et ARM (Apple Silicon, Raspberry Pi) : Docker prend celle de votre machine.

```bash
mkdir glassfolio && cd glassfolio
curl -fsSLO https://github.com/Damien-Esilv/GlassFolio/releases/latest/download/compose.yaml
docker compose up -d
```

Ouvrez <http://localhost:3780>, créez votre mot de passe maître, et c'est prêt.

Tout vient d'un seul paquet, [`ghcr.io/damien-esilv/glassfolio`](https://github.com/Damien-Esilv/GlassFolio/pkgs/container/glassfolio), et le fichier compose récupère ses deux images : il n'y a rien à choisir.

| Étiquette | Contenu |
|---|---|
| `latest`, `X.Y`, `X.Y.Z` | L'application : serveur, interface, pont MCP. |
| `latest-woob`, `X.Y-woob`, `X.Y.Z-woob` | Le module des banques françaises (Woob), inactif tant que vous ne reliez pas de banque. |

Pour figer une installation, définissez `GLASSFOLIO_VERSION=1.1.0`, ou une référence complète avec son empreinte dans `GLASSFOLIO_IMAGE` et `GLASSFOLIO_WOOB_IMAGE` (les empreintes sont listées dans le workflow de publication). Les images sont signées avec cosign (sans clé), avec leur SBOM et la provenance de la construction :

```bash
cosign verify ghcr.io/damien-esilv/glassfolio:latest \
  --certificate-identity-regexp '^https://github.com/Damien-Esilv/GlassFolio/.github/workflows/docker-publish.yml@' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

### Ou construire les images vous-même

```bash
git clone https://github.com/Damien-Esilv/GlassFolio.git && cd GlassFolio && npm run docker:up
```

`npm run docker:up` (Node 22 sur l'hôte) vérifie vos réglages réseau, construit les deux images depuis le code sur votre machine et lance les deux mêmes conteneurs.

Pour explorer le compte de démonstration à la place, placez `GLASSFOLIO_DEMO=1` devant la commande de démarrage : l'application s'ouvre directement sur la démo (elle n'est jamais proposée sinon).

```bash
docker compose logs -f glassfolio   # suivre les journaux (ou npm run docker:logs)
docker compose down                 # arrêter les conteneurs (vos données sont conservées)
npm run docker:smoke                # depuis le code : construire un conteneur jetable et le vérifier de bout en bout
```

### Configuration

Définissez ces variables dans un fichier `.env` à côté de `compose.yaml` (ou dans `docker/docker.env` si vous construisez depuis le code), ou dans votre shell. Les secrets, comme le jeton d'accès, vont dans votre shell, jamais dans un fichier.

Pour changer le port local (par exemple si `3780` est déjà utilisé), définissez `GLASSFOLIO_PORT`, ou passez-le directement en ligne de commande :

```bash
GLASSFOLIO_PORT=8080 docker compose up -d
```

| Variable | Défaut | Rôle |
|---|---|---|
| `GLASSFOLIO_PORT` | `3780` | Port de l'hôte sur lequel l'application est publiée. |
| `GLASSFOLIO_BIND` | `127.0.0.1` | Adresse d'écoute de l'hôte. Toute valeur autre que loopback expose GlassFolio à votre réseau et exige un jeton. |
| `GLASSFOLIO_DATA` | volume nommé `glassfolio-data` | Dossier de l'hôte où stocker les données à la place du volume (accessible en écriture par l'uid 1000). |
| `GLASSFOLIO_ALLOWED_HOSTS` | vide | Noms de domaine, séparés par des virgules, autorisés à joindre l'API du coffre derrière un reverse proxy. `localhost` et les adresses IP fonctionnent toujours. |
| `GLASSFOLIO_ACCESS_TOKEN` | vide | Mot de passe de connexion (HTTP Basic, utilisateur `glassfolio`). Au moins 16 caractères, obligatoire dès que `GLASSFOLIO_BIND` n'est pas loopback. |
| `GLASSFOLIO_CSP_CONNECT_SRC` | vide | Origines supplémentaires que la page peut appeler, séparées par des espaces (par exemple un Ollama distant). |

### L'exposer sur votre réseau

GlassFolio refuse de démarrer sur une adresse non loopback sans jeton (l'application le vérifie elle-même, comme `npm run docker:up`) :

```bash
GLASSFOLIO_BIND=0.0.0.0 GLASSFOLIO_ACCESS_TOKEN=$(openssl rand -hex 16) docker compose up -d
```

Le navigateur demande alors une fois un identifiant : utilisateur `glassfolio`, mot de passe = le jeton. Le point d'accès `/health` reste ouvert pour la vérification de santé du conteneur. HTTP Basic n'est pas chiffré : sur un réseau non fiable, placez un reverse proxy TLS devant et listez son domaine dans `GLASSFOLIO_ALLOWED_HOSTS`.

### Vos données, sauvegarde et restauration

En mode local, le volume du serveur est la source de vérité : les enregistrements du coffre y sont stockés, chiffrés de bout en bout. Le navigateur ne garde que des préférences (thème, langue, consentement), donc vider le cache ou ouvrir un autre navigateur ne fait rien perdre. Il suffit de déverrouiller le coffre avec votre mot de passe maître. Si deux navigateurs modifient au même moment, la dernière écriture de chaque enregistrement l'emporte.

Docker Compose préfixe le volume avec le nom du projet : `glassfolio` avec `compose.yaml`, et le nom du dossier en minuscules si vous construisez depuis le code (`glassfolio` si vous avez cloné dans `GlassFolio`). Vérifiez le vôtre avec `docker volume ls`.

```bash
# Sauvegarder
docker run --rm -v glassfolio_glassfolio-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/glassfolio-data.tgz -C /data .
```

```bash
# Restaurer dans le même volume (arrêtez d'abord les conteneurs)
docker compose down
docker run --rm -v glassfolio_glassfolio-data:/data -v "$PWD":/backup alpine \
  sh -c "cd /data && tar xzf /backup/glassfolio-data.tgz"
docker compose up -d
```

L'archive ne contient que des enregistrements chiffrés, mais ce sont tout de même vos données financières : conservez-la en conséquence. L'application propose aussi une sauvegarde JSON complète dans les réglages.

### Mise à jour

```bash
docker compose pull && docker compose up -d   # images publiées
git pull && npm run docker:up                 # construction depuis le code
```

Les conteneurs sont remplacés ; les volumes de données ne sont pas touchés. Chaque version n'est publiée qu'après un test de démarrage des deux images ensemble (conteneurs sains, l'application joint le module bancaire, données conservées quand les conteneurs sont remplacés).

### Revenir à une version précédente

Chaque version publiée reste disponible, et une mise à jour ne touche jamais vos volumes de données. Avant de mettre à jour, sauvegardez le volume de données (voir plus haut). Si une nouvelle version pose problème, revenez à la précédente :

```bash
GLASSFOLIO_VERSION=1.1.0 docker compose up -d
```

Pour rester sur cette version, écrivez `GLASSFOLIO_VERSION=1.1.0` dans le fichier `.env` à côté de `compose.yaml` : `docker compose pull` la garde alors jusqu'à ce que vous la changiez. S'il faut restaurer les données elles-mêmes, restaurez la sauvegarde comme indiqué plus haut. Si vous construisez depuis le code, revenez plutôt au tag de la version : `git checkout v1.1.0 && npm run docker:up`.

Il n'y a pas de retour automatique : Docker Compose redémarre un conteneur qui s'arrête, mais ne change jamais sa version tout seul, vous gardez donc la main sur ce qui tourne.

### IA locale avec Ollama

Dans les réglages, choisissez le fournisseur Ollama et saisissez son adresse (`http://localhost:11434` par défaut). L'appel est fait par votre navigateur : Ollama doit donc autoriser l'origine de l'application (définissez `OLLAMA_ORIGINS`, par exemple `OLLAMA_ORIGINS=http://localhost:3780`). Si Ollama tourne sur une autre machine, ajoutez son origine avec `GLASSFOLIO_CSP_CONNECT_SRC=https://ollama.example.com`. La commande `npm run ollama:proxy` lance un petit proxy CORS local sur le port 11435 si vous en avez besoin.

### Banques françaises (Woob)

BoursoBank, Fortuneo et d'autres banques françaises sont lues par [Woob](https://woob.tech) (open source), depuis votre propre machine : positions de votre PEA, compte-titres, assurance-vie et PER, ainsi que le solde et les opérations de vos comptes courants et livrets. Le module bancaire démarre avec l'application dans les deux façons ci-dessus, rien à ajouter ; il reste inactif tant que vous ne reliez pas de banque.

Reliez ensuite votre banque dans Réglages > Connexions. Vos identifiants bancaires restent chiffrés dans votre coffre et ne sont transmis au worker que le temps d'une synchronisation ; le worker garde la session bancaire (cookies) dans le volume `glassfolio-woob`. Son port n'est jamais publié : seul le conteneur GlassFolio le joint, avec un jeton qu'il écrit au premier démarrage. L'application de bureau embarque le même worker, rien à installer.

- **Banques** : chaque module bancaire de Woob qui se charge (84 aujourd'hui, de BoursoBank et du Crédit Agricole à La Banque Postale et aux assureurs vie), chacun avec le formulaire que décrit son module. BoursoBank est testée sur un vrai compte ; les autres sont marquées « non vérifiée ».
- **Mises à jour** : Woob est épinglé sur un commit (`companions/woob/woob-source.json`). Chaque lundi, le workflow `Woob weekly bump` propose le dernier commit dans une pull request une fois que les tests du worker passent dessus. Réglages > Connexions > Avancé permet de passer une machine sur les derniers modules bancaires de Woob, téléchargés depuis gitlab.com et non vérifiés par GlassFolio (désactivé par défaut, derrière un avertissement).

### Sans les banques françaises

Le module bancaire est optionnel : il vient avec les commandes de base ci-dessus, et si vous n'en voulez pas, démarrez le conteneur de l'application seul. Rien d'autre ne change ; Réglages > Connexions indique alors que les banques françaises ne sont pas disponibles.

```bash
docker compose up -d glassfolio                                              # images publiées
docker compose --env-file docker/docker.env up -d --build glassfolio         # construction depuis le code
```

Nommez `glassfolio` dans chaque commande suivante aussi (`docker compose pull glassfolio`, `docker compose up -d glassfolio`) : un simple `docker compose up -d` relance le module. Pour retirer un module déjà démarré : `docker compose rm -sf woob`.

### Durcissement du conteneur

- Système de fichiers racine en lecture seule, `/tmp` en tmpfs, `cap_drop: ALL`, `no-new-privileges`.
- Exécuté avec l'utilisateur non root `node`, avec des limites de 512 Mo de mémoire et 128 processus.
- Image de base épinglée par empreinte (digest), vérification de santé intégrée.
- Images publiées signées avec cosign (sans clé), avec leur SBOM et la provenance de la construction, et publiées seulement après un test de démarrage des deux conteneurs ensemble.
- Chaîne d'approvisionnement contrôlée en CI/CD : chaque exécution vérifie les épinglages SHA (empreintes Docker, commits des GitHub Actions, intégrité du lockfile npm), puis construit l'image et la teste de bout en bout, persistance des données comprise.
- Écoute sur `127.0.0.1` par défaut ; l'exposition réseau exige un jeton d'accès.
- Une CSP stricte et des en-têtes de sécurité sont envoyés par le serveur lui-même.

## ☁️ Local ou Cloud

GlassFolio est construit une seule fois et existe en deux modes.

| | **Local** (application de bureau / Docker / `npm run dev`) | **Cloud** ([glassfolio.dev](https://glassfolio.dev)) |
|---|---|---|
| Où vivent les données | Enregistrements du coffre sur le volume de votre serveur, source de vérité | Coffre chiffré stocké dans Supabase |
| Comptes | Mot de passe maître, avec TOTP (et codes de secours) et passkeys dans le coffre | Supabase Auth, vérification d'e-mail, TOTP et passkeys |
| Contrôle d'accès | Jeton HTTP Basic optionnel sur le conteneur | Row Level Security par utilisateur |
| Synchronisation automatique | Courtiers (SnapTrade), wallets crypto et banques françaises (Woob) | Courtiers (SnapTrade) et wallets crypto |
| Qui peut lire vos données | Quiconque a votre mot de passe et votre volume | Personne d'autre : le serveur ne détient que du texte chiffré |

Le [site vitrine](https://glassfolio.dev) présente le projet et renvoie vers l'application hébergée.

## 💻 Développement

Prérequis : **Node 22.x** et npm.

```bash
git clone https://github.com/Damien-Esilv/GlassFolio.git
cd GlassFolio
npm install
npm run dev        # http://localhost:3780 (mode local)
```

Pour essayer sans saisir de données, démarrez avec `npm run dev:demo` (ou `GLASSFOLIO_DEMO=1 npm run docker:up`) : l'application s'ouvre sur le compte de démonstration. Un lancement normal ne propose pas de démo. Des exemples de fichiers de courtiers et de relevés bancaires se trouvent dans [`test-data/`](test-data/README.md).

| Script | Rôle |
|---|---|
| `npm run dev` / `dev:demo` / `dev:cloud` | Serveur de développement en mode local / mode local sur le compte démo / mode cloud (Supabase) |
| `npm run build` | Build de production (`build:local`, `build:app`, `build:showcase` pour des cibles précises) |
| `npm run preview` | Prévisualiser le build de production |
| `npm run mcp` | Démarrer le pont MCP (stdio ; `-- serve` pour HTTP) |
| `npm run mcp:catalog` | Régénérer `mcp-server/tools.json` après modification d'un outil IA |
| `npm run docker:up` / `docker:down` / `docker:logs` / `docker:smoke` | Commandes d'auto-hébergement |
| `npm run desktop:install` / `desktop:dev` / `desktop:pack` / `desktop:dist` / `desktop:smoke` | Application de bureau : installer ses dépendances, la lancer, empaqueter un dossier, construire les installateurs, la tester |
| `npm run woob:setup` | Banques françaises en développement : construit `.woob-runtime/` (Python 3.11 à 3.13 requis, Woob à son commit épinglé, tous les modules bancaires) ; relancez-le après une mise à jour de Woob, puis redémarrez `npm run dev` |

## ✅ Qualité et sécurité

Six contrôles doivent passer en local avant toute fusion, et la CI les exécute à chaque push :

```bash
npm run check:types && npm run lint && npm run check:i18n && npm run check:standards && npm run test:security && npm test
```

| Contrôle | Ce qu'il protège |
|---|---|
| `check:types` | TypeScript strict |
| `lint` | ESLint, dont une règle contre le texte d'interface codé en dur |
| `check:i18n` | Chaque clé existe en anglais et en français |
| `check:standards` | Jetons de design, invariants d'architecture, en-têtes de sécurité, chaîne d'approvisionnement, aucun chemin personnel |
| `test:security` | Chiffrement du coffre, authentification, garde-fous IA |
| `npm test` | Tests unitaires et d'intégration (Vitest) |

Choix de conception en matière de sécurité :
- **CSP** : `script-src 'self'`, aucun script en ligne, aucun `eval`. Les en-têtes viennent d'une source unique, `server/securityHeaders.mjs`, partagée par Docker et Vercel et vérifiée par des tests et un test de fumée après déploiement.
- **Trusted Types** : du HTML brut n'est jamais injecté ; les points d'injection passent par des politiques nommées.
- **Chaîne d'approvisionnement** : image Docker épinglée par digest, GitHub Actions épinglées par SHA de commit, paquets npm vérifiés par les empreintes d'intégrité du lockfile.

Vous avez trouvé une vulnérabilité ? Suivez la [politique de sécurité](.github/SECURITY.md) et n'ouvrez pas d'issue publique.

## 🧱 Stack technique et architecture

React 19, TypeScript, Vite, React Router, Tailwind CSS (couleurs issues de variables CSS par thème), Recharts, i18next, Zod, API Web Crypto, Supabase (mode cloud), un serveur Node sans dépendance pour Docker, Vitest.

```
src/
├── pages/        Écrans routés (tableau de bord, positions, fiscalité, import…)
├── components/   Interface réutilisable et boîtes de dialogue de sécurité
├── context/      Authentification, données, thèmes et préférences
├── services/     Couche de données : dépôts, stockage chiffré, import, fiscalité, outils IA, sécurité
└── types/        Types TypeScript partagés
server/           Runtime Node sans dépendance pour Docker (fichiers statiques, API du coffre, proxy de marché)
mcp-server/       Serveur MCP autonome
locales/          Traductions anglaises et françaises
supabase/         Migrations et fonctions edge du mode cloud
```

Les composants ne touchent jamais directement au stockage : ils passent par `src/services/`, qui écrit des enregistrements chiffrés soit sur le volume du serveur (mode local), soit dans Supabase (mode cloud).

## 🤝 Contribuer

Les contributions sont les bienvenues. Lisez d'abord [CONTRIBUTING.md](CONTRIBUTING.md) : il explique comment les contributions sont acceptées et ce qui doit passer avant une pull request. Les conventions du projet sont dans [AGENTS.md](AGENTS.md) et [AI_CODING_STANDARDS.md](AI_CODING_STANDARDS.md).

## 📄 Licence

GlassFolio est **source-available** sous la [PolyForm Noncommercial License 1.0.0](LICENSE). Ce n'est pas du logiciel libre au sens de l'OSI.

- Vous pouvez le télécharger, l'exécuter, l'étudier et le modifier pour tout usage **non commercial**, y compris personnel et auto-hébergé.
- Vous ne pouvez pas l'utiliser commercialement ni le vendre, modifié ou non.
- L'auteur conserve la propriété intellectuelle.

## 🎮 Cheat code

Les thèmes se débloquent en montant de niveau. Pressé ? Ouvrez les Paramètres, cliquez hors d'un champ de texte et tapez :

<kbd>↑</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> <kbd>←</kbd> <kbd>→</kbd> <kbd>B</kbd> <kbd>A</kbd>

- **Sur téléphone** : dans Paramètres > Préférences, touchez 7 fois de suite le titre « Couleurs & Thèmes Déblocables ».
- **Effet** : tous les thèmes sont débloqués sur cet appareil. Votre niveau, votre XP et vos données ne changent pas.
- **Pour annuler** : Paramètres > Préférences, « Revenir à mon niveau ». Seuls les thèmes de votre vrai niveau restent ; si vous en utilisiez un au-dessus, GlassFolio revient à Clair ou Bleu Nuit. Le code reste affiché à cet endroit si vous le voulez à nouveau.

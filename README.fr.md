<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>Une application d’IA open source qui discute, code, cherche sur le Web et utilise votre ordinateur pour vous.</b><br>
  Lancez une tâche de code à votre bureau, puis suivez-la et approuvez-la depuis votre téléphone.
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">Télécharger</a> ·
  <a href="#fonctionnalités">Fonctionnalités</a> ·
  <a href="#démarrage-rapide">Démarrage rapide</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contribuer</a>
</p>

<p align="center">
  <img alt="NeuralGTR Desktop en action : un graphique produit par un modèle sur cet ordinateur, le sélecteur de modèles, une réponse de recherche Web avec ses sources, Code qui corrige deux tests en échec, et Paramètres → Modèles" src="docs/images/demo.gif" width="100%">
</p>

**NeuralGTR** fonctionne avec n’importe quel modèle : un modèle qui tourne sur votre propre ordinateur, votre propre clé pour un fournisseur ou
n’importe quel serveur compatible OpenAI, ou un modèle hébergé. C’est gratuit, privé par défaut, et sans compte.
→ [Orientation du produit](docs/product/direction.md)

## Fonctionnalités

| | |
| --- | --- |
| **Tous les modèles** | Modèles locaux avec llama.cpp, et MLX sur Mac (n’importe quel GGUF de Hugging Face, à la taille qui convient à votre ordinateur, ou ceux qu’Ollama et LM Studio ont déjà ; chargés quand vous les utilisez, et accessibles à votre éditeur via une API locale ; ils lisent les images, parlent et transcrivent ; vos propres versions avec instructions et adaptateurs ; `ngtr launch` lance Claude Code, Codex et d’autres outils de code dessus ; sur un serveur sans l’application avec `ngtr models serve` ou une image Docker), vos propres clés (OpenAI, Anthropic, Gemini, OpenRouter et 40 autres) ou n’importe quel serveur compatible OpenAI. → [Modèles locaux](docs/product/local-models.md) · [Fournisseurs](docs/product/providers.md) |
| **Conversation** | Recherche Web avec citations, fichiers et dossiers joints, projets avec leurs propres fichiers, instructions et mémoire (liés aux dossiers de Code), bases de connaissances de vos propres documents, préréglages de modèles, mémoire d’une conversation à l’autre, graphiques et tableaux dans les réponses, mode vocal, compétences. → [Application Web](docs/product/web.md) · [Recherche](docs/product/search.md) · [Mémoire](docs/product/memory.md) |
| **NeuralGTR Code** | Un agent de code dans un dossier de votre ordinateur : une carte du projet et ses propres commandes de test et de build dès le départ, commandes en bac à sable, diffs et git (blame, conflits, `gh` pour les pull requests et la CI ; les réécritures d’historique sont toujours demandées), mode plan, sous-agents, MCP, plugins depuis npm ou Git, un vrai terminal, mentions de fichiers avec `@` ; aussi `ngtr` dans un terminal, dans Zed ou JetBrains, servi à votre navigateur (`ngtr serve`), et sur des projets via SSH ou dans WSL. → [Code](docs/product/code.md) |
| **Connecteurs** | Notion, Linear, GitHub, Sentry et 40 autres applications en un clic, ou n’importe quel serveur MCP ; et NeuralGTR comme serveur MCP pour Claude et d’autres applications d’IA (`ngtr mcp serve`). → [Connecteurs](docs/product/connectors.md) |
| **Application de bureau** | macOS, Windows et Linux, avec modèles locaux, accès à l’ordinateur et contrôle de l’écran (une application en arrière-plan, ou tout l’écran) ; et aussi un navigateur intégré partagé avec l’agent, des sessions en onglets et en fenêtres, l’aperçu des fichiers, des thèmes et vos propres raccourcis. Une application native, écrite en Rust. → [Télécharger](https://neuralgtr.com/download) · [Bureau](docs/product/desktop-core.md) |
| **Partout ailleurs** | Application Web installable, une extension Chrome, VS Code, et votre téléphone associé à l’ordinateur : suivez Code, ou discutez avec les modèles locaux de votre ordinateur (Local Anywhere), et invitez-y des amis ou une équipe avec une limite quotidienne. → [Extension](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [Téléphone](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **Comptes (facultatifs)** | Clés d’accès, connexion avec Google, synchronisation chiffrée entre appareils, conversations partagées et liens de sessions Code, modèles partagés avec d’autres comptes (votre serveur ou votre clé, avec une limite quotidienne par personne), conversations planifiées, réinitialisation du mot de passe et alertes de sécurité par e-mail. → [Comptes](docs/product/accounts.md) · [Synchronisation](docs/product/sync.md) · [E-mail](docs/product/mail.md) |
| **Hébergement** | Toute la pile sur Modal, avec un GPU qui descend à zéro ; une console d’administration sur son propre hôte avec des statistiques d’utilisation propriétaires. → [Hébergement](docs/operations/hosting.md) · [Administration](docs/product/admin.md) · [Statistiques d’utilisation](docs/product/analytics.md) |

## Démarrage rapide

**[Téléchargez l’application de bureau](https://neuralgtr.com/download)** pour macOS, Windows ou Linux ([vous venez de l’ancienne application ?](https://docs.neuralgtr.com/moving)), ou utilisez NeuralGTR dans le navigateur sur
[neuralgtr.com/app](https://neuralgtr.com/app).

Pour la lancer depuis les sources, il vous faut Node.js. Ajoutez ensuite un modèle dans **Paramètres → Modèles** : votre propre clé d’API, ou un serveur local comme Ollama ou
LM Studio ([Apportez votre propre modèle](docs/product/providers.md)). L’application de bureau fait tourner des modèles locaux et cherche sur le Web sans aucune configuration.

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

`ngtr`, NeuralGTR Code et les conversations dans un terminal (`ngtr login` pour votre compte, `ngtr models add` pour vos propres modèles), s’installe depuis npm ou Homebrew
([ngtr](docs/product/code.md#ngtr)) :

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>Application de bureau, extensions et autres commandes</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop, qui demande aussi Rust : d’abord ce qui tourne derrière sa fenêtre
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # puis l’application
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

Toutes les commandes, avec ce qu’elles font : [AGENTS.md](AGENTS.md#commands). Services facultatifs (recherche Web,
recherche dans les documents, voix) : [Application Web](docs/product/web.md).
</details>

## Documentation

| | |
| --- | --- |
| **[L’application](docs/README.md#the-app)** | application Web, bureau, fournisseurs, recherche, mémoire, comptes, synchronisation, extensions |
| **[Exploitation](docs/README.md#operations)** | hébergement, services, sécurité |
| **[Projet](docs/README.md#project)** | décisions, feuille de route |

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md). Les corrections de bugs et les issues étiquetées [`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22)
sont les plus bienvenues (commencez par [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)) ;
discutez d’abord des travaux plus importants. Les contributeurs signent une fois le [Contributor License Agreement](CLA.md),
lors de leur première pull request. Signalez les problèmes de sécurité en privé : [SECURITY.md](SECURITY.md).

### Contributeurs

Merci à toutes les personnes qui ont amélioré NeuralGTR. → [Tous les contributeurs](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="Les personnes qui ont contribué à NeuralGTR" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## Licence

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE) (`AGPL-3.0-only`). Le nom et le logo NeuralGTR
ne sont pas couverts par la licence : les forks sont les bienvenus sous leur propre nom ([politique de marque](TRADEMARKS.md)).

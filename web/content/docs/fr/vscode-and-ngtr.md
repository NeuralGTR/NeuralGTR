---
title: "ngtr et VS Code"
description: "Discutez et codez dans un terminal avec ngtr, connectez-vous à votre compte, ajoutez vos propres modèles, et ouvrez-le à côté de VS Code, Cursor ou VSCodium."
section: apps
order: 30
reviewed: 2026-12-22
sources: docs/product/code.md#ngtr, docs/product/code.md#in-your-editor-ngtr-acp, docs/product/remote.md#a-server-ngtr-serve, docs/product/remote.md#projects-over-ssh-and-in-wsl, docs/product/vscode.md, docs/product/local-models.md#starting-a-coding-tool-on-your-local-models
translated: c98b357b263fe554
---

`ngtr`, c’est [NeuralGTR Code](/code) dans un terminal : le même agent, les mêmes outils et les mêmes règles de sécurité que dans l’application de bureau, dans le dossier où vous le lancez. Il gère aussi les conversations simples avec `ngtr chat`. L’extension VS Code l’ouvre à côté de votre éditeur.

## Disponibilité

`ngtr` est fourni avec l’application de bureau, ou s’installe seul avec `npm install -g @neuralgtr/ngtr` ou `brew install neuralgtr/tap/ngtr`. Il nécessite Node.js 22 ou plus récent. L’extension VS Code arrive bientôt ; d’ici là, les développeurs peuvent la compiler depuis le [code source](https://github.com/NeuralGTR/NeuralGTR).

## Utiliser ngtr

```bash
ngtr                                 # talk to the agent in this folder
ngtr -p "fix the failing test"       # one task; the reply is printed, then it exits
ngtr -c                              # go on with the last session in this folder
ngtr stats                           # sessions, tokens and cost in this folder
ngtr chat                            # a plain chat with a model (ngtr chat -p "…" for one question)
git diff | ngtr chat "review this"   # piped input goes with the question
```

## Votre compte et vos propres modèles

Par défaut, `ngtr` utilise neuralgtr.com en tant qu’invité, comme l’application dans le navigateur. `ngtr login` le connecte à votre compte dans votre navigateur, pour qu’il utilise les modèles, les clés et le quota de votre compte ; `ngtr logout` le déconnecte. Sa session peut discuter et coder, mais ne peut pas modifier votre compte.

`ngtr models add` ajoute vos propres modèles. `ngtr` les appelle directement depuis votre ordinateur, si bien que leurs clés ne le quittent jamais, et un serveur de modèles sur votre ordinateur fonctionne aussi :

```bash
ngtr models add anthropic                         # asks for your key without showing it
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # every model ngtr can use
```

Options utiles :

| Option | Ce qu’elle fait |
| --- | --- |
| `--model <id>` | Le modèle à utiliser. |
| `--mode <mode>` | `ask` (par défaut), `auto-edit`, `full-auto` ou `plan`. Voir [Autorisations et bac à sable](/code-permissions). |
| `--sandbox` | Lancer les commandes dans le bac à sable. |
| `--server <url>` | Un autre serveur NeuralGTR, par exemple un que vous hébergez. |
| `--standalone` | Sans serveur NeuralGTR : utiliser les clés de fournisseur de votre environnement. |
| `--file <path>` | Joindre un fichier au premier message. |
| `--language <id>` | La langue de `ngtr` pour cette exécution. `/language` dans `ngtr` la change durablement. |

`ngtr -p "…" --output-format json` affiche un seul résultat JSON à la fin, pour les scripts et la CI.

## Vos modèles locaux dans d’autres outils

Quand **API locale pour d’autres applications** est activée dans l’app de bureau, `ngtr launch` démarre un autre outil de code sur un [modèle local](/local-models), sans modifier les réglages de cet outil : Claude Code, Codex, opencode, Copilot CLI, Aider et d’autres. Lancez-le seul pour choisir dans la liste, ou nommez l’outil, comme `ngtr launch codex`. **Utilisez vos modèles dans d’autres applications**, dans **Réglages → Modèles**, montre la même liste avec une commande à copier.

## Dans votre éditeur, un navigateur ou sur un autre ordinateur

`ngtr acp` fait tourner l’agent dans Zed, un IDE JetBrains ou un autre éditeur qui parle l’Agent Client Protocol. Dans l’application de bureau, **Réglages → Code → Utiliser Code dans votre éditeur** contient la configuration à copier.

`ngtr serve` ouvre Code dans un navigateur depuis un ordinateur ou un serveur sans fenêtre. Son terminal affiche l’adresse et un code à usage unique pour autoriser votre navigateur. Il ne répond que sur cet ordinateur, sauf indication contraire.

`ngtr ssh` travaille sur un projet d’un autre ordinateur avec votre propre configuration SSH, et `ngtr wsl` dans une distribution WSL sous Windows. Dans l’application de bureau, utilisez **Ouvrir sur un autre ordinateur** dans Code. On vous demande avant d’y installer quoi que ce soit, et les modèles sont ceux configurés sur cet ordinateur.

```bash
ngtr serve                # ce dossier: http://127.0.0.1:4790
ngtr ssh devbox ~/site    # sur un autre ordinateur
```

## Dans VS Code

Appuyez sur **Cmd+Alt+G** (**Ctrl+Alt+G** sous Windows et Linux), ou lancez **NeuralGTR: Ouvrir ngtr avec ce fichier** depuis la palette de commandes. `ngtr` s’ouvre dans un terminal à côté de l’éditeur, dans le dossier de votre projet, avec le fichier ouvert ou les lignes sélectionnées déjà dans la zone de message.

Il nécessite VS Code 1.146 ou plus récent. Les éditeurs basés sur VS Code, comme Cursor, VSCodium et Windsurf, fonctionnent de la même façon.

Vos modèles locaux peuvent aussi répondre dans le chat de VS Code, grâce à la même extension. Lancez **NeuralGTR: Définir la clé de l’API locale** depuis la palette de commandes et collez la clé affichée par l’app de bureau ; les modèles apparaissent alors dans le sélecteur du chat.

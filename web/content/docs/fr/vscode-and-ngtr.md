---
title: "ngtr et VS Code"
description: "Discutez et codez dans un terminal avec ngtr, connectez-vous à votre compte, ajoutez vos propres modèles, et ouvrez-le à côté de VS Code, Cursor ou VSCodium."
section: apps
order: 30
reviewed: 2026-12-07
sources: docs/product/code.md#ngtr, docs/product/vscode.md
translated: 0d85195359362342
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

## Dans VS Code

Appuyez sur **Cmd+Alt+G** (**Ctrl+Alt+G** sous Windows et Linux), ou lancez **NeuralGTR: Ouvrir ngtr avec ce fichier** depuis la palette de commandes. `ngtr` s’ouvre dans un terminal à côté de l’éditeur, dans le dossier de votre projet, avec le fichier ouvert ou les lignes sélectionnées déjà dans la zone de message.

Il nécessite VS Code 1.146 ou plus récent. Les éditeurs basés sur VS Code, comme Cursor, VSCodium et Windsurf, fonctionnent de la même façon.

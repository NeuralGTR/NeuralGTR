---
title: "Autorisations et bac à sable"
description: "Ce que NeuralGTR Code peut faire sans demander, les règles d’autorisation, et le bac à sable facultatif qui garde les commandes dans le dossier de votre projet."
section: code
order: 10
reviewed: 2026-11-30
sources: docs/product/code.md#permissions, docs/product/code.md#turning-the-sandbox-on-or-off, docs/product/code.md#permission-rules
translated: 8c39d0250efecb46
---

NeuralGTR Code tourne sur votre ordinateur, c’est donc vous qui décidez de ce qu’il peut faire. Trois éléments fonctionnent ensemble : le mode de la session, vos règles d’autorisation et le bac à sable.

## Modes

**Demander d’abord** demande avant chaque modification et chaque commande ; **Modification auto** et **Tout automatique** en font davantage d’eux-mêmes ; **Plan** ne fait que lire. Voir [Modes](/code#modes). Dans tous les modes, les commits et l’[accès à l’ordinateur](/computer-access) sont toujours demandés.

## Règles d’autorisation

**Toujours autoriser**, dans une question, enregistre une règle, par exemple « autoriser `npm test` dans ce projet ». Vous pouvez voir et modifier les règles, autoriser ou refuser, pour chaque projet et pour vous-même. Quand des règles se contredisent, la dernière qui correspond l’emporte : les règles du projet, puis les vôtres, puis celles de votre équipe.

## Le bac à sable

Le bac à sable est désactivé par défaut : les commandes s’exécutent en votre nom, comme dans votre propre terminal, si bien que les commits signés et `git push` par SSH fonctionnent. Activez-le par projet avec **Bac à sable pour les commandes** dans le menu du projet, ou l’interrupteur **Bac à sable** dans l’inspecteur.

| | Bac à sable désactivé (par défaut) | Bac à sable activé |
| --- | --- | --- |
| Où les commandes s’exécutent | en votre nom | limitées au projet et aux dossiers temporaires |
| Vos clés (`~/.ssh`, trousseaux) | lisibles | illisibles |
| Réseau | activé | l’interrupteur **Réseau** du projet |

Il fonctionne sous macOS, Linux (avec bubblewrap) et Windows. Le désactiver de nouveau passe par une boîte de dialogue de l’application elle-même, pour que l’agent ne puisse pas le faire seul.

## Du code dont vous n’êtes pas sûr

Des fichiers et des pages Web peuvent cacher des instructions destinées à piloter une IA. Bac à sable désactivé, **Modification auto** et **Tout automatique** exécutent n’importe quelle commande sans demander : une telle instruction pourrait donc en lancer une en votre nom. Pour du code dont vous n’êtes pas sûr, utilisez **Demander d’abord** ou activez le bac à sable.

Dans les deux cas, les commandes n’obtiennent jamais les clés de l’application ni celles de vos fournisseurs.

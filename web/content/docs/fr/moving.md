---
title: "Passer à la nouvelle application"
description: "Emportez vos conversations, vos réglages et vos sessions Code de l’ancienne application de bureau NeuralGTR vers la nouvelle, sur Mac, Windows ou Linux."
section: apps
order: 11
reviewed: 2026-12-31
sources: docs/product/desktop-core.md, docs/product/desktop.md
translated: 4f1478258e0f076a
---

L’application de bureau NeuralGTR a été réécrite. La nouvelle est une application à part, avec son propre dossier de données, et elle copie ce que vous avez quand vous le demandez. L’ancienne application garde tout ce qu’elle a.

**Il faut la version 0.7.0 des deux applications.** Les versions suivantes de la nouvelle ne peuvent plus rien reprendre : prenez donc la nouvelle application sur [la page de la version 0.7.0](https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.7.0) et faites la copie avant qu’elle ne se mette à jour. Si une version plus récente de la nouvelle application a déjà été ouverte sur cet ordinateur, ce que vous copiez avec la 0.7.0 n’y apparaît plus.

## Sur Mac

Les deux applications s’appellent NeuralGTR : dans Applications, la nouvelle prend donc la place de l’ancienne. Faites la copie avant de la remplacer.

1. Dans l’application que vous avez, choisissez **Rechercher des mises à jour…** dans le menu de l’application et installez la version la plus récente.
2. Choisissez **Passer au nouveau NeuralGTR**, au-dessus du champ de message ou dans **Paramètres → Vos données**, et autorisez la copie. Quand la copie est prête, une page de téléchargement s’ouvre. Prenez plutôt la nouvelle application sur [la page de la version 0.7.0](https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.7.0).
3. Ouvrez le fichier de la nouvelle application et faites glisser **NeuralGTR** dans Applications. Choisissez **Remplacer**.
4. Ouvrez-la. Elle a trouvé votre copie et demande **L’ajouter ici ?** Choisissez **Ajouter**.

La copie est un fichier privé sur votre Mac. Elle est supprimée une fois ajoutée. Si vous ne l’ajoutez pas, l’une ou l’autre application la supprime quand vous l’ouvrez après 7 jours.

## Sous Windows et Linux

Les deux applications peuvent être installées côte à côte, et elles communiquent entre elles sur votre ordinateur.

1. Mettez à jour l’application que vous avez.
2. Téléchargez la nouvelle application sur [la page de la version 0.7.0](https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.7.0), installez-la et ouvrez-la.
3. Dans la nouvelle application, choisissez **Copier**.
4. Dans les 5 minutes, choisissez **Passer au nouveau NeuralGTR** dans l’ancienne application, au-dessus du champ de message ou dans **Paramètres → Vos données**, et autorisez la copie.

Vous pouvez fermer la fenêtre qui montre l’avancement et continuer à utiliser NeuralGTR pendant ce temps.

Si vous avez l’ancienne application sous forme de Flatpak, de Snap ou de paquet Arch, la nouvelle existe aussi sous cette forme, sur la même page. Elle s’installe à côté de l’ancienne.

## Ce qui vous suit

| Copié | À configurer de nouveau dans la nouvelle application |
| --- | --- |
| Conversations et leurs projets, fichiers joints, canevas et images que vous avez créés | Votre compte : reconnectez-vous |
| Souvenirs et bases de connaissances | Clés de fournisseurs et de recherche, l’abonnement ChatGPT, connecteurs |
| Réglages, raccourcis, préréglages et skills | Serveurs MCP qui demandent une clé ou lancent une commande |
| Projets, sessions et points de contrôle de Code | Autorisations mémorisées, hooks approuvés et modes d’autorisation : les sessions commencent en **Demander d’abord** |
| Modèles que vous avez téléchargés, sans occuper deux fois l’espace | Un modèle qui ne peut pas être partagé, par exemple sur un autre disque, et le moteur pour votre carte graphique |
| Automatisations, désactivées | Téléphones et navigateurs associés |

Les clés et les connexions sont laissées de côté exprès. À la fin, la nouvelle application indique ce qu’il reste à configurer.

Vous pouvez copier plusieurs fois. Seul ce qui est nouveau arrive, et rien de ce que vous avez dans la nouvelle application n’est remplacé.

## Si vous avez déjà remplacé l’ancienne application

Vos conversations sont toujours sur votre ordinateur ; seule l’application qui sait les lire a disparu. Choisissez **Obtenir l’ancienne app** dans la nouvelle application, ou [téléchargez-la ici](https://neuralgtr.com/download/earlier). Sur Mac, ouvrez-la depuis votre dossier Téléchargements : dans Applications, elle prendrait la place de la nouvelle. Suivez ensuite les étapes ci-dessus à partir de **Passer au nouveau NeuralGTR**.

Si vous n’avez besoin que de Code, choisissez **Copier seulement Code** dans la nouvelle application. Cela fonctionne sans l’ancienne.

## L’ancienne application ensuite

Elle reste comme elle était, et rien n’y est modifié ni supprimé. Une fois tout copié, elle ne se met plus à jour toute seule, mais elle vous signale toujours une version plus récente d’elle-même. Quand vous n’en avez plus besoin, désinstallez-la comme d’habitude.

Un modèle présent dans les deux applications occupe de l’espace tant que vous ne l’avez pas supprimé dans les deux.

Ce que vous faites dans une application après la copie n’apparaît pas dans l’autre, sauf si vous êtes connecté à un compte qui le synchronise.

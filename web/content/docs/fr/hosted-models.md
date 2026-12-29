---
title: "Modèles ouverts hébergés"
description: "Les modèles ouverts que NeuralGTR fait tourner gratuitement sur ses propres serveurs, ce qu’il advient de vos conversations avec eux, et le quota d’utilisation."
section: models
order: 20
reviewed: 2026-11-30
sources: docs/product/web.md#hosted-open-models, docs/product/accounts.md#usage-allowance, docs/product/direction.md
translated: f27356047c573013
---

NeuralGTR fait tourner quelques modèles ouverts sur ses propres serveurs, pour que vous puissiez commencer à discuter sans clé ni ordinateur puissant. Ils sont gratuits.

## Quels modèles

Des modèles ouverts créés par d’autres, de familles comme Qwen, Gemma, Mistral et gpt-oss. Ils apparaissent sous **Modèles ouverts hébergés** dans le sélecteur, chacun avec son propre nom et son créateur. L’un d’eux est le modèle par défaut des nouvelles conversations, un autre celui de Code. Chaque modèle connaît son propre nom, et ne prétend jamais en être un autre.

## Où vont vos conversations

Sur nos serveurs, où le modèle y répond. Ils tournent sur des serveurs que nous contrôlons, et non via le service d’IA d’une autre entreprise. Nous n’entraînons rien sur vos conversations, et le texte des messages n’est pas écrit dans les journaux de nos serveurs. Voir [Confidentialité](/privacy).

## La première réponse peut être lente

Pour que l’hébergement reste gratuit, le serveur d’un modèle s’éteint quand personne ne l’utilise. Le premier message après un moment d’inactivité attend que le serveur démarre, et la conversation affiche **Démarrage du GPU…** pendant ce temps. Les réponses sont rapides ensuite.

## Le quota d’utilisation

Comme l’hébergement coûte de l’argent, les modèles hébergés ont un quota, compté en temps de modèle : le temps que le modèle passe sur vos réponses. Une réponse courte prend quelques secondes ; un long document ou une tâche Code prend des minutes. Il est compté sur toute période de cinq heures et sur toute semaine, et les invités en ont un plus petit. La plupart des gens ne l’atteignent jamais. Si c’est votre cas, l’application vous indique quand il se libère.

Vos propres clés de fournisseur et les modèles locaux n’ont pas de quota.

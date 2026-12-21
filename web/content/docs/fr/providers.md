---
title: "Apportez votre propre fournisseur"
description: "Connectez votre clé d’API pour OpenAI, Anthropic, Gemini, OpenRouter et d’autres, ou tout serveur compatible OpenAI comme Ollama, et utilisez-la avec toutes les fonctions de NeuralGTR."
section: models
order: 10
reviewed: 2026-11-30
sources: docs/product/providers.md
translated: 2a793c3b1b876194
---

Vous pouvez utiliser NeuralGTR avec votre propre clé pour un fournisseur d’IA, ou avec n’importe quel serveur qui parle l’API OpenAI. Toutes les fonctions marchent avec eux : recherche Web, mémoire, fichiers, réponses visuelles, voix et Code.

## Connecter un fournisseur

1. Ouvrez **Paramètres → Modèles**, ou **Connecter votre propre clé d’API** dans le sélecteur de modèles.
2. Choisissez un fournisseur et collez votre clé d’API.
3. Appuyez sur **Tester la connexion** pour la vérifier et voir ses modèles, puis enregistrez.

Ses modèles apparaissent dans le sélecteur sous **Vos propres modèles**, dans un groupe propre à cette connexion.

## Fournisseurs pris en charge

Plus de 40 fournisseurs ont une entrée toute prête, parmi lesquels OpenAI, Anthropic, Google Gemini, DeepSeek, xAI, Mistral, Groq, Cerebras, Together AI, Fireworks AI, OpenRouter, Hugging Face, NVIDIA, DeepInfra, Moonshot (Kimi), Alibaba Cloud (Qwen), Z.ai, Cohere, Azure AI Foundry et Vercel AI Gateway, ainsi que des serveurs locaux comme Ollama, LM Studio, vLLM, llama.cpp, LiteLLM et Jan. Tapez dans **Rechercher des fournisseurs** pour en trouver un. **Personnalisé** accepte tout autre serveur compatible OpenAI.

Sous **Avancé**, vous pouvez limiter les modèles affichés et ajouter des en-têtes supplémentaires (un `Name: value` par ligne), comme un identifiant d’organisation.

**Utiliser un modèle que la liste ne montre pas :** tapez son identifiant dans le champ du sélecteur et choisissez **Utiliser … avec** votre connexion.

Se connecter avec un abonnement de conversation au lieu d’une clé d’API n’est pas proposé : ces fournisseurs ne l’autorisent que dans leurs propres applications.

## Où votre clé est conservée

Vous choisissez pour chaque connexion :

- **Cet appareil** : la clé reste dans votre navigateur. Elle est envoyée avec chaque requête et utilisée pour cette requête seulement ; le serveur ne la stocke jamais.
- **Compte** (connecté) : la clé est chiffrée avec votre propre clé sur le serveur. Elle n’est jamais renvoyée au navigateur ; vous n’en voyez que les quatre derniers caractères.

Vous pouvez supprimer une clé à tout moment.

## Où vont vos conversations

Une conversation avec l’un de vos modèles va directement chez ce fournisseur avec votre clé, et la propre politique de données du fournisseur s’applique. Les promesses de confidentialité de NeuralGTR couvrent l’application et les modèles que nous hébergeons, pas ce que fait un fournisseur externe. Le bouton du modèle affiche toujours le nom du fournisseur, et NeuralGTR ne choisit jamais un modèle externe à votre place.

Les conversations avec votre propre clé ne comptent pas dans le quota des modèles hébergés.

## Serveurs locaux

Pour utiliser Ollama ou LM Studio, ajoutez une connexion **Personnalisé** avec son adresse, par exemple `http://localhost:11434/v1` pour Ollama. Les adresses locales fonctionnent dans l’application de bureau et quand vous faites tourner NeuralGTR vous-même ; l’application Web hébergée ne peut pas joindre votre ordinateur. Dans l’application de bureau, vous pouvez aussi [faire tourner des modèles directement](/local-models).

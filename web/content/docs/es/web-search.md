---
title: Búsqueda web
description: Cómo busca NeuralGTR en la web para responder, cita sus fuentes, lee los enlaces que pegas y cómo usar tu propio servicio de búsqueda.
section: features
order: 0
reviewed: 2026-12-10
sources: docs/product/search.md
translated: 5e4099ed1454ae76
---

NeuralGTR puede buscar en la web cuando una pregunta necesita datos actuales, y muestra las fuentes que usó para que puedas comprobarlas.

## Automática o siempre

- **Automático** (por defecto): el modelo decide en cada mensaje si busca, y busca por su cuenta. Los mensajes que claramente necesitan datos recientes, como las noticias «más recientes» o un año reciente, se buscan primero con cualquier modelo.
- **Siempre**: el botón del globo en el cuadro de mensaje busca en cada mensaje hasta que lo desactives.

Para dejar de buscar automáticamente, desactiva **Búsqueda web automática** en Ajustes.

## Fuentes

Las respuestas que usan la web citan sus fuentes con números, como [1]. Cada número enlaza a la página de la que proviene. NeuralGTR también comprueba las cifras y los nombres de la respuesta con las fuentes citadas.

## Enlaces que pegas

Pega un enlace en tu mensaje y NeuralGTR lee esa página antes de responder, para que puedas preguntar sobre un artículo, un documento o la página de un producto.

## En la app de escritorio

La búsqueda web funciona sin configurar nada. Las palabras de búsqueda van al servidor de búsqueda de NeuralGTR, nunca el resto del chat, también cuando responde un modelo local; la app abre ella misma las páginas que encuentra. Las fuentes bajo una respuesta indican cuándo se usó nuestro servidor. Para no enviarnos nada, elige abajo tu propio buscador, o desactiva **Búsqueda web automática**.

## Tu propio servicio de búsqueda

Puedes usar tu propia clave de una API de búsqueda (Exa, Tavily, Firecrawl, Parallel, Brave Search, Serper, Jina, Linkup, Perplexity o Kagi) o la dirección de tu propio servidor SearXNG. Tus ajustes de búsqueda se guardan en tu navegador.

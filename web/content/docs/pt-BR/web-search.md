---
title: Pesquisa na web
description: Como o NeuralGTR pesquisa na web para responder, cita as fontes, lê os links que você cola, e como usar seu próprio serviço de pesquisa.
section: features
order: 0
reviewed: 2026-12-10
sources: docs/product/search.md
translated: 5e4099ed1454ae76
---

O NeuralGTR pode pesquisar na web quando uma pergunta precisa de fatos atualizados, e mostra as fontes que usou para que você possa conferi-las.

## Automático ou sempre

- **Automático** (o padrão): o modelo decide em cada mensagem se vai pesquisar, e pesquisa por conta própria. Mensagens que claramente precisam de fatos recentes, como as notícias "mais recentes" ou um ano recente, são pesquisadas primeiro com qualquer modelo.
- **Sempre**: o botão do globo na caixa de mensagem pesquisa em toda mensagem até você desligá-lo.

Para parar a pesquisa automática, desative **Pesquisa automática na web** nas Configurações.

## Fontes

Respostas que usam a web citam as fontes com números, como [1]. Cada número leva à página de onde veio a informação. O NeuralGTR também confere números e nomes da resposta com as fontes citadas.

## Links que você cola

Cole um link na sua mensagem e o NeuralGTR lê essa página antes de responder, para você perguntar sobre um artigo, um documento ou a página de um produto.

## No app para desktop

A pesquisa na web funciona sem configurar nada. Os termos da pesquisa vão para o servidor de pesquisa do NeuralGTR, nunca o resto do chat, inclusive quando um modelo local responde; o próprio app abre as páginas que encontra. As fontes abaixo de uma resposta dizem quando nosso servidor foi usado. Para não enviar nada para nós, escolha seu próprio mecanismo de busca abaixo, ou desative **Pesquisa automática na web**.

## Seu próprio serviço de pesquisa

Você pode usar sua própria chave de uma API de pesquisa (Exa, Tavily, Firecrawl, Parallel, Brave Search, Serper, Jina, Linkup, Perplexity ou Kagi) ou o endereço do seu próprio servidor SearXNG. Suas configurações de pesquisa ficam no seu navegador.

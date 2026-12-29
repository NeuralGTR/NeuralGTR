---
title: Web search
description: How NeuralGTR searches the web for answers, cites its sources, reads links you paste, and how to use your own search service.
section: features
order: 0
reviewed: 2026-12-10
sources: docs/product/search.md
---

NeuralGTR can search the web when a question needs up-to-date facts, and shows the sources it used so you can check them.

## Automatic or always

- **Automatic** (the default): the model decides for each message whether to search, and searches by itself. Messages that clearly need fresh facts, such as "latest" news or a recent year, are searched first for every model.
- **Always**: the globe button in the message box searches for every message until you turn it off.

To stop automatic searching, turn off **Automatic web search** in Settings.

## Sources

Answers that use the web cite their sources with numbers, like [1]. Each number links to the page it came from. NeuralGTR also checks figures and names in the answer against the sources it cited.

## Links you paste

Paste a link into your message and NeuralGTR reads that page before it answers, so you can ask about an article, a document or a product page.

## In the desktop app

Web search works without setting anything up. The search words go to NeuralGTR's search server, never the rest of the chat, also when a local model answers; the app opens the pages it finds itself. The sources under an answer say when our server was used. To send nothing to us, choose your own search engine below, or turn **Automatic web search** off.

## Your own search service

You can use your own key for a search API (Exa, Tavily, Firecrawl, Parallel, Brave Search, Serper, Jina, Linkup, Perplexity or Kagi) or the address of your own SearXNG server. Your search settings are kept in your browser.

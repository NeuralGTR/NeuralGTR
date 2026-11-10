# Web search

GTR can search the web before it answers, in two ways:

- **Automatic (default):** GTR decides per message. Settings -> **Automatic web
  search** turns this off.
- **Always:** the **Search** (globe) button in the composer searches for every
  message until you turn it off. It is saved with your settings.

## When GTR searches on its own

`web/src/lib/search/decide.ts` settles clear cases with rules, without a model call:

| Rule result | Examples |
| --- | --- |
| search | "latest", "today", "current", news, prices, weather, scores, "who won", CEO / president / leader of, net worth, a year from last year on, "look it up" |
| skip | greetings and small talk, "who are you", tasks the model does itself (write, translate, summarize, fix, code), messages with attachments, questions about the user's own material ("my canvas", "this code", "my document") |
| ask the model | everything else |

When unsure, one short model call (`planPrompt`) either writes the search
queries or answers `NO_SEARCH`, so deciding and query writing cost one call.
On the v3 9B model: "capital of Australia", "Is euthanasia morally acceptable?"
and "Tell me about the Wagner Group" were answered without searching. A failed
decision call means no search; a failed query call (when search is certain)
searches the message itself.

## Pieces

```
browser ──> /api/chat {web_search: "auto" | "on"}
              │ 0. "auto": decide whether to search (rules, then the model when unsure)
              │ 1. the model writes 1-2 search queries; the user's own message is always query 1
              │    (a first message of up to 160 characters is searched as typed: no model call)
              │ 2. SearXNG /search?format=json for each query, merged and deduped by URL
              │ 3. fetch the top 5 pages in parallel (SSRF-guarded, 3.5 s timeout, 1.5 MB cap)
              │ 4. HTML -> text, split into passages, BM25-rank against the question
              │ 5. the best passages (4,000-character budget) + numbered sources are
              │    put in front of the user's message, with "cite as [n]" instructions
              └──> model server /v1/chat/completions (streamed back as usual)
```

- **SearXNG** (self-hosted, `searxng/`) is the metasearch engine: it queries
  Google, Brave, DuckDuckGo, Wikipedia and others and returns JSON. No API keys.
- **Our search layer** (`web/src/lib/search/`, `web/src/lib/server/web-search.ts`)
  does everything on top: query writing, page fetching, text extraction,
  passage ranking, context budgeting, grounding and citations. It runs in the
  Next.js route handler, so it works with any OpenAI-compatible model server
  (`neuralgtr serve`, llama.cpp `llama-server`).
- The browser gets the search progress as extra SSE events ahead of the reply
  (`data: {"neuralgtr": {"search": {status, queries, sources}}}`), shows
  "Searching… / Reading 5 pages… / Searched 3 queries · 5 sources", and lists
  the sources under that line. `[n]` citations in the reply become links.
- If search fails (SearXNG down, no results), the reply says so above the
  answer and the model answers from its own knowledge.

## Links in a message

A message with http(s) links (up to 3, `lib/search/links.ts`) skips search: the
route reads those pages with the same fetcher (`readLinks` in `web-search.ts`) and
grounds the reply in them (`linksMessage`), numbered `[1]`, `[2]`. Each page gets an
equal share of up to half the model's context (16K characters at most): short pages
whole, long ones as their opening (what the page is about, for "summarize this") plus
the passages that best match the message. Progress events carry `links: true`
("Reading 2 linked pages…"). Deep research still searches. The request field
`read_links: false` (Settings -> Links) turns this off.

## Run it

```bash
docker compose -f searxng/docker-compose.yml up -d     # SearXNG on 127.0.0.1:8888
curl 'http://127.0.0.1:8888/search?q=test&format=json' # check: JSON results
```

Then run the model server and the web UI as usual ([web.md](web.md)).

| Variable (web server) | Default | Meaning |
| --- | --- | --- |
| `NEURALGTR_SEARXNG_URL` | `http://127.0.0.1:8888` | SearXNG instance |
| `NEURALGTR_SEARCH_CHARS` | `4000` | characters of page excerpts given to the model (~1,000 tokens) |
| `NEURALGTR_SEARCH_PAGES` | `5` | result pages fetched and read per message |

Keep `NEURALGTR_SEARCH_CHARS` well under the model's context window: with
`llama-server -c 4096`, 4,000 characters plus the chat history and the reply fit.

**Speed.** The model reads the excerpts before its first word. A 9B model on an M4 Mac reads
about 170 tokens/s (a larger `-ub` batch gains only ~5%), so every 1,000 characters add
about 1.5 s. With Search always on, the first word took 18.6 s (3.3 s writing queries, 2.6 s
SearXNG, 2.4 s reading pages, 9 s reading 6,000 characters of excerpts); the defaults above
(short first messages searched as typed, 4,000 characters, 3.5 s page timeout) cut that
roughly in half. Raise the budget on faster hardware.

`searxng/settings.yml` starts from SearXNG's defaults and changes only: JSON
output on, `safe_search: 0` (no extra result filtering), the bot limiter off and
the image proxy off (local single-user instance). The container listens on
127.0.0.1 only; set a real `SEARXNG_SECRET` and turn the limiter on before
exposing it anywhere.

## Safety of the fetcher

The page fetcher only fetches public `http(s)` URLs: localhost, private
networks, link-local, cloud metadata (169.254.169.254) and credentials-in-URL
are refused, the host's DNS answers are checked before every request, and each
redirect hop is checked again (`url-guard.ts`). Only HTML and plain text are
read. A DNS answer can still change between the check and the fetch (DNS
rebinding); pin the resolved address before running this as a public service.

## Results so far (gtr-1-9b-ft-chat v3, 2026-11-10)

- "Who won the most recent Ballon d'Or?" -> Harry Kane, 2026 (the model's own
  knowledge said Messi 2023; the pages fixed it).
- "What is the current price of Bitcoin?" -> a live price from CoinMarketCap,
  Yahoo Finance, CoinDesk, Coinbase and Binance.
- The v3 model does not always write `[n]` citations and can repeat itself on
  long answers. Both are model quality, expected to improve with version 4.

## Tests

`cd web && npm test` (vitest) covers the automatic search decision, HTML-to-text, passage ranking and the
budget, query parsing, the grounded prompt, citation links, and the URL guard.

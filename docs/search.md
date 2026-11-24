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
| skip | greetings and small talk, questions about GTR itself ("what is your purpose", "who made you", "what can you do", "are you ChatGPT": its identity is in its training, and pages about "purpose" pulled it off topic), tasks the model does itself (write, translate, summarize, fix, code, make, plan, brainstorm, "give me 5 ideas"), quizzes, games, lessons and practice ("quiz me", "teach me", "let's play", "tell me a joke"), school math and grammar ("multiplication table", "7 x 8"), messages with attachments, questions about the user's own material ("my canvas", "this code", "my document") |
| ask the model | everything else |

When unsure, one short model call (`planPrompt`) either writes the search
queries or answers `NO_SEARCH`, so deciding and query writing cost one call. The prompt tells
the model searching is slow, so when in doubt it should not search: on 2026-11-24 the v6 9B
searched "quiz me on the multiplication table" before the quiz/teaching/math rules existed.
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
              │ 2. SearXNG /search?format=json for each query (plus a recent-only run of query 1
              │    when the question is about something current), merged and deduped by URL
              │ 3. rank the hits (engine position, question words in title and snippet, and
              │    for current questions how new they are) and keep the best 5, best first
              │ 4. fetch those pages in parallel (SSRF-guarded, 3.5 s timeout, 1.5 MB cap)
              │ 5. HTML -> text (reference lists dropped, table cells kept apart),
              │    split into passages, BM25-rank against the question
              │ 6. each source's search snippet + its best passages (4,000-character
              │    budget) are put in front of the user's message, numbered, with its
              │    publication date when known and "cite as [n]" instructions
              │ 7. grounded sampling: DRY off, temperature at most 0.3, repeat_penalty 1.05
              └──> model server /v1/chat/completions (streamed back as usual)
```

**Latest and most relevant first** (`lib/search/hits.ts`):
- `freshness` sorts the question into `news` ("today", "this week", headlines), `recent`
  ("latest", "current", prices, releases, this or last year) or timeless. A question that only
  names years before last year counts as timeless ("the 1998 World Cup").
- For `news`, query 1 also runs with `categories=news&time_range=month`; for `recent`, with
  `time_range=year`. The normal queries still run, so a good older page isn't lost.
- `rankHits` scores a pool of up to 15 candidates: the engines' position, the share of the
  question's words in the title (and less in the snippet and URL), and for current questions a
  bonus for newer pages (over 30 days for news, two years otherwise) and a penalty for pages
  older than two years. The date is the engine's `publishedDate`, else a `/2025/03/14/` style
  date in the URL.
- Each source carries `Published: YYYY-MM-DD` when known, and the instructions say to prefer the
  most recent source when they disagree (`grounded.py` writes the same, so training matches).

**Keeping facts straight.** A reply grounded in sources is only as good as the text it gets:
- Reference lists (Wikipedia's `ol.references`, footnote markers) are dropped from pages, and
  passages that read like citation lists ("Retrieved …", "↑", ISBNs) rank at a tenth of their
  score. They list other articles' titles: a B28 page citing "Railways plans B35" made GTR mix
  up the two trains.
- Table cells are kept apart (`E5 | 320 km/h;`), so a comparison table doesn't turn into one
  run of words that mixes the columns.
- Each source starts with its search snippet, the engine's summary of what the page says about
  the query, before the page excerpts (`sourceText` in `lib/search/prompt.ts`).
- Grounded replies are sampled for copying (`groundedSampling`): llama-server's DRY penalty
  penalizes repeating any phrase already in the prompt, which pushed the model to change the
  sources' names and numbers. With it off, the 9B's citation eval rose from 0.33 to 0.67 answers
  grounded in the sources (0.50 to 0.67 correct). A small 9B still adds details of its own, so
  the citation eval stays the measure for the next fine-tune.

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
- Every finished reply grounded in sources (search, research or linked pages) ends with a small
  **Sources** button (the first few sites by name). It stays closed so the reply stays short;
  a click lists every numbered source with its link and date, cited ones first (in citation
  order) and the rest dimmed, so a claim can be checked even when the model wrote no `[n]`
  (`SourceList` in `components/chat/search-sources.tsx`, `sourcesForReply` in
  `lib/search/citations.ts`).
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
read. Search results without a real host are dropped before they become sources:
SearXNG's Brave engine can return relative redirect links (`http:///go/v1/...`),
which the URL parser would read as the host `go`, and single-label names
(`http://intranet/`) are never public pages. A DNS answer can still change between the check and the fetch (DNS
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

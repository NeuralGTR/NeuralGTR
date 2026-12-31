# Web search

The chat can search the web for a reply in two ways:

- **Automatic (default):** the model decides per message. A model that can call tools (the hosted
  open models and most providers' models) gets the `web_search` and `fetch_url` tools and searches by
  calling them, as other assistants do ([web.md](web.md#tools)). A message the rules are sure needs the web
  ("latest", a recent year) still gets the search below before the reply, for every model, because many
  models answer those from memory instead of calling the tool; a model that can't call tools gets that
  search whenever the rules or the planner call for it. Settings → **Automatic web search** turns this off.
- **Always:** the **Search** (globe) button in the composer searches for every
  message until you turn it off. It is saved with your settings.

## Contents

- [When the search runs before the reply](#when-the-search-runs-before-the-reply)
- [Pieces](#pieces)
- [Links in a message](#links-in-a-message)
- [Run it](#run-it)
- [Search backends](#search-backends)
- [Safety of the fetcher](#safety-of-the-fetcher)
- [Results so far (gtr-1-9b-ft-chat v3, 2026-11-10)](#results-so-far-gtr-1-9b-ft-chat-v3-2026-11-10)
- [Tests](#tests)

## When the search runs before the reply

Owner's decision (2026-11-26, [decisions.md](../project/decisions.md)): in Auto a request that offers the
`web_search` tool runs no search before the reply; the model calls the tool when it needs the web
(`offersWebSearch`, `lib/search/decide.ts`). The app sends no tools to a model the model catalog lists as
unable to call them ([providers.md](providers.md#model-catalog)), and for those Auto still decides here,
before the reply. **Always** (the globe) and **Research** always search first, whatever the model.

For a model without tools, `web/src/lib/search/decide.ts` settles clear cases with rules, without a model call:

| Rule result | Examples |
| --- | --- |
| search | "latest", "today", "current", news, prices, weather, scores, "who won", CEO / president / leader of, net worth, a year from last year on, "look it up" |
| skip | greetings and small talk, questions about the assistant itself ("what is your purpose", "who made you", "what can you do", "are you ChatGPT": its identity is in its system prompt, and pages about "purpose" pulled it off topic), tasks the model does itself (write, translate, summarize, fix, code, make, plan, brainstorm, "give me 5 ideas"), quizzes, games, lessons and practice ("quiz me", "teach me", "let's play", "tell me a joke"), school math and grammar ("multiplication table", "7 x 8"), messages in a chat with attached files (unless they ask for the web outright), messages about the chat itself ("that's not what the .txt says"), questions about the user's own material ("my canvas", "this code", "my document") |
| ask the model | everything else |

The "search" and small-talk rules, and which questions care about recency, cover Spanish, Portuguese, French, German
and Italian too, matched on the message ([web.md](web.md#rules-in-other-languages)).

When unsure, one short model call (`planPrompt`) either writes the search
queries or answers `NO_SEARCH`, so deciding and query writing cost one call. Like the big chat
apps, where the model decides to search with the whole chat in view, the call sees the
conversation: the user's date and place and the last two turns, each as its start and its end
(where a reply that asks something puts its question). It is told that a message answering the
assistant's question, picking one of its options or continuing the task needs no search, so "Rome"
after "Which trip should I plan?" is an answer, not a lookup. A pick from a ` ```choices ` question
([web.md](web.md#questions)) skips search outright (`answersChoices`, `lib/visuals/choices.ts`); an
answer typed under "Something else" goes to the model call. The prompt tells
the model searching is slow, so when in doubt it should not search: on 2026-11-24 the v6 9B
searched "quiz me on the multiplication table" before the quiz/teaching/math rules existed.
On the v3 9B model: "capital of Australia", "Is euthanasia morally acceptable?"
and "Tell me about the Wagner Group" were answered without searching. A failed
decision call means no search; a failed query call (when search is certain)
searches the message itself.

## Pieces

```
browser ──> /api/chat {web_search: "auto" | "on"}
              │ 0. "auto": none when the request offers the web_search tool (the model calls it);
              │    otherwise decide whether to search (rules, then the model when unsure;
              │    never when files are attached, see "Attached files")
              │ 1. the model writes 1-2 search queries; the user's own message is always query 1
              │    (a first message of up to 160 characters is searched as typed: no model call)
              │ 2. SearXNG /search?format=json for each query (plus a recent-only run of query 1
              │    when the question is about something current), merged and deduped by URL
              │ 3. rank the hits (engine position, question words in title and snippet, and
              │    for current questions how new they are) and keep the best 5, best first
              │ 4. fetch those pages in parallel (SSRF-guarded, 3.5 s timeout, 1.5 MB cap)
              │ 5. HTML -> text (reference lists dropped, table cells kept apart),
              │    split into passages, BM25-rank against the question
              │ 6. each source's search snippet + its best passages (1,500-character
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
  question's words in the title (and less in the snippet and URL), and the page's year and month.
  The date is the engine's `publishedDate`, else a `/2025/03/14/` style date in the URL.
  - **A year in the question wins.** Engines often answer "best phones 2026" with last year's
    pages. A page that mentions the asked year rises; one whose title or URL names only other
    years, or that was published before the asked year, sinks.
  - **Current questions get this month's and this year's pages first:** a bonus for newer pages
    (over 30 days for news, a year otherwise), more for this month and this year, and a penalty
    for a title with a past year ("best laptops of 2024") or a date over two years ago.
  - Timeless questions keep the engines' order; this year's pages only win ties. A question
    about the past ("the 1998 World Cup") is never pushed toward new pages.
- **Query years stay the user's** (`parseQueries` in `lib/search/prompt.ts`). The query writer
  adds the year it thinks it is (its training year), so "2026" came back as "2025". A year in a
  rewrite that neither the question nor the earlier conversation wrote becomes the question's
  year when it names one, and is dropped otherwise; the current year is allowed when the question
  names none. The query prompts also say to keep the message's year.
- Each source carries `Published: YYYY-MM-DD` when known, and the instructions say to prefer the
  most recent source when they disagree (`grounded.py` writes the same, so training matches).

**Keeping facts straight.** A reply grounded in sources is only as good as the text it gets:
- Reference lists (Wikipedia's `ol.references`, footnote markers) are dropped from pages, and
  passages that read like citation lists ("Retrieved …", "↑", ISBNs) rank at a tenth of their
  score. They list other articles' titles: a B28 page citing "Railways plans B35" made the model mix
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

- **SearXNG** (self-hosted, `deploy/searxng/`) is the metasearch engine: it queries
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
- **Steering a search.** A message you send while the server searches or runs deep research
  joins that run instead of waiting for the reply ([Message queue](web.md#message-queue)). The
  browser posts it to `POST /api/chat/replies/[id]` (`{ text }` → `{ joined }`); the search takes it
  between steps (`Steer` in `web-search.ts`, the inbox in `lib/server/replies.ts`): a search searches
  what it asks before reading the pages, deep research writes its follow-up queries with it and gives
  a message sent during the follow-up round a round of its own. Every joined message is added after
  the grounded message, so the reply answers it. The inbox closes when the model starts writing;
  from then on a message waits, as before. A reply takes at most 5 (`MAX_STEERS`), only from its owner.
- Every finished reply grounded in sources (search, research or linked pages) ends with a small
  **Sources** button (the first few sites by name). It stays closed so the reply stays short;
  a click lists every numbered source with its link and date, cited ones first (in citation
  order) and the rest dimmed, so a claim can be checked even when the model wrote no `[n]`
  (`SourceList` in `components/chat/search-sources.tsx`, `sourcesForReply` in
  `lib/search/citations.ts`).
- **Figure check.** The server records the numbers in the text the model saw for each source
  (`SearchSource.figures`: title, snippet and excerpts). After the reply, each sentence's figures
  are looked up in the sources that sentence cites (a `[n]` after the full stop counts), allowing
  for rounding (4.1 matches 4.06); years and bare counts under 10 are skipped. Figures no cited
  source has are listed in red above the Sources button: "Not found in the cited sources: 3.92
  and 4.05 [3]; 18th [5]" (`lib/search/verify.ts`, `FigureCheck` in `search-sources.tsx`). It
  flags mixed-up or invented figures; it can't prevent them (that's the fine-tune's job).
  Chats saved before the check have no recorded figures and aren't checked.
- **Name check.** The same for names, the way grounding checks score each cited claim against
  its sources: the server also records each source's capitalised words (`SearchSource.names`),
  and a run of capitalised words in a cited sentence that no cited source mentions ("founded by
  Sam Walton [2]" when page 2 names other founders) joins the same red note. Grammar words,
  months and a plain word that opens a sentence ("Despite", "Several") are skipped; a bold list
  item's name is checked. In a reply written in Spanish, Portuguese, French, German or Italian that language's grammar
  words are skipped too, its ordinal words ("sexto", "sechsten") and forms like "6º" or "6e" read as numbers, and in
  German a lone capitalised word counts as a name only when it is clearly one, since every noun is capitalised
  ([web.md](web.md#rules-in-other-languages)). It catches made-up names and names cited to the wrong page, not an
  item that is in its source but doesn't meet the question's condition (only training fixes
  that: the `filtered` scenario in `grounded_hard.py`).
- **Repeated items.** A list that names the same item twice (v6 listed Walmart and eBay twice
  under "single founder companies") gets a quiet note: "Listed more than once: Walmart and
  eBay" (`repeatedItems`, `RepeatCheck`). The same name in two separate lists (under different
  headings) or in a sub-item is fine. The loop guard doesn't stop on this: one repeat is not a
  loop.
- The grounded instructions also say to give each figure with its own source and period (fiscal
  vs calendar year, yearly vs quarterly), never to merge figures from different sources, and to
  cite a source only for what it says, and when the question sets a condition (one founder, a
  place, a year) to list only the items the results show meet it, each once. `neuralgtr/synthetic/grounded.py` keeps the same lines, and a test
  checks the two match.
- If search fails (SearXNG down, no results), the reply says so above the
  answer, with what to do ([When search isn't set up](#when-search-isnt-set-up)), and the model answers from its
  own knowledge.

## Links in a message

A message whose typed text has http(s) links (up to 3, `lib/search/links.ts`) skips search: the
route reads those pages with the same fetcher (`readLinks` in `web-search.ts`) and
grounds the reply in them (`linksMessage`), numbered `[1]`, `[2]`. Each page gets an
equal share of up to half the model's context (16K characters at most): short pages
whole, long ones as their opening (what the page is about, for "summarize this") plus
the passages that best match the message. Progress events carry `links: true`
("Reading 2 linked pages…"). Deep research still searches. The request field
`read_links: false` (Settings → Links) turns this off.

### Attached files

The route splits the last message into its `<attachment>` blocks and the typed text
(`splitMessage`, `lib/chat/attachment-text.ts`). Links and search queries come only from the
typed text, so links inside an attached file (a chat export, a bookmarks list) are never
fetched, and the file text is never sent as a search query. When sources are added, the
attachment blocks stay in the message ahead of them, so the model still has the file.
With Auto search, a chat with attached files (in any message, or project files) doesn't
search: a follow-up rarely re-attaches the file, and the question is about the files. Nor
does a message about the chat itself ("that's not what the .txt says", "you said…").
Asking for the web outright ("search the web for…", "look it up", "latest news") still
searches (`skipForChat`, `lib/search/decide.ts`). The globe (On) and Research still search.

## Run it

```bash
docker compose -f deploy/searxng/docker-compose.yml up -d     # SearXNG on 127.0.0.1:8888
curl 'http://127.0.0.1:8888/search?q=test&format=json' # check: JSON results
```

Then run the model server and the web UI as usual ([web.md](web.md)).

| Variable (web server) | Default | Meaning |
| --- | --- | --- |
| `NEURALGTR_SEARXNG_URL` | `http://127.0.0.1:8888` | SearXNG instance |
| `NEURALGTR_SEARCH_CHARS` | `1500` | characters of page excerpts given to the model (~400 tokens), on top of the snippets |
| `NEURALGTR_SEARCH_PAGES` | `5` | result pages fetched and read per message |

**Why 1,500.** More text is not better for a small model. Asked "what's India's GDP as of Nov
2026", with good sources (all 2026, saying $3.92-4.15 trillion), gtr-1-9b-ft-chat v6 answered
by budget, four tries each at temperature 0.3:

| Excerpts | Prompt | Answers |
| --- | --- | --- |
| none (snippets only) | 2.6K chars | $3.92T, 3 of 3 (the sources' figure, right year) |
| 1,000-2,000 | 3.0-4.2K | about $3.57T, right year |
| 3,000 | 5.1K | $2.74T to $6.79T |
| 4,000 (old default) | 6.4K | "$1.89T, first half of 2025", also at temperature 0 |

Its grounded training rows use short excerpts, so long, noisy page text is out of distribution.
Re-measure after each fine-tune and raise the budget for stronger models; keep it well under the
model's context window.

**Speed.** The model reads the excerpts before its first word. A 9B model on an M4 Mac reads
about 170 tokens/s (a larger `-ub` batch gains only ~5%), so every 1,000 characters add
about 1.5 s. With Search always on, the first word took 18.6 s (3.3 s writing queries, 2.6 s
SearXNG, 2.4 s reading pages, 9 s reading 6,000 characters of excerpts); the defaults above
(short first messages searched as typed, a smaller excerpt budget, 3.5 s page timeout) cut that
roughly in half. Raise the budget on faster hardware.

`deploy/searxng/settings.yml` starts from SearXNG's defaults and changes only: JSON
output on, `safe_search: 0` (no extra result filtering), the bot limiter off and
the image proxy off (local single-user instance). The container listens on
127.0.0.1 only; set a real `SEARXNG_SECRET` and turn the limiter on before
exposing it anywhere.

## Search backends

SearXNG is the default and costs nothing. Anyone can search through their own SearXNG or a paid search API with their
own key instead: **Settings → Tools → Search with** picks **Your own SearXNG** (takes its address) or **Exa**, **Tavily**,
**Firecrawl**, **Parallel**, **Brave Search**, **Serper**, **Jina**, **Linkup**, **Perplexity** or **Kagi** (takes the key). Where it is kept:

- **In your account** (signed in, **Keep in my account** on, the default then): the backend, key or address included, is
  encrypted with your own key on the server like an [account provider key](providers.md) (`search_backends`,
  `lib/server/providers/search-store.ts`) and never sent back; Settings shows its kind and the key's last four
  characters (or the SearXNG host). Every device signed in to the account searches with it, and the others hear of a
  change at once ([sync.md](sync.md#how-it-syncs)). Routes: `GET`/`PUT`/`DELETE /api/providers/search`. In the desktop
  app, whose own server has no account, the search runs on the service through the account relay (`op: "search"`,
  `lib/server/providers/relay.ts`), so the key stays there too; Settings → Your data's **providers** switch turns it off.
- **On this device** (signed out, or **Keep in my account** off): kept in that browser (`lib/search/device-search.ts`;
  in the desktop app, encrypted with the system keychain, as [device provider keys](providers.md#where-keys-are-kept)
  are) and sent with each request in the `X-NeuralGTR-Search` header; the server uses it for that request only and
  never stores it. One kept on a device wins over the account's there.

Either way the key is never logged, and these calls aren't counted on the System page. Everything else stays the same: each backend's results become the same hits
SearXNG gives (`lib/server/search-backends.ts`), so ranking, page reading, citations, deep research and the `web_search`
tool work unchanged, with any model.

| Backend | Endpoint | Recent pages | Price (the provider sets it; check their page) |
| --- | --- | --- | --- |
| Exa | `POST api.exa.ai/search`, highlights | `category: news`, `startPublishedDate` | from about $4 per 1,000 searches ([exa.ai/pricing](https://exa.ai/pricing)) |
| Tavily | `POST api.tavily.com/search`, basic depth | `topic: news`, `time_range` | 1 credit per search; 1,000 free a month, then about $0.008 ([tavily.com/pricing](https://www.tavily.com/pricing)) |
| Firecrawl | `POST api.firecrawl.dev/v2/search` | `sources: news`, `tbs: qdr:*` | 2 credits per 10 results ([firecrawl.dev/pricing](https://www.firecrawl.dev/pricing)) |
| Parallel | `POST api.parallel.ai/v1/search`, fast mode | `after_date` | about $1–5 per 1,000 searches by mode ([parallel.ai/pricing](https://parallel.ai/pricing)) |
| Brave Search | `GET api.search.brave.com/res/v1/web/search` (`news/search` for news) | `freshness: pd/pw/pm/py` | about $5 per 1,000 searches, with a monthly free credit ([brave.com/search/api](https://brave.com/search/api/)) |
| Serper | `POST google.serper.dev/search` (`/news` for news) | `tbs: qdr:*` | about $0.30–1 per 1,000 searches, 2,500 free ([serper.dev](https://serper.dev)) |
| Jina | `GET s.jina.ai`, without page content | none | paid in tokens, 10 million free with a new key ([jina.ai](https://jina.ai/reader/)) |
| Linkup | `POST api.linkup.so/v1/search`, standard depth | `fromDate` | about $5–6 per 1,000 standard searches ([linkup.so/pricing](https://www.linkup.so/pricing)) |
| Perplexity | `POST api.perplexity.ai/search` | `search_recency_filter` | about $5 per 1,000 searches ([docs.perplexity.ai](https://docs.perplexity.ai)) |
| Kagi | `GET kagi.com/api/v0/search` | none | about $25 per 1,000 searches; the API is invite-only ([help.kagi.com](https://help.kagi.com/kagi/api/search.html)) |

- **Cap:** at most 40 searches a minute per key in one server process (`BACKEND_SEARCHES_PER_MINUTE`); a deep research
  run makes about a dozen, so the cap only stops a loop or a bug from running up the user's bill.
- **Failures say what happened:** a refused key, no credits (402/429) or another error comes back as a plain message
  naming the backend, never the key.
- **Desktop app:** chats send the header from the page; Code's agent host gets it from the page when it opens and keeps
  it in memory only, so an automation that runs before the app's window has opened since a restart searches as the app
  does with none chosen ([In the desktop app](#in-the-desktop-app)).
- **No browser behind them:** a scheduled chat searches with the account's backend when the account keeps one
  (`withAccountConnections` in `lib/server/providers/context.ts`), else with the server's SearXNG. `ngtr` signed in to
  the account searches with the account's backend through its server; `ngtr --standalone` or `--env-keys` takes one from
  the environment instead (`NGTR_SEARCH`, or a backend's own key variable; [desktop.md](code.md#ngtr)), which wins
  over the account's as a device's does.

### Your own SearXNG

For people whose search should go nowhere they didn't choose (the desktop app uses one on `127.0.0.1:8888` by itself when
that is running). **Your own SearXNG** takes an address
(`searx.example.org`, `http://127.0.0.1:8888`; a trailing `/search` is dropped), kept in that browser and sent in the same
header as a key (`{ kind: "searxng", url }`, `lib/search/backends.ts`). The server queries `<address>/search?format=json`
like ours.

- **Which addresses:** the address is the user's choice, so it goes through the provider endpoint guard
  (`checkEndpoint(url, "search")`, `lib/server/providers/endpoint.ts`): on a hosted server public addresses only, and no
  redirects. The desktop app and `ngtr --standalone` run for one person (`NEURALGTR_LOCAL_PROVIDERS=1`), so a SearXNG on
  this computer or the local network works there.
- **Its settings:** SearXNG answers 403 unless JSON output is on (`search.formats: [html, json]` in its `settings.yml`)
  and 429 when its bot limiter blocks the server (`server.limiter: false` for a personal instance); each error says
  which setting to change. [deploy/searxng/settings.yml](../../deploy/searxng/settings.yml) has both.
- **No cap and no System page entry:** nothing is billed, the routes' own limits apply, and the System page records
  only our servers.

### In the desktop app

The desktop app has no search server of its own, and searches anyway, with no setup (`searchesThroughService` in
`lib/server/web-search.ts`). In this order:

1. the engine you chose under **Search with**;
2. a SearXNG at `NEURALGTR_SEARXNG_URL`, or one running on this computer at `127.0.0.1:8888`;
3. NeuralGTR's own search server, through the service the app uses (`POST /api/hosted/v1/search`), the way it gets the
   hosted models ([desktop.md](desktop.md#hosted-models)). No account is needed.

- **What is sent:** the search words, and whether recent news is wanted. Never the chat, the model's name or anything
  about you. The pages found are opened and read by the app itself, so their sites see your computer, as with a browser.
  The service passes the words to its SearXNG and the web app
  writes none of them to its logs.
- **You are told.** The sources under a reply name NeuralGTR's search server when it was used, **Search with** says what
  goes there, and the privacy policy covers it. Turning off **Automatic web search** (and leaving the globe off) means
  nothing is searched; choosing your own engine means nothing is sent to us.
- **Limits:** 40 searches a minute and 400 a day, per account or, signed out, per address (`SEARCHES_PER_MINUTE`,
  `SEARCHES_PER_DAY` in `lib/server/accounts/http.ts`). Query and answer sizes are capped, and only the two SearXNG
  settings the app uses are accepted.
- **Cost:** nothing per search: SearXNG runs on a free-tier machine of its own
  ([hosting.md](../operations/hosting.md#the-searxng-vm)). The limits protect that machine and its standing with the
  engines it asks.
- **When the service can't be reached** the reply goes on without the web and says so.

### When search isn't set up

A failed search with our SearXNG says what to do where the server runs (`unreachable` in
`lib/server/web-search.ts`): the desktop app says the search engine on this computer isn't answering and points to **Search
with**; a hosted server (`NEURALGTR_SURFACE=app`) says try again or choose another engine; local development says how
to start SearXNG with Docker.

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

- "Who won the most recent Ballon d'Or?" → Harry Kane, 2026 (the model's own
  knowledge said Messi 2023; the pages fixed it).
- "What is the current price of Bitcoin?" → a live price from CoinMarketCap,
  Yahoo Finance, CoinDesk, Coinbase and Binance.
- The v3 model does not always write `[n]` citations and can repeat itself on
  long answers. Both are model quality, expected to improve with version 4.

## Tests

`cd web && npm test` (vitest) covers the automatic search decision, HTML-to-text, passage ranking and the
budget, query parsing, the grounded prompt, citation links, and the URL guard.

# Docs site

The public documentation at **docs.neuralgtr.com**: how to use NeuralGTR, written for the people who use it, not for
contributors. This page covers how the site is served, where its pages come from, what it gives search engines and AI
assistants, and how staff edit it in the admin console. The internal docs (this folder) stay the source of truth; the
docs site is written from them for users and never names the archived models.

## Contents

- [Serving](#serving)
- [Content](#content)
- [Pages](#pages)
- [Search](#search)
- [Search engines and AI assistants](#search-engines-and-ai-assistants)
- [Stale pages](#stale-pages)
- [Translations](#translations)
- [The admin console](#the-admin-console)
- [Code](#code)

## Serving

The docs are part of the web app (`web/src/app/docs/`), so they deploy with it. Where they show depends on the
surface ([services.md](../operations/services.md#product-and-admin-console-are-separate)):

| Where | Address of a page | How |
| --- | --- | --- |
| One host (`NEURALGTR_SURFACE=all`, local development) | `localhost:3000/docs/local-models` | served as is |
| One host, opened as `docs.localhost:3000` | `docs.localhost:3000/local-models` | the proxy treats a request for the docs host as the docs surface |
| The product host (`app`) with the docs host pointed at it | `docs.neuralgtr.com/local-models` | as above: one process serves both hosts by the `Host` header |
| Its own container (`NEURALGTR_SURFACE=docs`) | `docs.neuralgtr.com/local-models` | the docs only |

On the docs host, `/` is the docs home and `/<slug>` a page; robots.txt, sitemap.xml, llms.txt, llms-full.txt and
search.json are the docs' own (`docsRoute` in `web/src/lib/surface.ts`). Old `/docs/...` links there redirect to the
short address, so every page has one URL. The app, the admin console, sign-in and every API answer 404 there, and the
admin API refuses to run on a docs-surface process (`productOnly`). On the product host, `/docs/...` redirects to the
docs host.

The docs host is `NEURALGTR_DOCS_URL` (default `https://docs.neuralgtr.com`); `docs.localhost` on any port always
counts, for local development. Pages are the same for everyone, so the proxy marks them
`public, s-maxage=600, stale-while-revalidate=86400` for a CDN; inside the server they are cached too (see
[the admin console](#the-admin-console) for how a publish reaches them).

## Content

Each page is one Markdown file with a short front matter:

```markdown
---
title: Local models
description: Run a model on your own computer, with no account and nothing sent anywhere.
section: models
order: 0
reviewed: 2026-11-30
sources: docs/product/local-models.md, docs/product/web.md
---

What the page helps with, in a sentence or two.

## A section
```

| Key | What |
| --- | --- |
| `title` | the page's heading and its search result title (at most 90 characters) |
| `description` | the line under the title, the meta description and the llms.txt line (at most 200; search results show about 155) |
| `section` | the sidebar group: `start`, `apps`, `models`, `features`, `code`, `privacy`, `help` |
| `order` | place in the section, smaller first (default 100) |
| `reviewed` | the day someone last checked the page against the app (YYYY-MM-DD) |
| `sources` | the internal docs it was written from, comma-separated; a change to one makes the page [stale](#stale-pages) |

The page's file name (or its address in the console) is its slug: lowercase words joined by `-`. A few slugs are taken
by the site itself (`docs`, `api`, `admin`, `app`, `login`, `account`, `search`, `sitemap`, `robots`, `llms`).

Pages come from two places (`web/src/lib/server/docs/store.ts`):

- **The repository**, `web/content/docs/*.md`, reviewed like code. Every one must parse; a test checks that, that links
  between pages (written `/local-models` or `/providers#local-servers`) point at pages that exist, that each source
  exists, and that no page names the archived models.
- **The database** (`docs_pages`): pages staff write or edit in the console. A published row replaces the repository
  page with the same slug; a hidden row takes it off the site.

Writing for the site: plain, short sentences in the second person, the app's own names in **bold**, what to do before
why. Don't promise anything [direction.md](direction.md) doesn't mark true, and say plainly what isn't out yet.

## Pages

- **Home** (`/`): what the docs cover, the first pages most people need as cards (**Start here**), then every
  section as a card with its pages (**Browse by topic**).
- **A page** (`/<slug>`): breadcrumbs, the title and description, when it was last checked, the text, a line to tell
  us what's wrong or missing, then the previous and next page. A table of contents of its `##` and `###` headings sits
  on the right on wide screens and marks the section being read; on narrower ones it folds above the text. Every
  heading has an anchor link.
- **Sidebar**: the sections, each with its mark, and their pages. Below 1024px it moves into a sheet that opens from
  the **Menu** bar under the header, which also shows the section and page you are on.
- The look (`web/src/components/docs/docs.css`) is light first, with hairline rules and the website's ink; dark
  follows the theme switch in the footer and the system setting.
- Markdown is GitHub-flavoured with highlighted code; raw HTML in a page shows as text.

## Search

The box in the header searches every page in the browser. On first focus it loads `search.json` (titles, headings,
descriptions and text), then matches each word of the query as a word start, best first: a title match counts most,
then a heading (the result links straight to it), the description and the text. `/` anywhere on the page jumps to the
box (so does Cmd/Ctrl+K); arrows and Enter pick a result. If the index can't load, the box says so and offers a retry
(`web/src/lib/docs/search.ts`).

## Search engines and AI assistants

Everything is rendered on the server, so crawlers read the whole page without running scripts.

- **Metadata:** each page has its own title (`<title> · NeuralGTR documentation`), description, canonical URL on the docs host,
  Open Graph and Twitter cards.
- **Structured data:** a `TechArticle` (headline, description, last change, section) and a `BreadcrumbList` on every
  page, a `WebSite` on the home.
- **robots.txt:** every crawler, AI crawlers included, may read everything; it points at the sitemap.
- **sitemap.xml:** the home and every page, each with its review day as `lastmod`.
- **llms.txt** ([llmstxt.org](https://llmstxt.org)): each section's pages with their descriptions; **llms-full.txt**:
  every page's Markdown in one file.

The website's own robots.txt, sitemap and llms.txt are separate ([web.md](web.md#search-engines-and-ai-crawlers)).

## Stale pages

A page may no longer match the app when:

| Reason | When |
| --- | --- |
| **Not checked in 90 days** | its `reviewed` day is more than 90 days ago |
| **Never checked** | it has no `reviewed` day |
| **App changed since check** | one of its `sources` changed in git after its `reviewed` day |
| **Repository page changed** | it is a console edit of a repository page, and the repository page changed since |

Source dates come from `web/scripts/docs-sources.mjs`, which runs before `npm run dev` and `npm run build` and writes
each source's last commit day to `web/content/docs/sources.json` (not committed). A build without git history (the
Docker image) writes an empty file: then no page is stale for that reason, and the other reasons still apply.

To fix a stale page, check it against the app, change what's wrong, and set `reviewed` to today.

## Translations

The docs come in every UI language ([i18n](i18n.md#locales)) at the language's address (`/de/local-models`). A
translated page is a file with the English page's name in the language's folder: `web/content/docs/de/local-models.md`.
A page with no translation shows in English, with a note saying so, and names the English page as its canonical
address. The sidebar is the same in every language: section and order always come from the English page.

A translation's front matter adds one line, `translated:`, the fingerprint of the English page's title, description
and text it was made from. When the English page changes (in the repository or by a console edit), the fingerprint no
longer matches, and the translation shows a note that it may be out of date, with a link to the English page.

Every change to an English page updates its translations in the same change, and a new page comes with all of them
([i18n](i18n.md#translations)): stamp each one once it matches, and the script reports nothing before you commit. The
note is a fallback for an edit made in the console, which changes only the English page, so no reader is shown an old
page as if it were current.

```bash
cd web
node scripts/docs-translations.mts                     # each language: missing and out-of-date pages
node scripts/docs-translations.mts --stamp de/memory   # once a translation matches the English page again
```

Translate or update the page, then stamp it. The content test (`web/src/lib/server/docs/content.test.ts`) checks that
every translation parses, belongs to an English page with the same section, order and sources, has a `translated:`
line, and links only to pages that exist. Console edits are English only.

## The admin console

**Docs** in the console ([admin.md](admin.md#sections-and-links)) lists every page with its state: **Live**, **Draft**
or **Unpublished**; **Console only** or **Edited here**; **Unpublished changes**; and why it's stale. **Needs a
check** shows only the stale ones.

A page opens in an editor with a live preview (side by side on wide screens, as tabs on phones). With `docs.manage`:

| Action | What it does |
| --- | --- |
| **New page** | a page of the console's own, at a new address, as a draft |
| **Save draft** | keeps the text; the site doesn't change |
| **Publish** | the draft goes live (an edit equal to the repository page just goes back to it) |
| **Unpublish** | takes the page off the site (a repository page stays hidden until published again) |
| **Discard changes** / **Delete page** | drops the console's row: back to the repository's text, or the page is gone |
| **Mark checked against the repository** | after bringing an edit up to date with a changed repository page |

A page that doesn't parse can't be saved or published; the editor says why. Every change is in the audit log
(`admin.docs_*`). A publish, unpublish or discard refreshes the site's cache at once on that server; other servers and a
CDN catch up within ten minutes.

| Route | Methods | Needs | What |
| --- | --- | --- | --- |
| `/api/admin/docs` | GET, POST | docs.view / docs.manage | every page and where the site is; POST `{ slug, text }` creates a draft |
| `/api/admin/docs/[slug]` | GET, PUT, POST | docs.view / docs.manage | one page; PUT `{ text }` saves the draft; POST `{ action }` publishes, unpublishes, discards or rebases |

Viewers and Support may read the pages; only Admins may change them.

## Code

| Path | What |
| --- | --- |
| `web/content/docs/` | the repository's pages; `<locale>/` their translations |
| `web/src/app/[locale]/docs/` | the home, pages and layout, prerendered per language |
| `web/src/app/docs/` | robots.txt, sitemap.xml, llms.txt, llms-full.txt, search.json (English) |
| `web/src/lib/docs/` | pure parts: `pages.ts` (format, headings, staleness, translations), `search.ts`, `site-files.ts`, `url.ts`, `links.ts` |
| `web/src/lib/server/docs/` | `store.ts` (repository + database + translations, the console's actions), `live.ts` (the cached published pages, per language) |
| `web/src/components/docs/` | the Markdown renderer, sidebar and phone menu, table of contents, search box and the site's CSS |
| `web/src/components/admin/sections/docs.tsx` | the console's Docs section |
| `web/scripts/docs-sources.mjs` | the sources' last-change days |
| `web/scripts/docs-translations.mts` | which translations are missing or out of date; stamps one |

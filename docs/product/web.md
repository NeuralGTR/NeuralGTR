# Web app

`web/` is NeuralGTR's website and its browser app: chats with any model (local, your own provider keys, or
hosted open models) and the Code page. It is a TypeScript app that talks to model servers over their
OpenAI-compatible APIs.

## Contents

- **Basics:** [Run it](#run-it) · [Addresses](#addresses) · [Website](#website) · [Stack](#stack) · [How it works](#how-it-works) · [Projects](#projects) · [Context](#context) · [Rules in other languages](#rules-in-other-languages)
- **Models:** [Model picker](#model-picker) · [Model presets](#model-presets) · [Model identity](#model-identity) · [NeuralGTR products](#neuralgtr-products) · [Continue in Code](#continue-in-code) · [Open models](#open-models) · [Hosted open models](#hosted-open-models) · [Research models](#research-models) · [Context meter](#context-meter) · [Usage and cost](#usage-and-cost) · [Spending limits](#spending-limits)
- **Replies:** [Visual answers](#visual-answers) · [Thinking in the reply](#thinking-in-the-reply) · [No em dashes](#no-em-dashes) · [Images for text-only models](#images-for-text-only-models) · [Video](#video) · [Tools](#tools) · [Image and video generation](#image-and-video-generation) · [Skills](#skills) · [Quotes in messages](#quotes-in-messages) · [Long messages](#long-messages) · [Message queue](#message-queue) · [Background replies](#background-replies) · [Scheduled chats](#scheduled-chats) · [Waiting](#waiting) · [Voice input](#voice-input) · [Voice mode](#voice-mode) · [Realtime voice](#realtime-voice)
- **Interface:** [Design](#design) · [Themes](#themes) · [Keyboard shortcuts](#keyboard-shortcuts) · [Phones](#phones) · [Welcome](#welcome) · [Tips](#tips) · [Donate](#donate) · [Code page](#code-page) · [Installing the web app](#installing-the-web-app) · [Updates](#updates) · [Loading speed](#loading-speed)
- **Development:** [Layout and naming](#layout-and-naming) · [README images](#readme-images) · [Checks](#checks)

## Run it

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt   # terminal 1, port 8000
cd web && npm install && npm run dev                                       # terminal 2, http://localhost:3000
```

The UI talks to several model servers at once: `NEURALGTR_API_URLS` (see
`web/.env.example`, copy to `web/.env.local`) is a comma-separated list, by default
`http://127.0.0.1:8000,http://127.0.0.1:8090,http://127.0.0.1:8092` (our own server, the GGUF
fine-tune from `scripts/serve/gguf.sh`, and a third-party open model on :8092, see
[Open models](#open-models)). The model picker lists every model they serve; each
request goes to the first server of the chosen model (`lib/server/models.ts`); when
several serve the same id, the next takes over if one is unreachable or answers 5xx, 429 or
402. A server that is down is skipped. `NEURALGTR_API_KEY` is sent to every server as a
bearer token, and `url#model-id` declares a server's model instead of asking it; both are
for hosting ([hosting.md](../operations/hosting.md)), as is `NEURALGTR_CONTENT_POLICY`. For web search, also start
SearXNG: `docker compose -f deploy/searxng/docker-compose.yml up -d` ([search.md](search.md)).

### Plain HTTP addresses

The app also works when it's opened over plain HTTP at another address, such as a home server at
`http://192.168.1.20:3000` or a Tailscale name. Browsers don't count those pages as secure, so they
leave out some APIs; the app uses fallbacks (`web/src/lib/secure-context.ts`): ids from
`crypto.getRandomValues` instead of `crypto.randomUUID`, and copying through a hidden text box when
`navigator.clipboard` is missing. The microphone and passkeys still need HTTPS or `localhost`.

## Addresses

The website is at `/` and the app is under `/app` (since 2026-11-29; [decisions.md](../project/decisions.md#2026-11-29-the-website-at--the-app-at-app)):

| Address | What it is |
| --- | --- |
| `/` | the [website](#website): what NeuralGTR is, the download, the way into the app |
| `/app` | the chat |
| `/app/code` | Code ([Code page](#code-page)); the old `/code` redirects here (308) |
| `/share/<token>`, `/login`, `/account`, `/link`, `/pair`, `/pair/models`, `/admin` | stay at the top: links people already hold, and addresses built into the desktop app, the extension and phone QR codes, point at them |

The rules live in `web/src/lib/surface.ts` (`routeFor`) and run in `web/src/proxy.ts`. In NeuralGTR Desktop
(`NEURALGTR_SURFACE=desktop`) there is no website: the window opens `/app`, and `/` redirects there. With
`NEURALGTR_ACCOUNTS=required`, `/app` and below need a session but the website stays open. After signing in,
people land on `/app` unless `?next=` says otherwise. The installed web app ([Installing the web
app](#installing-the-web-app)) starts at `/app`; its manifest `id` stays `/` so apps installed earlier stay the same app.

## Website

The product's website lives in `web/src/app/(site)/`, written for people who run models locally and for
privacy-minded people and teams. It is several short pages, each one a link you can open and share, around one
header and footer (`(site)/layout.tsx`, `components/site/shell.tsx`):

| Page | What it says |
| --- | --- |
| `/` | What it is (an AI workspace: one interface for every model; never described as a chatbot or chat app), **Open in your browser** and the download, the app at work, a strip of what it works with, feature rows (local models, Code, screen control, remote coding from a phone or browser, your own keys), a grid of what it does in one place (a native app, the encrypted remote link, the sandbox, sessions that work together, automations), the products, the privacy promises, a comparison teaser, a closing call. It shows only what makes someone want to install and use the app; chat features (search, documents, voice) are on `/features` |
| `/how-it-works` | The three routes (your computer, your own key, our hosted models) with where your messages go, the picker, local models, providers, ways in |
| `/local-models` | Running open models on your own computer: three steps, what fits your machine, the local servers it connects to, why it is private |
| `/products` and `/products/<id>` | Desktop, Code, `ngtr`, the Chrome extension, the browser app, Code on your phone and Local Anywhere: each with its own page, an animated scene, what it does and whether it is out yet |
| `/features` | Search, documents, charts, voice, memory and Python, each with a scene, then the rest |
| `/compare` | The comparison (below) and notes for people coming from other apps |
| `/privacy`, `/teams`, `/faq` | The promises, self-hosting and team controls, questions and answers |
| `/contact` | How to reach us: two choices, people using the app and companies, each an **Email us** link to `CONTACT_EMAIL` (`neuralgtr@gmail.com` for now) with its own subject; security reports, bugs, and questions and ideas (Discussions) on GitHub; then the social accounts. Plain `mailto:` links, no form, so nothing is stored on our side |
| `/download` | The file for the visitor's computer, how to bring what the earlier app has, then one line per system with its packages, and `ngtr` for the terminal (npm, Homebrew). While `WINDOWS_SIGNED` in `web/src/lib/site.ts` is false it says that Windows may warn and shows the installers' SHA-256, as GitHub says it |
| `/changelog` and `/changelog/<slug>` | Every release, newest first, and each release on its own page ([Changelog](#changelog)) |
| `/contributors` | Everyone whose commits are in the repository, then three ways to join them ([Contributors](#contributors)) |

Everything the pages say comes from the `site` message catalog (`messages/en/site.json`) through
`siteContent(locale)` in `components/site/content.ts`, so the pages, the menu and the footer agree; page titles come
from `generateMetadata` and follow the locale too ([i18n.md](i18n.md#migrated-areas)).

- **Look.** A plain, rounded look of the site's own (`components/site/site.css`): neutral greys, the app's charcoal
  in dark mode, large tight Geist headings, soft tints that tell the products apart (`PRODUCT_LOOK` in
  `components/site/parts.tsx`), ink pill buttons like the app's, and line icons in the app's style (`SiteIcon`). Pages
  open with a centred statement; feature rows alternate sides, short copy next to a live scene. It follows the light or
  dark theme like the app, scoped to `.site`.
- **What the site avoids.** Lists of points are plain text divided by hairlines, not a tile each; headings have no
  small label above them; buttons and links carry no arrows; a product that anyone can use has no status badge (one
  that isn't out yet says so in plain text); nothing pulses, glows or fades in as it scrolls; and the copy has no
  numbered sections, invented figures or two-word slogans.
- **People.** Hand-drawn people (`components/site/people.tsx`, after Open Peeps, CC0) stand beside page tops, product
  tiles and the closing call, and sway a little. They are restyled for the site: heavier dark ink lines, a flat colour
  each (`--peep-1` … `--peep-5` in `site.css`), a sticker edge in that colour so they read on light and dark tiles, and
  some turned to face the other way.
- **Logos.** The "Works with" strip and **How it works** show each local server's and provider's mark, from the same
  MIT icon set as the app's provider logos (`AppLogo` and `ProviderLogo` in `components/ui/provider-logos.tsx`);
  llama.cpp and generic OpenAI-compatible servers, which have none there, get a line icon. A tint colours only its
  tile (`--tile`), never what sits on it, so the scenes keep the app's neutral colours. The comparison's tiles
  (`components/site/rival-mark.tsx`) are the exception: each product shows in its own app icon's colours, taken from
  its own site, and Claude shows the Claude app's mark rather than Anthropic's.
- **Animated scenes, not still pictures.** `components/site/scenes.tsx` draws short looping clips of real flows in
  code: a chat about a contract answered by a local model offline, the picker switching routes, a local model
  downloading and starting, Code fixing a bug (read, diff, **Allow** / **Deny**, tests, checkpoint), screen control filling in a spreadsheet
  (screenshot, click, typing, the glow and the **Pause** / **Stop** bar), `ngtr` in a terminal, the extension asking before it reads a site, and one per feature. They follow the theme, weigh nothing
  and play only while on screen; each has a pause button, a text description for screen readers, and shows its last
  frame still under **Reduce motion**. Keep their steps and labels the app's own; when the UI they show changes,
  change them too. Product pages for Code and the browser app also show a real screenshot. The clips use the
  app's own look (Geist text, its small radii and grey sidebar), so they match the real app.
- **Availability.** Each product shows whether it is out: the browser app **Available now**; the desktop app, Code
  `ngtr` and Code on your phone (which pairs with the desktop app) **Coming soon** until `DOWNLOAD_URL` is set; the
  Chrome extension until it is in the Chrome Web Store. Products that don't exist yet aren't listed.
- **Breadcrumbs.** Every page below the home page shows where it is (**Home › Products › Desktop app**,
  `components/site/breadcrumbs.tsx`), with the same trail as `BreadcrumbList` structured data
  ([Sitemap and sitelinks](#sitemap-and-sitelinks)).
- **The header** has the logo, the pages and one button, **Open the app** (no account is needed, so **Sign in** is only in
  the footer). **The Products menu** in it opens on hover or keyboard focus (CSS) and links each product's page; following a link closes it until the pointer leaves (`menu-trigger.tsx`).
  On phones every page is in one menu (`components/site/phone-menu.tsx`, a `<details>` that closes on navigation).
- **The footer** has link columns: **Products**, **Learn** (how it works, local models, features, compare,
  privacy, and any page not placed elsewhere), **Get started** (the app, Code, the download, sign in, create an
  account), **Resources** (docs, FAQ, changelog and, only once `SOURCE_URL` is set, the source code and license) and
  **Company** (teams, contact). **Download** links
  `/download`, which says when the desktop app is coming until `DOWNLOAD_URL` is set; the header's desktop button
  links there too. Under them, beside the copyright line, small icons for the Discord server and social accounts (`SOCIAL_LINKS` in `lib/site.ts`, `components/site/social.tsx`: Discord, X, Instagram, TikTok, YouTube; the same list is the Organization structured data's `sameAs`, and is above the license in the README and its translations) and a **System / Light / Dark** switch
  (`components/site/theme-switch.tsx`) saves the same choice as Settings in the app (`lib/theme.ts`).
- **The comparison** (`/compare`) puts NeuralGTR next to ChatGPT, Claude, opencode, LM Studio, Ollama and Open
  Interpreter: local models (also on a server without the app, setting up other coding tools on them in one command, and
  turning Safetensors weights into a quantized model), any provider with your own keys, no account, chat with documents, web search, voice, a
  coding agent, using your apps (computer use), steering coding sessions from your phone, whether that remote link is end-to-end encrypted, a desktop app on all three
  systems, free, and (only once `SOURCE_URL` is set) open-source code. A plain tick means yes and a short dash no;
  NeuralGTR's column is a soft tinted band. Each product shows its own mark (`components/site/rival-mark.tsx`, same
  icon set; initials where the set has none). LM Studio's agent is Bionic, a separate app, and cells only Bionic earns
  say so. Cells are conservative: where a product has a feature with a catch, the cell says it in words (**Limited**,
  **Separate app**, **In its Bionic app**, **Through a local server**, **With an account**, **macOS and Windows**,
  **Voice input only**, **In transit only (TLS)**, **Not stated**, **Launches other tools**, **Manual steps per tool**). A
  NeuralGTR feature that is on `main` but not in a release yet says **In the next release**; the release that ships it
  turns the cell into a tick. `COMPARED_AS_OF` in `content.ts` is
  the date it was checked; check every cell against the products' own pages and bump it when you change it. On
  phones each feature is a card, NeuralGTR first.
- **Only real features.** Every product and feature named exists today; a limit or setting is described as it
  works (Code's usage limits are per turn and session, not per day).
- **Phones.** One column, every page in the menu, **Open the app** kept; scenes reflow (the extension's side panel
  goes under the page). Check every page at 375 px wide after changing it: nothing may scroll sideways.
- **The desktop app has no website:** its `/` and the site's pages go to `/app` (`lib/surface.ts`).
- **Local Anywhere** shows as released (the product page, the comparison, the FAQ and the model's own product list)
  because `ANYWHERE_OUT` in `web/src/lib/site.ts` is true, since desktop 0.2.0 ([local-anywhere.md](local-anywhere.md)).
- **Download and source links** are in `web/src/lib/site.ts`. `DOWNLOAD_URL` is null until there is a release to
  download: then the browser chat is the main button and the download says **Coming soon**; once it is set the
  download leads, and the Code page's button uses it too. `SOURCE_URL` is the public repository; only while it is
  set do the pages call the code open source and link to it (set it back to null if the repository goes private).
- **Every privacy line** on the page is one [direction.md](direction.md) marks true. When a promise changes
  there, change the page in the same change.
- **The screenshots** are `web/public/site/chat.png`, the README's `docs/images/app-chat-dark.png` resized to
  1600 px wide (`sips -Z 1600`), and `changes-light.png` / `changes-dark.png` (on the Code product page and the app's
  Code page), from the full-size window captures in `docs/images/code-shots/`. Refresh them when the README images are
  retaken ([README images](#readme-images)).

### Changelog

`/changelog` shows NeuralGTR's [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github),
newest first, the newest one with its notes in full; `/changelog/<tag>` is one release on its own page, so each can be
linked, shared and found. Nothing on the page is written by hand: publishing a release on GitHub is what adds it.

- **Writing a release.** Publish it on GitHub with a tag (e.g. `v0.2.0`), a title and notes in Markdown, written for
  people who use NeuralGTR rather than as commit messages. The first paragraph is the summary the list, the feeds and
  search engines show. The same rules as the rest of the site apply: only shipped features, only privacy lines
  direction.md marks true, nothing private about the organization. A tag never changes once published; it is the
  page's address.
- **Loading.** `loadReleases()` (`web/src/lib/server/changelog.ts`) asks GitHub's REST API for the repository in
  `SOURCE_URL` (`lib/site.ts`) and caches the answer for five minutes (`"use cache"`), so a new release, or one taken
  back, shows within minutes. That is about twelve calls an hour per server, inside GitHub's 60 an hour without a token.
  When GitHub doesn't answer, the last list the server read stays, for a day at most.
- **At once.** With `NEURALGTR_GITHUB_WEBHOOK_SECRET` set (32 characters or more), GitHub can say when a release changes:
  a webhook of the repository with that secret, content type `application/json` and only the **Releases** event, sent to
  `<site>/api/releases/changed`. A message counts only with GitHub's signature (`X-Hub-Signature-256`). Nothing in it is
  used: it only has the list read again, from GitHub itself. It reaches the one server process that gets it, so others,
  and a message that is lost, wait the five minutes.
  `parseReleases()` (`lib/changelog/changelog.ts`) checks the reply where it enters: drafts, releases with no publish
  date, tags that can't be one path segment and links that aren't GitHub's are dropped. Pre-releases are shown and
  marked **Pre-release**; the newest stable one is marked **Latest**, as GitHub does.
- **No releases, or GitHub down.** With no release yet the page says so and points to the feeds. When GitHub can't be
  reached, refuses or answers something that isn't a list, the page says the releases couldn't be loaded, never an
  empty list that reads as "no releases".
- **Private repository.** While the repository is private, GitHub answers 404 without a token: set
  `NEURALGTR_GITHUB_TOKEN` to a fine-grained token with read-only **Contents** access to that one repository. It's
  only sent to `api.github.com` and never logged. Once the repository is public, remove it.
- **Notes** are rendered from Markdown with `react-markdown` + GFM (`ReleaseNotes` in `components/site/changelog.tsx`):
  raw HTML is dropped, headings are stepped down under the page's own, links open on their site with
  `rel="nofollow noopener"`, and pictures show as links (their hosts aren't ours). The page words (headings, badges,
  the empty and error states) are in the `changelog` message catalog.
- **Search engines.** Each page has its own title, description and canonical link, and `<link rel="alternate">` to
  both feeds. Each release has its own share picture, `/changelog/<tag>/og.png` (`[slug]/og.png/route.tsx`: the
  site banner's white lockup on black with the release's title, tag and date), a `BlogPosting` and a `BreadcrumbList`
  (`lib/changelog/json-ld.ts`); the index is an `ItemList` of the releases, with the site layout's breadcrumb.
  `changelogSitemap()` lists every release for `app/sitemap.ts`. Releases known at build time are prerendered; a newer
  one renders on its first visit.
- **Feeds:** RSS 2.0 at `/changelog/rss.xml` and Atom at `/changelog/atom.xml` (`rssFeed()`, `atomFeed()`): each
  release's title, summary and a link to its page, with absolute links. Check them with `xmllint --noout` or the W3C
  Feed Validation Service on the live site.

### Contributors

`/contributors` thanks the people who build NeuralGTR: a card for everyone whose commits are in the main branch (their
GitHub picture, username and number of commits, linking to their profile), most commits first, then three ways to join
them (good first issues, help wanted, Discussions). The footer links it under **Resources**, the app links it from
**Settings → About**, and the README shows the same people as a picture.

- **Where the list comes from:** GitHub's contributors list for `SOURCE_URL`, fetched by `lib/server/contributors.ts`
  and cached for an hour (a failure for five minutes; `NEURALGTR_GITHUB_TOKEN` only while the repository
  is private). `parseContributors` (`lib/contributors.ts`) checks each entry where it enters: bots are left out, and
  addresses are built from the checked username and id, never taken from the reply.
- **No call to GitHub from the visitor's browser:** pictures go through the site's own image server (`next/image`,
  `images.remotePatterns` in `web/next.config.ts`), so visiting the page tells GitHub nothing.
- **When GitHub can't be reached** the page says so and links the list on GitHub, instead of showing nobody.

### Terms and privacy policy

`/terms` (Terms of Service) and `/privacy-policy` (Privacy Policy) are plain numbered pages from the `site.legal`
catalog, drawn by `LegalPage` in `web/src/components/site/legal.tsx`; `LEGAL_VERSION` in `web/src/lib/legal.ts` is the date they
show.
`/privacy` stays the short list of promises and links to the full policy. Creating an account needs a ticked "I'm 18 or older, and I
agree to the Terms of Service and the Privacy Policy" box (accounts are 18+); the sign-up routes refuse a request
without `acceptTerms: true`, and the account
keeps the version agreed to and when (`terms_version`, `terms_accepted_at`;
[accounts.md](accounts.md#guests-and-the-sign-up-prompt)). The footer lists both pages under **Company**. The policy may only say what
[direction.md](direction.md#1-private-by-default) marks true: encryption is on the server, so it never says we can't
read chats. When the app's data handling, hosting providers or account features change, update the pages and
`LEGAL_VERSION` in the same change; important changes are also announced in the app before they apply.

### Sitemap and sitelinks

Search engines may show a few of a site's pages as links under its main result (Google's **sitelinks**). They pick
them on their own; a site can't choose them, but it can make its main pages easy to tell apart: each key feature has
its own page with its own address, title, heading and description, every page is linked from the same header and
footer with plain link text, and the structure is spelled out for crawlers.

- **One list of pages.** `siteMap(locale)` in `components/site/site-map.ts` lists every public page with its label,
  parent, priority and change frequency, built from `PAGES` and `PRODUCTS` in `content.ts`, the same lists the header,
  footer and phone menu link. `site-map.test.ts` fails if a page under `app/(site)/` is missing from it (dynamic
  routes such as `/changelog/<slug>` excepted) or it names a page that doesn't exist. A new page also goes in
  `SITE_PAGES` (`lib/site-pages.ts`).
- **`/sitemap.xml`** (`app/sitemap.ts`) lists those pages at the site's address, then the entries of every source in
  `EXTRA_ENTRIES` (today the changelog's releases, `changelogSitemap()`). The app, sign-in and shared links are left
  out. Its `lastModified` is `SITE_UPDATED` in `site-map.ts`: bump it when the site's words or pages change.
  `/changelog` takes its newest release's date instead. The docs site has its own sitemap.
- **Breadcrumbs** on every page below home, with `BreadcrumbList` JSON-LD, and the navigation as an `ItemList` of
  `SiteNavigationElement`s (`siteNavigationJsonLd()`), both from the same list (`(site)/layout.tsx`).
- **The site's address** is `NEURALGTR_SITE_URL` (`lib/site-url.ts`, default `https://neuralgtr.com`, no trailing
  slash); the sitemap, canonical links and structured data all use it.
- **Submitting it.** Submitted in Google Search Console (**Indexing → Sitemaps**) and Bing Webmaster Tools
  (**Sitemaps**) on 2026-12-01: `https://neuralgtr.com/sitemap.xml`, and the docs site's own
  `https://docs.neuralgtr.com/sitemap.xml` (its own site in Bing; covered by the domain property in Google).

### Search engines and AI crawlers

The website is meant to be found: by search engines, and by AI search and assistants that read pages to answer
questions. Everything they read is built in `web/src/components/site/seo.ts` from the same words the pages show, so it
can't drift from them. Every page is rendered on the server, so its text is in the HTML for crawlers that don't run
scripts (check with `curl -s http://localhost:3000/faq`).

| What | Where | What it says |
| --- | --- | --- |
| `/robots.txt` | `app/robots.ts`, `robotsFor()` | Every crawler may read the website. AI crawlers are named one by one (`CRAWLERS`: GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, Claude-SearchBot, PerplexityBot, Google-Extended, Applebot-Extended, CCBot, Bytespider, Amazonbot, meta-externalagent and more) so a reader can see they are welcome on purpose. Only the app and signed-in pages are off limits (`PRIVATE_PATHS`: `/app`, `/api`, `/admin`, `/account`, `/login`, `/link`, `/pair`, `/share`), each blocked exactly and below it (`/app$`, `/app/`) so `/apple-icon.png` stays readable. Points at `<site>/sitemap.xml`. The admin console's host answers `Disallow: /`. |
| `/llms.txt` | `app/llms.txt/route.ts`, `llmsText()` | The [llms.txt](https://llmstxt.org) summary: what NeuralGTR is, a link and one line for every page in the sitemap and every product, and a link to the full file. |
| `/llms-full.txt` | `app/llms-full.txt/route.ts`, `llmsFullText()` | The website's text in one Markdown file: how it works, every product with its points and status, features, privacy promises, teams, the comparison as a table, and the FAQ. |
| Page metadata | root layout, `(site)/layout.tsx`, `sitePageMetadata()` | `metadataBase` is the site's address (`SITE_URL`, `lib/site-url.ts`). Each page has its own title (the site layout adds ` · NeuralGTR`; the home page's title is whole), description, canonical link, Open Graph and Twitter cards with the share banner (`app/opengraph-image.png`, `twitter-image.png`). The root sets `applicationName`, keywords and `max-snippet:-1`, `max-image-preview:large` for Google. Signed-in pages keep their own `noindex`. |
| Structured data (JSON-LD) | `components/site/json-ld.tsx` | Every website page: `Organization` and `WebSite`. The home page: every product as an `ItemList` of those `SoftwareApplication`s (`productsJsonLd`). Each product page: a free `SoftwareApplication` (`WebApplication` for the browser app and the phone page) with its operating systems, features and the AGPL license while `SOURCE_URL` is set. `/faq`: `FAQPage`. Breadcrumbs and the navigation list come from `components/site/site-map.ts`. |

- **Site verification.** neuralgtr.com is verified by DNS records at the DNS host, not by tags in the pages: a
  Google Search Console domain property (a TXT record, covering every subdomain) and Bing Webmaster Tools sites for
  `neuralgtr.com` and `docs.neuralgtr.com` (a CNAME to `verify.bing.com` each). A self-hosted copy that can't add DNS
  records can use tags instead: `NEURALGTR_GOOGLE_SITE_VERIFICATION` (Google's HTML-tag token) and
  `NEURALGTR_BING_SITE_VERIFICATION` (Bing's `msvalidate.01` token) add them to every page when set. They are read when
  the pages are built, so set them before the build (Heroku config vars are).
- **Rich results.** Google shows a software app's rich result only with ratings or reviews, which the site doesn't
  have (and won't make up), and shows FAQ rich results only for government and health sites; the markup is still
  read by search engines and AI answers. Check changes with Google's Rich Results Test on the live pages.
- **Keep it true.** The words come from the `site` catalog, so a copy change updates the files. A new website page
  gets its title and description in the catalog and a case in `metaOf()` (`SITE_PATHS`); a new product gets a row in
  `APP_FACTS`.

## Stack

Next.js (App Router) + React + TypeScript + Tailwind CSS, the same stack most
production AI chat front ends use. TypeScript gives one typed language for UI and
the thin server layer.

## How it works

```
browser ──> /api/chat (Next.js route handler) ──> model server /v1/chat/completions
        <── SSE stream, passed through as-is   <──
```

- The browser never calls the model server directly. Route handlers in
  `src/app/api/` proxy to it, so the model server stays on localhost, its URL is
  server-only config, and accounts and usage limits are checked in one place
  ([accounts.md](accounts.md)).
- Replies stream token by token (Server-Sent Events). **Stop** aborts the request.
- Conversations and settings (model, temperature, max tokens, optional system
  prompt) are saved in the browser's `localStorage`; for signed-in people they also sync to the
  account, encrypted ([sync.md](sync.md)).
  The server stores only accounts, sessions and usage counts (optional accounts:
  [accounts.md](accounts.md)), plus the chats you choose to share, encrypted
  ([sharing.md](sharing.md)).
- **Attachments:** the paperclip, drag and drop, or paste adds text, code, PDF,
  Word (`.docx`), Excel (`.xlsx`) and zip files (up to 20 MB each), as many at a time as you
  like and again before sending; they are read four at a time and problems are shown
  in one line (the first, then how many more were skipped). A **zip archive** (up to
  200 MB) is opened in the browser (`fflate`, MIT) and its text, code, PDF, Word and Excel files
  are attached (images too when the model sees), up to 200, skipping `node_modules`,
  `.git`, build output, dotfiles and `__MACOSX`; each is named `archive.zip/path`
  (`zipFiles` and `readAttachments` in `lib/chat/attachments.ts`). Projects take zips the
  same way. Files are converted to
  text in the browser (PDFs with `pdfjs-dist`; a **scanned PDF**, one with no text layer, goes to a model that sees
  as pictures instead, one per page drawn at 1,600 px on the longest side, the first 20 pages (`MAX_SCANNED_PAGES`),
  named `file.pdf (page N)`, with a note when pages were left out; a model that can't see is sent to the picker; Word and Excel files by
  `lib/chat/office-text.ts`, which reads their XML: a document's paragraphs, headings and list items, its
  tables as Markdown tables; a workbook's sheets each as a Markdown table under its name, with the cached
  values of formulas, up to 5,000 rows and 100 columns a sheet; older `.doc` and `.xls` files aren't read) and sent
  inside the user message as `<attachment name="...">...</attachment>` blocks
  before the typed text. A saved message keeps the first 100K characters of a file
  (chats live in localStorage); a bigger file's **whole text** (up to 20M characters) is
  kept in this browser's IndexedDB (`lib/chat/file-store.ts`, `full: true` on the attachment)
  and document search looks through all of it, so a 6 MB chat export is searched end to
  end, not just its opening. That copy never leaves the browser (not synced or shared;
  other devices search the opening only) and is pruned on load once no saved chat or
  project has the file, so private chats' files go then. Excerpts are picked by what
  the user **typed**, not by the attached text. The **+** menu attaches files; files dragged or pasted (⌘V / Ctrl+V) anywhere on the page are attached, not only on the box (a paste into another field stays there; `pastedFiles`, `isEditable` in `lib/chat/attachments.ts`, page listeners in `components/chat/composer.tsx`); dragging a folder attaches the whole folder (its text,
  code, PDF, Word, Excel and zip files, up to 200, skipping `node_modules`, `.git` and build output;
  each file is named by its path). When attachments are bigger than about 60% of
  the model's context, the app sends only the excerpts that best match the question,
  so long PDFs, folders and chat exports can be chatted with. Only passages that
  match strongly are sent (`focusPassages`, `lib/search/rank.ts`): a keyword score of
  at least 30% of the best one, so a rare word such as a name decides and a common one
  ("idea") alone doesn't; the top 12 by meaning when embeddings are on; and the three
  earliest strong matches first ("when did we first talk about…"). At most 60,000
  characters of excerpts are sent (`MAX_EXCERPT_CHARS`): a model finds an answer in a
  few dozen focused passages and loses it, and starts making things up, in hundreds of
  thousands of tokens of loosely matching text. The excerpts come with a note saying they
  are parts of the file to answer from, and when nothing matches the model is told so
  instead of being shown noise. Excerpts are found by **hybrid
  search** (`lib/chat/retrieval.ts`): BM25 keyword scores fused with embedding
  similarity by reciprocal rank fusion, so a passage that answers the question in
  other words is found too. Embeddings come from `scripts/serve/embed.sh`
  (Qwen3-Embedding-0.6B, Apache-2.0, ~640 MB, on :8091, `NEURALGTR_EMBED_URL`) via
  `/api/embed`; each passage is embedded once per page load. Without that server it
  is BM25 alone (`fitDocuments` in `lib/chat/attachments.ts`). The size is an estimate,
  3 characters per token (`documentBudget`, lower than prose's ~4 for logs, code and
  chat exports). Text denser than that (a chat export with a name and timestamp on
  every short line is about 2) can still overflow; when the server answers "request
  too big" (llama-server, OpenAI/vLLM and Anthropic wording, `contextOverflow`), the
  request is built again with excerpts cut by the reported overshoot plus a 15%
  margin and sent again, a few times if needed (`MAX_OVERFLOWS`), so the user gets an answer instead of the error.
- **Images:** when the model server reports image input (llama-server with a
  vision projector, `scripts/serve/gguf.sh`), images can be attached too. They
  are scaled to at most 1024 px, sent as OpenAI `image_url` parts, and shown as
  thumbnails. Models that watch videos take short clips too ([Video](#video)).
- <a id="images-in-a-message"></a>**Images in a message:** a pasted, dropped or picked image is also named where the
  cursor is, as a chip: `@pasted-image-1.png`, or the file's own name as one word. So "make @pasted-image-1.png look
  like @pasted-image-2.png" says which is which, and the model gets each picture with its name. Numbers go on through
  the chat. Click a thumbnail to name it again; **Backspace** after a chip, or the thumbnail's ×, removes both.
  Deleting or cutting the name with other words takes the picture too; undoing that, or pasting the name back, returns
  it. A picture that was never named stays. More than 8 at once are attached without being named (`lib/chat/image-mentions.ts`, `hooks/use-image-mentions.ts`; Code and
  `ngtr` too).
- **Think:** the **Think** (bulb) button asks the model to reason before
  answering (`chat_template_kwargs.enable_thinking`, with 4096 extra reply
  tokens). The reasoning streams into a "Thinking…" pill above the reply, folded until the person clicks it.
  The switch is sent with every chat request, so it works whatever the server's default is
  (`scripts/serve/gguf.sh` starts llama-server with thinking off). Helper calls (titles,
  memory, search plans, summaries; `askModel`) always send `enable_thinking: false`, so a
  server started with thinking on doesn't spend their small token budgets on reasoning.
- **Code tool:** with Settings → Tools → **Run Python** on (default), requests carry a
  `run_python` tool. When the model calls it (or ends a reply with a runnable Python
  code block), the code runs **in the browser** with Pyodide (CPython in
  WebAssembly, loaded from the jsDelivr CDN in a module worker; numpy, pandas and
  sympy load on import; 60 s limit), shown as a quiet "Ran Python" line that opens to the code and output, and the output
  goes back to the model to finish the answer (up to 3 rounds).
- **Memory:** with Settings → Memory on (default), when a message says something
  lasting about you ("I'm a nurse", "call me Sam", "I moved to Berlin"), the model
  adds, updates or forgets facts (`/api/memory`, with guards: pinned memories are
  never changed, forgetting needs you to ask), and "Memory updated" under the reply
  shows what changed. Each reply gets the pinned and identity memories plus the ones
  that match the conversation. A message that refers to an earlier chat ("like we
  discussed last time") gets the matching passages from your saved chats. Memories
  live in `localStorage`. Details: [memory.md](memory.md).
- **Web search:** the model decides on its own when a message needs the web
  (Settings → Automatic web search, on by default): a model that can call tools searches with the
  `web_search` tool ([Tools](#tools)), except that a message the rules are sure needs the web searches first
  for every model; one that can't call tools gets a search before its reply. The **Search** (globe)
  button forces a search before every message. That search runs in the route handler
  (SearXNG + our search layer) and grounds the reply in numbered sources, listed
  above and under the reply. The model still cites them as `[n]`, but the numbers are hidden in the reply and
  in copied text, and the warnings about figures not found in the cited pages are off, unless
  **Settings → Tools → Citation numbers** is on (off by default; then `[n]` link to their sources;
  `stripCitations` / `linkCitations` in `lib/search/citations.ts`). See [search.md](search.md).
- **Links:** when the text you type contains links (up to 3), the model reads those pages before
  answering, instead of searching, and cites them as `[1]`, `[2]` ("Read 2 linked
  pages" above the reply). The pages are fetched by the route handler with the same
  SSRF-guarded fetcher as search; a page that can't be read (login, bot block, not
  HTML) is reported as such. Links inside attached files are never fetched (a chat
  export full of shared links is content, not a request). Settings → Links → **Read linked pages** (on by default).
- **Deep research:** the **Research** button runs several rounds of search: the model
  plans queries, reads the top pages, then writes follow-up queries for what the
  first round missed and reads those pages too (up to 12 sources). The reply is a
  long report (summary, sections, where sources disagree) with `[n]` citations;
  excerpts get up to half the model's context (16K characters at most), and the
  reply at least 3072 tokens. Progress shows as "Researching (round n)".
- **Projects:** workspaces of chats, files, instructions and memory, linked to Code ([Projects](#projects)).
- **Versions (branching):** editing a message or regenerating a reply keeps the
  old version: ‹ 1/2 › arrows on the message switch between versions, each with
  its own following messages (`lib/chat/branches.ts`).
- **Live preview:** HTML code blocks have a **Preview** button that renders them in a
  side panel (full screen on phones), in a sandboxed iframe with scripts allowed but no
  access to the app (no same-origin). Mermaid and SVG draw inline ([Visual answers](#visual-answers));
  **Expand** opens them in the same panel. Mermaid loads from jsDelivr (`lib/visuals/preview.ts`).
- **Visual answers:** tables, charts, diagrams, quizzes, flashcards and callouts in replies;
  see [Visual answers](#visual-answers).
- **Canvas:** a document or code file beside the chat that you and the model edit
  together (`lib/chat/canvas.ts`, `components/chat/canvas-panel.tsx`). Open it with **Canvas** in the
  message box's **+** menu (a blank document), **Canvas** on a code block, or
  **Edit in canvas** under a reply. Type in it directly, or ask the model in its edit box:
  with text selected, the model rewrites only the selection (shown the text around it as
  context); otherwise it rewrites the whole canvas, streamed in live. Quick edits:
  Fix grammar / Shorter / Longer / Simpler for documents, Fix bugs / Add comments /
  Add logs / Clean up for code. Every model edit keeps the previous version (**Undo**,
  up to 30); Preview renders a document as markdown, **Run** opens HTML/SVG/Mermaid in
  the preview panel; Copy and Download (with the language's file extension). While the
  canvas is open, its content is in the model's system prompt, so chat questions can refer to
  it. Edits run with the DRY repeat penalty off and a low temperature, since an edit
  copies most of the text. The canvas is saved with the chat (not for private chats).
- **Voice mode:** the waveform button (shown when the message box is empty)
  starts a hands-free conversation: the model listens, notices when you stop talking,
  transcribes it ([Voice input](#voice-input)), answers, reads the reply
  aloud and listens again. Tap the circle to interrupt, End to stop. Details in
  [Voice mode](#voice-mode) below.
- **Chat names:** a new chat is titled with the first words of its first
  message, then the model names it from what it is about (`/api/title`, a short model
  call after the reply, e.g. "Gold Price Today"). A chat that opens with small
  talk ("hi") is named on a later message, up to the third. Renaming a chat by
  hand stops automatic naming. The call asks the model to label the chat for the
  sidebar rather than to write a title, since chat-tuned models asked for a title
  tend to answer the question; replies that are answers, code or full sentences
  are dropped and the chat keeps its name.
- **Loop guard:** a reply that falls into a loop (the same long line three times, with numbers
  ignored unless they're in the item's label, so "on the 29th floor" / "on the 38th floor"
  repeats count but "Week 1: ..." / "Week 2: ..." don't; the same list label four times in one
  list, as `Label:`, `**Label** -` or `Label —`; or a phrase repeating back to back) is ended there and
  finishes as a normal reply (`lib/chat/loop-guard.ts`, in `/api/chat`). Code blocks are exempt.
  It works with every model and server, so our servers run without a DRY repeat penalty (it bent text the model copies).
- No restrictive system prompt is added (see AGENTS.md); every chat's prompt starts with the model's identity
  ([Model identity](#model-identity)), then the user's own instructions.

## Projects

A project is a workspace: instructions, files, knowledge bases, memories and chats that belong
together, in chats and in NeuralGTR Code (sidebar → Projects → New). Its instructions and files go into the system
prompt of every chat in it; large files are cut to the excerpts that best match the question, like attachments.
Projects live in `localStorage` and sync with an account ([sync.md](sync.md)).

- **The project's page:** clicking a project's name opens it: a blank chat in the project, under a header with
  its tile, name and description (click either to edit them in place), who can see it, how many chats it has, when it
  last changed, **Share** (or **People** once shared) and the settings button. Under the message box are tabs:
  **Chats** (searchable), **Instructions**, **Files** (drop files, pick knowledge bases), **Memory** (memories kept
  for this project only: its chats and linked Code sessions use them, other chats never do; the assistant also saves
  here when you talk about the project) and, in the desktop app or once a folder is linked, **Code**. Beside them on a
  wide screen, **People** shows who is in the project and how to invite someone (or, where that can't happen, why:
  signed out, or a server that doesn't share projects), and **In every chat here** sums up what each chat starts with
  and opens its tab; on a phone **People** sits above the tabs (`components/chat/project-home.tsx`).
- **Project settings** (the settings button, the tile, or the project's `...` in the sidebar): an icon and a colour
  for its tile (16 icons, 8 colours on a faint tint, or the plain grey folder; `lib/chat/project-look.ts`, shown in
  the sidebar too), name, description, instructions, who it's shared with, and **Delete project**, confirmed in place.
  Deleting keeps its chats (they go back to the history) and deletes its project memories.
- **Linked to Code:** in the desktop app the **Code** tab links the project to one Code project (a folder) on each
  computer. Turns of Code sessions in that folder get the project's instructions and memories after your own
  instructions (`RunContext.workspace`; a change reaches a running session as a dated note,
  [desktop.md](code.md#instruction-updates)); the project's chats get the titles and last replies of the five
  latest synced Code sessions there ([sync.md](sync.md#code-sessions)); the tab lists those sessions and opens or
  starts one (`lib/chat/projects.ts`). The window hands the agent host the linked projects' context whenever it changes
  (`workspaces.set`, kept in `code-workspaces.json` in the app's data folder), so [automations](code.md#automations)
  run with the project's instructions and memories as they are at the run, and [`ngtr`](code.md#ngtr) started in
  the folder reads the same file (`desktop/cli/workspace.ts`; the app's Flatpak and Snap keep their data elsewhere, so
  `ngtr` doesn't find it there). Only the window sends it: no paired phone or browser can.
- **Shared projects:** shared with other accounts, everyone in it edits its name, description, instructions and
  files, and chats can be shared with the whole project ([sharing.md](sharing.md#shared-projects)).
- **In the sidebar:** the arrow beside a project's name opens or closes the list of its chats under it (the project
  of the open chat opens by itself). To move an existing chat, drag it onto a project (on a computer), or open its
  `...` menu (in the history or inside a project) → **Move to project**, pick a project or **New project...** (the chat
  goes into the project once it's made), or **Remove from project** to put it back in the history (`moveToProject` in
  `lib/chat/conversation-store.ts`).

## Context

What the model knows besides the chat itself (`lib/chat/context.ts`):

- **Date, time and place:** every request's system prompt starts with today's date (weekday and
  ISO date), time zone with UTC offset and the browser's language, taken from the browser. The local
  time to the minute is added to the end of the newest message instead ("(Added by the app: the user's
  local time is 18:30.)", `timeNote`), so the system prompt and earlier turns stay the same text and
  the provider's [prompt cache](providers.md#prompt-caching) keeps working across turns. The location is what you set in Settings → General → **Location**: type a place, or
  **Detect** (the browser's location, rounded to about 1 km, turned into a city name by `/api/geo`
  with OpenStreetMap's Nominatim; "© OpenStreetMap contributors"). Unset, the model is told the region
  the time zone suggests, marked approximate. `NEURALGTR_GEOCODER_URL` sets another
  Nominatim-compatible service; `off` turns Detect off. `/api/geo` keeps to Nominatim's usage
  policy: one request a second for the whole server, cached answers, a generic User-Agent.
- **Nothing else about your device:** the prompt also says the model can't see your IP address, network,
  browser or hardware, so asked "what's my IP" it says so and tells you how to look it up instead of making one
  up. The app doesn't send your IP to the model, and a lookup through its web tools would show the server's
  address, not yours.
- **Asking for the location:** when a typed message depends on where you are ("restaurants near
  me", "weather tomorrow", "pharmacy open now") and no location is set, the message waits above the
  composer with **Share location** (the browser asks for permission, then Detect as above), **Type a
  place**, **Send without** (not asked again until the tab is closed) and **Don't ask again**
  (remembered in this browser). Once a place is set the message is sent with it. Messages that name
  a place ("weather in Paris") don't ask, and neither do words inside a [quoted reply](#quotes-in-messages) (`needsLocation`, `lib/chat/location.ts`; the card is
  `components/chat/location-prompt.tsx`). Voice mode never stops to ask.
- **Search uses them:** questions about your own date, time or place ("what day is it") are not
  searched, since the answer is already in the prompt. Local questions ("weather here", "near me")
  get a search query written with your location (`localityFacts`, `lib/search/decide.ts`).
- **Long chats:** the history sent is fitted to the model's context: context − reply tokens −
  search reserve − system prompt − a margin (`fitHistory`). On our hosted models a chat's context is the chat
  window, `chat_context` from `/api/models` (`NEURALGTR_CHAT_CONTEXT`, 64K by default), not the model's whole
  window, which Code keeps ([hosting.md](../operations/hosting.md#context-windows)); the picker and the context
  meter show that window. Models on your own keys use their whole window. Older turns that no longer fit are
  folded into a running summary (`/api/summary`, saved with the chat as `summary`), which goes into
  the system prompt, so facts and instructions from the start of a long chat are kept. Editing an
  earlier message rebuilds the summary. If the model can't write the summary, the app keeps a plain one of what was
  asked and answered (`plainSummary`).
- **A chat doesn't stop at its limit:** if the server still says the request is too long, the app learns the real size
  from its answer, fits the chat tighter and sends it again (`lib/chat/fit.ts`, shared with Code). Only a message that
  can't fit at all ends with a note to pick a model with a larger window.
- **Written ahead, so a long chat never waits:** after each reply, once the chat passes 75% of that
  budget (`summaryAhead`, `AHEAD_SHARE`), the summary is updated in the background on the helper model.
  The next message uses it as it is (`splitHistory`): turns it already covers go as the summary, even
  when a few of them would still have fit. A message sent while that summary is still being written
  waits for it rather than writing a second one. If it fails, the next message writes it as before.
- **The summary is a checkpoint:** sections for the **Objective**, **Requirements** (preferences,
  constraints, exact names and numbers), **Decisions**, **Files and sources**, **Done** and **Open**
  (questions and next steps), at most about 300 words (`lib/chat/checkpoint.ts`, shared with
  [Code's compaction](code.md#compaction)). Each update is given the checkpoint so far and keeps
  what still holds instead of starting over. Any model can write it: `## Objective`, `**Goal:**` or
  `Objective:` all count, and a reply with no sections is kept as free-form notes, as before.
- **Context length:** the model's context comes from its server (`/v1/models`), or can be declared
  in `NEURALGTR_API_URLS` as `url#id@32768`. When several servers serve one model, the smallest
  context is used, so a reply that falls over to another server still fits.

## Rules in other languages

A few decisions are made by quick word rules before or instead of a model call: whether Auto search searches first
and whether a question cares about recency ([search.md](search.md#when-the-search-runs-before-the-reply)), whether a message needs the
user's place, which [visual answer](#visual-answers) a message asks for, small talk that isn't a chat title, the
memory hints ([memory.md](memory.md)), [thinking in the reply](#thinking-in-the-reply) and the
[cited-answer check](search.md#pieces). Each rule is a
table of phrases per language in `lib/text-languages.ts`: English, Spanish, Portuguese, French, German and Italian.

- **Matched on the message, not the interface language.** Every language's phrases are tested at once, so a short
  message needs no language detection, and someone using the English interface can write in Spanish. Phrases are
  chosen so they aren't everyday words in another listed language.
- **Whole words in any script.** JavaScript's `\b` only knows ASCII letters, so it fails next to "ú" or "ß"; the
  tables use Unicode letter boundaries instead, and a typographic apostrophe matches a plain one.
- **Grammar that depends on the language** is read from longer text: `textLanguage` names a reply's language from its
  most common words. The cited-answer check skips another language's grammar words only in text written in it, and
  in German, where every noun is capitalised, it checks a lone capitalised word only when it is clearly a name.
- **Other languages behave as before:** no rule fires and the model decides.

## Model picker

The model menu sits in the message box's toolbar and opens upward; its height is capped to the
room above the message box. On phones it is the header's title instead (see [Phones](#phones)). Next to the model's
name it always shows where the chat goes: **On this computer**, the user's provider (its label), or **Hosted** for
our servers. Its sections, in
order, each a short label:

- **On this computer** (private, offline): models running locally in the desktop app (`isLocalModel` in
  `lib/models/model-choice.ts`, the `local…` connections labelled "This Mac: …" or "This computer: …",
  [desktop.md](local-models.md)). Below them, in the desktop app (`components/chat/local-model-offer.tsx`):
  - a download in progress;
  - downloaded models that may not fit here, with **Start** (the others are in the list itself and load when used);
  - with none downloaded, models Ollama or LM Studio already have here, with **Use**, or else two recommended for this
    computer, with the memory each needs, its score where we measured one, and **Get** (download and start);
  - **On Hugging Face** results for what's typed in the filter box, each with its size and whether it fits.

  The first local model is also the default for a new chat (never for Code, whose agent needs a model that handles
  its tools well), since a chat with it never leaves the computer; a model the user picked still wins.
- **Your own models**: the user's own providers ([providers.md](providers.md)), one group per
  connection, shown when there is one. Settings → Models carries the warning that chats with these go straight to that
  company with the user's key, and that NeuralGTR doesn't control what it sees, keeps or does.
- **Hosted open models**: open models made by others that NeuralGTR runs on its own servers as they are
  ([Hosted open models](#hosted-open-models)).
- **GTR Family** (archived, never shown): our own models, archived on 2026-11-30
  ([decision](../project/decisions.md#2026-11-30-the-gtr-models-are-archived)). `GTR_HIDDEN` in
  `lib/models/model-choice.ts` leaves every `gtr-*` model out of the picker, Code and the defaults (`offeredModels`,
  applied to `/api/models` in the browser); the section's code stays for the record.

Each section heading has a short note on the right (made by NeuralGTR, on our servers, with your keys). Each
row has three lines, so it reads at a glance:

1. The model's name, and a "Best for …" pill when it ranks highest for a use ([Best for](#best-for)),
   or a Research chip. Rows have no logo: not every model has one we can show, and a list where some rows
   have a logo and others don't reads as broken.
2. One line on what it is good at ("Strongest at code and at reading screens"), and "via <provider>" for the
   user's own models.
3. A quiet facts line: **Images** (reads images), **Video** (watches videos, [Video](#video)) and **Fast** (a mixture
   of experts, which writes fast) with small icons, then the tags that say something and the context size (`262K`),
   which wrap together so a narrow row never starts with a dot.

Models we know get a readable name, maker and description from `KNOWN` in `lib/models/model-strengths.ts`
(`qwen3.8-27b` shows as "Qwen3.8 27B"); the full id is the name's tooltip, and others show their id.
A display name set in Settings → Models still wins.

Every model has two tags, each with a one-line tooltip (`lib/models/model-tags.ts`, tested in
`model-tags.test.ts`). The facts line shows Filtered and Fine-tuned; the common "No content filter" and
"Not fine-tuned" are left to the line's tooltip, which lists both:

| Tag | Means |
| --- | --- |
| Filtered / No content filter | Filtered when this deployment's content setting is on (`NEURALGTR_CONTENT_POLICY`, sent as `filtered` on each model by `/api/models`), or for OpenAI, Anthropic, DeepSeek and Gemini, which run their own moderation |
| Fine-tuned / Not fine-tuned | fine-tuned by NeuralGTR (only the archived GTR FT models); every model on offer is Not fine-tuned |

### Try with another model

The last reply has **Try with another model** beside **Regenerate**: the picker's list, which says where each model runs.
Picking one asks it the same question, and its reply is a new version of the old one, so ‹ 1/2 › flips between them. Once
a reply has more than one version, the name of the model that wrote the one shown is beside its actions.

- **For that reply only.** `regenerate(model)` in `use-chat.ts` sends the turn, tool rounds included, with
  `replyWith(settings, model)` (`lib/models/presets.ts`): that model's own options, no preset. The chat's model stays
  picked and answers the next message, and **Continue**.
- **What it sends:** the chat, to the model picked, wherever that one runs. The spending limits, the allowance and the team
  policy apply as to any reply.
- **No switching away.** A model that can't see gets no screen control here, since that would hand the chat to one that can.
- **The menu only lists models** (`placement="reply"`): getting or starting a local one stays in the main picker, because
  a model started there becomes the chat's.
- **Not in shared chats**, which keep one version of each reply.

### Best for

The picker shows which model on offer is best for **chat**, **coding** and **vision**
(`lib/models/model-strengths.ts`, tested in `model-strengths.test.ts`). Each model we know has a 0-10 rank
per use, drawn from its maker's published benchmarks (coding: SWE-bench, Terminal-Bench, LiveCodeBench;
vision: OSWorld, AndroidWorld; chat: knowledge and instruction following, and how well it handles this
app's features). The model that ranks highest among those on offer gets a "Best for coding" (etc.) chip, so
the badges move as models come and go, including the user's own providers' models when their names match.
Vision counts only when the server reads images with the model. A tie goes to the model listed first.
Models we haven't ranked never get a badge.

Chips at the top of the menu (**All**, **Chat**, **Coding**, **Vision**, only the uses some model is ranked
for) (a segmented control) switch the list to one ranked list for that use, best first. A model ranked highest for
more than one use gets one pill ("Best for coding & vision"). Add a new model's ranks to `KNOWN` in
`model-strengths.ts` when it is served.

Before the first model list arrives the button says "Loading models" with a soft shimmer instead
of a model name. A dot shows next to the name only when something is wrong: pulsing while the list
loads, red when the model server is offline. The button
shows the provider's name. A filter box appears once there are more than 12 models, and always in the desktop app,
where it also searches Hugging Face. At the bottom, **Add a local model** (desktop app) and **Add an API key** open
Settings → Models on the matching tab. While an external model is picked, a line above the
chat says where it goes and that the provider's data policy applies.

Settings → **Models** has four tabs (on phones they show their names without icons, so all of them fit):
- **On this computer** (desktop app, [Local models](local-models.md));
- **API keys**, which adds and tests providers on this device or in the account, each with its logo;
- **Presets**, the user's [model presets](#model-presets);
- **Preferences**, which picks the helper model for titles, memory and summaries and sets spending limits, sets
  per-model options, and imports or exports the model setup file.

## Model presets
A **preset** is a model saved under a name of its own, with its own instructions, options and knowledge bases: a
"Writing coach" on a local model, a "Contract reader" on a provider's model with the firm's templates as knowledge.
They're made in Settings → **Models** → **Presets** and listed first in the chat's model picker, under **Your presets**,
each with the model it answers with (a preset whose model isn't listed now is left out of the picker and marked in
Settings). Picking one shows its name on the model button; picking a plain model leaves it.

| Field | What it does |
| --- | --- |
| **Name** | What the picker and the model button show (up to 40 characters) |
| **Model** | The model it answers with; the picker's badge still says where the chat goes |
| **Instructions** | Added to the system prompt after the model's own instructions (Settings → Models → Preferences) |
| **Temperature**, **Max reply tokens**, **Reasoning effort** | Override the model's own options while the preset is picked; empty keeps them |
| **Think**, **Web search** | Turn the composer's switches on or off when the preset is picked; **Leave as it is** doesn't touch them |
| **Knowledge bases** | Searched in every chat while the preset is picked, on top of the chat's and its project's ([Knowledge bases](#knowledge-bases)) |

Presets are part of the chat settings (`presets`, and the picked one's id in `preset`; `lib/models/presets.ts`), so
they're kept in this browser and, signed in, sync encrypted with the rest of the settings ([sync.md](sync.md)). A
preset applies while the chat's model is still its model: if that model goes away and another is picked
automatically, the preset stops applying. While it does, `withPreset` folds it into that model's options for the
chat's replies, so the request, the system prompt and the reply length follow it with no second path; side
questions, voice mode and scheduled chats use the model's own options. Up to 50 presets; sharing them with a team
waits for teams ([#41](https://github.com/NeuralGTR/NeuralGTR/issues/41)).

## Model identity

Models don't reliably know their own name, and none know they run inside NeuralGTR. So, like other agent apps,
every chat and Code session's system prompt starts with who the model is and where it runs
(`identityBlock` in `lib/models/identity.ts`): its real name, id and maker when we know them from `KNOWN` in
`lib/models/model-strengths.ts` (else its id alone, never a guessed maker), where it runs, and who serves it
(NeuralGTR's servers, or the user's own connection by its label). Where it runs is two things the caller passes: a
chat or a Code session, and the product (`ProductSurface`: the browser app, the desktop app, the extension's side
panel or `ngtr`). `runsIn` in `lib/models/products.ts` words it, and the [products list](#neuralgtr-products) marks the
same product, so the two never disagree: `ngtr` says it is `ngtr` in the user's terminal, for chats and coding alike
(its agent once answered that it was the desktop app, when every Code session was told so), and a Code session run by
the browser app's own agent host says the browser app. The agent host learns where it runs from its `app` setting
(`desktop`, `ngtr` or `web`). Asked "which model are you?", a model answers with this instead of guessing, quoting the name and id
as given and adding nothing it doesn't say (no parameter count, website or "running on its maker's servers", which
models otherwise fill in from training). No fine-tuning is needed,
so it works with any model. It is placed before the user's own instructions, which can override it. An external
model is told its own name, never another one. Otherwise the model doesn't bring it up.
A name only counts as a known model when nothing but an owner, the maker's own variants and file formats sit around
it (`unsloth/…`, `-Instruct-2507`, `-it`, `-UD-Q4_K_XL`, `-GGUF`). Someone's fine-tune or merge of it
(`Qwen3.5-9B-Abliterated-…`) is named by its own id, without the base model's name, maker or ranks: told it is the
stock model, a fine-tune picks the stock model's habits back up.

The prompt is the same for every model. A model family gets a short note of its own (`lib/models/family-prompts.ts`,
matched on the model's name, so it also reaches the family through the user's own provider) only when a probe
shows a slip that family alone makes and the shared wording can't fix; each note says which probe found it, and a
note can be limited to chats or to Code when the slip shows only there
([Prompts per model family](code.md#prompts-per-model-family)).
Slips many models make are fixed in the shared wording or forgiven by the parsers instead (a quiz written as a
question block, a callout with its marker repeated).

## NeuralGTR products

The model also knows NeuralGTR's other products, so it can point the user at the one that would do a task for them
(`productsBlock` in `lib/models/products.ts`, right after the identity in every chat, the extension's side panel and
every Code session; not in scheduled chats, which run with no one reading). It lists the browser app, the desktop app,
NeuralGTR Code, `ngtr`, the browser extension and Code on your phone, a line each, marks the one the conversation runs
in, and says what is connected here now: the user's browser through the extension (its tools are offered), computer
access and screen control in a desktop chat, the extension signed in to the account but in another browser.

- **Answer first, recommend second.** Asked how to do something, the model answers in full for where the user is,
  then adds one line when another product would let it do the task instead of explaining it: the extension for a task
  on a website, the desktop app's computer access or screen control for one on the computer, Code for work in a
  project. Once per conversation, dropped if the user isn't interested.
- **Connected beats recommended.** What is connected here is used, never recommended again.
- **Long tasks go where they keep running:** Code sessions run with the window closed, `/goal` works until the
  objective is done, automations repeat on a schedule, a paired phone follows and approves, `ngtr -p` runs one task
  to its end in scripts and CI, and a chat's [reply runs on](#background-replies) when the tab closes.
- **Where it runs is marked once:** the product line, or the Code line in a Code session outside `ngtr`. The `ngtr`
  line says it does chats and Code, with the user's own keys, local models and web search.
- **Only real links.** A download is offered only once it exists: `DOWNLOAD_URL` and `EXTENSION_URL` in
  `lib/site.ts`; while they are unset the model says the product isn't out yet and where the site says when. Someone
  already in the desktop app, Code or `ngtr` has the desktop app, so it isn't offered to them.

How to connect the extension stays in one place (`BROWSER_CONNECT_HOW`, `lib/browser/tools.ts`), used by the chat's
"not connected" line and by Code's products block. When a product gains or loses something the list names, change
`products.ts` in the same change. The model also knows a desktop chat can move its task to Code
([Continue in Code](#continue-in-code)) and, where that is offered, offers it for project work and calls it on a yes.

## Continue in Code

A chat's task can move into a new [NeuralGTR Code](code.md) session with its context, so work
that started as a question ("how would I add dark mode to my site?") carries on where the files are. In the desktop app
the session starts in the app; in a browser signed in to the account, and in the [extension's side
panel](browser-extension.md#continue-in-code), it starts in [`ngtr`](code.md#ngtr) in your terminal.

- **From the chat's menu:** **Continue in Code** in a chat's **⋯** menu in the sidebar (not in shared chats).
- **From the model:** the `continue_in_code` tool, offered in chats that aren't private or shared (a private chat isn't
  kept, and the session would keep its words) wherever one of the two dialogs can answer it (`handoffAvailable` in
  `lib/agent/handoff.ts`): the desktop app, or a browser signed in to the account. The model calls it when the user asks
  to do the task in Code or says yes after it offers; its `task` is written for an agent that hasn't seen the chat, and
  `project` names a folder when the user named one.

**In the desktop app** either way opens the **Continue in Code** dialog (`components/chat/handoff-dialog.tsx`): the goal
(the model's `task`, or from the menu the user's latest message), a tick for **Include the chat's latest messages**, and
the project, picked from Code's projects (the one the model named, or the only one there is) or with **Open a folder…**.
Nothing starts until the user presses **Start in Code**; closing it, or stopping the reply that asked, tells the model
it was cancelled. On start the app switches to Code, makes a session in that project and sends its first message as
soon as the session has a model: the goal, then `Context from the chat "<title>":` and the chat's latest messages
(user and assistant, oldest first, tool runs left out; each cut at 2,000 characters, about 8,000 in all, saying how
many earlier ones were left out), with the files attached to them (at most 10, the newest) as the message's files.
The chat stays as it was; the model's reply ends with a line saying the work goes on in Code.

**In a browser** (signed in; `components/chat/terminal-handoff-dialog.tsx`) the dialog has the same goal and tick, and
**Get the command** instead of a project: the same first message and files are left in the account under a code, and
the dialog shows `ngtr --from-chat ABCDE-FGHJK` with a copy button, to run in the project's folder with `ngtr` signed
in to the same account (`ngtr login`). The folder you run it in is the project. `ngtr` takes the hand-off, starts a new
session with it as the first message (a task typed after `-p` goes after it) and, in the full-screen interface, says
which chat it continues. Videos stay behind; they never leave the browser they were added in.

- **The code** (`POST /api/handoffs`, `lib/server/handoffs.ts`): two groups of five characters without look-alikes,
  about 50 bits, kept in the web process's memory only, never in the database or a log. It works **once**, for **10
  minutes**, and only for the same account: a code from another account answers exactly like an unknown one. An account
  has at most 5 waiting (a sixth drops the oldest), the server 200 in all, a hand-off is at most 8 MB, and each account
  may make 20 and take 20 a minute.
- **Who may leave and take one.** A browser (its cookie, with the usual origin check) or the extension (its bearer
  session) leaves one; only `ngtr`'s own session (`GET /api/handoffs?code=`, bearer) takes one. `ngtr`'s token still
  reads nothing else in the account: it gets only what it is handed with a code.
- **Typing it.** Lower case, spaces and a missing dash are fine, and O, I and L read as 0, 1 and 1
  (`normalizeHandoffCode`). A used, expired or mistyped code says so in plain words.

The message and the tool are in `lib/agent/handoff.ts`, the dialogs' lifecycles in `lib/agent/handoff-machine.ts`
(driven by `hooks/use-code-handoff.ts`) and `lib/agent/terminal-handoff-machine.ts` (`hooks/use-terminal-handoff.ts`,
and the extension's side panel), the Code side in `components/code/code-workspace.tsx` (`handoff`, SessionView
`start`), and `ngtr`'s in `desktop/cli/ngtr.ts` (`--from-chat`).

## Open models

Any GGUF chat model from Hugging Face can sit in the picker. The default third
slot is [Qwen3.5-9B-Uncensored-HauhauCS-Aggressive](https://huggingface.co/HauhauCS/Qwen3.5-9B-Uncensored-HauhauCS-Aggressive)
(Apache-2.0), a build of Qwen3.5-9B with the refusals removed, so it
gets the same 64K context, tools and vision. Its GGUF has no MTP layers, so speculative decoding
uses the small draft model in `exports/draft/` instead (about 18 tok/s on an M4):

```bash
SPEC=draft-simple ALIAS=qwen3.5-9b-hauhau scripts/serve/gguf.sh exports/qwen3.5-9b-hauhau-gguf 8092
```

The files (Q4_K_M + the `mmproj` vision encoder) go in `exports/qwen3.5-9b-hauhau-gguf/`.
It is listed under its own name. A 16 GB Mac holds one 9B model at a time, so
stop any other 9B server while it runs; the picker only lists servers that are up.

## Hosted open models

NeuralGTR hosts open models made by others on its own servers: any model on our servers whose
id isn't a `gtr-*` id. They are full models on offer, not experiments. Each keeps its own name and maker, sits
in the picker's **Hosted open models** section, and is tagged Not fine-tuned, since we run it as its maker
(or the build's author) ships it. Picking one needs no extra step, and a saved pick stays on the
next visit. When no model was picked yet (or the saved one is gone), chats and Code start on **Qwen4 35B**
(`DEFAULTS` and `chooseModel` in `lib/models/model-choice.ts`; while a server still runs the models it replaced,
Qwen3.6 35B for chats and Qwen3.8 27B for Code), then the first other model. The system prompt tells each one its own name.
On Modal each one runs as its own scale-to-zero GPU app
([hosting.md](../operations/hosting.md#more-open-models)). Five are served, from four families:
Qwen4-35B-A3B (the default), Qwen3.8-27B (the vision and computer-use pick), Gemma 4 26B-A4B, Mistral Small 3.2 24B and
gpt-oss-20b, each its maker's official open weights, unmodified.

## Research models

Research models are listed in their own group: tiny models made to test training, not to chat with (`gtr-*-nano`, `smoke`, plus any ids
in `NEURALGTR_RESEARCH_MODELS`, comma-separated; `isResearchModel` in `lib/models/model-servers.ts`).
Choosing one asks first ("Use it anyway"). The app never picks a research model on its own: when the
saved model is gone, or a research model was saved from an earlier visit, it switches to the first
everyday model (`chooseModel` in `lib/models/model-choice.ts`). If only research models are served, one
is used.

## Context meter

A small ring in the message box (`components/chat/context-meter.tsx`), with the chat's running [cost or tokens](#usage-and-cost) beside it, shows how full the model's
context window is: grey, then the text colour from 70%, red from 90%. Clicking it opens a card with
the share and "X of Y tokens", a bar, the model, where it runs (NeuralGTR servers or the provider),
the number of messages, the longest reply allowed, the last reply's length and speed, and the draft
being typed. The count (`lib/chat/context-usage.ts`, tested in `context-usage.test.ts`) is exact when the
server reported usage for the last reply (`prompt_tokens` + its reply, saved as `stats.prompt`) plus
estimates for anything after it; otherwise every message is estimated and the card says "about". Once a
chat has outgrown the window and its older messages are summarized ([Context](#context)), the card
says so; otherwise it shows no note. It also shows the chat's [usage and cost](#usage-and-cost).

## Usage and cost

Every reply records what it used (`stats` on the message, `lib/chat/chat-usage.ts`, tested in
`chat-usage.test.ts`): the model that wrote it, the tokens it read (`input`, every request of a continued reply
added up) and wrote, as the server reported them (`stream_options.include_usage`). The reply's footer shows the
tokens it wrote, with what it read on hover. When the server reports no usage, the count is streamed chunks, shown
as `~` and marked as an estimate. A [background reply](#background-replies) a tab follows (opened in another tab,
or after a reload or the desktop app's window was reopened) is counted and priced the same way when it ends, by the
model that started it (`replyModel` on the message while it runs).

- **Cost** is for the user's own keys only: the tokens at the provider's list price from the
  [model catalog](providers.md#model-catalog), worked out when the reply finishes and kept with it, so a later price
  change or a removed connection doesn't change old replies. Only reported usage is priced, never an estimate. Input
  read from the provider's prompt cache is priced at the catalog's cache-read price
  ([prompt caching](providers.md#prompt-caching)); cache writes are priced as plain input.
- **NeuralGTR's own models** have no per-token price (they are limited per day instead,
  [accounts.md](accounts.md#usage-and-limits)), so they show tokens only.
- **Per chat:** the chat's running total sits beside the [context meter](#context-meter)'s ring: its cost so far on
  your own keys, or its tokens for a chat with no priced reply (hidden on phones, where the cost still shows). It
  grows as each request of a reply finishes, tool rounds included, never from a guess mid-stream. The card adds the
  replies up ("This chat: X in · Y out") and, when any reply was priced, the cost, with how many replies had no
  price. Tokens count the versions shown; the cost also counts earlier versions of a regenerated reply, since each
  was paid for (the same total the chat's [spending limit](#spending-limits) sees). The app's helper calls (titles,
  summaries, search plans) aren't counted.

## Switching models in a chat

Another model picked in a chat that already has replies hasn't read any of it, so a line above the message box says what
that costs, from the [context meter](#context-meter)'s count: more waiting for a model on the user's computer, input tokens
(with their price, when it is known) on the user's own key, more of the allowance on our models. It never blocks the switch,
and goes once the new model has answered or the user switches back. Code sessions show the same line
(`lib/chat/model-switch.ts`, `components/chat/model-switch-note.tsx`).

## Spending limits

**Settings → Models → Spending limits** sets dollar limits on what the user's own keys spend: one per chat and one
per day (`spendLimits` in settings, `spendState` in `lib/chat/chat-usage.ts`, tested in `chat-usage.test.ts`).
Empty or `0` is no limit; both are off by default.

- **What counts:** the [cost](#usage-and-cost) kept with each reply, so only priced replies on the user's own keys,
  at list price. Every version of a regenerated reply counts, since each one was paid for. NeuralGTR's own models
  and replies with no price never count, and neither do the app's helper calls (titles, summaries, search plans).
- **Today** starts at local midnight and adds up every chat in this browser (and the ones synced into it).
- **When a limit is reached**, the next request on a priced model isn't sent, tool rounds included: the reply says
  which limit was reached, what was spent, and what to do (start a new chat, switch to a NeuralGTR model, wait for
  midnight, or raise the limit). Models without a price still work.
- **The context meter's card** shows each limit set with what's spent against it ("Today's limit: $0.42 of $2.00").

The check runs in the page, because the costs are worked out and stored there. It's a limit the user sets for
themself, not protection against someone else: a provider's own budget settings are the hard stop.

## Visual answers

Replies can carry visuals the chat draws, not just text (`components/chat/visuals/`,
wired in `components/chat/markdown.tsx`). The model writes them as plain markdown or fenced
blocks, so any model can produce them and a reply still reads fine as text (exports,
shared links, the API):

| In the reply | Drawn as |
| --- | --- |
| A markdown table | An interactive table: click a header to sort (numbers as numbers, blanks last), filter rows (over 8 rows), **Copy** (tab-separated, pastes into a spreadsheet), **CSV**, and **Chart**, which plots one numeric column at a time against the first text column. Numeric columns are right-aligned. |
| ` ```chart ` with JSON | A chart (`lib/visuals/chart.ts`): `bar` (grouped, `stacked`, `horizontal`), `line`, `area`, `pie`, `donut`, `scatter`; up to 8 series. Legend, hover tooltips, a **Table** view, Copy CSV, **CSV** and **SVG** downloads. |
| ` ```mermaid ` | A diagram drawn inline (flowchart, sequence, timeline, mind map, state, ER, gantt, ...) in a sandboxed frame that grows to fit. **Code**, **Expand** (preview panel), **SVG** download. |
| ` ```svg ` | An illustration, in the same sandboxed frame. |
| ` ```quiz ` with JSON | An interactive quiz (`lib/visuals/quiz.ts`): one question at a time, single or select-all answers, **Check** with the explanation, a score at the end with the missed questions reviewed, **Try again**. |
| ` ```flashcards ` with JSON | A deck: flip a card, **Got it** / **Still learning**, review the cards left, shuffle. |
| ` ```choices ` with JSON | A question with answers to click ([Questions](#questions)). |
| `> [!NOTE]` (also TIP, IMPORTANT, WARNING, CAUTION) | A labelled callout (GitHub alert syntax). |

Chart JSON: `{"type": "bar", "title": "...", "x": ["A", "B"], "series": [{"name": "...", "data": [1, 2]}], "unit": "%"}`
(optional `stacked`, `horizontal`, `xLabel`, `yLabel`; scatter `data` is `[[x, y], ...]`). Quiz JSON:
`{"title": "...", "questions": [{"question": "...", "options": ["...", "..."], "answer": 1, "explanation": "..."}]}`
(`answer` is a 0-based index, a letter, the option text, or a list for select-all; `true`/`false`
without options makes a true/false question). Flashcards JSON: `{"title": "...", "cards": [{"front": "...", "back": "..."}]}`.
The parsers accept the variants models tend to write (`labels`, `values`, number strings, `A)` prefixes).

- **Settings → Tools → Visual answers** (on by default) adds a short guide to the system
  prompt (`VISUALS_PROMPT` in `lib/visuals/visuals.ts`) saying when each visual helps and how to write
  it. It describes formats only. Models with less than 4096 tokens of context don't get it.
  The blocks always render, whatever the setting.
- While a reply streams, a chart, quiz or diagram shows "Drawing…" until its block is complete;
  tables become interactive once the reply ends.
- Chart colours are a fixed categorical palette validated for colour-blind separation, with
  separate light and dark steps; a pie folds slices past 8 into "Other". Text stays in the
  theme's ink colours.
- Diagrams and SVG run in a sandboxed iframe (`allow-scripts`, no same-origin) with Mermaid's
  `securityLevel: "strict"`, so drawn code can't reach the app; the frame reports its height
  and the drawn SVG to the page by `postMessage`.

### Questions

When the model needs the user to choose before it can go on (which option, what level, what format), it
ends the reply with a ` ```choices ` block (`lib/visuals/choices.ts`, `components/chat/visuals/choices-block.tsx`):

```json
{"question": "Which city?", "options": ["Paris", {"label": "Rome", "description": "Short detail"}], "multi": false}
```

- The chat draws the question with one button per option (up to 12; duplicates dropped). Clicking
  one sends its label as the user's next message, so the model reads a plain answer and any model
  or API client can follow the chat. With `"multi": true` the options are ticked and **Send** sends
  them in one line ("Paris and Rome").
- **Something else…** opens a box for the user's own answer (`"other": false` hides it).
- Only the last reply's question can be answered, and only while nothing is being written; on older
  replies, in a shared chat by someone else, and in shared links it stays as a record of what was asked.
  A message that needs the user's place still asks for it first (lib/chat/location.ts).
- `VISUALS_PROMPT` tells the model the format and to ask only when the answer really depends on it.

### Asking for a quiz, flashcards, a chart, a diagram or a table

A guide in the system prompt is not enough for a 9B model: asked "quiz me on the multiplication
table", it searched the web and answered with a plain list. So a message that clearly asks for a
visual (`visualRequest` in `lib/visuals/visuals.ts`: "quiz", "test me", "flashcards", "diagram",
"flowchart", "chart", "graph", "table", ...) gets a short format hint at its end, in the formats
this model writes reliably. The hint goes only into what is sent (the chat shows the message as
typed), inside `<format-hint>` tags that `/api/chat` strips before building a search query.
Off with Settings → Visual answers, and never in Research mode.

- **Quizzes and flashcards are lettered text**, not JSON: `**1. Question?**`, `A) option`...,
  `Answer: B`, `Explanation: ...`, and `Front:` / `Back:` pairs. `splitTextQuiz` and
  `splitTextFlashcards` (`lib/visuals/quiz.ts`) find them in any reply (also "Question:", "Options:",
  "Correct Answer: B) 20" layouts and Term/Definition pairs) and draw the interactive quiz or deck
  in place of the text; the intro and anything after stay as text. While the reply streams the
  quiz shows "Writing quiz…", so the answers never flash by.
- **No automatic web search** for quiz and flashcard requests (the topic is almost always general
  knowledge, and search results pull the reply into a cited answer). The Search button still
  forces it. These replies get up to 1500 tokens, other visuals 800.
- **Repairs:** repeated options are merged; an answer given as text wins over a wrong letter; an
  arithmetic question ("What is 7 x 9?") is answered exactly by the app (no `eval`), and if no
  option is right the last one is replaced with the right value. A question left with one option
  is dropped.
- **Answer key:** when questions still have no answer, the app asks the model once more for just
  the letters (`answerKeyPrompt`, `/api/summary`, low temperature) and stores them at the end of
  the reply as `<!-- answer-key: 3=B 5=A -->`, which markdown doesn't show. Answers to non-math
  questions are only as good as the model's; the lasting fix is the visual-answer SFT data
  (`sft.visual_examples`, [data.md](../models/data.md#visual-answer-conversations)), measured by
  `eval-chat --suite visuals`.

## Thinking in the reply

The reply is what the user reads; a model's thinking goes in the folded **Thought it through** pill above it. Servers
that separate reasoning send it as `reasoning_content` (llama.cpp with `--reasoning-format deepseek`, Anthropic's
thinking) or `reasoning` (vLLM, Ollama, OpenRouter); the reader takes both. But models of every family also slip it
into the text, mostly with Think off: they plan out loud before the answer or a tool call ("The user wants Snake. Let
me build… I should… Actually, I can just…"). Two layers keep it out, for any model:

- **The prompt:** the identity block every chat and Code session starts with (`lib/models/identity.ts`) asks the model
  to write the reply to the user, not plan out loud, with one short sentence before a tool call.
- **The fallback** (`lib/chat/thinking.ts`, run by the shared reply reader `lib/chat/sse.ts`, so chats, the
  extension's panel, Code and `ngtr` all get it): `<think>…</think>` at the start of the text goes to the reasoning,
  and so does self-talk at the start of a reply. Self-talk begins by talking about the user in the third person ("The
  user wants…", "Okay, so the user…") or with gpt-oss's "We need to…", with planning in the same paragraph ("Let me",
  "I should", "maybe"), so an answer about a user (a user story) isn't taken for it. The paragraphs that go on
  planning ("Let me…", "Actually…", "their computer", a list under a line ending in ":") follow it; the first one that
  doesn't is the answer, with everything after it. Text is held only while its first words could still be self-talk,
  and a planning paragraph until it ends, so answers stream from their first word and planning never flashes up and
  vanishes. A reply is never left empty: without a tool call, the last paragraph is the answer.

Checked on 2026-12-07 with the hosted models told to plan out loud: Mistral Small's and Qwen4's planning (before a
file write) moved into the pill, gpt-oss's came as reasoning anyway, and answers written to the user were untouched.
The openers and planning words cover Spanish, Portuguese, French, German and Italian too ("El usuario quiere… necesito",
"Der Nutzer möchte… werde ich"; [Rules in other languages](#rules-in-other-languages)). Checked on 2026-12-12: the
hosted models answering in Spanish, German and French slipped no thinking into 12 replies (gpt-oss's came as reasoning);
told to think out loud, Mistral Small opened each language that way, and those replies are the tests' samples.

## No em dashes

Models scatter em dashes through their prose, which makes it read as machine-written, so replies don't have them
(owner, 2026-12-10). As with thinking, there are two layers:

- **The prompt:** the identity block (`lib/models/identity.ts`) asks every model, in chats and Code, to use a comma, a
  colon, parentheses or a new sentence, also in documents, commit messages and comments it writes for the user.
- **The fallback** (`lib/chat/dashes.ts`, run by the shared reply reader, so chats, the extension's panel, Code and
  `ngtr` all get it, and by scheduled chats and chat titles): an em dash that joins two pieces of text becomes ":" after
  a list item's, heading's or bold label, "-" in a range of numbers, and "," elsewhere.

What keeps its dashes: code, a dash that stands alone or opens a line, languages where it is ordinary grammar (Russian),
the folded thinking, and text that isn't a reply (canvas edits, files a model writes, summaries the app keeps:
`verbatim` in `StreamHandlers`). A reply can't tell a dash the user asked for from one that slipped, so one between two
words is rewritten even then, unless it is in a code block.

The app's own words follow the same rule: no em dash in UI text, and "-" for an empty table cell
(`lib/i18n/catalog.test.ts` checks the catalogs).

## Images for text-only models

Some models can't read images (Qwen4 35B and gpt-oss on our servers run without a vision file, to keep
their memory for long chats). Picking an image for one of our models that can't see still works: when the
message is sent, our strongest model that reads images (Qwen3.8 27B, by the vision ranks of
[Best for](#best-for)) describes each picture once, writing out all the text in it, and the chosen model gets
that description in place of the picture, marked as written by another model (`lib/chat/image-describe.ts`,
`messageContent` with `vision: false`). The description is kept with the message, so it isn't made again.
This is only for models we serve: an image never goes to a server the chat's own model doesn't already go to,
so the user's own providers and local models that can't see refuse images with "Pick a model marked Images in
the model picker". Code sessions do the same.

## Video

Models marked **Video** in the picker (on our servers, Qwen3.8 27B and Gemma 4 26B) watch clips the user attaches
with **+**, drops or pastes: up to 2 minutes and 16 MB each (`readVideo` in `lib/chat/attachments.ts`). The clip
goes to the model as an OpenAI-style `video_url` part, which llama-server decodes at one frame a second
([hosting.md](../operations/hosting.md#video)). The chip shows its length ("Video · 0:42").

- **Kept in the browser:** the clip is stored in IndexedDB with the chat's big attachments (`file-store.ts`), not
  in the conversation, and put back for each request (`withVideos`). A request carries at most 16 MB of video,
  newest first; older clips are sent as a short note with their name and length, so the model knows they were there.
- **Models that can't watch:** attaching a video there fails at once with "this model can't watch videos. Pick a
  model marked Video in the model picker", and the server refuses a request carrying video for such a model with
  the same words (`noVideo` in `lib/server/models.ts`). Switching to such a model mid-chat sends earlier clips
  as the note. There is no stand-in description as there is for [images](#images-for-text-only-models): a
  description of a video loses too much.
- **Where:** chats on the web and in the desktop app, with our models and with the user's own connections that
  take a video the same way (a `video_url` part): **OpenRouter** and **custom** OpenAI-compatible endpoints, local
  ones included (llama-server, vLLM). Such a model is marked Video when its listing (`input_modalities`) or the
  [model catalog](providers.md#model-catalog) says it watches videos (`takesVideo` in
  `lib/server/providers/shared.ts`). Other providers never get a clip, and the server refuses one for them with the
  same words: OpenAI and Anthropic have no video input, and Gemini wants its own format, which isn't built. Not
  yet in Code.
- **A server offers video** with `+video` on its entry in `NEURALGTR_API_URLS` (`url#id@131072+vision+video`,
  [hosting.md](../operations/hosting.md#web-app-settings-for-hosting)); `/api/models` reports it as `video` and in
  `input_modalities`.

## Tools

Besides `run_python`, a chat offers the model tools it can call mid-reply. They are plain OpenAI tool
calls with clear descriptions, so they work with the hosted open models, the user's own providers and local models alike
(AGENTS.md: every feature works with models we didn't fine-tune). `lib/tools/chat-tools.ts` decides which
sets a chat gets and writes their system-prompt lines; `hooks/use-chat.ts` runs the calls and sends the
results back, up to 12 rounds per message (Settings → Tools → **Tool rounds per message**, 1–40).

| Tools | Offered when | Runs where |
| --- | --- | --- |
| `web_search`, `fetch_url` | Search is on (**Search** or search-when-needed), not during deep research | Our server, `api/tools` (SearXNG and the SSRF-guarded page reader, `lib/server/web-search.ts`) |
| `remember`, `forget`, `recall` | Memory is on, and the chat isn't private or shared | This browser's memory list ([Memory tools](memory.md#memory-tools)) |
| `skill` | Skills in chats is on and there are skills ([Skills](#skills)) | This page (built-in and browser skills), or the desktop app (your `~/.neuralgtr/skills`) |
| `run_terminal`, `read_computer_file`, `list_computer_dir`, `write_computer_file`, `open_url`, `read_clipboard`, `write_clipboard`, `take_screenshot`, `notify` | NeuralGTR Desktop with computer access on, not in shared chats | The desktop app, asked in a native dialog ([Computer access](code.md#computer-access)) |
| `user_browser_*` (tabs, navigate, snapshot, find, read, click, type, fill, select, press, scroll, hover, screenshot, wait, console, network) | The NeuralGTR browser extension is connected to this page (or, in NeuralGTR Desktop, paired with the app), not in shared chats | Your own Chrome, in its **NeuralGTR** tab group; it acts there without asking unless you turn a question on in the extension's settings ([Browser extension](browser-extension.md)) |
| `generate_image`, `generate_video` | One of your providers makes pictures or videos (OpenAI, xAI, Google Gemini), not in private or shared chats | Your provider, through our server's `api/media` ([Image and video generation](#image-and-video-generation)) |
| `mcp__<server>__<tool>` | NeuralGTR Desktop with **Use connectors in chats** on (Settings → Connectors), not in shared chats | Your MCP servers and [connectors](connectors.md), run by the desktop app; a tool that may change something is asked about in a native dialog ([MCP servers in chats](code.md#mcp-servers-in-chats)) |
| `continue_in_code` | NeuralGTR Desktop, not in private or shared chats | The app's **Continue in Code** dialog: the user picks the project and starts the session ([Continue in Code](#continue-in-code)) |

The calls stay out of the way of the answer, and the parts of one reply (words before a search, the search line, the
answer) sit close together as one turn, with the reply's actions only under its last part (`sameTurn` and
`turnReplies` in `web/src/lib/chat/tool-runs.ts`). They act on the whole turn: copy, edit in canvas and read aloud take
every part, and the ‹ 1/2 › versions of a regenerated turn show there too, not under its first part. A run of calls (Python included) folds into one quiet line that
says what they did ("Searched the web twice, read 3 pages", a lone call's own line such as "Recalled: …", or
what the running one does now, with **· 1 failed** after it when one failed), as in Code's transcript
([desktop.md](code.md#a-quieter-transcript)). It opens to a line per call with its one-line summary
("Searched the web: …", "Remembered: …", "Ran in Terminal: …"), each closed until clicked, failed ones too
(their line says **Failed**), then opening to its output (`web/src/lib/chat/tool-runs.ts`). A picture or video the
model made keeps its own card, open. A screenshot is shown in its card and sent to the model as an image
in a message after the tool result (tool results are text only). A model that can't read images gets the screenshot
described by one of our vision models instead ([Images for text-only models](#images-for-text-only-models)); in
Code, and where no describer is allowed, it gets a note saying to pick a model that reads images. In a shared chat or link, web results are
shared as they are, while memory, computer and MCP calls keep only their summary (`shareableField`).

In Auto search mode the web tools are how a model that can call tools searches: it decides when, and the
chat runs no search before its reply unless the rules are sure the message needs the web. **Always** and
**Research** still search first, and so does Auto for a model without tools ([search.md](search.md#when-the-search-runs-before-the-reply)). NeuralGTR Code offers the same two web tools
([desktop.md](code.md#tools)).

### Tool-call repair

Models we didn't fine-tune, small and local ones most of all, make the same few slips in a call:
the arguments as a JSON string inside the JSON (`"{\"query\": \"…\"}"`), `"20"` for 20, `null` for
an optional field, a field the tool doesn't have, a code fence around the JSON, or a tool name from
another harness (`bash`). `lib/tools/repair.ts` fixes each one against the tool's own schema, and
only where that makes the fix unambiguous: a name that isn't offered is mapped when it means one
tool here (`python` → `run_python` for the Python runner, `search_web` → `web_search`), text that is
a number or boolean becomes the schema's type, `null` is dropped from an optional field, and
unknown fields are dropped only when the schema closes the object. Anything else goes to the tool
as the model sent it, so the tool's own error tells the model what to change. A call that isn't
JSON at all, or names no offered tool, comes back with that message instead of running. The
repaired call is what goes back in the history, so the next request is valid too. NeuralGTR Code
uses the same module ([desktop.md](code.md#tools)).

### Long tool results

A fetched page, Python output or a computer tool's result can be far longer than the model should
read at once. Each tool has its own limit for what the model reads (`PYTHON_OUTPUT_CHARS`,
`FETCH_OUTPUT_CHARS`, `COMPUTER_OUTPUT_CHARS` and `BROWSER_OUTPUT_CHARS` in `lib/tools/chat-tools.ts`; the Python runner now
collects up to 2M characters instead of stopping at 8K). A longer result is cut to its first and
last lines with a note saying how much was cut, and the whole text is kept in this browser
(IndexedDB, 7 days, never synced or shared) under an id that the note names
(`lib/tools/tool-output.ts`). `read_output` is then offered in that chat: it reads the saved text by
line (`offset`, `limit`) or lists the lines that match a pattern, so the model can reach the middle
instead of guessing. `api/tools` reads a page up to 1M characters before that cut, so a long
document isn't lost in the proxy either.

### When the tool rounds run out

Without this, a model that still wanted a tool after the last allowed round ([Settings →
Tools](#tools)) would stop mid-way with nothing said. Instead every call in that last reply gets a
result saying it wasn't run, and the message is sent once more with no tools offered, so the reply
answers from what it already has and says what it couldn't check (`TOOL_LIMIT_NOTE` in
`lib/tools/chat-tools.ts`, `hooks/use-chat.ts`).

## Knowledge bases

A knowledge base is a named collection of your own documents (files, whole folders, zip files and links) that chats can
search. It is made once in **Settings → Knowledge** and attached wherever it's wanted:

- **to a chat**, from the message box's **+** menu → **Knowledge** (`components/chat/knowledge-picker.tsx`); a chip in
  the message box shows what the chat searches;
- **to a project**, in the project's dialog; every chat in it then searches it.

How a message uses them (`web/src/lib/knowledge/`):

1. Before the reply, the message (with the one before it when it is a short follow-up) is searched in the attached bases:
   BM25 over passages, joined with embeddings when an embedding model runs (`NEURALGTR_EMBED_URL`), the same two as for
   [attachments](#context). Vectors are made once per document, in the background, and kept.
2. The best passages, from twelve documents at most and within a fifth of the model's context, go into the system prompt,
   each with its document's name. Nothing matching, the model is told so and that it shouldn't invent it.
3. The reply says **Read N of your documents**, which opens to their names.

No tool call is needed, so it works with every model, local ones included.

**Where it's kept.** Texts and index live in the browser (IndexedDB, `store.ts`), or in the desktop app's window. With
**Keep in my account** on, the texts are also stored encrypted in the account and reach your other devices
([sync.md](sync.md#knowledge-bases)). As with attachments, the passages found go to whichever model answers; with a
local model they stay on the computer. They aren't part of a shared chat.

**Limits:** 50 bases, 1,000 documents and 12 million characters in each, 4 million in one document. Scanned PDFs have no
text to read (in a chat, a model that sees reads their pages as pictures). A link is read once; **Read the page again** refreshes it.

**Giving one to someone else:** **Export** saves the base with its text as one file and **Add from a file** reads it.
There are no teams in the app yet, so there is no base several accounts edit, and no model presets to attach one to.

## Image and video generation

When one of your providers ([Bring your own model](providers.md)) has an image or video API, chats and
NeuralGTR Code offer the model `generate_image` and `generate_video`. They are plain tool calls, so any
model that calls tools can use them, whichever provider the chat itself talks to. The provider is the chat's
own connection when it makes that kind, else the first of yours that does (`pickConnection` in
`lib/media/media.ts`). Nothing is offered when none of your providers makes media, and the tools never appear
in private or shared chats (the file would stay in the browser, or others would spend your key) or in Code
automations.

| Provider | Pictures | Videos |
| --- | --- | --- |
| OpenAI | `gpt-image-2`, medium quality: about $0.053 per 1024×1024 picture | None (OpenAI shut down its video API on 2026-09-24) |
| xAI | `grok-imagine-image`: $0.02 per picture | `grok-imagine-video` at 720p: $0.07 per second |
| Google Gemini | `imagen-4.0-generate-001`: $0.04 per picture | `veo-3.1-fast-generate-preview` at 720p: $0.10 per second (4, 6 or 8 s) |

**Google has shut both of these down** (Imagen 4 on 2026-08-17, Veo 3.1 Fast on 2026-10-22, by its list of deprecations), so pictures and videos with a Gemini key fail
until the app uses the models that replace them. OpenAI ends `gpt-image-2` in February 2027.

Prices are the providers' list prices checked on 2026-11-27, xAI's on 2026-12-29 (OpenAI's pricing page, xAI's page of each model, Google's Gemini
API pricing), and kept in `MEDIA_OFFERS`. The provider bills your own key, so the app's figure is only an
estimate; the call's card and the note the model reads both give it.

**Caps.** One picture or video per call; a video is at most 8 seconds; a description at most 4,000
characters; and at most 50 pictures and 10 videos per account a day (per network for guests), counted on the
server before the provider is called and given back when the provider refuses (`MEDIA_LIMITS`,
`claimMedia` in `lib/server/media.ts`). The worst day at list prices is about $10.65. The count lives in the
server's memory, so a restart forgets it: it guards against a looping model, it isn't an allowance. A team's
managed policy can turn either tool off ([Managed policy](code.md#managed-policy)).

**How it runs.** The page (or the agent host) posts the ask to `api/media`, which calls the provider through
the SSRF guard with the key from your connection. A picture comes back whole. A video starts as a job that
the client asks about every 5 seconds, for up to 10 minutes (`lib/media/client.ts`); the finished file is
fetched by the server, following the provider's download link by hand so the key only goes to the
provider's own host, up to 60 MB. Nothing asked or made is stored on the server.

**Where it ends up.** In a chat, the file is kept in this browser (IndexedDB, `lib/chat/file-store.ts`) and
shown under its card with a **Download** link; the saved chat holds only its id, so another device or a
shared link shows a note instead. In NeuralGTR Code it is saved in the project (`media/<words>-<id>.png`
unless the model gives a path) and shown as an artifact ([desktop.md](code.md#pictures-and-videos)).

## Skills

Skills are instructions for a kind of task, the same idea as in NeuralGTR Code
([Skills and slash commands](code.md#skills-and-slash-commands)). The system prompt names each skill with
its description; when a request fits one, the model loads it with the `skill` tool and follows it. Typing
**/** in the message box opens a menu of skills (arrows, **Tab** or **Enter** to pick, **Esc** to close);
a message that starts with `/name` runs that skill, its instructions going in that request's system prompt
while the chat shows what you typed. Plain tool calling and text, so it works with any model
(`lib/tools/skill-tools.ts`, `hooks/use-chat-skills.ts`).

| Skills | Where they come from |
| --- | --- |
| Built in: `summarize`, `translate`, `proofread`, `explain-simply`, `brainstorm`, `browser` | The app (`CHAT_SKILLS`); `/browser <task>` does a task in your own browser through the [extension](browser-extension.md) |
| Yours, in a browser | **Settings → Skills**, kept in this browser (`lib/tools/skill-store.ts`); import a `SKILL.md`, download one to share |
| Yours, in NeuralGTR Desktop | The `SKILL.md` folders in `~/.neuralgtr/skills` and `~/.agents/skills`, shared with Code; made, edited, imported (`.zip` or folder) and exported (`.zip`) in **Settings → Skills** |

Your skill of the same name replaces a built-in (**Customize** on a built-in saves such a copy). Any skill
can be turned off in **Settings → Skills**, which applies to chats and Code alike; **Skills in chats** turns
the whole feature off for chats. A project's own skills stay in Code.

**Writing a skill with AI.** The skill form (**New skill**, **Edit**, **Customize**) has a box at the top:
describe the skill ("plan a week of meals with a shopping list") and **Write it** fills in the name,
description and instructions; on a skill that already has text the box becomes **Change it** ("also ask for
the budget first"). It runs on the helper model when one is set (**Settings → Models**), else the chat model,
through `api/skill-draft` (`lib/tools/skill-writer.ts`). The prompt asks for a `SKILL.md` with a worked
example and tells the model to write instructions, not do the task; the parser takes the file out of code
fences and thinking, and names and describes a reply that left out its front matter from what you asked.
Nothing is saved until you check the draft and press **Save**. In Code, `/create-skill` also has the agent
write a skill into the project.

## Quotes in messages

A part of a reply quoted in a message (`> ...` lines, typed or pasted, or from **Ask in chat** in a Code side question)
is shown as a quote in your sent message (`Quoted` in `components/chat/long-text.tsx`). The quote is part of the
message, so any model sees which part you mean, but Auto search and link reading go by your own words only
(`ownWords`, `lib/chat/side-question.ts`): a quoted reply that says "today" doesn't send it to the web, and a message
that is only a quote never searches. Sent with nothing of your own under it, the quote goes with **Explain this
part.** added (`withQuestion`), shown in your message.

Selecting text in a reply shows no toolbar (owner, 2026-12-19: it got in the way of selecting and copying); in Code,
selected lines of a diff still offer **Comment** and **Side question** ([code.md](code.md#commenting-on-code)).

## Long messages

Your own long messages (over 1,200 characters or 16 lines, such as a pasted document or log) fold to their first
lines with **Show more** under them (`isLongMessage` in `lib/chat/side-question.ts`, `components/chat/long-text.tsx`,
also used by Code's transcript). Only the view folds: the model
gets the whole message and Copy copies all of it.

## Message queue

You can keep typing while the model answers. **Queue** (the clock button, shown while a reply is
streaming) or Enter puts the message in a queue above the message box; when the reply ends, the
next one is sent on its own.

**Steering:** while a reply is using tools (searching the web, running Python, reading a page), the
queued messages at the front of the queue join the reply before its next tool round, so the model can
change course mid-task ("only sources from this year"). They show in the chat with **Sent while it
worked** above them (`lib/chat/steer.ts`). While the server is still searching or writing a deep-research
report (the search runs inside one request, before the model writes), they join that run on the server
instead: the search searches what they ask too and the reply answers them
([Steering a search](search.md#pieces)). Only plain text steers: a message with files or a `/skill`,
and everything queued after it, waits for the reply to end. A reply with no tool round left sends the
queue as before. Shared chats don't steer, since their queue also waits for other people's replies. Each queued item has **Send now**, which stops the current reply and
sends that message at once, and an × that puts the text back in the box. The queue lives in
`useChat` (`hooks/use-chat.ts`) and is not saved; in a shared chat it also waits while the model is
answering someone else.

## Background replies

A reply keeps going when you leave it, the way big chat apps work: switch chats, open a new
tab, reload, close the tab or the laptop, and the reply still runs to the end. Only the stop
button (or deleting the chat, or leaving a private chat, which is dropped) ends one early.

- The browser sends a random `reply_id` with each reply (`streamChat`, `lib/chat/api-client.ts`).
  `/api/chat` then reads the model's stream to the end on the server whatever happens to the
  request, and keeps it in memory (`lib/server/replies.ts`): never written anywhere, dropped
  10 minutes after the reply ends, at most 8 MB per reply and 500 replies, a one-hour cap per
  reply. A signed-in user's replies can only be followed or stopped by that user; a guest's
  only by whoever has the random id (their browser).
- While it runs, the assistant message carries `replyId` (saved with the chat). A tab that
  opens the chat meanwhile, or this tab after a reload, follows it from its first word
  (`GET /api/chat/replies/[id]`, `followReply`; `use-chat.ts`). If the server no longer has it
  (it ended over 10 minutes ago, or the server restarted), the message keeps what it had, or
  says it was interrupted.
- The stop button also stops it on the server (`DELETE /api/chat/replies/[id]`).
- The follow-ups the browser runs after a reply (running Python for the code tool, a quiz's
  answer key, memory updates) happen in the tab that sent it.
- Replies live in the web server's memory, so they need the follow-up to reach the same
  process: true locally and on Modal (`max_containers=1`, docs/operations/hosting.md). Spread over
  several web servers, it would need sticky sessions or a shared store.

## Scheduled chats

A prompt that runs on a schedule and leaves its reply in a chat: "every morning, the main news on X". It runs on
NeuralGTR's servers, so it runs while your devices are off (the design is in
[agent-host.md](agent-host.md#decisions)). Off unless the server sets `NEURALGTR_SCHEDULED_CHATS=on`.

- **Where:** **Scheduled** in the sidebar, shown only to a signed-in account on a server that runs them. Each
  schedule has a prompt, an optional name, when it runs (every day, weekdays, one day a week at a whole hour, or
  every 1, 2, 3, 4, 6, 8, 12 or 24 hours, in your time zone), a model and **Search the web before each reply**
  (on by default, what news needs), with the search engine kept in your account if there is one
  ([search.md](search.md#search-backends)). A schedule can be run now, paused, resumed or deleted; its last error shows on it.
- **The model:** one of our models, or a model on a connection saved to your account. A key kept only in this
  browser never reaches the server outside a request, so its models aren't offered (and the server refuses them).
- **The reply:** each run is one reply, written without tools, with today's date in your time zone and, when it
  searched, the sources its `[n]` point to. The browser adds the prompt (marked **Scheduled**) and the reply to the
  schedule's chat, made with the first run and named after the schedule. Ids come from the run, so two tabs or
  devices add it once; account sync then carries the chat everywhere. A run for a chat that is replying waits for
  the next pull. A failed run leaves its reason in the chat.
- **Privacy:** the name, prompt and replies are stored encrypted with your account's key, the one synced chats use
  ([sync.md](sync.md)), and deleted with the schedule; runs are also deleted after 30 days. The form says it runs on
  our servers. Nothing is logged but failures' error text.
- **Limits, checked on the server:** up to `NEURALGTR_SCHEDULES_PER_USER` schedules (default 10), up to
  `NEURALGTR_SCHEDULE_RUNS_PER_DAY` runs a day for all of an account's schedules together (default 12), at most one
  run an hour per schedule, prompts up to 4,000 characters, each reply up to 4,096 tokens and 10 minutes. Runs of our
  models count toward the account's daily request limit and its usage allowance
  ([accounts.md](accounts.md#usage-allowance)); a run over a limit is skipped and says why on the schedule.
- **When it runs:** a timer in the web server checks every minute (`lib/server/schedules/runner.ts`); each due
  schedule is claimed with a conditional update, so several servers never run it twice. A server that sleeps when
  idle (Modal) is woken on time by a cron that calls `POST /api/schedules/tick` with
  `Authorization: Bearer $NEURALGTR_CRON_SECRET` when a schedule is due (`tick` in `deploy/modal/neuralgtr_web.py`,
  [hosting.md](../operations/hosting.md#scheduled-chats)).
- **Code:** `lib/schedules/` (shared types, when a schedule runs next, the browser client, `merge.ts`, the list's
  state machine), `hooks/use-schedules.ts`, `components/chat/schedules-dialog.tsx`, `lib/server/schedules/`
  (store and runner), `app/api/schedules/`, migration 3 in `lib/server/accounts/schema.ts`.

## Waiting

A reply that hasn't started shows three soft dots. If it takes more than 2.5 seconds, a short
line beside them says what is going on, so a slow start reads as work in progress rather than a
slow app (`lib/chat/wait-status.ts`, `WaitLine` in `message-bubble.tsx`):

| After | Our servers, GPU may be off | Our servers, answered < 100 s ago | An external provider | A model on your computer |
| --- | --- | --- | --- | --- |
| 2.5 s | Connecting to the model… (Reading your files… with attachments) | Working on it… (Reading your files… with attachments) | Waiting for *provider*… | Loading the model on your computer…, or while it reads the prompt, Getting ready to answer… 42% (llama-server's own progress: a new chat's prompt is mostly the app's instructions and tools, and in Code the project's `AGENTS.md`); Working on it… when it answered a moment ago |
| 7 s | Starting the GPU… (up to a minute after a quiet spell) | | | |
| 20 s | | | *provider* is working on it… (long chats, pictures and tool steps take longer) | |
| 30 s | Loading the model… | | | |
| 45 s | | Taking longer than usual… | | |
| 60 s | | | | Your computer is taking a while… (short on memory? close other apps or pick a smaller model) |
| 75 s | Still starting… (stop and try again) | | | |
| 90 s | | | *provider* is taking a while… (their servers may be busy) | |

The hosted GPU scales to zero after a quiet spell ([hosting.md](../operations/hosting.md)), which is what the
GPU lines are for. They show only when the GPU may really be off: the browser notes when our model
last answered (`neuralgtr.model-active`, shared by tabs), and within 100 s of that (the GPU stays on
120 s after a request) a slow start is the model reading a long prompt, such as a zip, so the line
says that instead. The timer starts after a web search finishes (the search shows its own
progress). While the app itself starts, the page shows the NeuralGTR mark, fading in only if
starting takes more than a moment. The shimmer and the breathing mark are off under reduced motion.

### Retries

A reply that doesn't start, or breaks off, is tried again instead of ending with an error
(`lib/chat/api-client.ts`):

- **A rate limit** waits the time the server names (`Retry-After`, up to 15 minutes, also when the
  provider sent it through `/api/chat`) and tries again, up to 8 times. A daily limit, or a
  provider quota that doesn't say when to come back, isn't retried: the answer is shown.
- **A busy or overloaded server** (502, 503, 504, 520–524, 529) backs off about 1, 2, 4, then 8 seconds,
  each wait between half and all of that (equal jitter), so many clients cut off at once don't all come
  back at the same moment. A `Retry-After` wait is spread by up to 10% more, never less than asked.
- **A lost connection**, or a reply that broke off mid-stream, keeps trying for up to an hour, and
  goes on as soon as the browser reports it is online again, so a phone moving between Wi-Fi and
  mobile data carries on. A reply that runs on the server is followed by `replyId` from the point the
  connection dropped (`?from=<bytes>` on `/api/chat/replies/<id>`), so what it showed stays and it is never
  sent twice; only when the server no longer has the reply is it cleared and sent again.
- **A hung request**, one that gets nothing back for 5 minutes before the reply starts, or for 2
  minutes once it has, is sent again, at most twice; then the error says the model stopped answering
  (`FIRST_BYTE_MS`, `IDLE_MS`). This covers requests sent without a `replyId` (NeuralGTR Code's steps,
  for example), since a reply with one runs on the server under that server's own limits.
- **While it waits**, the waiting line says what happened and how long ("Hit a rate limit. Trying
  again in 30 s…") instead of the stage line ([Waiting](#waiting)).

## Voice input

The mic button in the message box (in chats and in [Code](code.md#using-it), one component: `components/chat/mic-button.tsx`
over `hooks/use-voice-input.ts`), and voice mode, turn speech into text with one of four engines, best first
(`speechEngine` in `lib/voice/transcribe.ts`):

| Engine | When | Where the audio goes |
| --- | --- | --- |
| Your transcription model | in NeuralGTR Desktop, when **Use it for voice input** is on for a local model ([local-models.md](local-models.md#speech-transcription-and-decisions)) | nowhere: the model runs on this computer |
| Local Whisper server | `scripts/serve/whisper.sh` is running (`/api/transcribe` answers) | this machine |
| Whisper in the browser | in NeuralGTR Desktop, in a browser without speech recognition, or after the browser's recognizer failed with `network` | nowhere: it runs in a Web Worker (`lib/voice/whisper-web.ts`) |
| The browser's recognizer | otherwise (Chrome, Safari, Edge) | the browser vendor's speech service |

Whisper in the browser is Whisper base (multilingual, MIT) on Transformers.js from jsDelivr, with WebGPU when
there is one and WebAssembly otherwise. The model (about 80 MB) downloads from Hugging Face the first time and is
kept in the origin's private file system, like Kokoro. It is what makes voice work in the desktop app at all:
Electron has no access to the speech service Chrome's recognizer uses, so that recognizer always fails there with
"network". Noise Whisper writes out ("(crickets chirping)", "[BLANK_AUDIO]") is dropped, as on the server.

## Voice mode

How a turn works, the way large chat apps' voice modes do it (`hooks/use-voice-mode.ts`, and `hooks/use-chat-voice.ts`
for what the screen says, which the native app shares; pure parts in `lib/voice/voice.ts`, tested in `lib/voice/voice.test.ts`):

- **Opening is quick.** The mic, the speech recognizer check, the natural voice and the model
  all start at once: `POST /api/models/wake` sends our GPU server a health request so a
  scaled-to-zero Modal GPU starts booting while you talk (at most once per 30 s, never for an
  external provider). The status line says what is still starting.
- **Mic:** one stream for the whole session (`lib/voice/mic.ts`), mono with the browser's echo
  cancellation, noise suppression and gain control, captured at 16 kHz by an AudioWorklet. The
  last 0.5 s before speech is kept, so the first syllable isn't cut off.
- **End of speech:** Silero VAD v6 (`lib/voice/vad.ts`, MIT, 2.3 MB, ONNX Runtime Web in a worker,
  about 0.2 ms per 32 ms frame) gives every mic frame a speech probability, and the endpointer
  (`createEndpointer`) counts speech from 0.5 and keeps it going down to 0.35: speech after
  150 ms, the end after 800 ms without a voice. It tells a voice from a keyboard, a fan or a door,
  which loudness can't: with a burst of typing, a rush of noise and a hum before each of 11 noisy
  test clips, loudness started a turn on the noise 11 times, Silero 0 times, and Silero ended
  turns about 0.75 s sooner (noise no longer counts as talking). Until it loads, or where it
  can't run (no 16 kHz capture, e.g. Firefox; offline), the loudness endpointer with an adaptive
  noise floor (3x the floor) decides. At 300 ms of silence the audio is already sent to Whisper; if you go on talking the
  guess is dropped, if you don't the answer is usually back by the time the turn ends. A
  transcript that sounds unfinished ("and…", "because", a trailing comma, in English, German,
  French, Spanish, Turkish and Dutch) waits 1.2 s more for the rest of the thought.
- **Recognition:** Whisper gets the language from Settings → Voice → Speech language (Auto by
  default, detected per turn) and the last few messages as its prompt, so names and words from
  the chat come out right. Segments Whisper itself marks as non-speech, and its well-known
  hallucinations on noise ("Thank you.", "Subtitles by…"), are dropped (`speechText`).
- **Speaking:** the reply is read sentence by sentence while it is still being written
  (`createSentenceStream`: never cuts inside code, numbered lists, abbreviations or
  decimals). With the natural voice the next sentence is synthesized while the current one plays.
- **Barge-in:** with the natural voice, talking over the reply stops it and starts your turn.
  An echo gate learns how much of the speaker reaches the mic, so the reply doesn't interrupt
  itself, and the VAD must also hear a voice (a cough or a clatter doesn't cut in). With the system voice (which can't be measured) tap the circle instead.
- **Natural voice:** Kokoro-82M in a Web Worker (`lib/voice/tts.ts`). WebGPU runs it in fp32 (fp16
  and q4f16 came out as noise in tests); otherwise WebAssembly q8, used only if this device
  keeps up with real time. The model is kept in the origin private file system (OPFS), because
  the Cache API refuses a file this big and the model was downloaded again on every page load.
  Until it is ready, and for replies that aren't English, the system voice speaks. In NeuralGTR Desktop a local speech
  model can be the natural voice instead, in the languages it knows (`lib/voice/local-voice.ts`).
- **Waiting:** the status line says "Searching the web…" when a search runs before the reply, and the
  usual wait texts (`lib/chat/wait-status.ts`) while the model starts.

Measured on an M4 MacBook (2026-11-25; local whisper.cpp large-v3-turbo, the 9B on a warm
Modal L4; 22 test clips in 5 accents and 4 languages, clean and with noise at about 10 dB SNR):

| | Before | After |
| --- | --- | --- |
| Word error rate, all clips | 0.53 (other languages were translated to English) | 0.009 |
| Word error rate, English | 0.03 | 0.008 |
| End of speech → transcript | 1.2 s wait + about 1.0 s | 0.8 s wait, transcript mostly ready (speculative); 1.1 s with a set language, 1.9 s on Auto |
| Reply → first sound | after the whole reply was written | first sentence, about 1.0 s after its first words |
| Natural voice ready | about 21 s on every page load (downloaded again) | 3.4 s on later loads (19.6 s the first time); the system voice speaks meanwhile |

A story request in the app went from end of speech to first sound in about 12 s: transcript
2 s, then 9 s to the reply's first words, mostly an automatic web search Auto shouldn't have run ("tell me a short story" now skips search,
`lib/search/decide.ts`).

### Privacy of speech features

- **Read aloud** uses the browser's `speechSynthesis`, or the local speech model you picked in NeuralGTR Desktop; both run on the device.
- **Voice mode's natural voice** (Kokoro-82M, Apache-2.0) runs in the browser:
  the `kokoro-js` library comes from jsDelivr and the model weights from Hugging
  Face (`onnx-community/Kokoro-82M-v1.0-ONNX`; 330 MB fp32 for WebGPU, 90 MB q8
  otherwise, downloaded once and kept in the origin private file system). Text never leaves the browser.
- **Speech detection** (Silero VAD) runs in the browser; its library (`onnxruntime-web`) and
  model come from jsDelivr. No audio is sent anywhere for it.
- **Local Whisper** (preferred when running): the browser records 16 kHz WAV and
  `/api/transcribe` forwards it, with the speech language and the last few messages as a prompt
  (form fields, never the URL), to whisper.cpp's server on this machine
  (`NEURALGTR_WHISPER_URL`, default `http://127.0.0.1:8178`). Nothing leaves the machine.
  `scripts/serve/whisper.sh` starts it with `-l auto -nlp -sns`: detect the language rather than
  translate to English, skip the slow per-token timing pass, and suppress non-speech tokens.
  The hosted Modal app has no Whisper server yet, so there voice uses the browser's recognizer (or Whisper in
  the browser, below).
- **Whisper in the browser** (when there is no Whisper server and the browser's recognizer can't be used, always
  in NeuralGTR Desktop): the model runs in a Web Worker and the audio never leaves the device. Its library comes
  from jsDelivr and the model from Hugging Face, the first time only ([Voice input](#voice-input)).
- **Dictation** (fallback) uses the browser's `SpeechRecognition`. In Chrome this sends the
  audio to Google's speech service; Safari uses Apple's. The mic button only
  appears when the browser supports it, and nothing is recorded until you press it.

## Realtime voice

With **Settings → Voice → Realtime voice** on and a model from the user's **OpenAI** connection picked, voice mode
talks to OpenAI's realtime model (`gpt-realtime`) speech to speech instead of transcribing, asking the chat's model
and reading the reply aloud. Turns are quicker, the model hears tone and pauses, and talking over it cuts it off.
With any other model, or with the setting off, voice mode works as above.

- **The key stays on the server.** The page makes a WebRTC offer and sends it to `POST /api/voice/realtime` with the
  chat's model id; the server checks it (`readRealtimeRequest`, `lib/voice/realtime-request.ts`), finds the
  connection, refuses anything that isn't OpenAI (and, in the desktop app, a key that is kept in the account), and passes the offer to OpenAI's `/realtime/calls` with the key and
  the session settings (`openaiRealtimeCall` in `lib/server/providers/openai.ts`). Only the call's audio then goes
  between the browser and OpenAI. The per-minute and concurrent request limits apply; the usage allowance doesn't
  (the user's key pays).
- **The session:** the voice from **Realtime voice's voice** (Marin by default), the model from **Realtime model**
  (`gpt-realtime` when empty), the user's speech transcribed by **Transcription model** (`gpt-4o-mini-transcribe` when
  empty) in the **Speech language**, so a renamed or newer OpenAI model can be used without an update (the server takes
  only a plain model id, `readRealtimeRequest`), semantic turn detection (it waits while a sentence sounds unfinished), and instructions made of
  the [model identity](#model-identity) (it says it is OpenAI's realtime model, in NeuralGTR, on the user's
  connection), a line to answer the way one talks, the user's own instructions and the last 20 messages of the chat.
- **Kept in the chat:** each finished turn's transcript is added to the chat as text (`addSpoken` in
  `hooks/use-chat.ts`), so the conversation can go on typed, with any model.
- **Not in a call:** tools, web search, memory and attachments. A call ends after 30 minutes, and fails with a
  plain message if it can't connect in 20 seconds, the microphone isn't allowed, or the page isn't HTTPS.
- **Cost:** OpenAI bills realtime audio by the token on the user's own key (about $32 per million audio input
  tokens and $64 per million output on `gpt-realtime`, OpenAI's pricing page, 2026-11); a minute of talk is a few
  cents. NeuralGTR pays nothing.
- **Internals:** the lifecycle is `lib/voice/realtime-machine.ts` (connecting, then listening, hearing, thinking and
  speaking, or failed), driven by `hooks/use-realtime-voice.ts`, over the line in `lib/voice/realtime-call.ts` (WebRTC, whose data
  channel brings OpenAI's events; the native app has [its own](desktop-core.md#realtime-voice)); the same voice-mode screen shows it.

## Interface

### Design

A plain black-and-white chat layout in the spirit of the simplest everyday sites (search
engines, encyclopedias, video sites, mainstream chat apps), so anyone can use it without learning it.

- **Layout:** flat. The sidebar is a light grey column with a hairline right edge; the chat
  fills the rest of the window, and the canvas and the preview sit next to it behind a hairline
  divider. No floating cards. On phones the chat fills the screen and the sidebar is a drawer.
- **Colours:** black and white with neutral greys, no colour accent: white with black text in
  light, charcoal (`#212121`) with light text in dark. `--accent` is the fill for primary buttons
  (black in light, white in dark, with `--accent-foreground` text on it); `--accent-ink` is for
  text and outlines; `--accent-soft` is the light grey behind the user's messages and modes that
  are on; `--danger` (red) is the one colour, for errors and delete. Code highlighting keeps its
  colours. Tokens are in `globals.css`; the browser toolbar colour in `lib/theme.ts` follows `--backdrop`.
- **Shape:** pill buttons and a rounded composer, small radii for rows, menus, cards and
  dialogs, hairline borders. Shadows only where something floats: a faint `shadow-soft` on the
  composer, `shadow-pop` for menus and dialogs.
- **Closing what pops up:** every menu, popover and dialog closes the standard way: a press anywhere outside it, or
  Escape. Dialogs are native `<dialog>`s (`components/ui/modal.tsx`, which closes on its backdrop); menus use
  `useDismiss` (`hooks/use-dismiss.ts`), never an invisible button behind the menu. Escape closes the menu first, so
  it doesn't also stop a reply. Voice mode ends on Escape.
- **Type:** Geist for everything, Geist Mono for code. `.label` is small quiet text (group
  headings, counts).
- **Emphasis by weight, not colour:** the send button is the black (white in dark) fill; modes
  that are on, the open chat, the chosen theme and the selected model get a grey fill.
- **Loading:** a reply that has not started shows three grey dots (`.typing-dot`); they stop
  moving under `prefers-reduced-motion`.
- **Scrolling past the edges:** the app behaves like an app: the page doesn't bounce past its top or
  bottom or pull to refresh (a pull would reload it mid-reply), and a scroll area (the chat, the
  sidebar, a menu) that reaches its end doesn't drag the page along (`overscroll-behavior-y: none` in
  `globals.css`). The website and the docs behave like documents: they keep the browser's own bounce
  and pull-to-refresh, and the page's canvas takes their background, so the bounce shows the page's
  colour rather than a band of another. Vertical only, so the two-finger swipe back still works.
- **Private chat:** a dashed grey line around the chat (`.frame-private`).
- **Plain words:** labels are everyday language ("New chat", "Search chats", "Private"), with
  no jargon.
- **Claims:** the interface only states what is true. It says the history stays in this
  browser for guests (it does, in `localStorage`) and that a signed-in person's history syncs to
  their account encrypted (it does, [sync.md](sync.md)). Don't promise more than that (the
  server can read what it decrypts; it is not end-to-end).

- **Brand:** the sidebar shows the NeuralGTR lockup (`public/brand/lockup-light-v4.png` /
  `lockup-dark-v4.png`: the brand lockup cropped, background removed, all black for light and
  all white for dark, picked by theme). `LogoMark` in `components/ui/icons.tsx` is the "N" mark
  as an SVG traced from the app icon; it follows the text colour. The favicon, home-screen icon
  and link-preview banner are `app/favicon.ico`, `icon.png`, `apple-icon.png` and
  `opengraph-image.png` / `twitter-image.png` (Next.js file conventions), also black and white:
  a white N on a black tile, and the white lockup on black. A new lockup file gets a new file
  name (bump the `-v4`), so cached images do not show the old one.
- **Start screen:** opening the app (a new tab or a reload) starts on a blank chat, not the last
  chat you had open; your chats are in the sidebar (`withBlankChat` in `lib/chat/conversation-store.ts`).
  A new chat shows a plain greeting by time of day ("Good
  morning") over a grey second line, the composer under it, and four suggestion cards (two on
  phones); once a message is sent the composer moves to the bottom.
- **Messages:** user messages are bubbles on the right (hover for the time sent);
  replies are rendered as GitHub-flavored markdown with syntax-highlighted code
  blocks (Copy button) and LaTeX math via KaTeX (`$$…$$`, `\(…\)`, `\[…\]`;
  single `$` is left alone so prices don't turn into math). Raw HTML in replies
  is not rendered. Hover a message for **Copy** and **Edit** (user: edit and
  resend, dropping later messages); replies also have **Read aloud** and the last
  one has **Regenerate** and **Try with another model** ([above](#try-with-another-model)). Each reply shows its token count and speed (tok/s).
- **Continue:** a reply that stopped at the max reply length, or broke off after it had started (it says why; `cut` on the message), shows **Continue**,
  which asks the server to extend that same reply (see `docs/models/api.md`).
- **Sidebar:** a **New chat** row and **Search chats** (⌘K, searches titles and message
  text). Projects, a
  **Pinned** group, then history grouped by Today / Yesterday / Previous 7 days /
  Previous 30 days / Older (blank chats are hidden). Each chat's ⋯ menu has Pin,
  Rename (or double-click the title), Export as Markdown, and Delete (click again
  on **Delete this chat**, tinted red, to confirm). On a computer chats can also be dragged: onto a project to move
  them in, onto **Pinned** to pin them (and take them out of their project, so they show there), onto the history
  to unpin them and take them out of any project, or onto **Drop here for a new project**, which opens the new
  project dialog with the chat going in. Drop places that aren't on screen (Pinned with nothing pinned, the history
  when it's empty) show while a chat is dragged. It collapses on desktop and is a drawer on phones.
- **Header:** model picker (lists the models of every configured server, with
  each model's context length and whether it reads images), the active
  project, and the **Private chat** toggle (incognito icon, ⇧⌘P).
- **Private chat:** a chat that is never written to `localStorage`, never listed in
  the history (or search, or a backup export), doesn't use memory and doesn't add
  to it, and isn't named by the model (no `/api/title` call). It is dropped as soon
  as another chat opens, and a reload or closed tab ends it (a reply still
  streaming into it is stopped). The start screen and the line under the composer say it
  is private. **Save chat** (next to Private, once it has messages) keeps it as a normal
  chat: from then on it is saved, listed and named like any other (memory is not filled in
  from what was said while it was private).
- **Replies keep running in the background:** a reply goes on when you open another chat,
  a new chat or a private chat, and you can send in that other chat at the same time. Each
  chat has its own stop button and message queue; deleting a chat stops its reply. Account
  sync holds back other devices' changes to a chat while a reply is running in it. Messages still go through our route handlers to the model server,
  which doesn't store them. With search on, search queries go to SearXNG and on to
  the search engines it uses, the same as in a normal chat.
- **Composer:** one **+** menu (`components/chat/action-menu.tsx`, 48px rows) with Attach files, the Search, Research and Think switches (a switch that is on shows as a chip next to it; tapping the chip turns it off) and Canvas; folders are attached by dragging them in,
  voice mode, and a mic
  button for **voice input**: local Whisper when its server runs
  (`scripts/serve/whisper.sh`, `/api/transcribe`), otherwise the browser's
  dictation where supported (typing or sending ends it).
- **Settings:** a large panel over the dimmed chat (Settings in the sidebar; the ✕, Esc or a click outside it returns
  to the chat). On phones it fills the screen, with a back arrow.
  - **Layout:** the section menu down the panel's left side, under the title, as one list, the most used first:
    General, Appearance, Models, Responses, Tools, Connectors, Memory, Knowledge, Voice, Skills, Code and Browser (both desktop only) and Keyboard shortcuts, then Profile, Security, Devices and Usage under **Account** when signed
    in, and Your data. On phones the menu is a scrolling row of tabs.
  - **Sections:** each starts with its name and a one-line intro. Its options sit in titled cards, the ones people change most at
    the top, and risky actions (reset, delete) in a red card last (`Group` in `components/chat/settings-controls.tsx`).
  - **General:** a team's managed policy first (desktop), then **Look and feel** (language, tips), **About you**
    (location), **Connection** (reconnect to the model server), and **Reset**.
  - **Appearance:** the theme ([Themes](#themes)).
  - **Models:** see [Model picker](#model-picker).
  - **Responses:** **Instructions** (system prompt), then **Replies**: **Send with** (Enter, or ⌘/Ctrl+Enter, also in
    Code), temperature, max reply length (4096 tokens by default, up to 8192).
  - **Tools:** **Web** (automatic web search, search backend, read linked pages, citation numbers), **Answers and
    code** (visual answers, run Python, tool rounds per message), and **This computer** in the desktop app (computer
    access, screen control).
  - **Connectors:** apps and MCP servers the model can use, and the **Use connectors in chats** switch ([Connectors](connectors.md)).
  - **Memory:** memory and earlier-chat lookup on or off, and every memory grouped by category (add, edit, pin, scope
    to a project, forget, search, export).
  - **Voice:** natural voice, realtime voice, speech language.
  - **Skills:** skills in chats, your skills, the built-ins ([Skills](#skills)).
  - **Code** (desktop only): Code's defaults ([Settings](code.md#settings)).
  - **Browser** (desktop only): the browser in Code ([The agent browser](code.md#the-agent-browser)).
  - **Keyboard shortcuts:** every shortcut and its keys, to change ([Keyboard shortcuts](#keyboard-shortcuts)).
  - **Profile**, **Security**, **Devices**, **Usage** (signed in): the account ([accounts.md](accounts.md#in-settings)).
  - **Your data:** **Account** (what goes through it, sync), **Backups** (**export all chats** to a JSON backup;
    **import** a backup, adding only chats not already present; the account's own export), and delete all chats or the
    account.
  - **Controls:** on/off settings are switches; rows put the label on the left and the control on the right.
- **Shortcuts:** ⌘/ (Ctrl+/ on Windows and Linux) opens the list ([Keyboard shortcuts](#keyboard-shortcuts)).
- The view follows a streaming reply unless you scroll up; a button jumps back down.

### Themes

**Settings → Appearance** has **System**, **Light** and **Dark**, then six more light themes (Paper, Mist, Sage, Lavender,
Blossom, High contrast) and seven dark ones, each drawn as a small preview of the app in its own colours. Pointing at one,
or reaching it with the keyboard, shows the whole app in it; moving away puts the chosen one back, and a click keeps it.
In the desktop app, themes from approved [plugins](code.md#plugins) follow the built-in ones.

- The built-in themes are in `lib/built-in-themes.ts`, written in the same color tokens a plugin's theme sets
  (`lib/theme.ts`), so there is one way a theme is applied. It is applied before the first paint, so a page never
  flashes in another one.
- **Contrast:** `built-in-themes.test.ts` checks every theme's text against every surface it is drawn on for WCAG AA
  (4.5:1), so a new theme or a changed colour that is hard to read fails.
- **System** follows the computer's light or dark setting; a named theme stays as it is.
- The choice is kept on the device and synced with an account as its name ([sync.md](sync.md#what-syncs)). A plugin's
  theme stays on its computer. Other windows of the desktop app change with it.

### Keyboard shortcuts

**Settings → Keyboard shortcuts** (⌘/, or **Help → Keyboard Shortcuts** in the desktop app) lists every shortcut.
Click one's keys, then press the new ones; × takes a shortcut away, and a changed one can be put back, alone or all at once.

| Action | Mac | Windows, Linux |
| --- | --- | --- |
| New chat (a new session in Code) | ⌘O | Ctrl+O |
| Private chat on or off | ⇧⌘P | Ctrl+Shift+P |
| Search chats (sessions in Code) | ⌘K | Ctrl+K |
| Show or hide the sidebar | ⌘B | Ctrl+B |
| Keyboard shortcuts | ⌘/ | Ctrl+/ |
| Show or hide Code's terminal (desktop) | ⌃` | Ctrl+` |
| Next, previous [session tab](code.md#session-tabs) (desktop) | ⌃Tab, ⌃⇧Tab | Ctrl+Tab, Ctrl+Shift+Tab |
| New, close, reopen a session tab (desktop) | ⌘T, ⌘W, ⇧⌘T | Ctrl+T, Ctrl+W, Ctrl+Shift+T |

Enter, Shift+Enter and Esc keep their meaning and can't be changed here (**Settings → Responses → Send with** has the send key).

- **One registry** (`lib/shortcuts.ts`): the actions, their default keys, the user's own on top, and what a key press
  does. Pages say what an action does with `useShortcutKeys` (`hooks/use-shortcuts.ts`); tooltips and menus read the
  keys from the same place, so they always show the ones in use.
- **Refused keys:** a letter without a modifier (it would type), keys the system keeps, keys a browser keeps for itself
  (in a browser), and keys of the app's own menu (in the desktop app). The recorder says which it was.
- **Conflicts:** keys another action has are not taken silently: the list names that action and offers to move them.
- Recording is a state machine (`components/chat/shortcut-recorder-machine.ts`).
- The keys are kept on the device, since keyboards differ, and aren't synced. The desktop app's menu shows them
  too (`desktop/src/shortcuts.ts` checks what the page sends).

### Phones

Not everything fits a phone's width, so phones (under 640px) get their own layout rather than a
squeezed desktop one, with 40px or larger touch targets:

- **Header:** the sidebar button, the model picker as the title in the middle (its menu opens
  downward), a **More** menu (Share, project, Save chat, Private chat, Donate) and New chat.
  While a private chat is open its icon also shows in the header.
- **Message box:** the same **+** menu as on wider screens (below); a tool that is on shows as an
  icon chip next to it. On
  the right: the context ring, the mic, and voice mode while the box is empty or Send once there is
  something to send.
- **Start screen:** the greeting sits mid-screen, the message box at the bottom in thumb reach, and
  the suggestions are one sideways-scrolling row above it.
- **Edges and keyboard:** `/app` uses the whole screen (`viewport-fit=cover`) and pads itself with the
  safe-area insets, so the header clears the notch and status bar (also when added to the Home Screen)
  and the message box clears the home indicator; Settings, Canvas and Preview do the same full-screen.
  On Android the keyboard shrinks the page (`interactive-widget=resizes-content`), keeping the header
  and message box in view while typing. The model name is centred between the header's icons.

Check every UI change at 375px wide (no overflow, no clipped menus, nothing hidden that the user
needs).

### Welcome

The first visit on a device opens a short welcome (`components/chat/welcome-dialog.tsx`): what
NeuralGTR is and four points, Private, Any model, Does real work and Free, then **Start
chatting**. Its copy only uses promises [direction.md](direction.md) marks true. Closing it sets
`neuralgtr.welcome` in the browser's storage, so it shows once per device; tips wait until it is
closed. The desktop app asks **Where should your chats run?** instead ([desktop.md](desktop.md#first-run)).

### Tips

The first time someone uses the app, small hints point at one feature at a time, the way games
do it: a coachmark next to the control with one short sentence, **Got it** and **Skip tips**. It
never takes focus, so typing goes on; Esc, Got it or using the control itself closes it, and a
closed tip never comes back. There is no tour on load: each tip waits until its feature is
relevant, then shows after a short pause, at most three per visit with 30 seconds of quiet
between them, and none while a reply is streaming, a dialog is open or voice mode is on.

| Tip | Points at | Shows |
| --- | --- | --- |
| attach | the + button | the first time the message box has focus (mentions images when the model reads them, and Canvas) |
| think | Think | after the first reply |
| model | the model menu | after the first reply |
| search | Search | after the second reply |
| memory | "Memory updated" under a reply | the first time the model remembers something |
| mic | the mic | after the second reply |
| share | Share (when accounts are on) | after the second reply |
| projects | Projects → + New in the sidebar | once there are two chats (on phones, when the drawer is open) |
| settings | Settings in the sidebar | once there are three chats |

**Settings → General → Show tips** turns them off or back on (on again shows them all again).
Skip tips turns them off. The switch and the seen list are settings (`tips`, `tipsSeen`), so they
are stored in the browser and follow the account with synced settings ([sync.md](sync.md)). The
order, conditions and pacing are in `lib/feature-tips.ts` (tested in `feature-tips.test.ts`); the
hook `hooks/use-feature-tips.ts` finds each tip's control by its `data-tip="<id>"` attribute (only
on screen, not inert) and `components/chat/feature-tips.tsx` draws the coachmark. The control gets
a soft ring and the tip as its accessible description; the fade and the ring pulse are off under
reduced motion. To add a tip, put `data-tip` on the control and an entry in `TIPS`.

### Donate

A **Donate** button sits in the chat header (a heart; the word shows from tablet width up; on phones in
the header's **More** menu). Code has no such header, so there it is in the sidebar, above **Settings**. It opens a dialog (`components/chat/donate-dialog.tsx`) with crypto
addresses (USDT, BTC, SOL and ETH, all on BNB Smart Chain (BEP20), with a warning that coins sent
on another network can be lost) and Binance Pay (username and email), each with a Copy button.
The addresses live in `lib/donate.ts`.

## Code page

The sidebar's **Code** entry (under New chat and Search chats) switches to `/app/code` inside the same shell as
chats (`components/chat/chat-app.tsx`; `app/app/code/page.tsx` renders `ChatApp` with `initialView="code"`). The
sidebar stays as it is, with the same width, **Settings** and **Account** (plus **Donate**, which chats keep in their header); only the main column
changes, without loading a page (`history.pushState`, and Back returns). In a browser signed in to an account, the
main column lists the account's synced Code sessions from every computer, with each session's messages and whether its
computer is on to continue it (`src/components/code/synced-code.tsx`, [sync.md](sync.md#code-sessions),
[remote.md](remote.md#from-your-synced-sessions)). Signed out, it is a
page about NeuralGTR Code (`src/components/code/code-page.tsx`, `embedded`): a short hero with the Mac download
("Coming soon" until the app is released), a real screenshot of a finished session with its Changes panel in the
page's theme (`web/public/site/changes-{light,dark}.png`, taken from the desktop app at 2560 px and resized to 1600), and
six short feature rows; the chat list stays in the sidebar. Where the site offers remote Code, the hero also has
**Code Remotely** ([remote.md](remote.md#using-it)). The screenshot is a real session on a demo project (`tidy-urls`, two
failing tests), captured from a desktop app with its own data folder so no one's own projects show.
Inside NeuralGTR Desktop it is the coding agent itself (`src/components/code/code-workspace.tsx`), whose
projects take the chat list's place in the sidebar, with **← Chats** above **Code** to go back
([desktop.md](code.md)). There the sidebar has no **New chat** or **Search chats** rows, and
their shortcuts act on Code (with their default keys): ⌘O (and File → New Chat) starts a new session in the open project (or one without a
folder), and ⌘K opens a **Search sessions** box at the top of the project list that filters sessions and projects by
name (Esc closes it). Where the site runs the relay (`NEURALGTR_PHONE_RELAY=on`, `/api/remote`), a browser paired
with **Full control** gets the same workspace, driving the computer's sessions over the relay
(`src/components/code/remote-code.tsx`, [remote.md](remote.md)); **Code Remotely** lists **Your computers** from the
account, or explains pairing with a code.
Claims on the page stay within [direction.md](direction.md).

## Installing the web app

NeuralGTR installs as an app from the browser: **Install** in Chrome and Edge's address bar (or their menu), **Add to
Home Screen** on Android and in Safari on iPhone and iPad, **Add to Dock** in Safari on a Mac. It then opens in its own
window with its own icon, and its shortcuts open a new chat or Code. The manifest is `app/manifest.ts` (icons in
`public/icons/`, served on every host by `isAsset`; the admin host answers 404 for the manifest, so the console isn't
installable). There is no service worker: browsers install without one, and every reply needs the network anyway.
Chats, settings and attached files live in the same browser storage as the tab's, so an installed app and a tab of
the same address share them.

## Updates

A tab opened before a deploy keeps running the old page code against the new server. Each
`next build` bakes a new build id into both (`NEURALGTR_BUILD` in `next.config.ts`; set
`NEURALGTR_BUILD_ID`, e.g. to the commit, when several servers run one deploy). The tab asks
`GET /api/version` every 5 minutes and when it comes back into view (`hooks/use-update-check.ts`,
`lib/app-version.ts`); when the id differs, a small card above the message box says
"NeuralGTR was updated." with **Reload** (`components/chat/update-banner.tsx`).

- It waits while a reply is being written, so nothing is cut off, and never reloads by itself.
- The close button hides it until the next reload. Off in development (the dev server reloads code itself).
- `/api/version` returns only the build id and reads nothing about the user.

**Settings → About** says which version is running (`components/chat/about-settings.tsx`). In a browser that is this
build, which is always the newest, with a link to the [changelog](#changelog). In the desktop app it is the app's
version and its updates: whether it is up to date and when it last checked, **Check now**, a download in progress,
**Restart to update**, and a newer version that hasn't reached this copy yet ([desktop.md](desktop.md#updates)), as
one line with one button. Signed in, it also lists the devices the account is signed in on (what each is, from its
sessions, and when it was last used), with **Manage devices** opening **Settings → Devices**. Both link to the
changelog, the source code, the terms and the privacy policy.

## Loading speed

The interface should open quickly on a slow phone as well as a fast computer, and the website says so (its home page
and the **Is it quick?** FAQ). What keeps it that way:

| What | How | Where |
| --- | --- | --- |
| Website and docs pages | Built ahead of time (prerendered) and cacheable ([caching](../operations/hosting.md#caching)); their words are rendered on the server, and only the few messages their interactive parts read go to the browser | `lib/i18n/website-messages.ts`, [i18n](i18n.md#what-each-page-loads) |
| The app's words | Every catalog comes with the app's script, which browsers keep between visits, not inside each page's HTML (which is never cached) | `components/i18n/app-i18n-provider.tsx` |
| Parts not on screen at first | Code, Settings, Schedules, voice mode and the canvas are their own scripts (`next/dynamic`, `ssr: false`): Settings and Schedules load right after the chat, the rest when they're shown | `components/chat/chat-app.tsx` |
| Math and code highlighting | KaTeX and highlight.js load as soon as a reply has math or a code fence, otherwise when the browser is idle after the first reply shows; until then such text shows as plain source | `components/chat/markdown.tsx` |
| Office files | The unzip library for Word and Excel files loads when one is attached | `lib/chat/attachments.ts` |
| The website's drawings | Each figure's paths are in the page once, drawn twice (edge and ink) with `<use>` | `components/site/people.tsx`, `site.css` |

Measured on a production build (2026-12-06), gzipped:

| Page | Before | After |
| --- | --- | --- |
| `/app` HTML | 66 KB | 8 KB |
| `/app` first-load JavaScript | 713 KB | about 490 KB |
| Website page JavaScript | 277 KB | 214 KB |
| `/docs` HTML | 73 KB | 15 KB |

When you add something, keep the first load small: a component that isn't on screen when the page opens (a dialog, a
panel, a mode) or a large library used by few replies is loaded with `next/dynamic` or `import()`, and a constant a
lazy module shares with the shell lives in a small module of its own (`components/code/code-events.ts`), since a
static import of anything in a module brings the whole module. `npx next analyze` (in `web/`) shows what each route
loads and why.

### Nothing in head waits

The root layout's `<head>` holds only plain text and values, never something from a `"use client"` file, not even a
constant. The page would get such a constant as a reference to a script file, and `<head>` would wait for that file while
React takes the page over. When the file came within the few milliseconds after React started, React 19.3.1 did `<head>`
twice, lost its place in the page and tried the same step again without end: the page stayed at its loading screen with
the processor busy, on the website and in the desktop app. Measured on 2026-12-30 on a busy Mac without the browser's
cache, 23 of 510 loads hung with one such constant in `<head>`, and none of 1,808 without it.
`web/src/lib/root-head.test.ts` checks the layout. The desktop app also loads a page that is stuck
[once more](desktop.md#a-window-that-stays-at-its-loading-screen).

## Layout and naming

```
web/src/
  app/                    routes only (Next.js convention)
    page.tsx              home page; renders <ChatApp />
    layout.tsx            root layout, metadata, fonts
    globals.css           Tailwind, light/dark design tokens, markdown styles
    api/chat/route.ts     POST proxy to /v1/chat/completions (streaming)
    api/models/route.ts   GET proxy to /v1/models (context length, vision)
    api/title/route.ts    POST: names a chat from what it is about
    api/memory/route.ts   POST: memory operations (add / update / forget) for a message
    api/transcribe/route.ts  GET: is local Whisper up; POST: WAV (+ language, prompt) -> text
    api/models/wake/route.ts POST: start our GPU server for a model (voice mode opening)
  components/chat/        chat UI (chat-app, sidebar, message-list, message-bubble,
                          markdown, composer, model-picker, settings-page, memory-settings,
                          search-dialog, shortcuts-settings, project-dialog,
                          preview-panel, voice-mode, feature-tips (first-run tips),
                          visuals/ (chart, table, diagram, quiz, callout), ...)
  components/ui/          shared building blocks: icons.tsx, copy-button.tsx, modal.tsx
  hooks/                  use-chat.ts (state + streaming), use-theme.ts, use-speech.ts,
                          use-dictation.ts, use-recorder.ts, use-voice-mode.ts, use-chat-voice.ts,
                          use-media-query.ts, use-is-client.ts, use-feature-tips.ts
  lib/                    framework-free helpers: api-client.ts, conversation-store.ts,
                          attachments.ts, chat-export.ts, theme.ts,
                          code-tool.ts, python-runner.ts, memory.ts, wav.ts,
                          branches.ts (versions), feature-tips.ts (tips), preview.ts, chart.ts + quiz.ts + visuals.ts (visual answers), voice.ts, tts.ts, mic.ts, vad.ts, transcribe.ts
  lib/server/             server-only modules (import "server-only"); models.ts
                          routes each model id to its server
  types/                  shared TypeScript types
```

- File and folder names are **kebab-case** (`message-list.tsx`); components are
  **PascalCase** named exports (`MessageList`); hooks start with `use`.
- Imports use the `@/` alias for `src/`.

## README images

The README shows `docs/images/demo.gif`, a short recording of NeuralGTR Desktop in use, taken in one go the way a
person would drive it: a chart asked of the model on this computer, the model picker (the model on this computer, your
own Mistral key, the hosted open models) switched to the Mistral model, a question that searches the web first and
answers with numbered sources, **Code** fixing two failing tests in a project, then **Settings → Models → API keys**.
`docs/images/app-chat-dark.png` is the chat with a chart, used for the website's screenshot. Regenerate both after a
visible UI change with the dev server running on :3000 and ffmpeg installed (it encodes the GIF; `brew install ffmpeg`):

```bash
node scripts/readme/screenshots.mjs
```

It starts headless Chrome on a throwaway profile (`--chrome PATH` for another install, `--url` for
another server, `--only shot` or `--only demo` for one of the two), loads the app (`/app`) with sample chats put in
`localStorage`, captures the desktop chat with a chart (dark), then records the demo as a run of screenshots turned
into a GIF (about a minute, 2 MB). Headless screenshots have no system pointer, so the page draws one (a top-layer
popover, so it stays above open dialogs) and shows a ring where it clicks; the script moves it along eased paths with
real mouse events (menus open, rows light up on hover), clicks with real mouse events and types key by key. No model
is called and nothing is downloaded: a stand-in for the page's `fetch` answers `/api/models` with a sample list of the
hosted open models (plus the device's own connections, so the local model and the Mistral key join the picker) and
`/api/chat` with sample replies streamed word by word, picked by the message's words (the search one sends the
search's progress and sources first, as the server does), and refuses every other call that would reach a model.
`scripts/readme/desktop-stand-in.js` stands in for the desktop app's bridge (`window.neuralgtrDesktop`): a Mac with
16 GB and one local model already running, a Mistral connection kept on the device (with a placeholder key), and a
sample Code project (`slugify`) whose session is a scripted run of agent-protocol events. Calls it doesn't know answer
"not in the demo", which shows on screen, so a part of the app the demo shows that changes its bridge calls or
protocol events needs the stand-in updated with it. The chats, the replies, the sources and the session are sample
data.

The Code screenshots (`docs/images/code-shots/changes-*.png`) are a real session in NeuralGTR Desktop, since the Code
workspace runs only there: a small sample project with two failing tests (a `slugify` function, `node --test`), the
task "Two tests in test/ are failing. Find out why and fix them." in **Auto-edit**, then the **Changes** tab with the
file's diff open and the left sidebar closed (so no one's own sessions or name show). Capture the window in each theme
(**Settings → Appearance**) with `screencapture -x -o -l <window id>`, then `sips -Z 1600` each into
`web/public/site/`.

## Checks

```bash
cd web && npm run lint && npm test && npm run build
```

`npm test` runs vitest on `src/**/*.test.ts` (pure logic, no network).

# Usage statistics

Status: built (2026-12-08), on by default, with an off switch for every visitor.

NeuralGTR counts how its website, docs and web app are used, so we can see what people read, where they come from
and what is slow. Counting is first-party: our own code and our own database, with no analytics company in between.
This page covers what is counted, what is stored, how a visitor turns it off, the console's Analytics section and how
to run it.

## Contents

- [What is counted](#what-is-counted)
- [How it counts](#how-it-counts)
- [What is stored](#what-is-stored)
- [Turning it off](#turning-it-off)
- [Countries](#countries)
- [People](#people)
- [App installs](#app-installs)
- [App events](#app-events)
- [The console](#the-console)
- [Running it](#running-it)
- [Code](#code)

## What is counted

| Area | Counted |
| --- | --- |
| Website (`/`, `/features`, `/download`, ...) | pageviews, time on page, where the visit came from, web vitals, download clicks |
| Docs (`docs.<domain>`) | the same |
| Web app (`/app`, `/app/code`) | the same, plus the [app events](#app-events) |
| Desktop app | no visits; once a day, that a copy was used ([App installs](#app-installs)) |
| Admin console | nothing |

Never counted: message text, prompts, file names, model names, search words, query strings (except `utm_*` campaign
tags), account ids or emails.

## How it counts

The page sends a small beacon (`navigator.sendBeacon`, plain text JSON) to `POST /api/analytics` on its own host:

- a **pageview** on each address the page shows, with `document.referrer` on the first one and the campaign tags
  (`utm_source`, `utm_medium`, `utm_campaign`, or `ref`) from the address;
- a **leave** with how long the page was visible, when the visitor moves on, hides the tab for good or closes it;
- the page's **web vitals** (LCP, INP, CLS, FCP, TTFB) as the browser measures them;
- an **app event** when a feature starts.

The server checks the beacon at the boundary (`parseBeacon`): known kinds, a path of at most 300 characters, events
and properties from [closed lists](#app-events), at most 4 KB. It answers 204 to everything, so a page never learns
whether it was counted.

A **visitor** is a random id in an HTTP-only cookie, `ngtr_vid` (`__Host-ngtr_vid` on HTTPS), set on the first
pageview and kept for 13 months without being extended. A **visit** is that visitor's pages until 30 minutes pass
without one, or until they arrive again from another site or a campaign link (as Google Analytics does), so a visit's
source is where it really started. An event or leave with no open visit is dropped.

Paths are cleaned before they are stored (`cleanPath`): ids (UUIDs, long hex or random-looking segments) become
`:id`, and everything after `/share`, `/pair` and `/link` is always `:id`, since those segments are secrets.
Referrers keep only the host and path of another site; our own hosts aren't a source.

Not counted: bots and crawlers (by user agent), link prefetches, requests from another site's page (origin check),
anything over 240 beacons a minute from one network, the desktop app (`NEURALGTR_SURFACE=desktop`) and the console's
host.

## What is stored

One table, `analytics_events` (migration in `web/src/lib/server/accounts/schema.ts`), one row per beacon:

| Column | Holds |
| --- | --- |
| `visitor` | a keyed hash of the cookie's id (HMAC with the server's key, 32 characters), never the id itself |
| `session` | the visit's id; `entry` marks its first row |
| `kind`, `area`, `path`, `name`, `value`, `props` | what happened, where, and its number (ms, a vital) |
| `referrer_host`, `referrer`, `utm_*` | where the visit came from, on its first row only |
| `country`, `region`, `city` | from Cloudflare ([Countries](#countries)) |
| `signed_in` | on the app's pageviews, whether the person was signed in: 1 or 0, never which account. Empty everywhere else, and on rows from before this was counted |
| `device`, `browser`, `os`, `language`, `screen` | from the user agent, `Accept-Language` and the screen width, as coarse names (`desktop`, `Firefox`, `macOS`, `en`, `1280`) |

No IP address, user agent string, account id or session cookie is stored. Rows older than **13 months** are deleted
every hour. Only staff with the `analytics.view` permission see them, as totals ([admin.md](admin.md#staff-roles)).
The [Privacy Policy](web.md#terms-and-privacy-policy) says the same in its **Usage statistics** section; keep the two
in step.

## Turning it off

Counting is on by default. Any visitor can turn it off, and it stays off for that browser:

- **Analytics choices** at the bottom of every website and docs page, a small dialog with one switch;
- **Settings → Your data → Share usage statistics** in the app. In the desktop app it stops the daily
  [count](#app-installs) instead; its main process keeps the choice (`install-count.json` in the app's data folder).
  Totals already added can't be taken back, since nothing links them to the copy.

Turning it off sets `ngtr_analytics=off` (readable by the page, for the whole domain, 13 months), deletes the visitor
cookie, and **deletes every row counted for that visitor** (`forgetVisitor`). The page stops sending beacons and the
server refuses any that arrive with the cookie set. Turning it back on clears the cookie; the next pageview starts a new
visitor.

For a signed-in account the choice is also kept in its synced settings (`analytics: false`), so another browser signed
in to the account turns itself off too. A synced setting never turns a browser back on.

A browser that sends **Global Privacy Control** (`Sec-GPC: 1`, `navigator.globalPrivacyControl`) is never counted; the
switch shows as off and says why.

## Countries

The country, region and city come from Cloudflare's headers (`CF-IPCountry`, `CF-Region`, `CF-IPCity`), believed only
on requests from Cloudflare's own addresses while `NEURALGTR_BEHIND_CLOUDFLARE` is on (`cloudflareLocation` in
`web/src/lib/server/accounts/address.ts`), like the visitor's address ([security.md](../operations/security.md#client-addresses)).
Cities and regions need Cloudflare's **Add visitor location headers** transform ([hosting.md](../operations/hosting.md#analytics)).
Without Cloudflare, or locally, location is **Unknown**. The server never looks an address up itself.

## People

The console's [Overview](admin.md#overview) counts **people using the app**: visitors with at least one pageview in the
app (`/app`) in the range, whether or not they have an account.

- Someone signed in at any point in the range counts as signed in, so a guest who signs in is one person, not two.
- Visits from before `signed_in` was stored count as people, marked **from before this was counted**.
- **Right now** means a page opened in the app in the last 5 minutes.
- **Today** is compared with yesterday up to the same time; longer ranges with the range just before.
- A person is a browser: someone on a phone and a laptop counts twice. People who turned counting off, and the desktop
  app, aren't counted. Accounts active in the desktop app do show under **Accounts**, which counts accounts, not visits.

## App installs

How many copies of the desktop app are in use, and on which version, without telling one copy from another. At most once
a day (UTC) a packaged app posts to `/updates/desktop/<platform>-<arch>/count` (`desktop/src/install-count.ts`):

| Field | Says |
| --- | --- |
| `version` | the version it is |
| `gap` | days since it last reported: 1 to 30 (30 is "30 or more"), -1 for a new install, 0 only when it updated that same day |
| `from` | the version it was on at its last report, when that was another one |

The server adds one to that day's total for those words in `install_counts`. No id, address or user agent is stored,
and there is no row per copy. The totals are still exact: in any range up to 30 days, a copy's **first** report is the
one whose `gap` reaches back before the range, so it is counted once; a later report with `from` moves it from the old
version to the new (`activeCopies` in `web/src/lib/analytics/installs.ts`). Totals go after 13 months.

- Only released versions count, at most 60 reports an hour from one network, JSON only. A refused or failed report is
  tried again at the app's next check, four hours later.
- **Not counted:** builds without an update feed, versions up to 0.1.1, copies that stay offline, `ngtr` on its own, and
  copies where it is turned off.
- **The native app** ([desktop-core.md](desktop-core.md)) sends the same report to the same address, so the totals don't say which of the two
  apps a copy is. Its address is fixed when it is built (`NGTR_COUNT_FEED`, [desktop-core.md](desktop-core.md#updates)); no build has one yet.
  Runs from a checkout, with `--check` or with a `--data` folder of their own never count. A choice to turn it off in the Electron app holds
  in the native one too.
- An app that was installed before it could count comes in as "30 or more", not as a new install.

## App events

Events are a closed list (`APP_EVENTS` in `web/src/lib/analytics/events.ts`); each property's value must be one of its
listed words, so free text can't reach the table through an event:

| Event | Sent when | Property |
| --- | --- | --- |
| `chat_started` | the first message of a new chat | `provider`: `hosted`, `own` (a provider the user added) or `local` |
| `web_search` | a message goes out with search or research on | `mode`: `on` or `research` |
| `code_session_started` | a new Code session | |
| `voice_started` | voice mode starts | |
| `signup` | an account is made on `/login` | `method`: `password` |
| `download` | a desktop download link on the website is clicked | `system`: `mac`, `windows` or `linux` |

A new event is added to `APP_EVENTS`, its name and property labels to the `analytics.events` and `analytics.prop`
messages (`web/src/messages/en/admin.json`), and a row here. Never add a property whose value comes from what the user
typed or chose by name.

## The console

How many people use the app is on the [Overview](admin.md#overview) ([People](#people)). **Analytics** (`/analytics` on
the console's host, permission `analytics.view`) has the details, with a **range** (today, 24 hours, 7, 30 or 90 days, 12
months; in the browser's time zone) and an **area** (all, website, docs, app), in three views. Each view says in a
line what it shows, and **What these numbers mean** under the totals defines each one in plain words:

- **Visitors:** totals with the change from the period before (visitors, visits, pageviews, views per visit, bounce
  rate (visits of one page) and visit length), a **chart** of visitors or pageviews by hour, day, week or month with a
  table view, and **breakdowns**: pages (top, entry, exit; views, visitors, time on page), sources (referrers, campaign
  sources, mediums, campaigns), locations (countries, regions, cities), devices (types, browsers, systems, screens,
  languages);
- **App use:** [app events](#app-events) with their properties, and what signed-in accounts ask of the models
  (requests, tokens, models, the most active accounts);
- **Speed:** web vitals at the 75th percentile, rated good, needs work or poor by web.dev's thresholds, and the slowest
  pages.

Clicking a row filters the whole page by it (a page, a source, a country, ...); filters show as chips. The data comes
from `GET /api/admin/analytics` and `/api/admin/people` (`web/src/lib/server/analytics/store.ts` builds every
number in SQL).

## Running it

Counting is on wherever the web app runs with a database. `NEURALGTR_ANALYTICS=off` turns it off for the whole server:
the collect route counts nothing and the console says so. Nothing else is needed, apart from Cloudflare's location
headers for regions and cities ([Countries](#countries)).

The table grows by about one row per page a visitor opens; with 13 months kept, 100,000 pageviews a month is about 1.3
million rows, well within a small Postgres plan. The hourly prune keeps it there.

## Code

| Part | Where |
| --- | --- |
| Beacon format, closed lists, path and referrer cleaning, user agents | `web/src/lib/analytics/events.ts` |
| The page's side: sending, the off switch, Global Privacy Control | `web/src/lib/analytics/client.ts`, `consent.ts`, `choice-machine.ts` |
| The beacon in each layout | `web/src/components/analytics/analytics-beacon.tsx` |
| The off switches | `web/src/components/site/analytics-choice.tsx`, the privacy group in `web/src/components/chat/settings-page.tsx` |
| Collect and choice routes | `web/src/app/api/analytics/route.ts`, `web/src/app/api/analytics/choice/route.ts` |
| Storing, visits, reports | `web/src/lib/server/analytics/store.ts` |
| Report queries | `web/src/lib/analytics/report.ts` |
| Counting installed copies | `web/src/lib/analytics/installs.ts` (what is sent, the arithmetic), `desktop/src/install-count.ts`, `web/src/app/updates/desktop/[target]/count/route.ts`, `web/src/lib/server/analytics/installs.ts` |
| The console | `web/src/components/admin/sections/overview.tsx` (people), `installs.tsx`, `analytics.tsx`, `column-chart.tsx` |

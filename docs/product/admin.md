# Admin console

The console is where staff look after NeuralGTR: how many people use it, accounts, how the site is used
([analytics](analytics.md)), reports about shared chats, invites, the audit log, staff, system health and site
settings. It is an app of its own, on its own host (`admin.<domain>`). Private chats are not there:
they never reach the server ([direction.md](direction.md)).

Where it runs, and how sign-in works there (strong sign-in, separate sessions, its own host), is
in [accounts.md](accounts.md#admin-console) and [services.md](../operations/services.md). This page is about
what is inside it.

## Contents

- [Look](#look)
- [Overview](#overview)
- [App installs](#app-installs)
- [Desktop update rollout](#desktop-update-rollout)
- [Staff roles](#staff-roles)
- [Sections and links](#sections-and-links)
- [Search: Cmd+K](#search-cmdk)
- [Exports](#exports)
- [Audit log](#audit-log)
- [Staff](#staff)
- [System health](#system-health)
- [API](#api)
- [Code](#code)

## Look

The console is one flat page, as plain as the product: no cards, panels or coloured frames. Each page is a title and a
few **blocks** set apart by space and a hairline, in one typeface and ordinary sentence case. It is told apart from the
product by the **Admin** tag beside the logo and by its menu.

- **Menu:** words without icons. First what staff look at every day (**Overview**, **Analytics**, **Accounts**,
  **Reports**), then **Manage** (**Invites**, **Staff**, **Audit log**, **System**, **Docs pages**, **Settings**),
  search, a link to the product, and who is signed in.
- **Colour** is for charts only and always means the same: blue is people without an account (and any chart with one
  series), orange is people signed in, grey is not known. The tokens are in `web/src/components/admin/console.css`; everything else
  uses the product's own tokens.
- **Numbers** have their name in words beside or under them. A page leads with the one number that answers its question.

New console UI is built from `Block`, `Figures`, `Choice` and `Table` in `components/admin/shared.tsx` and
`ColumnChart` in `components/admin/sections/column-chart.tsx`, rather than its own borders and colours.

## Overview

The first page answers **how many people use the app**, with or without an account:

- a range (**Today**, **7 days**, **30 days**, **12 months**), and how many people are in the app right now (refreshed
  every 30 seconds while the page is open);
- the number of people who opened the app in that range, the change from the range before, and how many of them were
  **without an account** and **signed in**, also as a chart over time ([how people are counted](analytics.md#people));
- **People who installed the desktop app, all time:** copies opened for the first time, each once, by system, whatever the
  range ([how they are counted](analytics.md#app-installs), so for as long as totals are kept), with GitHub's own count of
  the files under it, bots and updates included;
- **What people did** (visited the website, opened the app, started a chat, ...), **Where they came from** and
  **Countries**;
- **Accounts:** how many there are, how many are new, and how many were active;
- a line at the top when reports are waiting for a decision.

A role without `analytics.view` (Moderator, Support) sees the accounts and what accounts ask of the models instead.

## App installs

**App installs** (`/installs`, permission `analytics.view`) answers how many copies of the desktop app are in use and
which version each is on. It opens with three numbers that frame the answer, each with what it misses: copies that
reported they were used (the lowest count), installer downloads from GitHub (the highest, bots included) and signed-in
devices. Then, in detail:

- **Copies in use** today, or in the last 7 or 30 days, with the change from the range before, new installs, updates
  installed, the version each copy is on now (the newest release marked) and its system, and a chart of copies used each
  day. Copies are counted [without an id](analytics.md#app-installs), from 0.2.0;
- **Signed-in devices** used in the last 30 days, by app and version, from their sessions (a device's session follows
  the version its app updates to). This covers every version, and `ngtr`;
- **Downloads** of each release's installers from GitHub, and of `ngtr` from npm in the last 7 days. These count
  automated downloads too, and on Windows and Linux the app's own updates, which fetch the installer (on a Mac they
  fetch a file of their own, which isn't counted). The first row adds up all versions. Both are public numbers, free of
  charge: GitHub's are read at most every five minutes, npm's once an hour.

## Desktop update rollout

**Settings** (`/settings`, permission `settings.manage`) holds how [the Electron app](desktop.md#the-electron-app)'s last version reaches the copies that are
still out there. How fast a release of today's app goes out is [signed into it](desktop-core.md#in-a-release) and not set here.

- **Desktop update rollout:** the days a release takes to reach every copy, a seventh of them at a time (default 7,
  0 = everyone at once, at most 14). Saved with the other settings.
- **Release X to everyone now:** ends that release's rollout at once (`updateReleasedToAll`); the next release
  rolls out over the days set above. To stop a bad release instead, mark it **Pre-release** on GitHub.

The update feed sends the length in `latest.json` (`rolloutDays`, `web/src/lib/desktop/rollout.ts`), and each copy
waits its group's share of it. Copies on 0.4.0 or older don't read it and keep a week. Changes reach copies within a few
minutes (the feed is cached for 5), and every change is in the [audit log](#audit-log).

## Staff roles

Every staff account has a role. The server checks it on **every** admin call
(`adminHandler` in `web/src/lib/server/accounts/http.ts`); the console only hides what a role
can't use. The rules are in one place, `web/src/lib/accounts/permissions.ts`, shared by both.

| Role | Can |
| --- | --- |
| **Admin** | everything: staff and their roles, settings, deleting accounts, exports, editing the [docs site](docs-site.md#the-admin-console), analytics |
| **Moderator** | reports about shared chats, suspending and restoring accounts, the audit log, system health |
| **Support** | helping people: account details (name, email, daily limit), set-password links, signing out, turning off two-step sign-in, adding accounts, invites, the audit log, reading the docs pages |
| **Viewer** | read-only: the overview, analytics, accounts, reports, invites, system health, the docs pages |

- **Anything done to a staff account needs Admin** as well as the action's own permission. Without
  this, Support could change an admin's email, make a set-password link for it and take the
  account over. Only Admins see the console's controls on a staff member's page.
- Making someone staff, removing them, or changing a staff role needs Admin. Someone made staff
  without a role chosen is a **Viewer** (least access); the first account and the
  `NEURALGTR_ADMIN_EMAILS` accounts are Admins.
- The **last active Admin** can't be demoted, suspended or deleted (other staff roles don't count:
  a Moderator couldn't fix things if the only Admin were gone).
- Nobody can change their own role or status in the console.
- When someone stops being staff, their console sessions end at once.
- An account's recent activity (its audit entries) shows only to roles that may read the audit log.

In the database an account is staff when `users.role = 'admin'`; `users.staff_role` holds the role
(migration 2). Admins from before roles existed are Admins.

## Sections and links

Every section and every account has its own address, so it can be bookmarked or sent to another
staff member (`web/src/lib/admin-routes.ts`):

| On one host | On the console's own host | What |
| --- | --- | --- |
| `/admin` | `admin.<domain>/` | [Overview](#overview): how many people use the app |
| `/admin/analytics` | `/analytics` | how the website, docs and app are used ([analytics.md](analytics.md#the-console)) |
| `/admin/users` | `/users` | accounts: search, filters (staff roles too), sort |
| `/admin/users/<id>` | `/users/<id>` | one account: usage, devices, actions, recent activity |
| `/admin/reports` | `/reports` | reports about shared chats ([sharing.md](sharing.md#moderation)) |
| `/admin/invites` | `/invites` | invite codes |
| `/admin/audit` | `/audit` | the audit log |
| `/admin/staff` | `/staff` | staff and who is signed in to the console |
| `/admin/system` | `/system` | system health |
| `/admin/settings` | `/settings` | site settings |
| `/admin/docs` | `/docs` | the docs site's pages ([docs-site.md](docs-site.md#the-admin-console)) |
| `/admin/docs/<slug>` | `/docs/<slug>` | one docs page's editor |

On the console's own host the proxy rewrites `/users/<id>` to the same page
(`routeFor` in `web/src/lib/surface.ts`). Moving between sections changes the address without
reloading; back and forward work. A section the role can't open isn't in the menu, and opening its
address says so.

On phones the menu becomes a drawer opened from the top bar, which also has the search button, and
the account list shows fewer columns.

## Search: Cmd+K

**Cmd+K** (Ctrl+K elsewhere), or the search button, opens the command palette: type to jump to a
section, or two letters or more to find accounts by email, name or id. Arrow keys and Enter pick;
Esc closes. It lists only sections the role can open.

## Exports

Admins can download CSV files (`data.export`):

- **Accounts:** `/api/admin/export/users`, with the same search and filters as the list. Status,
  staff role, two-step and passkeys, limits, usage and dates; never passwords or secrets.
- **Audit log:** `/api/admin/export/audit`, with the same filters as the log.

Each export is limited to 50,000 rows (the `X-Truncated` header says when there were more) and
is itself recorded in the audit log. Cells that a spreadsheet would run as a formula (starting
with `=`, `+`, `-`, `@`) get a leading apostrophe, so an account named `=HYPERLINK(...)` can't
run anything on the admin's computer (`web/src/lib/csv.ts`).

## Audit log

Filter by event type and by **who did it** (an email or account id). Every admin action is
logged, including exports (`admin.export`) and ending a staff member's console session
(`admin.staff_session_revoke`).

## Staff

For Admins: the staff list with each person's role and when they were last active, and **who is
signed in to the console right now**, with the device, IP, how they signed in and when they were
last seen. **Sign out** ends one console session (not your own: use Sign out for that). On one
host (`NEURALGTR_SURFACE=all`) there are no separate console sessions, so the page lists staff's
ordinary sessions instead.

## System health

What the web app saw when it called **our own** servers in the last 24 hours:

- **Model servers, web search (SearXNG) and the embedding server**, each with calls, error rate,
  median, 95th percentile and slowest response time, the last hour, a chart by hour and a status:
  *idle* (no calls in the last hour), *down* (at least 3 calls and half or more failed),
  *degraded* (over 5% failed, or a 95th percentile over 30 seconds), otherwise *ok*. A failure is
  a 5xx, a 429, or no answer. A reply the user stopped isn't counted.
- **Recent errors:** when, which service, the server's host, and the HTTP status or network error
  code (`ECONNREFUSED`, `timed out`).
- **Database:** size, schema version, and how long one small query takes.
- **Web processes** (product and console) that reported in the last 10 minutes: uptime, memory,
  Node version.

How it works (`web/src/lib/server/health.ts`, `web/src/lib/health.ts`): the web app times each
call as it makes it, counts it in memory per service and minute (with latency buckets for the
percentiles), and writes the counts to the database about every 30 seconds, with a heartbeat for
the process. The console only reads the database, so a console on its own host needs **no network
access** to the model, search or embedding servers. Minute rows and errors are kept for 7 days
(at most 500 errors).

What is never recorded: anything about **the user's own providers** (bring your own model,
[providers.md](providers.md)), what was asked or answered, and any part of a server's URL beyond
its host. A model server whose models are declared in `NEURALGTR_API_URLS` (`url#id`) is only
called for chat replies, so it shows calls only once people chat. With accounts off there is no
database, and nothing is kept.

## API

| Route | Methods | Needs | What |
| --- | --- | --- | --- |
| `/api/admin/stats` | GET | overview.view | accounts, and their requests to the models |
| `/api/admin/people` | GET | analytics.view | how many people use the app, guests and signed in (`range, tz`), and the desktop app's installs and downloads of all time |
| `/api/admin/installs` | GET | analytics.view | copies of the desktop app in use and their versions, signed-in devices, downloads (`range`: `today`, `7d`, `30d`) |
| `/api/admin/analytics` | GET | analytics.view | the [analytics](analytics.md#the-console) report (`range, tz, f.<dimension>`) |
| `/api/admin/users` | GET, POST | users.view; POST users.manage (+ staff.manage with `staffRole`) | list (`q, role, status, sort, page`; `role` takes `admin` for all staff or a staff role); create |
| `/api/admin/users/[id]` | GET, PATCH, DELETE | users.view; PATCH by field; DELETE users.delete | detail; `role, staffRole, status, name, email, dailyLimit, disable2fa` |
| `/api/admin/users/[id]/sessions` | DELETE | users.manage | sign the user out everywhere |
| `/api/admin/users/[id]/reset` | POST | users.manage | new set-password link |
| `/api/admin/invites` | GET, POST | invites.view / invites.manage | list; create; `/[code]` DELETE revokes |
| `/api/admin/reports` | GET | reports.view | reports; `/[id]` POST (reports.resolve) resolves one |
| `/api/admin/audit` | GET | audit.view | `action, actor, user, page` |
| `/api/admin/export/users` | GET | users.view + data.export | CSV of accounts |
| `/api/admin/export/audit` | GET | audit.view + data.export | CSV of the audit log |
| `/api/admin/staff` | GET | staff.manage | staff and console sessions |
| `/api/admin/staff/sessions/[id]` | DELETE | staff.manage | end one console session |
| `/api/admin/health` | GET | system.view | the system health report |
| `/api/admin/settings` | GET, PATCH | settings.view / settings.manage | site settings |
| `/api/admin/docs` | GET, POST | docs.view / docs.manage | docs pages; create a draft; `/[slug]` GET, PUT (draft), POST (publish, unpublish, discard, rebase) ([docs-site.md](docs-site.md#the-admin-console)) |

Actions on a staff account need `staff.manage` too. A missing permission is 403
`"Your staff role can't do that."`.

## Code

- `web/src/app/admin/[[...path]]/page.tsx`: every console address.
- `web/src/components/admin/admin-app.tsx`: the shell (session, menu, routing, palette).
- `web/src/components/admin/sections/`: one file per section, plus `user-page.tsx`.
- `web/src/components/admin/console-context.tsx`, `shared.tsx`, `command-palette.tsx`,
  `add-user-dialog.tsx`; `web/src/hooks/use-admin-data.ts`.
- Tests: `web/src/lib/server/accounts/staff.test.ts` (roles through the real routes, staff
  sessions, health recording), `web/src/lib/admin.test.ts` (addresses, CSV, health math),
  `web/src/lib/accounts/permissions.test.ts`.

# Admin console

The console is where staff look after NeuralGTR: accounts, usage, how the site is used
([analytics](analytics.md)), reports about shared chats, invites, the audit log, staff, system health and site
settings. It is an app of its own, on its own host (`admin.<domain>`), with its own layout and [look](#look): a dark
rail of grouped sections (Insights, People, Trust and safety, Platform), the signed-in staff member with links to the
product, their account and signing out, and a breadcrumb header. Private chats are not there:
they never reach the server ([direction.md](direction.md)).

Where it runs, and how sign-in works there (strong sign-in, separate sessions, its own host), is
in [accounts.md](accounts.md#admin-console) and [services.md](../operations/services.md). This page is about
what is inside it.

## Contents

- [Look](#look)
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

The console looks unlike the product on purpose, so staff always know where they are and changes to it are never
mistaken for the app. Its tokens live in `web/src/components/admin/console.css`, scoped to the `.console` class the
shell puts around every console page; they re-set the shared ones from `globals.css`, so the account pieces the
sections reuse (`Button`, `Badge`, `Stat`, `Bars`, inputs) take the console's colours without a copy of their own.

| Part | The console | The product |
| --- | --- | --- |
| Navigation | an ink-dark rail in both themes, with the white NeuralGTR lockup (`public/brand/lockup-dark-v4.png`) and an **Admin** tag | a light grey sidebar (dark in dark mode) |
| Colour | indigo accent: primary buttons, staff badges, charts, the current section's bar | black and white, no accent |
| Page | a cool grey canvas; dashboards (Overview, Analytics, System, Staff) are made of white panels, every other section sits in one panel | one flat background, hairline borders |
| Controls | square-cornered (8 px) | pill-shaped |
| Type | mono labels above titles, on table heads and in the breadcrumb | sans only |

New console UI uses `panel` from `components/admin/shared.tsx` for a panel and the `console-eyebrow` class for a small
label, rather than its own borders and colours.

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
| `/admin` | `admin.<domain>/` | Overview |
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

On phones the sidebar becomes a drawer opened from the top bar, the search button shrinks to an icon, and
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
| `/api/admin/stats` | GET | overview.view | overview numbers and series |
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

# Accounts

The web app has optional accounts. Signing in gives a person a profile, the devices they are
signed in on, passkeys, two-step sign-in and a view of their own usage. It gives the owner an admin panel
with users, invites, an audit log and site settings. **Chatting never needs an account** in the
default mode. Guests keep chats, memories and settings in the browser (`localStorage`). Signed-in
people's chats, projects, memories and settings also sync to their account, encrypted with a key of
their own ([sync.md](sync.md)); private chats never leave the browser.

Code: `web/src/lib/server/accounts/` (database, store, admin queries, HTTP helpers, TOTP,
passkeys; server-only), `web/src/lib/accounts/` (types, validation, browser helpers),
`web/src/app/api/auth|account|admin/` (routes), `web/src/components/account/` and
`web/src/components/admin/` (pages), `web/src/proxy.ts` (which routes each host serves, and
redirects to `/login`), and `web/src/lib/surface.ts` (product vs admin console, [services.md](../operations/services.md)).

## Contents

- [Settings (environment)](#settings-environment)
- [Database](#database)
- [Guests and the sign-up prompt](#guests-and-the-sign-up-prompt)
- [In Settings](#in-settings)
- [Through your account](#through-your-account)
- [Profile pictures](#profile-pictures)
- [Passkeys](#passkeys)
- [Google sign-in](#google-sign-in)
- [Bot check](#bot-check)
- [Admin console](#admin-console)
- [Staff roles](#staff-roles)
- [Admin panel](#admin-panel)
- [Usage and limits](#usage-and-limits)
- [Usage allowance](#usage-allowance)
- [Security design](#security-design)
- [API routes](#api-routes)
- [Limits of this version](#limits-of-this-version)

## Settings (environment)

| Variable | Default | Meaning |
| --- | --- | --- |
| `NEURALGTR_ACCOUNTS` | `optional` | `off`: no accounts, and every account route answers 404. `optional`: guests chat freely and are invited now and then to sign up. `required`: chatting and the model routes need a signed-in account. |
| `NEURALGTR_ADMIN_EMAILS` | unset | Comma-separated emails that are always admins (they become admin when they sign up). When unset, **the first account created becomes the admin**. |
| `NEURALGTR_DATABASE_URL` | unset | A Postgres server, e.g. `postgres://user:pass@host/db?sslmode=require` ([Database](#database)). `DATABASE_URL` works too. |
| `NEURALGTR_DB` | `web/.data/pglite` | Without a URL: the folder of the built-in Postgres (PGlite). `.data/` sits next to the app's working directory and is gitignored. |
| `NEURALGTR_DATABASE_POOL` | `5` | Connections the web process keeps open to the Postgres server. |
| `NEURALGTR_SURFACE` | `all` | `all`: product and admin console on one host (local). `app`: the product only. `admin`: the admin console only ([Admin console](#admin-console)). An `app` or `all` process also answers the admin host as the console ([services.md](../operations/services.md#one-process-several-hosts)). |
| `NEURALGTR_ADMIN_URL` | unset | The console's own address (e.g. `https://admin.example.com`): requests to its host get the console, and the product's "Admin panel" links go there. Unset: with `app`, no console and no link; with `all`, `/admin`. Locally `admin.localhost:<port>` is the console's host without it. |
| `NEURALGTR_APP_URL` | unset | The product's address as the console sees it (e.g. `https://example.com`), for links back to it and for reset and invite links; needed whenever the console has its own host. |
| `NEURALGTR_ADMIN_MFA` | `required` with `admin`, else `optional` | Whether admin calls need a strong sign-in: a passkey or the two-step code, not a password alone. |
| `NEURALGTR_PASSKEY_RP_ID` | the request's host | The domain passkeys are bound to ([Passkeys](#passkeys)). Set it to the main domain (e.g. `example.com`) when the admin console runs on `admin.example.com`, so a passkey works on both. |
| `NEURALGTR_BREACH_CHECK` | on | `off` turns off the breached-password check ([Security design](#security-design)), for a server that must make no outside calls. |
| `NEURALGTR_PASSKEY_ORIGINS` | the request's own origin | Comma-separated page origins allowed to use passkeys (e.g. `https://example.com,https://admin.example.com`). Rarely needed: each host's own origin is used by default. |
| `NEURALGTR_GOOGLE_CLIENT_ID`, `NEURALGTR_GOOGLE_CLIENT_SECRET` | unset | A Google OAuth client for **Continue with Google** ([Google sign-in](#google-sign-in)). Unset: no Google button, and its routes answer 404. |
| `NEURALGTR_RESEND_API_KEY`, `NEURALGTR_MAIL_FROM` | unset | Account email through Resend: links that confirm an address, **Forgot your password?** and security alerts ([mail.md](mail.md#setup)). Unset: no email. |
| `NEURALGTR_TURNSTILE_SITE_KEY`, `NEURALGTR_TURNSTILE_SECRET_KEY` | unset | Cloudflare Turnstile keys for the bot check on sign-up and **Forgot your password?** ([Bot check](#bot-check)). Unset (or only one set): no bot check. |

## Database

Accounts, sessions, invites, usage, settings, the audit log, shared chats, synced data, provider
keys and passkeys are kept in **Postgres**, with plain SQL (no ORM) through
`web/src/lib/server/accounts/db.ts`:

- **Servers** set `NEURALGTR_DATABASE_URL`: a hosted Postgres such as Neon or Supabase
  ([hosting.md](../operations/hosting.md#database)), or any Postgres server. The `pg` driver keeps a small pool.
- **Local development and tests** need nothing installed: without a URL the app runs
  [PGlite](https://pglite.dev), the same Postgres compiled to WebAssembly, inside the process.
  Its data is in `web/.data/pglite`. PGlite serves one process only: a second one that opened the same folder would
  damage it, so it is refused with an error that says so (a lock on `web/.data/pglite.lock`, gone with its process).
  Tests use `memory://` or a temporary folder, and are refused anything else.

The schema is in `schema.ts`: numbered migrations, run at startup inside a transaction under an
advisory lock (so two processes starting together migrate once), tracked in `schema_version`.
Add a migration at the end; never edit one that has run. Queries use `?` placeholders, numbered
for Postgres by `toPositional`. `transaction(fn)` runs `fn` on one connection, and every query
inside it, however deep, joins it. Rows that a check-then-write depends on are locked
(`SELECT ... FOR UPDATE`, conditional `UPDATE`s, `DELETE ... RETURNING` for one-time challenges),
so two requests at once can't both use a reset link, a recovery code or the last admin.

`device_links` holds the desktop's approved sign-ins until the app claims them ([desktop.md](desktop.md#signing-in)):
the SHA-256 of the one-time code, the app's PKCE challenge, the account and the device's name. A row lasts 2 minutes,
is deleted the first time the app tries it (right or wrong), and expired rows are swept with the other expired rows.

`computers` holds the desktops listed for remote control ([remote.md](remote.md#pairing-through-your-account)): one row
per computer, its name, platform and pairing offer encrypted with the user's key, tied to the app's session so signing
the app out (or the session ending) removes it. An account lists up to 10.

`user_identities` holds the outside sign-ins linked to an account ([Google sign-in](#google-sign-in)): the provider,
its stable id for the person, the account and the email it gave, never a token. `oauth_states` holds a Google round
trip's one-time state (the hash of its cookie, the nonce, the PKCE verifier, where to return and, for sign-up, the
invite and Terms flag) for 10 minutes; `sweepExpired` removes it with the other expired rows.

**Moving from the SQLite file** used before 2026-11-25: `cd web && node scripts/sqlite-to-postgres.mts
.data/neuralgtr.db` copies every table into the database `NEURALGTR_DATABASE_URL` names (or into the
local PGlite folder without it; stop the dev server first). It refuses if the target already has
accounts and copies all or nothing. Keep the same `NEURALGTR_DATA_KEY`, since encrypted columns
are copied as they are.

## Guests and the sign-up prompt

In `optional` mode a guest can chat as before. The sidebar shows **Sign up** and **Sign in**.
After every few messages a guest sends (5 by default, set in Admin → Settings → "Ask guests to
sign up every", 0 turns it off), one quiet line above the message box offers an account. It never
blocks chatting: **Maybe later** asks again only after four times as many messages, and **No thanks** never asks
again in that browser. The counter (or `never`) is kept in the browser (`localStorage` key `neuralgtr.signupNudge`),
and signing in does not move or upload any chats.

Accounts are for people **18 or older**. Creating one needs a single box ticked on the sign-up form: "I'm 18 or
older, and I agree to the Terms of Service and the Privacy Policy". `/api/auth/signup`, and a Google sign-up
([Google sign-in](#google-sign-in)), refuse a request without `acceptTerms: true`, which stands for both. NeuralGTR
asks for no birth date: the confirmation is the age check, and the Terms let an account found to belong to someone
under 18 be closed. Guests need no account and fall under the Terms' general minimum (13, or older where local law
says). The account keeps the version agreed to
(`LEGAL_VERSION`, `web/src/lib/legal.ts`) and when, in `terms_version` and `terms_accepted_at`, and the sign-up's audit
entry names it. Accounts staff add, and accounts made before 2026-12-01, have none recorded
([web.md](web.md#terms-and-privacy-policy)).

## In Settings

The account is part of the app's **Settings**: signed in, its menu has **Profile**, **Security**, **Devices** and
**Usage** under an **Account** heading, and **Your data** has the account's export and deletion beside the chats' own.
Guests don't see them. The menu on the account's card in the sidebar has only
**Sign out**, and **Admin panel** for staff. The code is
`components/account/account-settings.tsx`, shown by `components/chat/settings-page.tsx`.

`/account` opens Settings there (`/account?section=security` on that section), so links in emails already sent, installed
desktop apps and the way back from Google keep working (`lib/accounts/settings-link.ts`). Signed out, it asks to sign in
first.

- **Profile:** name and email. Changing the email needs the current password (or a fresh Google sign-in for an
  account with none), and signs out every other device. The picture beside them is the account's own
  ([below](#profile-pictures)).
- **Security:**
  - Changing the password needs the current one, and signs out every other device.
  - New passwords are checked against known data breaches ([Security design](#security-design)).
  - **Passkeys** ([below](#passkeys)): add one or more, see when each was last used, remove them.
    Adding or removing one needs the password (or a fresh Google sign-in).
  - **Google** ([below](#google-sign-in)): connect a Google account, or disconnect it. Connecting needs the
    password (or a fresh Google sign-in); disconnecting needs the password, so an account made with Google sets one
    first.
  - Two-step sign-in uses an authenticator app (TOTP, RFC 6238, 30 s, 6 digits). Starting setup
    needs the password; setup shows a key and an `otpauth://` link. Turning it on gives 10
    one-time recovery codes, and new codes can be generated later. Turning it on or off signs out
    every other device.
  - Removing a passkey signs out every other device too.
- **Devices:** every signed-in session, with its device, last-seen time and how it signed in
  (password, two-step code, recovery code, passkey or Google). Each one can be signed out on its own, all
  others at once, or **everywhere** (this device too).
- **Recent activity** (under Devices): the account's last 50 security events: sign-ins (with the
  device, how and from which IP), wrong passwords and codes, failed passkey sign-ins, refused
  sign-ins, and every change to the password, email, two-step, passkeys, Google and devices. A sign-in
  from a **new device** is marked: a kind of device ("Firefox on Windows") the account hasn't
  signed in from in 180 days. Changes staff made to the account show as "By staff", without who.
  This is the in-app alert; when the server sends email, a new device, a password, email or two-step change also
  gets an email ([mail.md](mail.md#what-it-sends)).
- **Usage:** requests and tokens per day for the last 30 days, by model, plus today's count
  against the daily limit.
- **Your data:**
  - **Through your account:** what this browser or app does through the account, each with a switch
    ([below](#through-your-account)).
  - **Export** downloads a JSON file with the profile, sessions, usage, audit entries and the
    synced chats, projects, memories and settings (decrypted).
  - **Delete account** needs the password and the email typed out. The last admin can't
    delete their own account.

## Through your account

**Settings → Your data → Through your account** has four switches, the same in a browser and in the desktop app: **Your
account's providers**, **Sync**, **Scheduled chats** and **Shared chats**. All are on after signing in. Each belongs to
that browser or app; the account's other devices keep their own.

- **Enforced outside the page.** The features, their routes and the words are in one place
  (`web/src/lib/accounts/features.ts`). For a browser the choice is an `HttpOnly` cookie (`ngtr_features_off`, 400 days,
  renewed at each visit), and the server answers a request for a feature that is off with a 403 saying so
  (`userHandler`). The desktop app's main process does the same with its own file
  ([desktop.md](desktop.md#what-goes-through-your-account)).
- **Your account's providers off:** its keys, search engine and shared models stay out of this browser's chats, also when
  a request names one.
- **Sync off:** nothing goes up or comes down. What is already in the account stays there until it is deleted. Chats,
  projects and memories changed since then exist only here, so [signing out](sync.md#signing-out) keeps them.
- **Scheduled chats off:** their results don't come to this browser. Schedules already made keep running on the server.
- **Shared chats off:** no sharing and no updates to shared chats and projects. Opening someone's public link still works.

## Profile pictures

Every account has a picture from the start: a soft blend of three colours, shown in the account menu, on the account
page and in the admin console. It is worked out from the account's id each time it's drawn
(`web/src/lib/accounts/avatar.ts`), so accounts made before pictures existed have one too, it is the same on every
device, a new name or email doesn't change it, and nothing is stored. There are eight blends, each turned its own way, so
two accounts can look alike: the name or email always stands beside the picture. Uploading your own isn't offered.

## Passkeys

A passkey signs a person in with their device's fingerprint, face or PIN, or with a password
manager (iCloud Keychain, Google Password Manager, 1Password, a security key...), instead of a
typed password. It is WebAuthn: the device makes a key pair for this site, the server keeps only the
public key, and each sign-in is a signature over a fresh challenge. So a passkey can't be phished
(the browser only offers it on the right site), guessed, reused from another site's leak, or stolen
from our database.

- **Adding:** Settings → Security → Passkeys → **Add a passkey**, confirm with the password, then
  follow the browser's prompt. It is named after the device ("Chrome on macOS"). An account can
  have up to 20; the same passkey can't be added twice.
- **Signing in:** **Sign in with a passkey** on `/login`. No email is typed: the browser offers the
  passkeys it holds for the site. Every passkey ceremony requires user verification (the
  fingerprint, face or PIN), so a passkey sign-in is a **strong sign-in** on its own: it skips the
  two-step code and opens the admin console.
- **The password stays.** Accounts keep their password as the fallback (and for confirming
  sensitive changes); passkeys are added on top. Losing every passkey just means signing in with
  the password.
- **Where they work:** a passkey is bound to a domain, the RP ID: the request's host by default,
  or `NEURALGTR_PASSKEY_RP_ID`. With the console on its own host, set it to the parent domain
  (`example.com`), so passkeys made on the product also work on `admin.example.com`. Browsers allow passkeys only on `https://` addresses and on
  `http://localhost`.
- **Checks on every sign-in:** the challenge is one-time and lasts 5 minutes (`ngtr_passkey`
  cookie, the database keeps only its hash); the origin and RP ID must match; user verification
  must be set; the passkey's own user handle (the account id, never the email) must match its
  account; and the signature counter must go up when the authenticator keeps one, which catches a
  cloned key. The account rules are the same as for a password (suspended accounts are refused, the
  console takes admins only). 20 failed passkey sign-ins for one account in 15 minutes pause them.
- Verification uses SimpleWebAuthn (`@simplewebauthn/server` and `/browser`, MIT); see
  [decisions.md](../project/decisions.md).

## Google sign-in

A person can create an account or sign in with a Google account, and connect Google to an existing account
later (Settings → Security → Google). It is OpenID Connect's server flow (authorization code) written by hand in
`web/src/lib/server/accounts/google.ts`, with no SDK.

- **Settings:** `NEURALGTR_GOOGLE_CLIENT_ID` and `NEURALGTR_GOOGLE_CLIENT_SECRET` from a Web OAuth client in
  Google Cloud → Google Auth Platform. The consent screen's branding needs the home page, `/privacy-policy` and
  `/terms`. The redirect URI is `<site>/api/auth/google/callback`, one per host the app runs on
  (`https://neuralgtr.com/...`, `http://localhost:3000/...` for development). Unset, there is no Google button and
  the routes answer 404. Turn it off only when no account is made with Google, or after those people set a password
  (an admin can hand out a set-password link): a Google-made account has no other way in.
- **The round trip:** a random `state` (in an httpOnly `ngtr_google` cookie and, as its hash, in `oauth_states`), a
  `nonce` and a PKCE verifier; `prompt=select_account` (`login` for a re-auth). Google sends the code back to the
  callback, which uses the state once (`DELETE ... RETURNING`), compares it with the cookie, trades the code with the
  client secret over HTTPS and checks the `id_token`'s `iss`, `aud`, `exp` and `nonce`. The token request goes to
  Google's fixed host with a 10-second timeout, so it needs no SSRF guard. No Google tokens are kept, and no refresh
  token is asked for: we only need who it is.
- **Identity:** the link is keyed on Google's `sub`, never on the email (which can change), and the email is used only
  when `email_verified` is true. `user_identities` allows one Google account per NeuralGTR account.
- **Signing in:** a known `sub` signs in that account (suspended accounts are refused). If the account has two-step
  on, the two-step code is still asked: Google is one factor to us. Google is **not** a strong sign-in: the admin
  console still needs a passkey or the two-step code, and the Google routes don't exist on the admin host.
- **No linking by email:** an unknown `sub` whose verified email belongs to an existing account is **not** linked:
  that would let a Google account with someone's address take over their account. They are sent back to `/login` to
  sign in, then connect Google in Settings → Security.
- **Signing up:** an unknown `sub` with no account creates one only from the sign-up step, with the 18+ and Terms box ticked
  (`termsVersion: LEGAL_VERSION`); sign-up being closed, or invite mode without a code, is refused. A sign-in click
  that would create an account opens the sign-up step with the Terms box instead of creating it silently.
- **Accounts with no password:** a Google-made account has no usable password. Sensitive changes (email, password,
  two-step, passkeys, deleting the account) then ask for a fresh Google sign-in (`prompt=login`), which marks the
  session for 5 minutes (`sessions.reauth_at`); the change is repeated within that time. Settings shows the
  **Confirm with Google** box only once a change needs it (the server answered that it does), under that change,
  never before.
- **Connecting:** **Connect Google** asks for the password first (a borrowed session can't add its own way in), then
  runs a Google round trip. A Google account already linked to another NeuralGTR account is refused. **Disconnect**
  needs the password, so an account made with Google sets one first (a passkey alone can't confirm a sensitive change
  later). Both sign out the other devices and rotate this session. Recent activity shows **Google connected** and
  **Google disconnected**.
- **The desktop app and the extension** sign in through the browser, so Google works there with no app change; the
  account's Settings in the desktop app open the service's site to connect Google, like adding a passkey.

## Bot check

A server open to the public can ask for a bot check on the two forms that anyone can send without an account:
**Create your account** and **Forgot your password?**. It uses [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/),
which most people pass without doing anything, with no picture puzzles, and is free. It is off
until both keys are set, so a self-hosted or local server never depends on it.

1. In Cloudflare: **Turnstile → Add widget**, with the site's host names (e.g. `neuralgtr.com`), widget mode
   **Managed**.
2. Set `NEURALGTR_TURNSTILE_SITE_KEY` (public; the page draws the widget with it) and `NEURALGTR_TURNSTILE_SECRET_KEY`
   (secret; never logged or sent to the browser) on the web app.

How it works:

- `/api/auth/session` tells the page the site key (`botCheck`), and the form loads Cloudflare's script only on those
  two steps (`components/account/bot-check.tsx`; its lifecycle in `lib/accounts/bot-check-machine.ts`). Each token
  works once, so after a submit the widget starts a new round.
- The routes send the token, the secret and the visitor's address to Cloudflare's `siteverify` and go on only when it
  says yes (`requireHuman`, `lib/server/accounts/bot-check.ts`). A missing or refused token is refused (400, 403);
  when Cloudflare can't be reached the request is refused too (503), never let through.
- Google sign-up doesn't ask: Google does its own checks. Sign-in doesn't either: it is limited per address and per
  account ([Security design](#security-design)).
- If the script is blocked (an ad blocker, a strict network), the form says so and offers **Try again**.
- Tests: `lib/server/accounts/bot-check.test.ts` (Cloudflare stubbed as `fetch`), `lib/accounts/bot-check-machine.test.ts`.
- Local testing: Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
  always pass (`1x00000000000000000000AA` with `1x0000000000000000000000000000000AA`) or always fail.

## Admin console

On Modal, and locally (`NEURALGTR_SURFACE` unset or `all`), the console is `/admin` on the same
host as the product, still with the strong sign-in and separate sessions below
([security.md](../operations/security.md#single-host)). A host with its own domains runs it on
`admin.<domain>`: either in the same process, which picks the console by host name when
`NEURALGTR_ADMIN_URL` is set ([services.md](../operations/services.md#one-process-several-hosts); the hosted
stack does this), or in its own container with `NEURALGTR_SURFACE=admin`. The product host (`app`) then answers
404 for `/admin` and `/api/admin/*`. Locally, `http://admin.localhost:3000` opens the console the same way.

On the console's own host:

- `/` is the console. Only `/login`, sign-in (`/api/auth/session|login|login/verify|passkey|logout`) and
  `/api/admin/*` exist besides it; sign-up, password reset, chat and `/account` are 404.
- **Only staff** ([staff roles](#staff-roles)) can sign in, and only with a **strong sign-in**: a passkey, or the password plus
  the two-step code (add either in the product's Settings → Security first). Each session records how it
  signed in, and admin calls refuse a session that used a password alone.
  `NEURALGTR_ADMIN_MFA=optional` lifts that; don't on a public server.
- **Separate sessions:** a console sign-in is its own session, tagged `admin` in the database.
  The product's session cookie is not accepted there, nor the console's on the product (each host
  has its own cookie anyway). Console sessions end after **an hour without use** and **12 hours
  after sign-in** at the latest, and at once if the account stops being staff. Admins see who is signed in to the console, and
  can end a session, on the Staff page ([admin.md](admin.md#staff)). They are listed
  among the account's devices as "Admin console".
- The page runs under a strict content policy ([security.md](../operations/security.md#headers)).
- Reset and invite links the console makes point at the product (`NEURALGTR_APP_URL`).

<a id="staff-roles"></a>

## Staff roles

Staff accounts have a role: **Admin** (everything, editing the [docs site](docs-site.md) too), **Moderator** (reports, suspending accounts,
the audit log, system health), **Support** (helping people with their accounts, invites, the audit
log) or **Viewer** (read-only). The server checks the role on every admin call, and anything done
to a staff account needs Admin too, so Support can't take over an admin's account. Details, and
what each role can do: [admin.md](admin.md#staff-roles).

## Admin panel

What each section does, its address (`/admin/users/<id>` and so on, bookmarkable), the Cmd+K
search, CSV exports, the Staff page and system health are in [admin.md](admin.md). In short:


- **Overview:** totals (accounts, active today and in the last 7 days, new accounts, requests
  and tokens), 30-day charts, the models used, and the top users.
- **Users:**
  - Search, filter (role, active, suspended, 2FA on) and sort, with paging.
  - **Add account:** with or without a password. Without one, the panel shows a one-time
    set-password link, valid for 24 hours, to send to the person yourself.
  - Each user's panel shows usage and recent activity, and offers these actions:
    - make or remove staff, and change a staff role (Admins only);
    - set a per-user daily limit;
    - create a reset link;
    - turn off two-step sign-in;
    - sign out everywhere;
    - suspend with a reason, or restore;
    - delete (type the email to confirm).
  - The last active Admin can't be demoted, suspended or deleted.
  - Each account has its own page (`/admin/users/<id>`), and the list exports as CSV.
- **Invites:** codes (`GTR-XXXX-XXXX`) with a note, a use count and an expiry, and a copyable
  link `/login?mode=signup&invite=CODE`. Each invite can be revoked.
- **Reports:** reports of shared chats and messages ([sharing.md](sharing.md#moderation)), filtered
  by status. Each shows what was reported (a snapshot), the reason, the reporter and the owner, and
  offers Dismiss, Remove message or Remove chat with a note.
- **Audit log:** sign-ins, failed sign-ins, password and email changes, two-step changes, and
  every admin action (exports included), sharing (share, add or remove people, links, leave) and report decisions, with who did it and from which IP. Filter by event type and by who did it; export as CSV.
- **Staff:** who is staff and who is signed in to the console now, with a way to end one session.
- **System:** error rates, response times and recent errors for our model, search and embedding
  servers, as the web app saw them; database size and schema version; web process uptime and memory.
- **Settings:**
  - **Sign-up:** open, invite only, or closed. When closed, admins add accounts.
  - The guest prompt interval.
  - The site-wide daily request limit for each person. Empty means no limit. Admins are never
    limited.
  - Rate limits: messages per minute (default 20) and replies streaming at the same time
    (default 2), per account, or per IP for guests. 0 turns either one off.
  - An announcement banner shown above the chat.
  - The environment settings (mode, whether admin emails are set) are shown read-only.

Admins make reset and set-password links and pass them on by hand. When the server sends email
([mail.md](mail.md)), people can also get one themselves with **Forgot your password?** on `/login`
([mail.md](mail.md#forgot-password)).

## Usage and limits

`/api/chat` counts one request per message for signed-in people, per UTC day and per model.
Tokens are read from the stream's final `usage` chunk (`web/src/lib/usage-meter.ts` passes the
bytes through unchanged).

These limits apply to each chat message (`gate` in `web/src/lib/server/accounts/http.ts`), in this order:

| Limit | Applies to | Default | When reached |
| --- | --- | --- | --- |
| Client version | NeuralGTR Desktop and `ngtr` | none (`NEURALGTR_MIN_CLIENT`) | 426 `{"upgrade": true}` with how to update ([api.md](../models/api.md#the-web-apps-routes)) |
| Daily requests (UTC day) | signed-in accounts | none (Admin → Settings, or per account) | 429 `{"limit": true}`, no Retry-After |
| Site model time per month | everyone on our hosted models | off (Admin → Settings) | 429 `{"limit": true, "allowance": "site"}` ([below](#usage-allowance)) |
| Model time per 5 hours and per week | each account; each guest network | 30 min / 120 min; guests 5 min per 5 hours | 429 `{"limit": true, "allowance": "window" \| "week", "resetsAt"}` with `Retry-After` ([below](#usage-allowance)) |
| Messages per minute (sliding window) | each account; each IP for guests | 20 | 429 `{"rateLimit": true}`, `Retry-After` = seconds until the oldest message leaves the window |
| Replies streaming at once | each account; each IP for guests | 2 | 429 `{"rateLimit": true, "concurrent": true}`, `Retry-After: 5` |

- A streaming slot is freed when the reply ends, fails, or the browser goes away. A slot that
  was never freed expires after 15 minutes.
- A tool step (a chat request whose last message is a tool result: the model going on with a reply, one per
  tool call in a Code turn) isn't a new message. It has its own limit of 120 a minute per account or IP
  (`STEP_PER_MINUTE`, 429 `{"rateLimit": true}`); the daily and replies-at-once limits still apply.
- The helper model routes (`/api/title`, `/memory`, `/embed`, `/transcribe`, `/models`) don't
  count as messages. They have a looser fixed limit of 300 requests a minute per account or IP.
- Admins are never limited (their model time still counts toward the site's month). With
  `NEURALGTR_ACCOUNTS=off`, the default per-minute and concurrent limits still apply by IP, and nothing is metered.
- Models on the user's own provider key (or a device connection) skip the daily limit and the allowance:
  their key pays. The per-minute and replies-at-once limits still apply.
- "IP" means the visitor's network: the address the proxy in front saw (never one the visitor wrote into
  `X-Forwarded-For`), and for IPv6 its /64 ([security.md](../operations/security.md#client-addresses)).
  The sign-in, sign-up, reset, report and relay limits key on it the same way.
- A limit's 429 that carries `"rateLimit": true` is one the app waits out and retries
  ([web.md](web.md#retries)); the daily limit and the allowance don't carry it, since their wait is hours,
  so the message is shown instead.
- Each message counts against whoever sent it. This also holds for future shared or group
  chats (owner decision, 2026-11-24).
- Guests behind one address (an office, mobile carrier NAT) share that IP's limits. Daily limits
  need an identity, so they cover only accounts; use `required` mode when they must cover
  everyone.

## Usage allowance

What our hosted models cost is GPU time, not messages: a "hi" takes a fraction of a second, a long document chat
or a Code task of thirty tool steps takes minutes. So the allowance counts **model time**, the time a reply holds
one of the GPU's reply slots, reading the prompt and writing the reply (`modelMs` in
`web/src/lib/accounts/allowance.ts`).

- **Where the time comes from.** llama-server reports `timings.prompt_ms` and `predicted_ms` with each reply's
  final `usage` chunk; that is what's charged. Prompt tokens it served from its cache (the start of a chat it has
  seen, `prompt_tokens_details.cached_tokens`) cost nothing. A server without timings is charged an estimate:
  uncached prompt tokens at 1,000 a second plus reply tokens at 30 a second. `/api/chat` always asks hosted
  models for a stream with usage, so a client can't skip the charge. When the GPU is busy with other chats a
  reply's own timing grows with the batch, up to about 1.5 times; that is accepted, since a busy GPU is exactly
  when time is scarce.
- **Two rolling windows**, the way the major chat products limit plans: any **5 hours** (default 10 minutes of
  model time) and any **7 days** (default 20 minutes). The 5-hour window stops a burst; the week stops a
  steady heavy user from taking a share the others need. Both are Admin → Settings, 0 turns one off. Spend is
  kept in 10-minute buckets (table `spend`), so when a window is full the exact time it frees up is known
  and shown.
- **What it buys.** A typical chat reply (a few thousand fresh prompt tokens and a few hundred written) takes
  5-15 seconds, so 10 minutes is roughly 50 such replies per 5 hours and 20 minutes about 100 a week; a Code task
  of many steps can use several minutes. The defaults are strict so the hosted models' monthly budget
  ([hosting.md](../operations/hosting.md#the-hosting-budget)) is shared by many people.
- **Guests** get their own, smaller 5-hour allowance (default 2 minutes) per network (the address, or its IPv6
  /64). The network is stored only as a keyed hash (HMAC with `NEURALGTR_DATA_KEY`), never as an address.
  Guests have no weekly limit: without an account there is nothing stable to hold one to.
- **The site's month** (off by default, Admin → Settings → **Site model time per month**, in hours): all hosted
  replies together, per UTC month. It keeps the hosting inside its budget ([hosting.md](../operations/hosting.md#usage-allowance-and-the-budget)).
  Guests stop at 80% of it, so accounts keep the last fifth; accounts stop at 100%. Beside it, the hosting budget
  ([hosting.md](../operations/hosting.md#the-hosting-budget)) stops the hosted models when the month's estimated GPU
  cost is used, with the same message; Modal's own spend limit stays the hard stop at the provider.
- **What isn't charged:** the web app's helper calls (titles, memory, summaries, search plans; small and capped per
  minute), and models on the user's own keys. NeuralGTR Desktop's helper calls reach the hosted models through
  `/api/hosted/v1/chat/completions`, which can't tell a helper from any other request that isn't streamed, so
  those are charged their model time (not counted as messages; [desktop.md](desktop.md#hosted-models)). Scheduled runs of our models are charged like chat messages and
  skipped when the allowance is used up.
- **Shown to people.** Settings → Usage shows both meters with the reset time, and Admin → a user's page
  shows theirs. Every metered `/api/chat` and `/api/hosted` reply carries the IETF `RateLimit-Policy` and `RateLimit` headers
  (quota and remaining in seconds of model time), so `ngtr` and other clients can show it too.
- **One web process.** The allowance lives in the database, so it holds across restarts; the per-minute and
  replies-at-once limits are in memory, which is right while the web app runs as one container
  (`max_containers=1` in `deploy/modal/neuralgtr_web.py`).

## Security design

- **Passwords:**
  - Hashed with scrypt (N=2^15, r=8, p=1, a 16-byte salt). Old hashes are re-hashed on the next
    sign-in when the parameters change.
  - The rules follow NIST 800-63B: 10 to 256 characters, no common passwords, not the email
    address, no single repeated character, and no forced mixes of character types.
  - **Breached passwords are refused** when one is set (sign-up, change, reset link), using the
    Pwned Passwords range API with k-anonymity (`lib/server/accounts/breach.ts`): only the first 5
    hex characters of the password's SHA-1 leave the server, the answer is padded so its size gives
    nothing away, and the match is made here. If the service doesn't answer within 2.5 seconds the
    check is skipped, so sign-up never depends on it. `NEURALGTR_BREACH_CHECK=off` turns it off.
  - An unknown email still costs one hash, so sign-in timing doesn't reveal which accounts exist.
- **Sessions:**
  - A random 256-bit token in an `httpOnly`, `SameSite=Lax` cookie. Behind HTTPS it is `Secure` and
    named `__Host-ngtr_session`: the `__Host-` prefix makes browsers accept it only with Secure,
    `Path=/` and no `Domain`, so a subdomain or a plain-http page can't set or overwrite it. On plain
    http (local development) it is `ngtr_session`. The challenge cookies (`ngtr_mfa`,
    `ngtr_passkey`, `ngtr_google`) get the same prefix. HTTPS sessions from before the prefix still work until
    they end (drop that fallback in `readCookie` after 2027-02-23). The database stores only the
    token's SHA-256.
  - **Lifetime:** a product session ends after 30 days without use (idle; each visit pushes it
    out) and 90 days after sign-in at the latest (absolute; use doesn't move it). Console sessions:
    an hour idle, 12 hours absolute. The cookie lasts 90 days; the server decides every earlier end.
  - **Rotation:** every sign-in gets a new token, and the session this browser had before is ended,
    never reused or upgraded (no session fixation). After a security change (password, email,
    two-step on or off, removing a passkey, connecting or disconnecting Google) this device's session gets a new
    token too, and every other device is signed out. A reset link and suspension sign out every device.
  - **Sign-out** ends every session cookie the browser sent and deletes them.
- **Two-step sign-in:**
  - After the password step, a 10-minute `ngtr_mfa` cookie allows at most 5 code attempts.
  - Per account, 10 wrong codes in 15 minutes pause the code step, across restarted sign-ins and
    IPs, so knowing the password doesn't buy unlimited guesses at the 6 digits.
  - A time step that has been used once is rejected, and recovery codes work only once.
  - The authenticator secret is stored encrypted (AES-256-GCM under `NEURALGTR_DATA_KEY`, the account as associated
    data), so a copy of the database or a backup can't make codes; recovery codes are stored as hashes. Secrets from
    before this was added are encrypted when the server opens the database (`sealPlainTotpSecrets`,
    `lib/server/accounts/totp.ts`).
  - Starting setup needs the password (or a fresh Google sign-in), so a borrowed session can't lock the owner out
    with an authenticator of its own.
- **Passkeys:** public keys only, one-time challenges, user verification required, counter checks
  ([Passkeys](#passkeys)). Adding or removing one needs the password (or a fresh Google sign-in), so a borrowed
  session can't plant a way back in.
- **Google sign-in** ([above](#google-sign-in)): the state is a one-time row bound to an httpOnly cookie, with a
  nonce and PKCE; the code is traded server-to-server over HTTPS; the `id_token`'s `iss`, `aud`, `exp` and `nonce`
  are checked; the link is keyed on `sub`, never the email; an existing email is never linked on its own; Google is
  not a strong sign-in and its routes answer 404 on the admin host; no Google tokens are kept.
- **Cross-site writes:** every POST, PATCH and DELETE must come from the same origin, so a
  request from another site is refused (CSRF). A request the browser marks `Sec-Fetch-Site:
  cross-site` is refused even when it has no Origin header.
- **Rate limits** (in memory, per web process):

  | Action | Limit |
  | --- | --- |
  | Sign-in | 30 per IP and 10 per email, every 15 minutes; 20 wrong passwords per account in 15 minutes pause password sign-in for it (counted in the database, so across IPs and restarts; a passkey still works) |
  | Sign-up | 5 per IP an hour, and the [bot check](#bot-check) when it is on |
  | Two-step codes | 20 per IP every 15 minutes, 10 wrong per account every 15 minutes |
  | Passkey sign-in | 30 per IP every 15 minutes, 20 failed per account every 15 minutes |
  | Google sign-in | 30 per IP every 15 minutes, for starting it and for the callback |
  | Reset links | 30 per IP every 15 minutes; **Forgot your password?** 5 per IP every 15 minutes and one email per account every 10 minutes |
  | Email confirmation | 30 links opened per IP every 15 minutes; one new link per address every 10 minutes |
  | Password checks on account changes | 10 to 20 per user every 15 minutes |
  | Web searches from the desktop app | 40 a minute and 400 a day per account, or per IP signed out ([search.md](search.md#in-the-desktop-app)) |
  | Admin calls | 600 a minute |

- **Admin console:** its own host, admin-only strong sign-in (passkey or two-step), separate short sessions
  ([Admin console](#admin-console)).
- **Redirects:** `src/proxy.ts` sends visitors without a session cookie from `/account` and
  `/admin` (and from `/` in `required` mode) to `/login`. The routes check the session
  themselves, so the proxy is only for convenience. The proxy also keeps each host to its own
  routes; `adminHandler` refuses admin calls on the product host as a second layer.
- **Headers and the rest:** [security.md](../operations/security.md).

## API routes

All JSON. Errors are `{"error": "..."}` with a 4xx status.

| Route | Methods | What |
| --- | --- | --- |
| `/api/auth/session` | GET | mode, current user, this browser's switches (`features`), sign-up mode, announcement, prompt interval, whether Google sign-in is on, whether the browser extension is signed in to the account, whether the server sends email (`mail`), the bot check's site key or null (`botCheck`) |
| `/api/auth/signup` | POST | `{email, password, name, invite?, acceptTerms, botCheck?}`; the name is required (emails greet you by it); `botCheck` is the [bot check](#bot-check)'s token when it is on; emails a link to confirm the address |
| `/api/auth/confirm-email` | POST | `{token}` from a confirmation link → `{email}`; 410 when it has expired or no longer matches the account's address ([mail.md](mail.md#confirming-the-address)) |
| `/api/auth/login` | POST | `{email, password}` → signed in, or `{mfa: true}` |
| `/api/auth/login/verify` | POST | `{code}` (TOTP or recovery code) |
| `/api/auth/passkey` | POST | `{action: "options"}` → WebAuthn request options; `{action: "verify", response}` → signed in |
| `/api/auth/google` | GET | `?intent=signin\|signup&next=/path&invite=…&acceptTerms=1` → 302 to Google with a 10-minute `ngtr_google` cookie ([Google sign-in](#google-sign-in)) |
| `/api/auth/google/callback` | GET | Google's return: signs in, creates the account from the sign-up step, or returns to `/login?google_error=…` |
| `/api/auth/logout` | POST | end this session |
| `/api/auth/device/approve` | POST | signed in: `{port, state, challenge, name, approve}` → `{redirect}` to the app's loopback address with a one-time code (or `error=denied`); 30 per account per 10 min ([desktop.md](desktop.md#signing-in)) |
| `/api/auth/device/token` | POST | NeuralGTR Desktop: `{code, verifier}` → `{token, user}` once; 410 when ended or the verifier doesn't match (30 per IP per min) |
| `/api/auth/reset` | GET, POST | check a reset token; `{token, password}` sets the password |
| `/api/auth/forgot` | POST | `{email, botCheck?}` → `{ok: true}` whether or not it has an account; emails a 1-hour set-password link when it does (5 per network per 15 min; 404 when the server sends no email; [mail.md](mail.md#forgot-password)) |
| `/api/account` | GET, PATCH, DELETE | details; `{name}`; delete with `{password}` (the page also asks for the email typed out) |
| `/api/account/email`, `/password` | POST | change, with the current password; a new email is sent a confirmation link |
| `/api/account/email/confirm` | POST | send a new confirmation link → `{ok, confirmed}`; 429 within 10 minutes of the last one, 404 when the server sends no email |
| `/api/account/2fa` | POST | `{action: setup\|enable\|disable\|recovery}` (`setup`, `disable` and `recovery` take `{password}`) |
| `/api/account/passkeys` | GET, POST | list; `{action: "options", password}` → WebAuthn creation options, `{action: "verify", response, name?}` saves |
| `/api/account/passkeys/[id]` | PATCH, DELETE | rename `{name}`; remove with `{password}` |
| `/api/account/google` | POST, DELETE | connect: `{action: "link", password}` → `{url}` to Google (or `{action: "reauth"}` for an account with no password); disconnect: `{password}` |
| `/api/account/sessions` | DELETE | sign out other devices; `?everywhere=1` this one too (`/[id]` for one) |
| `/api/account/computers` | GET, PUT, DELETE | Code → Your computers ([remote.md](remote.md#pairing-through-your-account)): list (`{computers, relay}`); NeuralGTR Desktop lists itself `{id, name, platform, room, key}` under its session (10 per account, 409 past that); `?id=` removes one |
| `/api/account/activity` | GET | the account's last 50 security events (`{events}`) |
| `/api/account/features` | POST | `{feature, on}`: one of [this browser's switches](#through-your-account) → `{features}`, kept in its cookie |
| `/api/account/export` | GET | JSON download |
| `/api/admin/*` | | the console's API, each route with the permission it needs: [admin.md](admin.md#api) |

The model routes (`/api/chat`, `/models`, `/title`, `/memory`, `/embed`, `/transcribe`) check the
gate first: 401 `{"signIn": true}` in `required` mode without a session, and 429 over the limit.

## Limits of this version

- One web process: the rate limits and the live updates of shared chats are in memory. The
  database is already Postgres, so several replicas would need only a shared store for those
  (Redis, or Postgres `LISTEN/NOTIFY` for the updates).
- Email is optional ([mail.md](mail.md)): without it there is no self-service "forgot password" and no email alerts,
  and admins make reset links, and addresses can't be confirmed ([mail.md](mail.md#confirming-the-address)).
- Sync is last-edit-wins per item, so editing the same chat on two devices at once keeps the
  later one ([sync.md](sync.md#not-yet)).

# Security

How NeuralGTR protects its users, its admin console and its servers, what was checked, and what
is still open. Accounts have their own detailed section ([accounts.md](../product/accounts.md#security-design));
the service layout is in [services.md](services.md).

## Contents

- [What we protect, and from whom](#what-we-protect-and-from-whom)
- [Headers](#headers)
- [Network](#network)
- [Client addresses](#client-addresses)
- [Server-side requests (SSRF)](#server-side-requests-ssrf)
- [Checks done (2026-11-24)](#checks-done-2026-11-24)
- [Known gaps](#known-gaps)
- [Modal-only hosting: one host](#modal-only-hosting-one-host)
- [Desktop app and NeuralGTR Code](#desktop-app-and-neuralgtr-code)
- [The built-in browser](#the-built-in-browser)
- [Reporting a problem](#reporting-a-problem)

## What we protect, and from whom

| Asset | Threat | Main defenses |
| --- | --- | --- |
| Accounts and sessions | password guessing, phishing, stolen cookies, cross-site requests | scrypt, rate limits (per IP and per account), two-step secrets encrypted with `NEURALGTR_DATA_KEY` and recovery codes hashed, httpOnly SameSite cookies, origin checks, passkeys, two-step sign-in, Google sign-in (not a strong method), password or fresh sign-in before adding a way in |
| The admin console | anyone reaching it, a product bug or session used against it, a staff member doing more than their job | own host and process, staff-only strong sign-in (passkey or two-step; a password-only session is refused), separate short sessions, strict CSP, staff roles checked on every call (anything done to a staff account needs Admin), every action audited ([admin.md](../product/admin.md#staff-roles)) |
| Shared chats | reading them from the database or a backup | AES-256-GCM at rest (`NEURALGTR_DATA_KEY`), encrypted backups |
| Synced chats, projects, memories | reading them from the database or a backup | AES-256-GCM per user key, itself encrypted with `NEURALGTR_DATA_KEY` ([sync.md](../product/sync.md)) |
| Private chats | the server reading them | they never leave the browser |
| Model and GPU credits | someone else using the model servers | key on the Modal GPU, model servers on an internal network, per-account and per-IP limits |
| The hosting and its network | the app being used to reach internal services | SSRF guard on page fetching, SearXNG on 127.0.0.1 only, the GPU behind its API key |

## Headers

Every response from the web app (`web/next.config.ts`):

| Header | Value | Why |
| --- | --- | --- |
| `Content-Security-Policy` | `frame-ancestors 'none'; object-src 'none'; base-uri 'self'` | no clickjacking, no plugins, no `<base>` hijack |
| `X-Frame-Options` | `DENY` | clickjacking, older browsers |
| `X-Content-Type-Options` | `nosniff` | no MIME sniffing of uploads or API replies |
| `Referrer-Policy` | `strict-origin-when-cross-origin` (`no-referrer` on shared links) | addresses don't leak to other sites |
| `Cross-Origin-Opener-Policy` | `same-origin` | other windows can't script ours |
| `Permissions-Policy` | camera, payment, USB etc. off; microphone and location for our own pages only | features only where used |

The product's content policy stays this short on purpose: the code preview and diagrams run in
sandboxed `srcdoc` frames, which inherit the page's policy, and a preview may load its own scripts
(Mermaid from jsDelivr, or whatever HTML the model wrote). Those frames have no `allow-same-origin`,
so their code can't touch the app, its cookies or its storage.

The admin host adds a strict policy (`adminHeaders` in `web/src/lib/surface.ts`): scripts, styles,
images and requests only from itself, no frames, plus `Cache-Control: no-store` and `noindex`.

Modal serves the site over HTTPS only; behind Cloudflare, Cloudflare redirects `http://` and sends HSTS, and reaches
the origin over HTTPS with its certificate checked (Full (strict), [hosting.md](hosting.md#https-and-redirects)). The
app sends no HSTS itself, since a self-hosted copy may run over plain HTTP on a LAN. Next's `X-Powered-By` is off.

`Cache-Control` says what a CDN may keep ([hosting.md](hosting.md#caching)): the website's pages, images and icons are
public, while `/app`, `/account`, `/admin`, `/login`, `/link`, `/pair` and `/share` are `private, no-store`, and API
routes set their own.

## Network

On Modal ([hosting.md](hosting.md)) the web container has one public port, the web app's. SearXNG
listens on 127.0.0.1 inside the same container, so only the web app reaches it. The GPU apps
accept only requests carrying `NEURALGTR_API_KEY`, which only the web app has. The database is a
hosted Postgres reached over TLS (`sslmode=require`) with its own password in the connection
string. The web image built from `web/Dockerfile` runs as the `node` user.

## Client addresses

Per-address limits (guests' allowance and rate limits, sign-in, sign-up, password reset, reports, the relay) and
the audit log need the visitor's address, which the web app only sees through its proxy's `X-Forwarded-For`
(`web/src/lib/server/accounts/address.ts`).

- **The proxy's entry, not the visitor's.** A proxy appends the address it saw on the right of the header, and
  anything to its left was written by the visitor. The app takes the entry `NEURALGTR_PROXY_HOPS` from the right
  (default 1: Modal's proxy). Taking the first entry, as before 2026-11-26, let anyone send a new made-up address
  with every request and step around every per-IP limit. Behind a second proxy that appends to the header set
  `NEURALGTR_PROXY_HOPS=2`; with nothing in front, `0` ignores the headers.
- **Behind Cloudflare, only Cloudflare's word.** With `NEURALGTR_BEHIND_CLOUDFLARE=1` the visitor is
  `CF-Connecting-IP`, which Cloudflare writes and overwrites, but only when the entry our own proxy (Heroku's router)
  added is one of Cloudflare's published addresses. The origin's own address (`*.herokuapp.com`) can be called
  directly with a forged header; such a request is keyed on the address the router saw. A header that isn't exactly
  one address is ignored, and with the setting off the header is never read
  ([hosting.md](hosting.md#visitor-addresses)). `NEURALGTR_PROXY_HOPS` stays 1 there: Cloudflare isn't counted.
- **IPv6 by /64.** One IPv6 connection gets a whole /64, so a limit keyed on the full address could be dodged
  by changing the last bits. IPv6 counts by its /64, IPv4 by its address (IPv4-mapped IPv6 as IPv4).
- **Not stored as addresses.** The allowance stores a guest's network only as a keyed hash; the audit log and
  session list keep the address as before.

## Server-side requests (SSRF)

Web search fetches pages the search engine returned, so a hostile page or result could point at
internal services (`http://model:8080`, the cloud metadata address `169.254.169.254`). The page
fetcher (`web/src/lib/server/web-search.ts`, `lib/search/url-guard.ts`):

- allows only `http(s)` without credentials in the URL, and no local or single-label names;
- resolves the name and refuses it unless **every** address is public: private, loopback,
  link-local, carrier-grade NAT, multicast, and IPv4 hidden inside IPv6 (mapped `::ffff:7f00:1`,
  NAT64 `64:ff9b::`, 6to4 `2002::`, compatible `::a.b.c.d`) are all refused;
- follows redirects by hand and checks every hop again; reads at most 1.5 MB.

One gap remains: the name is resolved twice (check, then fetch), so a DNS server that answers
differently within a second (DNS rebinding) could slip through. The internal networks above limit
what such a request could reach (`web` can still reach `model`, `embed` and `searxng`).

### Desktop downloads

The desktop main process fetches skill catalogs and their zips ([Skill catalogs](../product/code.md#skill-catalogs))
through `desktop/src/net-guard.ts`. It uses the same address rules, allows `https://` only and checks the
addresses inside the connection's own DNS lookup, so the DNS-rebinding gap above doesn't apply. Each redirect is
checked again, and every download has a size cap and a time limit.
[Team settings from a URL](../product/code.md#team-settings-from-a-url) go through it too, `https://` only
but without the private-address check, because only the admin's file names that address.
[References](../product/code.md#references) are cloned by `git` itself, not through the guard: `https://` only
(`protocol.allow=never`), no hooks, submodules or credential prompts, with the command environment (no app secrets).
A project's `references.json` needs the user's approval of its exact text first, and folder references can't be a
home, system or private folder.

### Provider endpoints (bring your own model)

Requests to a user's AI provider go through `guardedFetch` (`web/src/lib/server/providers/endpoint.ts`):
the same address checks as the page fetcher, and redirects are refused instead of followed, so a
provider address can't bounce the server into its own network. `NEURALGTR_LOCAL_PROVIDERS=1` turns
the private-address check off for self-hosted and desktop installs only; never set it on a shared
server. The DNS-rebinding gap above applies here too. A user's own SearXNG address
([search.md](../product/search.md#your-own-searxng)) goes through the same check (`checkEndpoint(url, "search")`) and
its redirects are refused the same way.

API keys and extra header values saved to an account are encrypted with AES-256-GCM under the
user's own key, with the row's identity as associated data; they are never logged or sent back to
the browser (listings show the last four characters and the header names). Keys kept on the device
arrive in a request header, are used for that request only and are never stored on the server (in the desktop app,
the device keeps them encrypted with the system keychain). Header names that
would change the request itself (`Host`, `Cookie`, `Content-Length`, ...) are refused. Details:
[providers.md](../product/providers.md).

## Checks done (2026-11-24)

- **Account and session review against big-app practice (2026-11-25)**
  ([accounts.md](../product/accounts.md#security-design)):
  - **Fixed:** product sessions slid forever with use; now they also end 90 days after sign-in.
    The cookie lived 30 days from sign-in while the server slid the session, so an active session
    still ended at 30 days; the cookie now lasts the full 90 and the server decides earlier ends.
  - **Fixed:** signing in again in a browser left its previous session alive; it is now ended
    (no session fixation), and security changes rotate this device's token.
  - **Fixed:** turning two-step on or off, changing the email and removing a passkey left other
    devices signed in; they are now signed out, as after a password change.
  - **Added:** `__Host-` cookies on HTTPS; `Sec-Fetch-Site: cross-site` writes refused; a
    per-account pause after 20 wrong passwords (across IPs and restarts); breached-password check
    (k-anonymity); "Sign out everywhere"; Recent activity with new-device sign-ins for the user;
    passkey autofill on the sign-in form.
  - Still missing: email (verification, self-service reset, email alerts). See [Known gaps](#known-gaps).

- **Account review (2026-11-25):** added passkeys ([accounts.md](../product/accounts.md#passkeys)) and fixed
  three gaps:
  - **Fixed:** someone who knew a password could restart sign-in again and again to keep guessing
    the 6-digit code (5 tries per attempt, limited only per IP and email). Now 10 wrong codes per
    account in 15 minutes pause the code step, whatever the IP.
  - **Fixed:** starting two-step setup needed no password, so a borrowed session could turn it on
    with its own authenticator and lock the owner out. Setup, and adding or removing a passkey,
    now ask for the password.
  - **Fixed:** admin calls checked that the *account* had two-step on, not how the *session*
    signed in. Sessions now record their method, and the console takes only passkey or two-step
    sessions.
  - `npm audit`: 0 vulnerabilities after adding `@simplewebauthn/server` and `/browser`.

- **Google sign-in review (2026-12-01)** ([accounts.md](../product/accounts.md#google-sign-in)): the flow was reviewed as
  sign-in code, not a feature.
  - **Takeover by email:** the link is keyed on Google's `sub`, and an unknown Google account whose verified email
    matches an existing account is refused, never linked. Linking needs the password (or a fresh sign-in) and is
    refused when the Google account is on another account.
  - **CSRF and replay:** a random `state` lives in an httpOnly `SameSite=Lax` cookie and, as its hash, in
    `oauth_states`; it works once (`DELETE ... RETURNING`), only with its cookie, and lasts 10 minutes. A `nonce` and
    PKCE bind the code and the token to this round trip. The callback is a top-level GET from Google, so the session
    cookie stays `SameSite=Lax` and the state/cookie pair is the check (GETs skip the origin check by design).
  - **Token and claims:** the code is traded on our own HTTPS call to Google's fixed token host (10 s timeout, no SSRF
    surface); `iss`, `aud`, `exp` and `nonce` are checked and `email_verified` must be true; no Google tokens are kept.
  - **Privilege:** Google doesn't join `STRONG_METHODS`, so the admin console still needs a passkey or the two-step
    code, and the Google routes 404 on the admin host. A Google sign-in still asks for the two-step code when it is on.
  - **A borrowed session:** connecting Google needs the password; disconnecting needs the password too, so an account
    made with Google sets one first (a fresh Google sign-in confirms its owner, marked on the session for 5 minutes).
    Both sign out other devices and rotate this one.
  - **Limits:** 30 starts and 30 callbacks per IP every 15 minutes; 20 re-auths per account every 15 minutes. Tests
    (`google.test.ts`, real PGlite, stubbed token endpoint) cover the state once and bound to its cookie, wrong
    `iss`/`aud`/`nonce`/expired tokens, an unverified email, no auto-linking, sign-up closed/invite/Terms, suspension,
    two-step, the admin host, link/unlink rules and rotation.

- **Dependency audit (2026-12-29, weekly update check):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app, the desktop
  app, both extensions and the SDK. The `plist` advisory of 2026-12-23 is gone. The Rust crates weren't part of this audit.
- **Dependency audit (2026-12-23, weekly update check):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app,
  both extensions and the SDK. The desktop app has one high advisory (`plist` below 5.0.1, unbounded recursion on a crafted binary
  property list), only in the tools that package the app: they read our own and Electron's files, and none of it ships in the app.
- **Dependency audit (2026-12-22, before 0.6.1):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app,
  both extensions and the SDK, and in the desktop app only a `plist` advisory in Electron Forge's packaging tools, which
  never ship in the app (`npm audit --omit=dev`: 0).
- **Dependency audit (2026-12-21, before 0.5.0):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app
  and both extensions, and in the desktop app only a `glob` advisory in Electron Forge's packaging tools, which never
  ship in the app (`npm audit --omit=dev`: 0).
- **Dependency audit (2026-12-10, before 0.2.0):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app
  and both extensions, and in the desktop app only the same `glob` 7 advisories in Electron Forge's packaging tools,
  which never ship in the app (`npm audit --omit=dev`: 0).
- **Dependency audit (2026-12-07, update check):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web app
  and both extensions. The desktop app's `tar` advisories are fixed (tar 8 forced); the `glob` 7 ones in Electron
  Forge's packaging tools remain, which never ship in the app (docs/project/decisions.md, "2026-12-07: Update check").
- **Dependency audit (2026-12-06, weekly update check):** `pip-audit` no known vulnerabilities; `npm audit` 0 in the web
  app and both extensions. The desktop app has 12 advisories (`tar`, `glob` 7) in Electron Forge's packaging tools only,
  which never ship in the app (docs/project/decisions.md, "2026-12-06: Update check").
- **Dependency audit (2026-11-25, weekly update check):** `npm audit` 0 vulnerabilities; `pip-audit` no
  known vulnerabilities.
- **Dependency audit:** `npm audit` 0 vulnerabilities (KaTeX forced to the app's version with an
  npm `overrides` entry, since the math plugins pinned an older one); `pip-audit` on the Python
  lockfile: none known. Re-run both before releases.
- **Fixed:** the two-step sign-in's last step never set the session cookie (the JSON helper
  dropped `Headers` objects), so accounts with two-step on could not finish signing in.
- **Fixed:** the SSRF guard took `::ffff:7f00:1` (127.0.0.1 written in IPv6 hex) for a public
  address; a DNS name answering with it would have passed.
- **Verified by hand:** product and console hosts serve only their routes; a product session is
  refused by the console and the other way round; the console refuses admins without two-step
  sign-in and non-admins; cross-site writes get 403; the console page runs under its strict policy
  without errors.

### Admin console (2026-11-25)

- **Staff roles** are checked on the server for every admin route, by permission
  (`adminHandler`); the console hiding a button is only convenience. Tests call the real routes as
  each role (`web/src/lib/server/accounts/staff.test.ts`), including the takeover path: Support
  can't change an admin's email or make a set-password link for an admin.
- **CSV exports** defuse spreadsheet formulas (a leading apostrophe for cells starting with
  `= + - @`) and are themselves audited.
- **System health** keeps only counts, timings, the HTTP status or error code and our server's
  host; never the error's own message (it can hold a URL with a search query), never the user's
  own providers.

## Known gaps

- **Without email configured** ([mail.md](../product/mail.md)): no confirmation of addresses, no self-service password
  reset and no emailed security alerts; admins hand out reset links, and new-device sign-ins show only in the account's
  Recent activity.
- **Sign-up abuse:** with the [bot check](../product/accounts.md#bot-check) off, a script with many addresses can make
  5 accounts per address an hour. Turn it on for a server open to the public.
- **Outside call for new passwords:** the breached-password check sends the first 5 hex
  characters of a password's SHA-1 to the Pwned Passwords API (k-anonymity, padded). Set
  `NEURALGTR_BREACH_CHECK=off` for a server that must make no outside calls.
- **One web process per surface:** rate limits live in memory. Fine with one container
  (`max_containers=1`); replicas need Redis.
- **Guests in `optional` mode** have per-minute limits but no daily limit (hosting.md).
- **`neuralgtr serve`** (the Python API) has no key of its own; it listens on 127.0.0.1 by default.
  Put it behind a proxy with a key before exposing it.
- **Single host on Modal:** see [Modal-only hosting](#single-host).
- **Secrets** live in the Modal secrets `neuralgtr-web` and `neuralgtr-api-key`.

<a id="single-host"></a>
## Modal-only hosting: one host

On Modal ([hosting.md](hosting.md#modal-only)) the product and the admin console share one host
(`NEURALGTR_SURFACE=all`), because Modal's free plan has no custom domains and a function exposes
one port. What still holds there:

- the console needs a **strong sign-in**, a passkey or two-step (`NEURALGTR_ADMIN_MFA=required`
  is enforced on `all` too), and console sessions end after an hour idle;
- origin checks, rate limits, the security headers and the strict policy on `/admin` pages;
- SearXNG listens on 127.0.0.1 inside the container and the GPU only accepts the API key.

What is lost compared with running the console on its own host ([services.md](services.md)): a
separate origin (a script injected into the chat runs on the same origin as `/admin`) and a
separate process for the console. Before the site is shared widely, move to a host with its own
domains (Modal's Team plan, or any Docker host with `web/Dockerfile`) to get the split back.

## Desktop app and NeuralGTR Code

The desktop app's own rules are in [desktop.md](../product/desktop.md#security). The coding agent
adds a new risk: repo files, web pages and command output can carry instructions aimed at the
agent. The boundary is not the model but the sandbox and the bridge:

- the page reaches the main process only through allowlisted channels, each checking the sender;
  projects are named by id and every path is resolved inside the project;
- on macOS, Linux and Windows, a project can run commands and the app's git calls in a sandbox (Seatbelt on macOS,
  bubblewrap on Linux, a restricted low-integrity token on Windows, one policy for all three; on Windows, network off
  runs the command as a hidden sandbox account whose network a firewall rule blocks, set up once by an administrator; off by default,
  turned on per project; turning it off again is confirmed in a native dialog): writes only in the project
  and temp, no reads of key and credential folders, no network beyond loopback unless the user allows it for
  that project. Without it, commands run as the user and the permission mode decides what is asked;
  the agent in an automation never runs commands without it, which the main process checks by the project's setting as each
  command starts, not by what the automation remembers. Nor does it start the project's formatters, language servers or git
  hooks, or change git's own files, or use git while its settings could start a file of the project ([code.md](../product/code.md#what-a-run-starts-by-itself)). It asks no one: what comes with the project and isn't approved
  is left out and named in its result. An automation's own fixed command runs only while it is
  exactly what the user allowed in a native dialog ([code.md](../product/code.md#automations-that-run-a-command));
- a secret typed for a session's commands goes from the window to the main process, stays in memory and is replaced in
  what commands print; a command that has it can still send it ([code.md](../product/code.md#secrets));
- commands get an allowlisted environment, so provider keys and `NEURALGTR_*` values never reach
  them;
- the agent never commits; checkpoints live outside the user's repository. Their git goes by none of
  the project's git settings, nor those of a repository inside it (`Snapshots.add` in `desktop/src/code/snapshots.ts`);
- every program is started through one module, with its guards ([Starting programs](#starting-programs)).

Three ways open the agent to another client, each failing closed, with tests of its refusals:

| Way in | Who can use it | What stops others |
| --- | --- | --- |
| [`ngtr serve`](../product/remote.md#a-server-ngtr-serve) | A browser let in with a one-time code, or a program with the key | Loopback unless two flags say otherwise; `Host` and `Origin` checked first (another site's page, DNS rebinding); a code works once, for 5 minutes and 5 tries; tokens kept as hashes and removable |
| [SSH and WSL](../product/remote.md#projects-over-ssh-and-in-wsl) | The user, through their own `ssh` | Host key checks untouched, no passwords, nothing forwarded; installing and opening a folder asked natively; the far side listens on a private Unix socket; what it sends back is data and can't call into this computer |
| [`ngtr acp`](../product/code.md#in-your-editor-ngtr-acp) | The editor that started the process | Only stdin and stdout, no port; a question that is cancelled or fails is a no |

None of them can answer what the app keeps for its native dialogs.

Known gap: the sandbox denies reads of a list of private folders rather than allowing only
the project, because compilers and package managers read widely; a secret kept elsewhere in the home
folder is readable by commands (though not sendable while the network is off).

**What others write runs apart from the app.** An MCP server's page and a plugin's panel run in a sandboxed frame on an origin
of its own, under a content policy of ours, and every message from them is checked ([code.md](../product/code.md#mcp-apps)).
A plugin's hooks run in QuickJS with no files or network. Installing a plugin runs nothing from it: the version's
hash or the commit is checked in memory, and a native question shows what it adds before anything is written
([code.md](../product/code.md#installing-plugins)). What an MCP server sends with an event never reaches a command,
and a skill it offers makes every later command in that session ask ([code.md](../product/code.md#skills-from-mcp-servers)).

### Starting programs

The desktop app, the native app's host and `ngtr` start other programs through `desktop/src/start.ts` and nowhere else; the
linter refuses `node:child_process` in any other file. CI tries it on Windows too, with the
programs of an ordinary PATH. It guarantees:

- **On Windows a program started by its name comes from PATH.** It is started by its full path, and folders that PATH
  doesn't name in full are passed over. What goes through `cmd.exe` by name doesn't look in the current folder either. The
  commands you or the agent type are a shell's own, and keep the shell's rules.
- **On Windows a `.cmd` or `.bat` file gets its path and its arguments as they are,** also with a space, an `&` or a `%` in
  them. What npm installed is started as Node with the program's script, without `cmd.exe`; for any other file every special
  character is escaped. No caller puts a path into a shell's line for it.
- **On Windows, Windows PowerShell loads its own modules.** PowerShell 7 names its modules in `PSModulePath`, which what it
  starts inherits, and Windows PowerShell can't load them. It is started without that variable, so a picture is pasted and a
  graphics card found also when `ngtr` or the app was started from PowerShell 7. The native app does the same for its two calls
  (`files.rs` and `proxy.rs` in `ngtr-system`).
- **The app doesn't stand still for a program.** On Windows a start that waits (`spawnSync`, `execFileSync`) learns of the
  program's end from a thread of the system's. While a screen reader is on, that thread can itself be waiting for the app's
  main thread, and then the app hangs until it is ended, whatever limit the start has. The linter refuses these two,
  except where there is no window or no Windows. Whether there is a command sandbox is found out before anything of Code asks
  (`sandboxKnown` in `code/tools.ts`).
- **git has its guards** (`gitArgs`): it starts no monitor that a repository's settings name, and only the project's own git
  runs a project's hooks. A start of git that lacks them is refused, so that none is forgotten.

| Where | What it starts | How |
| --- | --- | --- |
| `code/tools.ts` `git` | the project's git, for status, diff, commits, branches, worktrees, the list of files, the project map, `/diff` and the branch in `ngtr`, cloud checkouts | `gitArgs`, in the project's sandbox when it is on; in an automation, [these rules too](../product/code.md#git-in-an-automation) |
| `code/snapshots.ts` | git, for checkpoints | `gitArgs` without hooks, on the app's own repository |
| `code/references.ts`, `code/plugin-install.ts` | git, for clones of references and plugins | `gitArgs` without hooks, https only |
| `scoreboard/run.ts` | git and `ngtr`, for the scoreboard | `gitArgs` without hooks; by path |
| `code/tools.ts` `run`, `spawnCommand` | the agent's commands, hooks, formatters, ripgrep | by the shell's full path, or by name; in the sandbox when it is on |
| `code/tools.ts` | bubblewrap, the Windows sandbox and its setup | by path |
| `code/mcp.ts`, `code/lsp.ts` | MCP servers and language servers | by name or path, as their settings say |
| `code/terminal.ts`, `code/terminal-service.ts` | the project's terminal, `mkfifo`, `ps` | by name or path |
| `code/screen.ts`, `app-host/screen-system.ts` | the input helper, `open`, `gio`, `tccutil` | by path; `gio` by name |
| `code/editors.ts`, `code/elsewhere.ts`, `code/elsewhere-hosts.ts` | editors, `ssh`, `docker`, `wsl.exe` | the full path from PATH, or by name |
| `code/browser-import.ts`, `code/browser-profile.ts`, `handover/access.ts`, `app-host/electron.ts` | the keychain's tool, `xattr`, `whoami`, `icacls`, `codesign`, the host's own processes | by path; Linux's `secret-tool` by name |
| `app-host/system-voice.ts` | the system's voice | by name or path |
| `local-*.ts` | llama-server, MLX, converters, `tar`, the graphics card's tools | by path, or by name |
| `main.ts` | the Windows installer's updater | by path |
| `cli/` | npm for `ngtr upgrade`, the tools of `ngtr launch`, your editor, the browser, the clipboard, `ssh` | by name, or the full path from PATH |

Outside it are the web app's test provider for cloud sessions (`web/src/lib/server/cloud/local-provider.ts`), which
works in the server's own folder, and three parts of Electron: `utilityProcess`, which starts only the app's own scripts,
`app.relaunch`, which starts the app again, and `shell.openPath`, which opens a file, a folder or an app by its full path the way the
system does. The linter refuses `node:child_process` in the rest of the web app's code too, which the app and `ngtr` share. The native app's
Rust code starts system tools by full path or through Rust's standard library, which doesn't look in the current folder.

### Handing data to the native app

The Electron app can give its data to the native app on the same computer, only after a press in its own window and a yes in the main process's
dialog, which names what is copied. Another program of the same user can't be kept out of that channel, so nothing secret goes through it, and
what arrives is treated as untrusted. On macOS there is no channel but a file in the Electron app's data folder, for the user alone, out of the
backup and deleted within a week when either app is opened ([The copy on a Mac](../product/desktop-core.md#the-copy-on-a-mac)). The threat model is in [desktop-core.md](../product/desktop-core.md#who-can-take-part); the refusals are tested in
`desktop/src/handover/` and `desktop/src/app-host/handover.test.ts`.

## The built-in browser

The desktop app's browser ([code.md](../product/code.md#the-agent-browser)) opens websites the user is signed in to, and an agent
can use them. Each page is a sandboxed native view with context isolation, no preload script and no Node, in a session
of its own.

| Threat | What stops it |
| --- | --- |
| A hostile page tries to reach the app | No bridge exists in the page. Requests to the app's own `neuralgtr:` and other schemes are refused, and the bundled server also needs its per-launch secret header |
| A website reaches this computer or the local network | Requests to this computer are refused: loopback addresses, its own name, and its own addresses on every network it is on. Other private addresses, and any on a network this computer is on (with IPv6 those are public), are allowed only from pages that are themselves on the local network. Names are resolved first and judged by their nearest address (`requestAllowed`); a name of one word, or with an ending that only local networks use (`.local`, `.lan`, `.corp` and others, `reachOfHost`), is on the local network whatever its address; a failed check blocks the request |
| Prompt injection: a page's text tells the agent what to do | The text is marked as untrusted. That can fail, so the real limits don't depend on the model: each site is asked about natively, and steps that may buy, send, delete or agree are asked every time |
| A page swaps the button while the question is open | The element is found and compared again after the answer; a change means nothing is pressed |
| A page fakes or rewrites a question | Questions are native dialogs, one at a time, and a site's words are stripped of control and direction characters and cut |
| The agent wears the user down | A refused site isn't asked about again for a minute; **Stop** refuses every browser tool until the user resumes |
| Secrets reach the model | Password, code and card fields are never read or typed into and are blank in screenshots; token-like parameters are hidden; there is no cookie, header, console or script tool for websites |
| The page's own scripts fool the reader | Reading scripts run in an isolated world with their own built-ins |
| A bad certificate | The page isn't opened and there is no way past it. Client certificates are never offered |
| A website asks for the account of the user's computer | None gets it by itself, also not one that Windows counts as the user's own network. In the Electron app that holds for the whole app (`auth-server-whitelist` in `main.ts`; `computer-account.test.ts` tries it on Windows). A proxy that asks for the account still gets it |
| A harmful download | Held in the app's folder until the user picks a place in the system's dialog; never opened; marked as from the internet before it has its name there. The name offered has no folder, nothing invisible, and its ending in sight |
| Theft of the profile | Cookies are encrypted with a key in the system's keychain. The agent's file tools and sandbox don't reach the app's data folder. It is never synced and paired devices can't reach it |
| Import reads more than the user meant | Two native questions, a list of sites from the browser itself, values only in the main process, and a private copy that is deleted. App-bound encryption and Safari's protection are reported, not worked around |
| An extension changes after it was approved | The app runs its own copy, made before the question, and only while its files have the SHA-256 they had then, sealed with the keychain. In the Electron app that is looked at when it is loaded, one from before 2026-12-28 is taken as it is once, and without a keychain changes are noticed only until the app ends. No file access and no local pages |

Known gaps:

- A program that already runs as the user can read the profile's files and ask the keychain, as with any browser.
- Names are resolved before the request, so a server that changes its answer in between (DNS rebinding) could still point a
  website at the local network. Local servers should check the `Host` header. A company proxy resolves names itself.
- A name that this computer can't look up is passed on to the company's proxy where there is one, so a website can ask that proxy for an
  internal name that looks like a public one (`jira.company.example`), and gets an answer if the proxy allows it. In many companies only the
  proxy can look up public names, so refusing every unknown one would leave no website there. Names that only a local network has are refused.
- Whether a step is risky is judged by its words, role and address. A page can label a button to look harmless; the site
  still had to be allowed first.
- Secrets a page shows as ordinary text can be read by the agent and appear in screenshots.
- An extension the user allows on every site can read those pages.
- Commands an agent runs without the sandbox run as the user, and could read the profile's files like any program.

### Websites in the native app

The [native app](../product/desktop-core.md#the-built-in-browser) opens websites on macOS, Windows and Linux (in the code since 2026-12-29; no release has it yet), in
[the browser engine](../product/desktop-core.md#the-browser-engine) only ([Switching websites on](#switching-websites-on)). The system's web view opens them only in an app from source with
`NEURALGTR_NATIVE_WEBSITES=on`, for trying. Neither asks the app about each request, so websites have one way out: a proxy
in the app's host (`desktop/src/app-host/web-proxy.ts`). Without it, or where the web view can't take one, no website loads.

- It refuses this computer, also by its own name, and every private address, also for a page the user opens: a proxy can't tell which page asks.
- It refuses names that only a local network has, by the name alone and before any lookup: those of one word (`intranet`), and those with an ending
  nobody on the internet has (`.local`, `.internal`, `.home.arpa`, `.lan`, `.home`, `.corp`, `.intranet`, `.private`, `.localdomain`).
- It refuses the networks this computer is on, whatever their addresses. With IPv6 the computer and its neighbours have public ones, which a
  site learns from the visit, and the router's firewall doesn't stop a request from inside.
- Known gap: another subnet of the same home, and the router's page at its own public address, look like the internet. Nothing on the computer
  says that they are near.
- It looks a name up once and connects only to the addresses it judged, so a server that changes its answer in between gains nothing. Few names are
  looked up at once and none for long, so a page can't hold up the app's own requests.
- Known gap: where the system or the user has set a proxy, that one looks the name up again, as in the Electron app. If it runs on this computer, a name
  that changes its answer could lead back to this computer. Other names that this computer can't look up are passed on to it too, for the same
  reason as in the Electron app (above).
- It listens on this computer only and asks for a password made at each start. Sandboxed commands may reach this computer's ports with
  their network off, and this must not be their way to the internet.
- When the host starts again the proxy has a new port and password. The pages of the old one are closed first, and those opened after that go through the new
  one, on every system.
- The address shown is that of the page that is seen, from the moment its first words may show. A page that never ends loading can't stay under the
  name of the one before it, and a window that a page opened has no name until a page of its own is there.
- The app judges by itself where a page, a frame or a window goes (`websites.rs`). It refuses every permission and download, at once
  and without a question.
- A window opens only after a press in the page. It becomes a tab with its opener's way out, its rules and its storage, and only the host decides that.
- Cookies brought over from another browser go from the host to the web view and are never shown, logged or read back. The window hears the names of
  sites and how many cookies each has, and the host's own two questions stand before every import
  ([Importing sign-ins](../product/code.md#importing-sign-ins)).
- Extensions are off, also where websites are on. On macOS the system sends nothing that is for this computer or for a number through a proxy, so the
  web view blocks those addresses in every page and its workers, but not in the background of an extension: that one reaches this computer and its
  network. So Everglass loads none with a background behind a proxy, and the host loads none at all without `NEURALGTR_NATIVE_EXTENSIONS=on` until the proof passes with one
  (`websites.mjs <program> trial extension`). Then they come only from a folder the user picks in the system's dialog.
- The agent's scripts run in a world apart from the page's and give nothing once the page is on another site, which also gets no press and no words
  that were meant for the one before. A picture is refused when what is secret on
  the page can't be covered.

- In the system's web view, what websites keep is outside the app's data folder: `~/Library/WebKit/com.neuralgtr.native` on macOS,
  `~/.local/share/neuralgtr-native` on Linux, `%LOCALAPPDATA%\neuralgtr-native` on Windows. The agent's file tools and sandbox reach none of them
  (`PRIVATE_HOME_PATHS`).
- Known gap of the system's web view, and one reason why websites open in the engine instead: **it doesn't encrypt cookies on macOS and Linux.** It writes them as plain text, as Safari's does, and offers no
  key. The Electron app encrypts its own with a key from the keychain. A program or a command without the sandbox that runs as the user can read
  sign-ins there without asking the keychain, and so can whoever gets a copy of the disk or a backup that isn't encrypted. On Windows WebView2 encrypts them for the
  user's Windows account.

**The proof** (`app/crates/ngtr-app/examples/websites.mjs`, run by CI on macOS, Windows and Linux): a hostile page in a real window, with the app's
rules and the real proxy, tries every way it has to ask for something (frames, redirects, pictures, films, forms, scripts, workers, WebSockets, beacons, calls,
prefetching, downloads and whole pages, and again from a window it opened) at every name and number of the computer, names that lead there and one that changes its answer. Servers
there wait for it: one arrival is a failure. The same ways must work for a website, so a page that tried nothing fails too; those a system
doesn't have, or didn't try, are named at the end, as nothing is shown of them. Now and then a request is lost on the way, probably by the system's web view, so the website is asked for everything
twice, and one of the two has to come. At the places here only forms are sent twice by each page. A lost try there isn't noticed; that the page and the window it opened both try each place makes it less likely that one was never tried. A computer without a public IPv6 address is given one for the trial.
Service workers need `https`, which the trial's website doesn't have. On macOS, where the web view's rules and not the proxy keep this computer out, they
were tried apart (2026-12-25): a worker was stopped as its page was, and reached this computer only without the rules.

With `clicks` as its last word each place is a link that is pressed instead. On macOS WebKit connected to a pressed link's address before it asked the app where
the page may go, past the proxy. Everglass switches that off and opens no website where it can't. This one is run by hand so far, on macOS.

Two more trials, also in CI, are about what must work. `app/crates/ngtr-native/examples/websites_host.mjs` runs the window's code with the real host: a name of the
local network gets nothing, a window knows the page that opened it, the host is killed and started again and the website still has its cookie, and
clearing leaves none. `app/crates/ngtr-app/examples/websites_again.mjs` opens the same profile through one new proxy after the other.
On Windows the profile's browser keeps its proxy until it has ended, so a page with another one waits for that, ten seconds at most, and fails then. It is never loaded through the old proxy or without one.

**A project's own page** can come from a stranger's repository and has no proxy, and the system's web view takes the whole project as one site. So it gets
only what pages are made of (HTML, CSS, scripts, pictures, fonts, sound, films, WebAssembly, PDF) and nothing hidden, such as `.env` or `.git`, but beside
the file the user opened. Data such as JSON opens only when the user opens it. What remains: such a page can read the project's other pages and scripts
and send them away.

**In the browser engine** ([desktop-core.md](../product/desktop-core.md#the-browser-engine); built, and started only by an app from source with `--engine`):

- Every page has a proxy, the user's own pages too. Chromium's own check of requests to a local network is off, because it would ask in a dialog that
  nobody sees. So the proxy alone decides, and websites and the user's own pages never share an engine or a proxy.
- The proxy for the user's own pages reaches this computer and its network, as such pages do in the Electron app, but asks for its password too. A project's files are
  given out under a random site for each page, so another page can't ask for them by a name it knows. That site isn't under `localhost`: many dev
  servers let every page there read their answers, and one from a stranger's repository could then have sent them away.
- Known gap, on Windows: a program that swaps a folder of the project for a link while a page asks for a file in it could get a file from outside given out.
- Such a page can still read the project's pages and scripts, as above, and send them away.
- The app takes the engine for a stranger: it checks the size of each message and picture before it makes room for it, and ends an engine that sends what can't be or
  doesn't read. The engine gets nothing of the user's environment, and its folder is the user's alone. The proxy's password goes to it through its own pipe and is written nowhere.
- The engine doesn't start without Chromium's sandbox, on Linux and Windows too (made, not tried there yet), and on Linux it has no connection to the screen.
- The engine does only the developer tools on its list, so neither a page nor an agent can get at files, downloads or the browser as a whole through them.
- The agent may run a script in the user's own pages (`browser_eval`, also in the Electron app; asked like a click, for the page the question
  names, and never in an automation). It can do there what the page can and no
  more: its requests go out as the page's do. It runs apart from the app's own scripts, whose answers and covered secrets it can't
  change. The engine refuses the world for it, the accessibility tree and the page's nodes on a website, whatever the host asks, and runs
  scripts only in worlds that were made for the page that is there, never in the page's own.
- A review of that (2026-12-26) found that a rule against clicking didn't stop scripts, that automations could run them, that the question didn't
  name the page, that the native app's card cut a long script, and that the engine took the number of the page's own world. All are closed, with tests.
- A first review of the engine (2026-12-25) found that a passkey request opened Chromium's own window and that `confirm()` answered yes. Both are closed, and
  a test looks for any window that belongs to the engine. A second one found that a window kept its site's address after the page that opened it had sent it
  to a blank page and written in it, and that a project's page could read dev servers. Both are closed too, with tests. Another review is due before websites may use it.
- A review of its pages in the app's window (2026-12-26) found that a page that set its title without end made the user's own commands wait for seconds and
  filled the engine's memory. Closed, with tests: a page is said in short, the app reads an engine only as fast as the host answers, and a page that says more
  than Chromium can take, in titles, icons, console lines, frames or refused addresses, is stopped, also when it takes several pages together. A release build keeps up with one page that sets its title without end, so that one goes on,
  with the memory and the other pages as before. Left as it is:
  a page that makes requests without end takes the engine to about 1.1 GB, while the others go on, and several pages that say too much hold up the others
  until they are stopped: 3 to 11 seconds for two to four. Eight that set their titles without end are all stopped too, but the
  others wait for 10 to 20 seconds, with up to 2.4 GB in use: Chromium goes through what one page said before it comes to the next. It also found that a
  package let `NEURALGTR_NATIVE_WEBSITES` through from the user's environment, which it now drops; that a taken-over engine could make the app keep much
  memory with large pictures, which now share one buffer; and that the engine's folder stayed when the app was killed, which the engine now removes. When both
  are killed it stays until the app starts the next time, which clears it (`app/crates/ngtr-engine/src/folder.rs`): the app keeps a file beside each folder locked, so none that is in use is cleared. The same goes for Windows when only the app is killed, as Chromium still has
  files open there. Nothing that a website stores is ever in the folder: that is in memory only and gone with the engine, which a test checks for cookies and five other ways to store.
- **Pages that say more than the engine takes** (`crowd.rs`; one rule since 2026-12-29). What a page says, such as titles, lines and frames, waits for Chromium's main thread, which does what all pages need. The engine asks that thread again and again whether it is there. A page that never stops has to be stopped, the
  app and the other pages have to stay usable, and whoever was stopped has to come back when it is loaded again. So:
  - **Once the others have lost about two seconds to it, the loudest page is stopped,** however little is heard of it at a time. An answer may take 75 ms. What each takes longer is added up, a quarter of a second at most for one, and what one takes less is taken off again. Two things have to be so as well: all pages
    together have said 400,000 letters since the engine is behind, where each thing said counts as 100 more, and the engine isn't answering at that moment. When what waits takes too much memory, it doesn't wait those two seconds.
  - **With it, and until the engine answers in time again,** goes every page that has said more than a quarter of what the loudest had, and 50,000 letters at least, as soon as that was heard.
  - **A page that opens with hundreds of frames is spared as long as no other is loud.** Each frame counts as 2,500 letters, as it is far more work than its address. For one page alone, with the windows it opened, up to 300 frames each that are still there don't count,
    once until the user goes elsewhere with it. One that keeps putting new frames in their place gets no more than that. Without this the page of the proof below was stopped on CI's Macs with Intel, in 14 of 18 tries on 2026-12-29: it opens with about 170 frames, and so does its window. Beside another
    loud page nobody can tell in time which of them only opens, so there all of them count.
    **300 is a limit that was set, not a safe value that was measured:** a page with more frames has no such promise, and can be stopped while it opens although nothing else is loud.
  - **Why nothing finer:** the engine hears one page after the other. Of eight equally loud pages it had heard 86,000 and 351,000 letters of two and nothing of five when it had to decide. Until 2026-12-29 there were rules for how fast a page speaks and how long an answer takes. On slow computers they stopped such pages in
    waves of about 20 seconds, and never stopped one that wrote lines and made each answer take half a second. Each repair moved the fault elsewhere.
  - **What stays:** an honest page that says much, beside a flood or on a slow computer, can be stopped with it. It says why, and one press loads it again. Measured on 2026-12-29 with a page that replaces 40 frames every two seconds, beside eight that make frames
    without end. The flood was stopped in every one of these rounds, and the page came back in every one when it was loaded again. A page that says little was never stopped.

    | | The honest page was stopped with the flood |
    | --- | --- |
    | A Mac with Apple silicon, at full speed | in 0 of 6 rounds |
    | The same, on its slow cores only | in 2 of 8 |
    | CI's Macs with Intel, three machines | in 14, 10 and 7 of 14 |
    | CI's Linux, x64 and ARM (when 1.5 seconds were enough) | in 3 of 14 and 1 of 14 |
    | CI's Windows, x64 and ARM (the same) | in 2 of 14 and 12 of 14 |

    So on a slow computer it is the rule, not the exception, that such a page goes too while others flood.
    A very loud page goes after about two seconds, where it was one before.
  - **A known limit:** a page that goes on replacing 40 frames every second can be stopped on a slow computer although nothing else is loud. On CI's Macs with Intel it was in 6 of 11 rounds of half a minute (2026-12-29), and in another one it took over ten seconds to answer; on Linux, Windows and a Mac with Apple silicon,
    also on its slow cores, it never was. It wasn't stopped while it opened, and one press loads it again. On 2026-12-30 such a page was opened four times in a row on a Mac with Intel, in 40 rounds, and left alone for a few seconds each time. In 3 rounds one was stopped, between five and
    seven seconds after it had arrived, when it had long had all its frames. The test of it lets that pass only on those Macs, and only when one load brings the page back. Pages that people use lost nothing beside floods in 16 of 16 rounds on Linux and Windows and in 11 of 11 on those Macs: one that stands still, one with a film, one that goes on loading and one with a half-written form.
  - **Since frames that stay are spared** (2026-12-29) every flood was still stopped, in 36 of 36 rounds in CI. The honest page went with it in 8 of 12 on Macs with Intel, in 3 of 12 on Linux and in 1 of 12 on Windows. A page with 300 frames was never stopped: once on a Mac with Intel, once on Windows on x64, seven times on Windows on ARM.
    **It is slow there, though.** When its window opens with as many while the page itself is loaded again, the window has all of them after 79 seconds on the Mac with Intel, 41 at most on Windows on ARM and 15 on x64; the page alone took 10, 8 and 4. The test then gave the Mac 102 seconds, 22 more than it needed, and gives a minute
    more since. It fails at once when a page was stopped, so more time hides nothing.
- **Other pages hung meanwhile** (closed on macOS as far as measured, 2026-12-27): Chromium goes through all it has taken in, also from pages that were told to stop, and nothing else is answered until then. Now, whenever its main thread hasn't answered
  for a quarter of a second, the engine holds the processes of all pages until it does (`app/browser/src/hold.rs`), for two seconds at most at a time. What waits stays shorter so. How long another page gave no answer with eight pages flooding, on one Mac with Apple silicon, three or four runs each:

  | | Before | Now |
  | --- | --- | --- |
  | At full speed | 1.3 to 1.4 s | 1.3 to 1.6 s |
  | On its slow cores only | 4.5 to 6.9 s | 2.7 to 3.9 s |

  **What stays:** those seconds, in which all websites' pages stand still and the app itself doesn't. When only the engine was slowed, to a fifth of its time, and not its pages, another page waited over 90 s before and up to 34 s now. Honest pages are held with the loud ones. An honest page that
  makes many frames can still be stopped when the engine has been held up for over a minute. **On Linux** it holds them too.
  **Short titles on Windows on x64** (closed as far as measured, 2026-12-28): another page waited 6.6 to 14.8 seconds for an answer there while one set short titles without end, and once none came within ten. A title costs no more there than elsewhere: 1500 take 95 ms, on Linux on ARM 99.
  The thread that holds the pages got no time of the processors beside them. Its first hold took 300 to 1,170 ms, a later one, when they stood still, 12, and up to 80,000 titles came meanwhile. On CI's Mac with Intel a first one took up to 2 seconds. Chromium now makes that thread with a priority above
  the pages' (`engine::watch`). In a trial after that no hold took over 116 ms on Windows on x64 while pages flooded, and another page waited 1.4 to 2.5 seconds with one page of short titles, 5.3 with eight that make frames. On the Mac with Intel it waited 0.1 to 3.3 and 8.1 seconds. Linux gives a program no such priority, so it stays there as it was. What a page had
  said before it was told to stop is no longer written out for the app either, which was about a third of the main thread's work on a Mac.
  **On Windows** it does so since 2026-12-27: only children of the engine that say they have pages, looked at again once their handle is open, so that none of them can be another program by then. Each is held once and gets one word to go on, by the same handle.
  A held process can't see that the engine is gone. So the app gives the engine a group of processes of its own, and ends what is left of it as soon as the engine is gone (2026-12-27). Before, it left that to the system, and on CI's Linux the test's held process stayed. It kept the pipe open,
  so the app didn't hear of the crash either; the real engine's pages don't have that pipe, but could have stayed held for good. When the app crashes as well, only the system ends them. On Windows Chromium's job for each page's process should end it with the engine, and a test asks for that.
- **Pages that were told to stop didn't end** (found on CI's Linux, 2026-12-27): all of eight were told within a minute, and most of their processes were still there a minute later. The engine asked for the end as developer tools do, which takes the page's own process to
  do it, and Chromium refuses it while the page is on its way to another address. So a page that keeps going to one that never answers couldn't be stopped at all: on a Mac none of eight had ended after 45 seconds. Now the engine ends the process from outside, through
  Chromium's own task manager, and one that is held ends once it is let go. All eight end within seconds, and a test asks for that. **Not known:** why Linux's pages didn't end, as those were on their way nowhere, and holding them alone doesn't do it on a Mac. The new way passed in CI on Linux and
  Windows, on x64 and ARM (`27a2754f`, 2026-12-27). When it fails, the test says when each page was told, held and ended, and what its process was doing.
- **The system's lock on Linux** (`app/browser/src/apart.rs`; for every engine since 2026-12-29, before that only for one with extensions). The engine takes a network of its own from the system before Chromium is loaded, with nobody in it but the way to the app's proxy, and covers the folders in which other programs listen.
  So a page's process or an engine that was taken over reaches no port of this computer, no local network and no name lookup, and learns no address of the user's. If a step fails the engine doesn't start. It ends with the part of it that stays outside, however that one ends
  ([how it works, and what it leaves](../product/engine-extensions.md#the-lock-on-linux)).
- **Nothing of a crash is kept** on macOS and Linux (2026-12-29): the engine sets the system's limit for such files before it hears a cookie, for all that it starts too. It is 0 on macOS and 1 on Linux, which hands the memory to a program that collects crashes (systemd's, Ubuntu's) at every limit but 1. Where the system allows a program no such files at all, it stays at 0, as nobody may raise it: a collector may get the memory there. Windows has no such limit for a program. It keeps the whole memory of one that crashed only when somebody has set it to.
- **Cookies** (2026-12-26) and what websites store (below) are the only things that outlive the engine, and only sealed: cookies with a key from the system's keychain, in `browser-cookies` in the app's data folder, for the user alone, where the
  agent's file tools and sandbox don't reach ([What websites keep](../product/desktop-core.md#what-websites-keep)). The engine itself has them in memory and writes none; a test looks for them in everything it left on the disk. It can't
  reach the keychain, so the app seals them, outside the window and the host, and no log or message of the app's says one (read in the code, not tested). Only an import goes through the host, which reads those cookies from the other browser. Without a keychain, or with a locked one, none is kept and the user is told. What stays: a program that runs as the
  user can ask the keychain, as with any browser, and somebody who has taken over the engine has the cookies in its memory. The key was tried with a stand-in, and in CI with the system's own keychain on macOS (2026-12-26).
- **A review of the cookies** (2026-12-26) found three things, all closed with tests: the engine of the user's own pages could have replaced websites' cookies, had it been taken over; one that started right after the user cleared them could still
  get the old ones; and one bad entry would have kept every later engine from starting. What can't be a cookie is now left out, at most 10,000 are kept, and a clear waits for nobody. An engine that takes another's place waits for
  that one's last cookies, and what the disk had no room for is written later. What stays: a crash loses the last 10 seconds, and without the keychain's key all of them are lost, and new ones take their place.
- **What websites store** (2026-12-28; `localStorage` and IndexedDB) is kept as the cookies are, sealed by the app and never written by the engine ([how](../product/desktop-core.md#what-websites-store)). It is read in a world apart in the
  site's own page. Tests on macOS look for traces: a site with a service worker counts one page, and functions that it replaced aren't called. Others check that another port, a subdomain and another site's frame get nothing, that what was deleted
  or cleared doesn't come back, that a page without storage or one that hangs takes nothing away, and that one file put in another's place gives nobody anybody else's data. What stays: somebody who has taken over the engine can plant data for a site
  that was opened, and can ask the app for the data of any site whose address they name, as the engine asks before a page is there. They have all cookies already.
  Since 2026-12-30 a change that couldn't be read takes nothing from what is kept, as that may be the user's work. So a site that signs somebody out by a change in a database, right before the engine crashes, or in a page that hangs when the app is quit,
  may have them signed in again after the next start. What it takes out of `localStorage`, and what its server clears, is still forgotten at once.
  A site that was left is read by an empty page of ours at its address. That page's address is answered by the engine, it may go nowhere else, and the site's service worker isn't asked for it, which a test checks. A worker that still runs can count it for a moment, so a site that looks
  for that could tell that something reads it; there is no way around that but to stop the site's worker, which may be saving something.
- **Downloads** (2026-12-26). Chromium takes no pause before it knows where a file goes, and one that nobody had answered for filled the disk at the
  server's speed. So the engine writes it into the app's folder for held downloads and stops it there: about 1 MB of it comes before a yes, and what one second brings at most. The
  engine takes no other folder, no name that is taken, and no download from the user's own pages, whatever the app says. Chromium's Safe Browsing is off, as it sends Google the
  address of each download; what stands in its place is the user's yes, the system's mark on the file, and that nothing is opened.
- While that was tested, the engine turned out to ask Google what the fields of each form are for (`content-autofill.googleapis.com`, through the proxy). It has no setting that
  stops it, so the address it asks is one that leads nowhere. A test looks at everything the engine asked for.
- **Permissions** (2026-12-26). The engine lets a website ask Chromium for the microphone and the clipboard, and nothing else. A yes counts for the number of that question, on the page that asked,
  while that page is there. Its tests found that Chromium kept a no that the engine had given by itself, so a site was refused later without the user knowing; closed. **Not tried:** a yes on
  a Mac, where the system would ask the person who runs the test. For the microphone, the tests for Linux and Windows have one with Chromium's made-up device, which a release can't be built with; both passed in CI (2026-12-28). Since 2026-12-27 the engine's
  `Info.plist` has the words for macOS's question, without which macOS ends a program that listens, and the host no longer says no by itself on macOS: the app asks per site, and only a yes counts.
- **The place, notifications, and the clipboard on Linux** (2026-12-28). Chromium's own ways to them stay refused, so the page's functions for them are the engine's, and a message brings the question from the page's process to the engine.
  Whoever breaks into that process can send any message, so nothing in one is believed: the page and its site are those that Chromium names, only the main page of a safe address may ask, one question at a time and one for each thing the user does. The answer goes back only
  while that page is of that site, with only what it asked for. A notification needs the user's yes for that site in the engine and again in the host, is cut in length, carries the site's name first, and there are ten a minute at most.
  Tested: a no with a place sent along by mistake, answers for other pages and numbers, a page inside another, a page without a certificate, the user's own pages, workers, a yes that was taken back, and a site that says it is another one.
  **Not tried:** a real place or notification on any system, and the clipboard on a real Linux desktop.
- **The app's own pages in the engine** (2026-12-28; diagrams, previews, Python, servers' apps, plugins' panels) are as strange as a website, and [the way is off](../product/desktop-core.md#the-apps-own-pages). Each has a process of its own and a sandbox without an origin.
  The engine refuses by itself every address, window, download, permission and developer tool, and judges by the frame, not by what the page says, who speaks to the app. Two things were found while it was made, and closed: Chromium asked the proxy for a page's made-up name before the
  page was loaded, and a page could empty itself (`about:blank`) without the engine being asked, so such a page is ended now. Tested: storage, going elsewhere, forms, frames, this computer, devices, the clipboard, WebRTC, a frame that speaks or listens, 32 MB and more, and a flood.
  **Not tried:** Linux and Windows. The clipboard is still open to `execCommand("copy")` after the user pressed something in the page, as in the system's web view.
- **Speech could have gone to Chromium's maker** (found and closed 2026-12-28, before any release had the engine): a website that used `SpeechRecognition` made Chromium ask for the microphone in the site's name, and after a yes Chromium's own way sends the sound to Google. No sound was ever sent
  in a trial, as nobody gave the yes. The interface is gone from every page now, with a test. What stays: a page's process that was taken over can still ask Chromium for it, and then the user's yes to that site's microphone counts.
- **Extensions in the engine** (2026-12-28, macOS only, [off](../product/engine-extensions.md#what-is-built)). Building it found four things, all closed with tests: a background could read the user's files and send them out through the proxy, it could open windows of Chromium's own that no rule here sees,
  a script's click counted as a person's press and opened windows, and closing such a window ended in a crash. **What stays:** an extension sends what it reads on the sites it names to any public server, what websites store is on the disk while that engine runs, and somebody who has taken over the
  engine has what [the lock leaves](../product/desktop-core.md#the-browser-engine). On Linux [the lock](../product/engine-extensions.md#the-lock-on-linux) held in its first run in CI (2026-12-28), on x64 and ARM; the limits for a background passed there in the second. The host still offers none there; on Windows the engine refuses extensions, as there is no lock.
- **An extension's own settings** (2026-12-28, off with the rest) are sealed by the app like what sites store, never reach the host, and go with the extension. What it stored counts only from its own background, by an address with a secret that no page and no other extension hears;
  a hostile extension can still fill its own store up to Chromium's limit. One that takes too much memory or time is ended.
- **A download's file could stay in the folder** (found in CI and closed, 2026-12-28): when a page closed in the few milliseconds in which its download began, the engine had nothing yet to end it with. One made of a `data:` address was whole by then, and its file stayed, though the
  user hadn't been asked: 11 of 90 did in a trial. One from a server ended with its page each time. Chromium tells of a download once before it asks, and the engine now keeps the way to end it from there: none of 88 stayed. No page could end another's download; the test had counted such a file.
  **One still could** (found in CI on a Mac and closed, 2026-12-28): Chromium only cancels once its main thread gets to it. When that was held up for some milliseconds and the file was whole in the meantime, it stayed, and with the page gone nobody was told. With that moment forced on a Mac, all 11 files stayed that
  became whole after their page's download was dropped. The engine now removes what is left once Chromium has got to the cancelling, and again when it ends: in the same trial 10 became whole so late, and none stayed.
- **Certificates** (2026-12-26). A test with a site that made its own certificate found two things, both closed: the words "thisisunsafe", typed on Chromium's page about it, opened the site, and
  that page made Chromium ask Google whether the network has a sign-in page. The engine also answers no by itself when a website asks who the user is by a certificate; Chromium
  would have sent the first one it found. That one **isn't tested**, as it takes such a certificate in the system's own store.
- **A website's question for a password** (2026-12-26) is answered by the user in the app's own dialog only. The engine checks who asks: the server of the page, or of the one it is going to. It
  numbers each question, takes an answer for that page and number only, and drops the question when the page is left. The host asks only about the tab in front and looks again after
  the answer. The two boxes start empty, the password never shows in what the window says of itself, and neither it nor the name is written down. What stays: a website that the user trusts
  too much gets what they type, so the dialog names the site, not the site's own words for itself, which aren't shown at all.

#### Switching websites on

One line in the app decides it: `WEBSITES` in `app/crates/ngtr-native/src/main.rs`, a list of systems and processors. It has macOS, Windows and Linux, on both processors. The user's environment has no say in a package, and from source it can only switch
them on. Taking a line out switches them off there with the next release. What a line does:

- An address that is typed, a link and a redirect may go to a website, in the engine. Without an engine websites stay off, as in the [packages for Linux that have none](../product/desktop-core.md#the-engines-sandbox-in-each-linux-package).
- An engine that the system doesn't lock in doesn't start, and none starts without the proxy. The tab then says that the page wasn't opened and why. There is a test for each.
- Settings gets **Browser**, with bringing sign-ins over from another browser, after two native questions.
- The agent's `browser_*` tools, which have only the user's own servers and the project's pages elsewhere, may use websites, by the rules of [the built-in browser](#the-built-in-browser): the user allows each site, and risky steps are asked.
- Websites may ask for the clipboard, the place, notifications, downloads and a password, each answered by the user. On macOS the system asks for the microphone too (below).
- Extensions have a switch of their own and stay off.

**Before a system goes on the list,** one CI run has to pass there with all of these: the engine's tests with the page that never stops, the proof (**Websites reach nothing here**, and the same proof on the engine) and sealing
with the system's own keychain. All six did on 2026-12-29 (`884c779e`): macOS, Windows and Linux, each on both processors. Sealing and the proof on the system's web view are tried on one of the two. The packages of that run started their engine too, on every system. On Fedora and Arch CI's containers give Chromium no sandbox, so there only
its refusal to start is tried.

What websites expose is that strangers' pages run on the user's computer, in a Chromium that we ship. What is still open on macOS:

| Open | What it means | Closed by |
| --- | --- | --- |
| No signed package was tried | The packages have the engine, but none was built with a developer's signature yet, which the lock needs | A build with `APPLE_SIGN_IDENTITY`, tried on a Mac |
| Chromium's own fixes | A package takes only the engine it was built with, so each security release of Chromium needs a release of the app, within days, and builds of our own before it. At best that is three days after Chrome's, often a week or more. The engine is on 160, a beta until 2027-01-05, which has fixes that 158 doesn't get | [The routine](chromium-updates.md), gone through once, with 160's first stable build |
| A taken-over engine | Its main process can't reach the network, but can read and write the user's files. That of websites can also plant cookies for any site, or empty them, and what it leaves comes back at every start, until the user clears it | Keeping it to its own folders |
| Harmful sites and files | No Safe Browsing, as it sends addresses to Google. There is the user's yes and the system's mark on a file | Accepted for now |
| Sound on Linux | The engine reaches no sound service, as that would give one that was taken over the microphone and what other programs play. It hands the samples of a page to the app, which takes no more than a second of it at a time and no number that is none, plays them, and keeps no more than half a second waiting | - |
| The microphone | On Linux the lock keeps every website from a real one, also after a yes. Elsewhere the app asks for each site, and macOS once for the app. In a release only the engine's main program has the entitlement for it. Nobody has let a website listen on a Mac yet | A trial in a signed package |
| The Privacy Policy | What websites store is kept too, sealed ([how](../product/desktop-core.md#what-websites-store)). The owner has agreed to the sentence that says so (2026-12-29) | That sentence, in every language, with a new `LEGAL_VERSION`, before a release has websites |
| Patents | Our own Chromium plays H.264 and AAC, and HEVC with a decoder of the system. Patents hold on them in some countries ([who is responsible](../product/desktop-core.md#patents-on-video-formats)) | Decided by the owner on 2026-12-27: we ship them on every system, as other apps with their own Chromium do ([decision](../project/decisions.md#2026-12-27-the-switch-from-electron-begins)). That isn't a finding that no licence is needed |
| Near networks | Another subnet of the same home looks like the internet (above) | Accepted, as in the Electron app |

On Linux and Windows, on x64 and ARM, the engine's tests and the proof passed in CI (`27a2754f`, 2026-12-27). What each still lacks for the same proof as on macOS:

| | Linux | Windows |
| --- | --- | --- |
| A passing run in CI | Passed on x64 and ARM (2026-12-27) | Passed on x64 and ARM (2026-12-27) |
| Nothing of a website on the disk | Passed (2026-12-27) | Passed |
| A lock of the system's that lets the engine reach only the proxy | [Built](../product/engine-extensions.md#the-lock-on-linux), for every engine | **None**, by the owner's decision (below). Chromium's own sandbox is around the pages |
| Cookies and site data sealed with the system's own keychain | A test in CI, with GNOME's keyring. Without one nothing is kept, and another test asks for that. KDE's wallet isn't tried | A test in CI |
| Certificates that the user or a company added | The engine finds none, neither trusted nor distrusted ones | Read in Chromium's code, not tried |
| Chromium's sandbox in a package | Tried in CI for the `.deb` with Ubuntu's rule on, the Snap, and an archive and a Flatpak after [their setup](../product/desktop-core.md#the-engines-sandbox-in-each-linux-package) (2026-12-28). Without its sandbox the engine doesn't start | The starter wants [three files signed alike](../product/desktop-core.md#the-engine-on-linux-and-windows). Tried in CI in unsigned packages. In signed ones it looks at the certificate without the network, so a computer that doesn't know its issuer yet may refuse; not tried |
| MP4 videos | Play, with our own build | Play, with our own build |
| A review of websites, as on macOS | The lock's code was reviewed (2026-12-29); websites as a whole weren't | Not done |

**What Windows doesn't have.** On macOS and Linux the system itself keeps the engine to the app's proxy, whatever happens inside it. On Windows nothing of ours does that. There, pages are held by Chromium's own sandbox, as in Chrome and in the Electron app today, and that the engine goes
nowhere but through the proxy rests on how the app starts it. The proof that a hostile page reaches nothing on the computer or its network passes on Windows too. The difference is a second wall for the case that somebody gets out of Chromium's sandbox: with it they would still be shut in, without it they aren't. The owner
decided on 2026-12-29 that this is enough for the first version ([decision](../project/decisions.md#2026-12-29-websites-on-windows-without-a-lock-of-our-own)).

On Windows on ARM the engine was slow enough in CI for the flood of loud pages to hold up others for over ten seconds. On Macs with Intel everything passed in CI on 2026-12-29. Before that one of the engine's tests failed there now and then, about extensions ([why](../product/desktop-core.md#the-engine-on-macs-with-intel)).

**Tried on real websites** (2026-12-26, macOS, by script, through the app's real proxy, without signing in anywhere): 24 well-known sites, a long article, going back to where one was, new tabs and windows, forms, accents and an
input method, a map that is dragged, 3D, two videos (WebM), a saved download, 25 tabs at once (3.7 GB, and 60 to 480 ms to show one again), a killed page and a stopped engine. Nothing crashed by itself. It found three faults, all
closed with tests: finding words didn't scroll to them, websites got English whatever the user reads, and a PDF was an empty page. Reddit asked for a sign-in before it showed anything.
- **A review of websites' questions** (2026-12-26) found four things to close before websites are switched on. All are closed, with tests: a page could read the names and numbers of the computer's
  microphones, cameras and loudspeakers without a question; a question for a password could name a site with a certificate while what was typed went out in the clear, to the same name and port without one;
  a page inside another, which that one let read the clipboard, asked in the outer page's name; and two sites that led to each other could ask for the microphone without end. The names are kept back
  by a script in each page, as Chromium has no setting for it. It holds as long as it runs before the page's own scripts, which a test checks for a page and three kinds of frames; in CI on Windows and
  Linux too. If the script ever fails, the page has Chromium's own functions and only that test says so. It works inside the page's process, so it
  is no help against a page that has broken into that. After a yes for the microphone a page gets the cameras' names too. The review also found smaller things, closed too: the save dialog named the page for a file that a frame made, and a file's name could hide its ending behind blank characters.
- **The system's lock on macOS** (2026-12-26; `app/browser/src/lock.rs`). Until then one setting of Chromium's sent everything through the proxy, and nothing would have shown if a part of Chromium didn't keep to it. Now
  the system refuses every other connection that the engine's processes make, with Chromium's own sandbox still on. The first version looked right and wasn't: a rule for the whole network doesn't take back an earlier one for
  a part, so Chromium's network process was still free. The check that each process makes of itself found it. The tests lock a process with permissions like Chromium's and try another port, another computer,
  UDP, a port for others, the system's names and another program. A review then found a way around it: one of the system's services downloads for any program that asks, and it did for a locked one, at a port that
  isn't the proxy's. Another opened an app for one. So the engine's own process may now ask four services and no others, and may only open its own socket, where the first rule let it connect to any program's of that name.
  With the new rules the same download and the same app were refused. The next review found
  two more: the service that looks at certificates fetches the address that one names for its issuer, so neither that process nor Chromium's network process may ask it now; and a taken-over engine could put a program
  beside Chromium's own, which start outside the lock, so it can't write, link or rename anything in its app, nor rename a folder above it. Without that service a real website with a valid certificate opened, one that came
  without its issuer was refused, and Chromium asked the proxy for that issuer. The engine's tests also pass in a packed release build with the hardened runtime, signed for this computer only. **Not tried:** copying and the microphone in the engine itself behind these rules (a small program could use both services), that packed build again with them, a package with a developer's signature, and any macOS but the one it was written on. It rests on how Chromium hands a sandbox to its
  processes; when a new Chromium does that in another way, the engine doesn't start.
- **Certificates of the user's own on macOS** (2026-12-26; `app/crates/ngtr-engine/src/trust.rs`). The app reads outside the lock which ones the user, a company or a developer added or distrusted, and the engine gets both
  lists in its first line. A review found that a device's own certificate, which doesn't say whether it may sign others, then stood in for every website: one for `device.test` opened `bank.test`. So the app hands on
  only those that say they may. Tests with authorities made for them: one handed over opens `https://localhost`, and one that wasn't is refused. So is a distrusted one that is in both lists, and one below a trusted one. An authority
  for one name, for programs only, with no right to sign or for one step only isn't trusted for more. An order, a page and the agent's tools add none. By hand, a real website was refused once the public authority above it was
  handed over as distrusted, and an authority whose dates are over didn't count. Settings that can't be read stop the start, so that no distrust gets lost. A taken-over engine learns which authorities these are, which says something about the company or tools on the
  computer. **Not tried:** one that is really in a keychain, as that would change the user's trust settings; the reader's test has made-up settings in the system's format.
- **What the engine shares with the app:** macOS counts a program that the app starts as the app itself for the system's permissions (microphone,
  screen, accessibility; [what that means](../product/desktop-core.md#the-browser-engine)), and the engine's main process can still read the user's files.

**The security review** (2026-12-25) read the proxy and its address rules, the app's side of each page, the agent's tools and questions, the import of
sign-ins, and how the web view gets the proxy's password on each system: only the proxy is given it, never a website that asks for one.
The proof had passed on macOS, Windows and Linux. What the review found:

| Finding | What came of it |
| --- | --- |
| The native app's data folder and its web view's folders weren't among those hidden from commands and computer access, so either could read its chats and the cookies of websites | Fixed: they are in `PRIVATE_HOME_PATHS`, with the data of both apps' Flatpaks, and a test holds them to the names the app is packaged with |
| Cookies are plain text on macOS and Linux | Closed by the engine, which opens websites in place of the web view and writes no cookie; the app keeps them sealed |
| Nothing makes the web view's folder on Linux readable by its user alone; where a home folder is open to others, they might read the cookies | No longer about websites, which open in the engine. Its folder is for the user alone |

Websites open in the engine only. The table is about the web view, which opens them only in an app from source.

## Reporting a problem

Tell the owner directly rather than opening a public issue. Rotate `NEURALGTR_API_KEY` (Modal
secret and `.env`) and sign everyone out (Admin → Users → Sign out everywhere) if a key or the
database may have leaked. `NEURALGTR_DATA_KEY` can't be rotated without re-encrypting shared chats and every user's sync key.

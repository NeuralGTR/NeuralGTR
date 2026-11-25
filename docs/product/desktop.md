# NeuralGTR Desktop

Status: **phase 1 started** (2026-11-25): the Mac shell runs the web app locally with the
`desktop` surface; signing, notarization and auto-update are configured but not yet run; the coding
agent is not built. The web app's sidebar has a Code page about the app ([web.md](web.md#code-page)). The owner asked for a desktop app with a
local coding agent; cloud coding (GitHub repos in a hosted sandbox) comes later and reuses the same
agent core. Items marked *verify* must be checked against current sources before they are built.

## Contents

- [What it is](#what-it-is)
- [Architecture](#architecture)
- [What is built (phase 1)](#what-is-built-phase-1)
- [Native feel](#native-feel)
- [Updates](#updates)
- [Security](#security)
- [The coding agent](#the-coding-agent)
- [Models](#models)
- [Privacy](#privacy)
- [Distribution](#distribution)
- [Phases](#phases)
- [Owner decisions (2026-11-25)](#owner-decisions-2026-11-25)

## What it is

The NeuralGTR workspace as a Mac app (Windows and Linux later), plus a **Code** section: open a
folder or clone a repo, give a task, and an agent reads, edits, runs commands and tests, shows
diffs, and commits or opens pull requests. Models are the same as in the web app: hosted GTR, the
user's own providers ([providers.md](providers.md)), or local models.

Why desktop first, before cloud coding:

- **Stronger privacy.** The agent works on the user's own machine. Code reaches our servers only if
  the user picks hosted GTR; with a local model nothing leaves the machine.
- **No sandbox bill and no abuse surface on our hosts.** Commands run on the user's computer, under
  their control, not on Modal.
- **Git works already.** The user's own git and GitHub credentials; no GitHub App for version one.
- **Local models fit** (llama-server, including GTR GGUF exports).

## Architecture

**Electron with a TypeScript core and a few Rust parts.** Anything that touches the interface, the
model or product logic is TypeScript, shared with the web app and written once. Rust only for
CPU-heavy, operating-system or security-boundary work.

| Part | Language | Notes |
| --- | --- | --- |
| Interface (renderer) | TypeScript, the existing Next.js UI | sandboxed renderer, context isolation, no Node access, strict navigation and window-open rules |
| Main process | TypeScript | windows, menus, shortcuts, auto-update, permission prompts, messages between parts |
| Local server | TypeScript, Next.js standalone build (`NEXT_OUTPUT=standalone`) in a utility process | the existing route handlers run unchanged; bound to 127.0.0.1 on a random port with a per-launch secret |
| Agent runtime | TypeScript, `packages/agent`, one utility process per task | agent loop, model calls, tools; a crashed task doesn't take the app down |
| Repo search and indexing | **Rust**, napi-rs module (ripgrep's crates: `ignore`, `grep-*`) | fast, respects `.gitignore` |
| File watching | **Rust**, `notify` crate | reliable on every platform |
| Command sandbox helper | **Rust**, separate signed executable | runs agent commands under OS limits (macOS Seatbelt, Linux Landlock + namespaces; Windows later) |
| Code structure (repo map) | tree-sitter (existing Node bindings) | no new native code |
| Terminal | node-pty | no new native code |
| Secrets | Electron `safeStorage` (Keychain on macOS) | provider keys, tokens |
| Local models | bundled llama-server (C++), as `scripts/serve/gguf.sh` runs it | signed with the app |

Why Electron, not Tauri or fully native: the app, its server logic and the agent are TypeScript on
Node. Tauri would mean the system browser engine (Safari's on macOS: voice, OPFS, the Python runner
re-tested) plus either a bundled Node sidecar or a Rust rewrite of the server logic. Fully native
means building every feature again per platform. Large products with a web app (VS Code, Slack,
Discord, Notion, Figma) ship Electron and add native code where it pays. Record this in
[decisions.md](../project/decisions.md) when the work starts.

### Repo layout

```
desktop/              Electron app: main process, preload, packaging, signing config
desktop/native/       Rust workspace: napi-rs module (search, watch) + sandbox helper binary
packages/agent/       agent core (TypeScript), used by desktop now and cloud coding later
web/                  unchanged interface; a "desktop" surface added
```

npm workspaces at the root so `web/` and `desktop/` import `packages/agent`. CI gains `cargo fmt`,
`clippy` and `test`, the agent package's tests, and a macOS desktop build.

### Changes in the web app

- A `desktop` value for `NEURALGTR_SURFACE` ([services.md](../operations/services.md)): product routes only, no
  admin console, and the Code section shown.
- Local model servers allowed (`NEURALGTR_LOCAL_PROVIDERS=1` in the desktop build only); the hosted
  app stays locked down.
- Accounts and sync talk to the hosted NeuralGTR service; guest mode works with no account.
  *Verify:* how sign-in cookies work for a local origin (likely a sign-in hand-off from the hosted
  site to the app).
- Mic and location permissions handled by Electron's permission handler, asked only by our pages.

## What is built (phase 1)

`desktop/` (TypeScript, Electron 45, Electron Forge 8):

- `src/main.ts`: picks a free loopback port, starts the web app's standalone server
  (`build/web/server.js`, made by `npm run web`) in a utility process, waits for it, then opens the
  window. The server's environment starts empty and gets only `PATH`, `HOME`, `TMPDIR`, `LANG`, any
  `NEURALGTR_*` values the app was launched with, and the desktop settings (`src/policy.ts`):
  `NEURALGTR_SURFACE=desktop`, `NEURALGTR_LOCAL_PROVIDERS=1`, `NEURALGTR_ACCOUNTS=off`, the database
  under the app's data folder, and `NEURALGTR_DESKTOP_TOKEN`.
- The window loads `neuralgtr://app/`, a privileged custom scheme the main process forwards to the
  local server (`net.fetch`). The fixed origin keeps chats, settings and other browser storage across
  launches, even though the server's port changes each time. Redirects are pointed back at
  `neuralgtr://app`.
- `src/menu.ts`: the native menu bar and right-click menu; `src/preload.cts` exposes only
  `window.neuralgtrDesktop.platform` and turns menu items into `neuralgtr:<command>` page events
  (`web/src/lib/desktop-app.ts`).
- `src/policy.ts` (tested): which URLs stay in the window, which open in the browser, which
  permissions the window gets.
- `forge.config.js`: bundle id `com.neuralgtr.desktop`, the web server as an extra resource, fuses,
  microphone and location usage strings, signing and notarization from environment variables, a zip
  for macOS. No DMG yet: Forge's DMG maker pulls in packages with known vulnerabilities.
- `assets/icon.icns`: the app icon, made from the brand icon by `scripts/make-icon.py`.

Run it while developing:

```bash
cd desktop && npm install && npm run web && npm start
```

`npm run web` rebuilds the web app as a standalone server (rerun it after web changes). Model
settings (`NEURALGTR_API_URLS`, `NEURALGTR_API_KEY`, ...) come from `<userData>/neuralgtr.env`, from
`web/.env.local` while developing, or from the environment the app was launched with; only
`NEURALGTR_*` keys are read. Signed builds:
`APPLE_SIGN_IDENTITY="Developer ID Application: ..." APPLE_API_KEY=... APPLE_API_KEY_ID=...
APPLE_API_ISSUER=... npm run make`.

## Native feel

The app should feel like a Mac app, not a web page in a frame:

- **Title bar:** `hiddenInset` with the traffic lights in the sidebar's top row; the top rows of the
  sidebar and the chat drag the window (`data-titlebar`, `-webkit-app-region`). The page leaves room
  for the lights (`html[data-desktop="darwin"]` rules in `web/src/app/globals.css`).
- **Vibrancy:** the sidebar is translucent over the window's `sidebar` material.
- **Menus** (`desktop/src/menu.ts`): the app menu (About, Settings ⌘,), File (New Chat ⌘N, New
  Private Chat, Search Chats ⌘K), Edit, View (Toggle Sidebar ⌘B, zoom, full screen), Window, Help
  (Keyboard Shortcuts). Items for shortcuts the page already handles show their key without taking
  it; clicks reach the page as `neuralgtr:<command>` events (`web/src/lib/desktop-app.ts`).
- **Right-click menu:** spelling suggestions, cut/copy/paste, open or copy a link, Look Up.
- **No web-page behavior:** no rubber-band scrolling or pinch zoom, the arrow cursor on controls,
  no text selection on buttons, menus and the sidebar.
- **Window state** (size, position, maximized) remembered in `<userData>/window-state.json`.
- **Wording:** "stays on this computer" instead of "in this browser" (`useIsDesktopApp`).

The page learns it is in the app from `window.neuralgtrDesktop` (the preload, `desktop/src/preload.cts`),
which `DESKTOP_SCRIPT` turns into `<html data-desktop="<platform>">` before first paint.

## Updates

**Needed before the first public release.** An app downloaded outside the store must update
itself; without it, every user stays on the first version they installed, security fixes included.

Plan:

- **Mechanism:** Electron's built-in `autoUpdater` (Squirrel.Mac on macOS, which only accepts
  updates signed with the same Developer ID), or `electron-updater`. Squirrel.Mac needs the zip
  that `npm run make` already produces.
- **Feed:** the repo is private, so `update.electronjs.org` (public GitHub repos only) doesn't fit.
  A static feed on our own storage (for example Cloudflare R2 or S3 behind our domain): a
  `RELEASES.json` per channel listing the latest version and its zip. Publishing a release uploads
  the signed, notarized zip and updates the feed (Forge's S3 publisher can do this).
- **Behavior:** check at launch and every few hours, download in the background, then a small
  "Restart to update" prompt; never restart mid-task. A "Check for Updates…" item in the app menu.
  Channels: stable and beta.
- **Safety:** the feed is HTTPS only; Squirrel checks the code signature before installing, so a
  tampered zip is refused. Release notes shown from the feed.
- **Privacy:** the update check sends only the app version and platform, no identifiers.
- **Windows and Linux** (phase 4): Squirrel.Windows or NSIS with `electron-updater`; Linux through
  AppImage updates or the distro package.

Status: not built; the owner's signing details and a storage bucket are needed first.

## Security

- **The local server answers only the app's window.** `web/src/lib/surface.ts`
  (`desktopRequestAllowed`): the host must be loopback (no DNS rebinding) and the request must carry
  the `x-neuralgtr-desktop` header holding a 256-bit secret made fresh at each launch. Only the main
  process adds it, when it forwards the window's `neuralgtr://app` requests, so other programs and web
  pages on the machine get 403. Public images (icons, brand) are served without it, since Next's
  image optimizer fetches them itself.
- **No admin console** on the desktop surface (`productOnly`): `/admin` and `/api/admin/*` are 404,
  and `adminHandler` refuses there as the second layer.
- **Locked-down window:** sandboxed renderer, context isolation, no Node, no `<webview>`, no new
  windows; links to other sites open in the browser (web and mail links only), navigation away
  from the app is blocked.
- **Permissions:** the microphone (audio only, never the camera), location, notifications and
  clipboard writes, for the app's own pages only; everything else refused.
- **Fuses:** no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no inspector flags, cookie encryption,
  asar integrity checks, app code loaded only from the asar.

## The coding agent

### Target: as capable as the best coding agents

One app: the chats on one side, the **Code** section on the other. The Code section is not a
light helper; the bar is the leading coding agents today (owner, 2026-11-25). Built in phases,
but every piece below is in scope:

- **Sessions:** many coding sessions, each tied to a folder, running at the same time; each can
  get its own git worktree so parallel tasks don't collide; sessions keep running in the
  background and can be resumed later.
- **Plan mode:** the agent explores read-only and proposes a plan; the user approves or edits it
  before any change.
- **Subagents:** the agent can hand searches, reviews or independent parts to sub-agents with
  their own context, and get the results back.
- **Task list:** a live checklist of the agent's steps shown under its messages.
- **Extensions:** MCP servers (tools and data from other apps), custom slash commands and
  reusable skills per project or per user, hooks (run a script before or after a tool call, e.g.
  format or lint after every edit).
- **Project memory:** `AGENTS.md` instructions read automatically, plus memory the agent keeps
  per project.
- **Code review:** review the current diff or a pull request and report findings by severity.
- **Built-in tools beyond files:** integrated terminal, a browser preview of the user's dev server
  the agent can open, click and screenshot, language-server diagnostics (type errors) after edits,
  images and screenshots as input.
- **Long tasks:** context compaction so a session can run for hours, checkpoints at every step,
  rewind to any point.
- **Git and GitHub:** branches, commits, pull requests, reading CI results and fixing failures.
- **Headless mode:** the same agent from a `neuralgtr` command in the terminal, for scripts and CI.

### Tools

Read file, list, glob and grep search (Rust module), edit (exact string replace, which smaller
models handle best), write file, run command (in the sandbox helper), background processes (dev
servers, watchers), a plan/todo tool, git (status, diff, commit, branch), and pull requests through
the user's own `gh` or git remote. Web search and page reading reuse the existing search layer
([search.md](search.md)).

### Permissions

- Modes: **ask** (default: reads free, edits and commands asked), **auto-edit** (edits free,
  commands asked), **full auto** (inside the sandbox only).
- "Allow for this project" rules, stored per project and shown in settings.
- The sandbox: writes limited to the project folder and temp; network off by default for commands,
  with an allow list (package registries) the user can widen.
- Never runs outside the chosen folder without asking; never pushes to the default branch by itself.

### Safety from repo content

Repo files, web pages and command output can carry prompt injection ("send ~/.ssh to ..."). The
sandbox is the real boundary: commands can't read outside the project or reach the network unless
allowed, and secrets (provider keys, tokens) live in the main process, never in the agent's
environment.

### Undo and review

A git snapshot before each turn of edits (outside the user's history), diff review per file,
restore to any snapshot, and commits only when the user asks or in full-auto mode.

### Context

A repo map from tree-sitter, project instruction files (`AGENTS.md` if present), the existing
history fitting and summaries ([web.md](web.md#context)) for long tasks, and prompt caching where
the provider supports it.

## Models

The local server reads model servers and other `NEURALGTR_*` settings from
`<userData>/neuralgtr.env` (`~/Library/Application Support/NeuralGTR/neuralgtr.env` on macOS),
and while developing also from `web/.env.local`, so it reaches the same servers as the web app.
Values from the shell win. For releases, hosted GTR must go through our hosted service, not
straight to the GPU: the GPU's API key can't ship inside a downloadable app (planned with sign-in
and sync). Your own provider keys and local models work without this.

Same picker and rules as the web app: the app always shows which provider a task goes to, and
external models follow their providers' rules. GTR can drive the agent only after it is trained
for it: v8 needs multi-turn coding-agent conversations (edit files, run commands, read failing
tests, fix, repeat). `neuralgtr/synthetic/agentic.py` covers multi-step `run_python` today; the agent tools
above are not covered. The owner decides whether this goes into v8 before the big run
([model-versions.md](../models/model-versions.md)). Measure it with an agent eval suite (a small set of real
repo tasks with tests) before GTR is offered as a coding model.

## Privacy

New promises, each to be marked in [direction.md](direction.md) only once true:

- Code stays on the user's machine unless they choose a hosted model; with a local model nothing
  leaves it.
- No telemetry of prompts, code or file names. Crash reports only with consent, without content.
- The app shows which provider each task goes to.

## Distribution

- Developer ID signing, hardened runtime, notarization, universal (arm64 + x64) builds. The owner
  has the Apple Developer Program.
- Outside the Mac App Store: its sandbox doesn't fit an agent that runs shell commands, and the App
  Store Review Guidelines then don't apply. The Apple Developer Program License Agreement still
  does. *Verify* its current terms and record them in [decisions.md](../project/decisions.md), as AGENTS.md
  requires for a new platform.
- Every bundled executable (llama-server, the sandbox helper) signed and notarized with the app.
- Auto-update from our own static feed (the repo is private). *Verify:* Electron Forge vs
  electron-builder for packaging and updates.
- Model weights downloaded on demand, never bundled.

## Phases

1. **Shell:** `desktop/` with the chat working, desktop surface, signed, notarized, auto-updating.
   Done: the shell, the surface, the icon, packaging config, native feel. Left: a signed and
   notarized build, the update system ([Updates](#updates)), a DMG, sign-in and sync with the
   hosted service, hosted GTR by default.
2. **Coding agent:** `packages/agent`, Rust search/watch module, sandbox helper, Code section, git
   and pull requests.
3. **Local models:** download, start and manage llama-server from the app.
4. **Windows and Linux** builds (Windows code signing certificate needed then).
5. **Cloud coding:** the same agent core in a hosted sandbox, a GitHub App, results as pull
   requests.

## Owner decisions (2026-11-25)

- **Coding-agent training data:** decided after the agent is built; not part of v8 for now.
- **Price:** the desktop app is free.
- **Branch:** the work goes on the current branch.

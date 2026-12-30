# NeuralGTR Desktop

Status (2026-12-10): **released** ([download](https://neuralgtr.com/download)): the shell, the coding agent
(NeuralGTR Code, [code.md](code.md)), local models ([local-models.md](local-models.md)), the update system, and builds for every platform: Mac apps for Apple silicon and Intel,
Windows x64 and arm64 (installer and zip), Linux x64 and arm64 (`.deb`, `.rpm`, AppImage, zip), Flatpak, Snap and an AUR
package, with a command sandbox on all three systems. Cloud coding, a signed Windows installer and the Linux
stores are still to come ([What is left](#what-is-left)). In a browser, the Code page explains the app
([web.md](web.md#code-page)); inside the app it is the coding agent. Items marked *verify* must be
checked against current sources before they are built.

**Moving to a native app (2026-12-22):** the desktop app is leaving Electron for Rust and our own interface framework
([decision](../project/decisions.md#2026-12-22-the-desktop-app-leaves-electron-for-rust)). Its core is in `app/`
([desktop-core.md](desktop-core.md)). This page describes the Electron app, which ships until the native one matches it on
macOS, Windows and Linux.

## Contents

- [What it is](#what-it-is)
- [Architecture](#architecture)
- [What is built (phase 1)](#what-is-built-phase-1)
- [Native feel](#native-feel)
- [Windows](#windows)
- [Startup](#startup)
- [Updates](#updates)
- [Signing in](#signing-in)
- [Security](#security)
- [The coding agent](code.md)
- [First run](#first-run)
- [Local models](local-models.md)
- [Hosted models](#hosted-models)
- [Moving to the native app](#moving-to-the-native-app)
- [Privacy](#privacy)
- [Distribution](#distribution)
- [Phases](#phases)
- [What is left](#what-is-left)
- [Owner decisions (2026-11-25)](#owner-decisions-2026-11-25)

## What it is

The NeuralGTR workspace as a Mac app (Windows and Linux zips too), plus a **Code** section: open a
folder or clone a repo, give a task, and an agent reads, edits, runs commands and tests, shows
diffs, and commits or opens pull requests. Models are the same as in the web app: hosted open models, the
user's own providers ([providers.md](providers.md)), or local models.

Why desktop first, before cloud coding:

- **Stronger privacy.** The agent works on the user's own machine. Code reaches our servers only if
  the user picks a hosted model; with a local model nothing leaves the machine.
- **No sandbox bill and no abuse surface on our hosts.** Commands run on the user's computer, under
  their control, not on Modal.
- **Git works already.** The user's own git and GitHub credentials; no GitHub App for version one.
- **Local models fit** (llama-server, any GGUF).

## Architecture

**Electron with a TypeScript core.** Anything that touches the interface, the model or product logic
is TypeScript, shared with the web app and written once. Rust only for CPU-heavy, operating-system
or security-boundary work, and only once profiling or a missing OS feature shows the need
([decisions.md](../project/decisions.md)). The table is the target; **as built** notes what runs today.

| Part | Language | Notes |
| --- | --- | --- |
| Interface (renderer) | TypeScript, the existing Next.js UI | sandboxed renderer, context isolation, no Node access, strict navigation and window-open rules |
| Main process | TypeScript | windows, menus, shortcuts, auto-update, permission prompts, messages between parts |
| Local server | TypeScript, Next.js standalone build (`NEXT_OUTPUT=standalone`) in a utility process | the existing route handlers run unchanged; bound to 127.0.0.1 on a random port with a per-launch secret |
| Agent loop | TypeScript | **as built:** in the page (`web/src/lib/agent/`), calling models through the app's own `/api/chat`, so hosted models, the user's providers and local models all work; tools run in the main process |
| Agent tools | TypeScript | **as built:** `desktop/src/code/` in the main process, over an allowlisted IPC bridge |
| Repo search | ripgrep | **as built:** ripgrep's own release, in every package (respects `.gitignore`; [Search](code.md#search)), else a slower walk in TypeScript |
| File watching | **Rust**, `notify` crate | not needed yet: the agent re-reads files it touches |
| Command sandbox | macOS Seatbelt, Linux bubblewrap, Windows restricted token (Rust helper) | **as built:** one policy per project (`projectPolicy` in `desktop/src/code/rules.ts`) run by `/usr/bin/sandbox-exec` on macOS, bubblewrap (`bwrap`) on Linux ([The sandbox on Linux](code.md#the-sandbox-on-linux)) or `ngtr-sandbox.exe` on Windows ([The sandbox on Windows](code.md#the-sandbox-on-windows)) |
| Code structure (project map) | TypeScript | **as built:** `outline`'s declaration patterns and a ranked graph of which files use which (`desktop/src/code/project-map.ts`, [Project map](code.md#project-map)); tree-sitter only if line patterns prove too rough |
| Terminal | a Rust terminal service | **as built:** one sandboxed shell per project in `ngtr-terminal` (`desktop/native/terminal`: portable-pty, vt100), a pseudo-terminal (ConPTY on Windows) that outlives the app, so no native Node module; bash over FIFOs when the service is missing ([Terminal](code.md#terminal)) |
| Secrets | Electron `safeStorage` (Keychain on macOS) | This-device provider and search keys encrypted with it, never in the window's Local Storage ([providers.md](providers.md#where-keys-are-kept)); never in the agent's commands |
| Local models | llama-server (C++), as `scripts/serve/gguf.sh` runs it | **as built:** MLX's server as well on Apple silicon, when asked for ([The MLX engine](local-models.md#the-mlx-engine)); llama.cpp's own release build, bundled in `resources/llama` ([The bundled llama-server](local-models.md#the-bundled-llama-server)); the user's own `llama-server` when a build from source has none |

Why Electron, not Tauri or fully native (2026-11-25; replaced by the
[2026-12-22 decision](../project/decisions.md#2026-12-22-the-desktop-app-leaves-electron-for-rust)): the app, its server logic and the agent are TypeScript on
Node. Tauri would mean the system browser engine (Safari's on macOS: voice, OPFS, the Python runner
re-tested) plus either a bundled Node sidecar or a Rust rewrite of the server logic. Fully native
means building every feature again per platform. Large products with a web app (VS Code, Slack,
Discord, Notion, Figma) ship Electron and add native code where it pays. Record this in
[decisions.md](../project/decisions.md) when the work starts.

### Repo layout

```
desktop/src/          main process: main.ts, web-server.ts, services.ts, bridge-calls.ts, app-host/, menu.ts, policy.ts, preload.cts, updates.ts,
                      local-models.ts + local-rules.ts, code/ (the agent's tools, sandbox, checkpoints)
desktop/scripts/      build-main.mjs (the main process bundle), build-web.mjs, without-site.mjs (leaves the website's pages out of it), build-info.mjs (update feed fixed at build time), release-assets.mjs (a release's files, [Publishing a release](#publishing-a-release))
web/src/lib/agent/    agent loop, tools' schemas and permissions, system prompt, sessions, diffs (tested)
web/src/components/code/   the Code workspace: sessions, tool cards, diffs, Inspector (overview, files, changes)
desktop/native/       Rust helpers: the terminal service, screen control's input, the Windows sandbox
app/                  the native app's core, not shipped yet (docs/product/desktop-core.md)
```

The agent core lives in `web/src/lib/agent/` because it runs in the page; cloud coding can lift it
into a package when a second user of it exists.

### Shared code

Every part of the desktop app is built from the web app's code with the `@/` alias (`web/src/…`), so a feature,
rule or name written once works the same in the web app, the desktop app, `ngtr` and the browser extension:

| Part | Built by | Output |
| --- | --- | --- |
| Main process and preload | `scripts/build-main.mjs` (esbuild; `electron` stays external) | `dist/main.js`, `dist/preload.cjs` |
| The native app's host, not shipped ([desktop-core.md](desktop-core.md#the-app-host)) | `scripts/build-main.mjs` | `dist/app-host.js`, `dist/app-host-child.cjs`, `dist/app-host-chats.cjs` |
| Agent host | `scripts/build-agent.mjs` | `build/agent-host/host.cjs` |
| `ngtr` | `scripts/build-cli.mjs` | `build/cli/ngtr.cjs` |
| The window and bundled server | `scripts/build-web.mjs` (the Next.js standalone build) | `build/web/` |

Type checking is `npm run lint` (`tsconfig.json` resolves `@/` like the bundles). The main process imports, rather
than copies: the corporate-network settings (`lib/network/corporate.ts`; only Chromium's proxy is in
`src/network.ts`), the team policy's rules and shell parser (`lib/agent/policy.ts`, `lib/agent/shell-parse.ts`),
the SSRF guard's address rules, the log file, the `SKILL.md` format (`lib/tools/skill-file.ts`), the paired
devices' call list, the attention notifications and its words (`lib/i18n/core.ts`). How a model is named is one
function for every app, `modelTitle` in `lib/models/model-strengths.ts`. Only Electron's own parts (windows, IPC,
`safeStorage`, Chromium's session) live only in `desktop/src`.

### Changes in the web app

- A `desktop` value for `NEURALGTR_SURFACE` ([services.md](../operations/services.md)): product routes only, no
  admin console, and the Code section shown.
- Local model servers allowed (`NEURALGTR_LOCAL_PROVIDERS=1` in the desktop build only); the hosted
  app stays locked down.
- Accounts and sync talk to the hosted NeuralGTR service; guest mode works with no account. The app signs in by
  approving it in the browser and keeps the session in the main process ([Signing in](#signing-in)).
- Mic and location permissions handled by Electron's permission handler, asked only by our pages.

## What is built (phase 1)

`desktop/` (TypeScript, Electron 45, Electron Forge 8):

- `src/main.ts`: opens the windows ([Windows](#windows)), then starts what is behind them. `src/web-server.ts` picks a free
  loopback port, starts the web app's standalone server (`build/web/server.js`, made by `npm run web`) in a utility process
  and waits for it; `src/services.ts` starts the rest. The server's environment starts empty and gets only `PATH`, `HOME`, `TMPDIR`, `LANG`, on Windows
  where the system, the user's folders and temp are (`systemEnv`; without `SystemRoot` it can't open a port), any
  `NEURALGTR_*` values the app was launched with, and the desktop settings (`src/policy.ts`):
  `NEURALGTR_SURFACE=desktop`, `NEURALGTR_LOCAL_PROVIDERS=1`, `NEURALGTR_ACCOUNTS=off`, the database
  under the app's data folder, and `NEURALGTR_DESKTOP_TOKEN`.
- The window loads `neuralgtr://app/`, a privileged custom scheme the main process forwards to the
  local server (`net.fetch`). The fixed origin keeps chats, settings and other browser storage across
  launches, even though the server's port changes each time. Redirects are pointed back at
  `neuralgtr://app`.
- `src/menu.ts`: the native menu bar and right-click menu. `src/preload.cts` exposes
  `window.neuralgtrDesktop`: `platform`, `call(channel, arg)` and `on(channel, fn)` for an allowlist of
  channels only (`src/bridge-calls.ts`), and turns menu items into `neuralgtr:<command>` page events
  (`web/src/lib/desktop/desktop-app.ts`, `web/src/lib/desktop/desktop-bridge.ts`).
- `src/code/`: the coding agent's tools, sandbox and checkpoints ([The coding agent](code.md)).
- `src/local-models.ts`: local models ([Local models](local-models.md)).
- `src/updates.ts`: auto-update ([Updates](#updates)).
- `src/policy.ts` (tested): which URLs stay in the window, which open in the browser, which
  permissions the window gets.
- `forge.config.js`: bundle id `com.neuralgtr.desktop`, the web server as an extra resource, fuses,
  microphone and location usage strings, signing and notarization from environment variables, and the
  packages for each platform ([Builds](#builds)). Its `postMake` hook makes the Mac disk image with macOS's own
  `hdiutil` (the app beside an Applications link), then signs, notarizes and staples it like the app; Forge's DMG
  maker isn't used, since its `appdmg` has packages with known vulnerabilities and native modules that don't build on
  current Node.
- `assets/icon.icns`: the app icon, made from the brand icon by `scripts/make_icon.py`.

Run it while developing:

```bash
cd desktop && npm install && npm run web && npm start
```

`npm run web` rebuilds the web app as a standalone server (rerun it after web changes). `npm start`
runs Electron's own development app, so macOS shows **Electron** in the menu bar, the Dock and ⌘-Tab
(those come from the app bundle and can't be renamed at run time). To see it as NeuralGTR, build the
app and open it:

```bash
cd desktop && npm run package && open out/NeuralGTR-darwin-arm64/NeuralGTR.app   # x64 on Intel Macs
```

### Builds

`npm run make` builds this computer's packages into `out/make/`; the per-platform scripts build every processor
for one system. Each runs on that system (a Mac for the Mac app, Windows for the installer), so the
**Desktop builds** workflow (`.github/workflows/desktop-builds.yml`) runs all three and keeps the files as the run's
artifacts. Started by hand in GitHub's **Actions** tab or by a pull request, its builds are unsigned; started by a
version tag, it signs them and drafts the release ([Publishing a release](#publishing-a-release)).

The workflow then starts the packages as a user would (`desktop/scripts/start-package.mjs <program>`), and **a release isn't drafted
unless each shows its first page** and, after that, a made-up chat. It uses a data folder of its own, and the copy isn't counted as an install.
The versions up to 0.6.1 were built without this check, and didn't start on Windows.

| System | Started | On |
| --- | --- | --- |
| macOS | The app from the disk image | Apple silicon and Intel |
| Windows | What `Setup.exe` installs, and the app from the zip | x64 and arm64 |
| Linux | The `.deb` and the AppImage | x64 and arm64 |
| Linux | The Flatpak and the Snap | x64 |

The `.rpm`, the Linux zip and the AUR package aren't started there; they hold the same app.

**On Ubuntu 23.10 and newer the AppImage and the zip don't start.** Ubuntu refuses the sandbox that Chromium needs to a program that no
package set up, and the app doesn't run without it. The `.deb`, the Flatpak and the Snap start there. The workflow lifts
that rule for the AppImage alone, so it only shows that the AppImage starts on systems without it.

| Command | Builds | Packages |
| --- | --- | --- |
| `npm run make:mac` | Apple silicon (arm64) and Intel (x64), one app each | DMG (`out/make/NeuralGTR-<arch>.dmg`, the download) and zip (for updates) per processor |
| `npm run make:win` | x64 and arm64 | Squirrel installer (`Setup.exe`, per user, no admin prompt) and zip |
| `npm run make:linux` | x64 and arm64 | `.deb` (Debian, Ubuntu), `.rpm` (Fedora, openSUSE), AppImage (any distribution) and zip |
| `npm run make:flatpak` | this computer's processor, after `make:linux` | a Flatpak bundle (`out/make/flatpak/NeuralGTR.flatpak`, [Flatpak](#flatpak)) |
| `npm run make:snap` | this computer's processor, after `make:linux` | a classic Snap (`out/make/snap/`, [Snap](#snap)) |
| `packaging/aur/PKGBUILD` | x86_64 and aarch64, from a release's zip | the AUR package `neuralgtr-bin` ([AUR](#aur)) |

`make:mac` builds the terminal service for both processors, so it needs both Rust targets
(`rustup target add aarch64-apple-darwin x86_64-apple-darwin`). The Mac builds are separate rather than one universal
app (2026-12-09) so each download and update carries one processor's code, about half the size; a universal app from
before then moves to its processor's app at its next update ([Updates](#updates)). Without `APPLE_SIGN_IDENTITY` the app is signed ad
hoc and without the hardened runtime: with it, macOS treats the app and its Electron Framework as different teams and
the app crashes at launch ("Library not loaded … different Team IDs").

**Every rebuild that should sign in sets the account service.** The address is fixed at build time, so build with it set
(an `https://` origin, the site from [Hosting](../operations/hosting.md), e.g. `https://<workspace>--neuralgtr.modal.run`):

```bash
cd desktop && NEURALGTR_ACCOUNT_SERVER=https://<workspace>--neuralgtr.modal.run npm run make
```

Without it a packaged build asks for the address the first time you sign in, and a run from source signs in to
`http://localhost:3000` ([Signing in](#signing-in)). The **Desktop builds** workflow reads it from the repository
variable `NEURALGTR_ACCOUNT_SERVER` (**Settings → Secrets and variables → Actions → Variables**).

The **Desktop builds** workflow also makes the x64 Flatpak and Snap, builds and installs the AUR package on Arch from
the Linux zip (and checks its `.SRCINFO`), and runs each Windows package's sandbox once. Besides by hand, it runs on
pull requests that change the packaging (`desktop/forge.config.js`, `desktop/packaging/`, `desktop/native/`, the
build scripts).

- **Linux** packages install the app in `/usr/lib/neuralgtr` with a `neuralgtr` command and a menu entry. The
  `.deb` recommends `bubblewrap` (the [command sandbox](code.md#the-sandbox-on-linux)). Building them needs `fakeroot`,
  `rpm` and `squashfs-tools` (`mksquashfs`, for the AppImage).
- **`libgomp`:** the bundled llama-server needs GCC's OpenMP library, which a slim system doesn't have. The `.deb`, `.rpm` and AUR
  packages ask for it and the Snap brings it. An AppImage and the zip can't ask: there, install `libgomp1` (Debian, Ubuntu) or
  `libgomp` if local models don't start.
- **Every package** carries the [terminal service](code.md#terminal) built for its processor (`resources/bin/ngtr-terminal`,
  `.exe` on Windows): the `make` scripts build it with cargo (`scripts/build-terminal.mjs`), so they need Rust with the
  targets of both processors (`x86_64-apple-darwin` and `aarch64-apple-darwin`; `x86_64-unknown-linux-gnu` and
  `aarch64-unknown-linux-gnu`, plus `gcc-aarch64-linux-gnu` as the arm64 linker on an x64 Linux; the Windows pair
  below). Forge's `packageAfterCopy` hook refuses a package without it. `npm run terminal` builds it for this
  computer, for `npm start` and the tests.
- **Every package** also carries [screen control](code.md#screen-control)'s input helper (`resources/bin/ngtr-input`, `.exe`
  on Windows), built the same way by `scripts/build-input.mjs` with the same Rust targets; the hook refuses a package
  without it too. `npm run input` builds it for this computer.
- **Every package** carries [ripgrep](code.md#search) (`resources/bin/rg`, `.exe` on Windows) for the agent's search:
  `scripts/fetch-ripgrep.mjs` downloads the release pinned in `ripgrep.json` and checks its SHA-256, and the hook refuses a
  package without it. `npm run ripgrep` gets it for this computer.
- **Windows:** each package carries the [command sandbox](code.md#the-sandbox-on-windows) built for its processor
  (`resources/bin/ngtr-sandbox.exe`; `make:win` builds both with cargo, so it needs Rust with the
  `x86_64-pc-windows-msvc` and `aarch64-pc-windows-msvc` targets; Forge's `packageAfterCopy` hook refuses a package
  without it). The installer makes the Start menu and desktop shortcuts (`squirrelEvent` in `desktop/src/policy.ts`
  answers its install, update and uninstall runs). Signing: [Signing on Windows](#signing-on-windows).
- **Flatpak, Snap and AUR** are made from `make:linux`'s packaged app by their own tools, from the files in
  `desktop/packaging/` (versions and names checked by `desktop/src/packaging.test.ts`):

#### Signing on Windows

The app's `.exe` files and the installer are signed with **Azure Artifact Signing** (Microsoft's signing service,
formerly Trusted Signing), the inexpensive way to sign that Windows SmartScreen trusts: about US$10 a month for the
Basic plan, set in the Azure portal. `forge.config.js` signs with it when three settings are there:
`AZURE_ARTIFACT_SIGNING_DLIB` (Microsoft's signtool plugin, the NuGet package `Microsoft.ArtifactSigning.Client`),
`AZURE_ARTIFACT_SIGNING_METADATA` (a JSON file with the account's `Endpoint`, `CodeSigningAccountName` and
`CertificateProfileName`) and `WINDOWS_SIGNTOOL_PATH` (the Windows SDK's `signtool.exe`); the plugin signs in to Azure
with `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID`. A certificate file still works instead
(`WINDOWS_CERTIFICATE_FILE`, a `.pfx`, and `WINDOWS_CERTIFICATE_PASSWORD`). The release build sets all of this up from
repository settings ([Publishing a release](#publishing-a-release)).

**Status (2026-12-09): not set up yet**, so Windows packages are unsigned: SmartScreen warns before the installer runs
(**More info → Run anyway**, as the download page says), and the release build goes on without signing until the
`AZURE_ARTIFACT_SIGNING_ACCOUNT` variable exists. Updates work the same signed or not.

#### Flatpak

`packaging/flatpak/com.neuralgtr.desktop.yml` puts the packaged app on the Electron base app (`org.electronjs.Electron2.BaseApp`
25.08, whose zypak runs Chromium's sandbox inside Flatpak's). Building needs `flatpak-builder` and the Flathub remote
(`--install-deps-from=flathub` fetches the runtime). A coding agent needs the computer's own tools, which a Flatpak
doesn't see (it has the runtime's `/usr`), so the app has the host file system (`--filesystem=host`, `/tmp`) and may
start programs on the computer (`--talk-name=org.freedesktop.Flatpak`): inside the Flatpak, Code's commands, git,
hooks, formatters, MCP servers and the terminal run through `flatpak-spawn --host` with the same trimmed environment
(`desktop/src/code/host-command.ts`), and the command sandbox is the computer's bubblewrap, as with the `.deb`. That
permission lets the app run anything as you. `--talk-name=org.a11y.Bus` lets it ask whether a screen reader is on; without it a
screen reader is told nothing of its window. Until it is on Flathub, the Flatpak is a bundle to install with
`flatpak install NeuralGTR.flatpak`: Flathub's rules don't accept a manifest written with AI tools or a submission made
by one, so that step is the owner's ([decisions.md](../project/decisions.md#2026-11-26-windows-command-sandbox-is-a-restricted-token-flatpak-snap-and-aur-packages)). One difference: the Code terminal ends
when the app quits (its service lives in the app's sandbox), where elsewhere it carries on to the next launch.

#### Snap

`packaging/snap/snapcraft.yaml` (core24) with **classic** confinement, for the same reason: strict confinement can't run
the computer's compilers, package managers and bubblewrap. Build it with `snapcraft pack --destructive-mode` on Ubuntu
24.04 (`make:snap`). The Snap Store reviews classic snaps by hand before they can be published (the owner's step).

#### AUR

`packaging/aur/PKGBUILD` is the Arch package `neuralgtr-bin`: a release's Linux zip for x86_64 or aarch64 unpacked in
`/opt/neuralgtr` with a `neuralgtr` command, a menu entry, `bubblewrap` and `git` as optional dependencies, and
Chromium's `chrome-sandbox` setuid as the `.deb` has it. Publishing it needs the owner's AUR account and a public
download of the release zips (the repository is private): at a release, set `pkgver`, run `updpkgsums` and
`makepkg --printsrcinfo > .SRCINFO`, then push `PKGBUILD`, `.SRCINFO`, `neuralgtr.sh`, `neuralgtr.desktop` and the
repository's `LICENSE` to `ssh://aur@aur.archlinux.org/neuralgtr-bin.git`.

#### Homebrew

NeuralGTR's own tap, the public repository `NeuralGTR/homebrew-tap`, has `ngtr` as a formula (macOS and Linux) and the Mac
app as a cask:

```bash
brew install neuralgtr/tap/ngtr              # ngtr, from npm, with Homebrew's Node
brew install --cask neuralgtr/tap/neuralgtr  # the notarized Mac app, from the GitHub release
```

Both files are kept here, in `desktop/packaging/homebrew/` (`Formula/ngtr.rb`, `Casks/neuralgtr.rb`), and copied to the
tap at each release by the **Release channels** workflow ([Publishing a release](#publishing-a-release)), which writes
them with `desktop/scripts/homebrew.mjs` from the release's `SHA256SUMS.txt`, runs `brew style` and `brew audit
--strict`, and pushes the tap with its deploy key. The copies here are the templates; the tap holds each release's
checksums. Once a release has the native app, the cask is that one's ([Homebrew and winget](desktop-core.md#homebrew-and-winget)). `desktop/src/packaging.test.ts` checks they carry the app's version and a SHA-256, and that the script writes
them right. The formula points at npm's tarball
(the release's own `.tgz`, published by the same workflow). The cask has one zip per Mac processor
(`arch arm: "arm64", intel: "x64"`, `sha256 arm: ..., intel: ...`) and says `auto_updates true`, as Homebrew asks of
apps that update themselves: `brew upgrade` leaves the app to its own updater unless run with `--greedy`. A Homebrew install of `ngtr` knows it is one (`installKind` in
`desktop/cli/upkeep.ts`): `ngtr upgrade` and `ngtr uninstall` say to use `brew upgrade ngtr` and `brew uninstall ngtr`
instead of changing npm's copy behind Homebrew's back. Homebrew's own lists (homebrew-core, homebrew-cask) only take
projects that are already widely used; the tap is how a newer one ships.

#### winget

Windows' package manager installs and updates NeuralGTR from the community repository `microsoft/winget-pkgs`, as the
package `NeuralGTR.NeuralGTR` (`winget install NeuralGTR.NeuralGTR`). The first version was submitted by hand, once
(0.1.1 on 2026-12-10, moved to 0.2.0 the same day; validation passed on 2026-12-11 and it waits for a moderator.
The earlier `Validation-Defender-Error` was winget's own Defender scan colliding with another scan, not a detection;
until a first version is in, the workflow's winget job fails):
the x64 and arm64 `Setup.exe` as a per-user `exe` installer with `--silent`, product code `NeuralGTR`, written with
`wingetcreate new` on Windows or [Komac](https://github.com/russellbanks/Komac) anywhere, which open a pull request
there. After that the **Release channels** workflow
submits each release with `wingetcreate update` (secret `WINGET_TOKEN`); a release with the native app gives that one ([Homebrew and winget](desktop-core.md#homebrew-and-winget)). The installed app still updates itself; winget
sees the new version too.

#### Linux repositories

The `.deb` and `.rpm` update with the system's own updates, as Chrome's, VS Code's and Slack's do: installing either
adds NeuralGTR's package repository, and from then on **Software Updater**, `apt upgrade` or `dnf upgrade` installs
new versions.

| | Repository | Added by the package as |
| --- | --- | --- |
| apt (Debian, Ubuntu) | `https://<site>/linux/apt`, suite `stable`, component `main`, amd64 and arm64 | `/etc/apt/sources.list.d/neuralgtr.sources`, key in `/usr/share/keyrings/neuralgtr.asc` |
| dnf/yum (Fedora, openSUSE's zypper reads it too) | `https://<site>/linux/rpm` | `/etc/yum.repos.d/neuralgtr.repo`, key in `/etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr` |

- **Nothing is hosted besides the release.** The release job signs the repositories' metadata (`apt-ftparchive`:
  `Packages`, `Release`, `InRelease`; `createrepo_c`: `repodata/`, with `repomd.xml.asc`) and the `.rpm` files
  themselves (`rpmsign`), and puts the metadata in the GitHub Release as `apt-…` and `rpm-repodata_…` files
  (`desktop/scripts/linux-repo.mjs`). The website answers every repository path with a redirect to that file of the
  latest stable release that has a repository (`web/src/app/linux/`, `web/src/lib/changelog/linux-repo.ts`, tested). apt and dnf follow the
  redirects and check the signature and every checksum themselves, so the website never holds the key.
- **No package is left out without a word.** apt's lists go by the processor that each package names, not by its file's name, which
  `apt-ftparchive --arch` would want to end in `_amd64.deb`. The script fails when a `.deb` or `.rpm` of the release isn't in its list
  (`desktop/scripts/linux-repo-lists.mjs`).
- **The key:** an OpenPGP signing key without a passphrase, made once by the owner
  (`gpg --quick-gen-key "NeuralGTR packages" ed25519 sign never`). Its public half is committed as
  `desktop/packaging/linux/neuralgtr.asc`, so every package carries it; its secret half (`gpg --armor
  --export-secret-keys`) is the GitHub Actions secret `LINUX_REPO_GPG_KEY`. Each **Desktop builds** run also signs the
  metadata with a throwaway key and checks it, so the step is tried before a release needs it.
- **The packages' scripts** (`desktop/packaging/linux/`): the `.deb`'s `postinst` and the `.rpm`'s `%post` write the
  repository file and key when the package carries them (`resources/linux-repo/`: the key and the site from the build's
  `NEURALGTR_UPDATE_FEED`), and leave an existing file alone. An admin can keep the repository out with
  `add_repository=false` in `/etc/default/neuralgtr`, as Chrome's packages allow. Purging the `.deb` or removing the
  `.rpm` removes both files.
- **Status:** the key was made on 2026-12-09 (fingerprint `3341 4800 0CF3 8845 8097  55A7 3D3E 806A 4975 3252`), so
  packages from 0.2.0 on carry the repository. Packages built without the key (0.1.x, or a build without
  `desktop/packaging/linux/neuralgtr.asc`) carry none, and the app says when a new version is out.

- **One web build for every processor:** the bundled web app is built with images unoptimized
  (`NEXT_IMAGES_UNOPTIMIZED=1` in `desktop/scripts/build-web.mjs`) and without `sharp`, the only native module it
  had, so the same files serve the x64 and arm64 apps.
- **No website in it:** the bundled server answers the website's and the docs site's addresses with the chat, so the pages Next
  prerendered for them in every language are left out (`desktop/scripts/without-site.mjs`): 114 MB instead of 418 on 2026-12-24. The
  native app's packages take the same files.

#### Nothing is written into the app

The bundled server keeps refreshed pages in memory only (`NEXT_KEEP_CACHE_IN_MEMORY=1` in
`desktop/scripts/build-web.mjs`, Next's `isrFlushToDisk`). Next would otherwise save them next to its own files, inside
the installed app, and on macOS an added file breaks the app's signature: `codesign --verify --deep --strict` fails after
the first run, and the system or a security tool may take the app for a modified one. The build stops if the setting is
missing. Anything the app saves belongs in `<userData>`.

The bundled
server's other settings come from `<userData>/neuralgtr.env`, from `web/.env.local` while developing, or from the
environment the app was launched with; only `NEURALGTR_*` keys are read. Hosted models need none of them: they come
from the service ([Hosted models](#hosted-models)). Signed builds:
`APPLE_SIGN_IDENTITY="Developer ID Application: ..." APPLE_API_KEY=... APPLE_API_KEY_ID=...
APPLE_API_ISSUER=... npm run make` (an App Store Connect API key), or instead of the three `APPLE_API_*`,
`APPLE_KEYCHAIN_PROFILE=<name>` for a login saved once with
`xcrun notarytool store-credentials <name> --apple-id <apple id> --team-id <team id>` (it asks for an app-specific
password from account.apple.com and keeps it in the keychain).

On a Mac, sign local packages too (`APPLE_SIGN_IDENTITY` alone is enough; notarization stays off). An unsigned
package is signed ad hoc, so every rebuild looks like a new app to macOS. The keychain then refuses it the
**NeuralGTR Safe Storage** item an earlier build made (`errSecAuthFailed` in the log). The app can't use the keychain,
so it keeps the account session, MCP secrets and paired phones only until it quits, and This-device provider keys in
the window's storage as a browser does.

## Native feel

The app should feel like a Mac app, not a web page in a frame:

- **Title bar:** `hiddenInset` with the traffic lights in the sidebar's top row; the top rows of the
  sidebar and the chat drag the window (`data-titlebar`, `-webkit-app-region`). The page leaves room
  for the lights (`html[data-desktop="darwin"]` rules in `web/src/app/globals.css`); the app shows no brand
  logo (the window, menu and Dock already say NeuralGTR), and page headers such as Settings start right of them
  (`data-titlebar="page"`). On Windows and Linux the window has no frame and the system's
  minimize/maximize/close buttons sit over the top right (`titleBarOverlay`); the top rows leave
  150px for them.
- **Sidebar:** its colour is mixed with the page's own background, which lets no desktop through (`html[data-desktop] .bg-sidebar` in
  `globals.css`).
- **Menus** (`desktop/src/menu.ts`): the app menu (About, Check for Updates…, Settings ⌘,), File
  (New Chat ⌘N, New Window ⇧⌘N, New Private Chat, Search Chats ⌘K, Open Code ⌘⇧C, New Tab ⌘T, Close Tab ⌘W, Reopen Closed Tab ⇧⌘T, Close Window ⇧⌘W), Edit,
  View (Toggle Sidebar ⌘B, zoom, full screen), Window (Next Tab ⌃Tab, Previous Tab ⌃⇧Tab), Help
  (Keyboard Shortcuts, Troubleshooting: [logs, a bug report, profiles](../operations/troubleshooting.md)). Items for shortcuts the page already handles show their key, [the user's own](web.md#keyboard-shortcuts) if they changed it, without taking
  it; clicks reach the page as `neuralgtr:<command>` events (`web/src/lib/desktop/desktop-app.ts`). Every item, and the
  tray, is in the app's language, also the ones Electron would name in English.
- **Right-click menu:** spelling suggestions, cut/copy/paste, open or copy a link, Look Up.
- **No web-page behavior:** no rubber-band scrolling or pinch zoom, the arrow cursor on controls,
  no text selection on buttons, menus and the sidebar.
- **Window state** (every window's size, position, maximized and session tabs) remembered in `<userData>/window-state.json`
  ([Windows](#windows)).
- **Wording:** "stays on this computer" instead of "in this browser" (`useIsDesktopApp`).
- **Keeping the computer awake:** see [below](#keeping-the-computer-awake).

The page learns it is in the app from `window.neuralgtrDesktop` (the preload, `desktop/src/preload.cts`),
which `DESKTOP_SCRIPT` turns into `<html data-desktop="<platform>">` before first paint.

### Keeping the computer awake

**Settings → General → This computer → Keep this computer awake** (desktop only; `web/src/components/chat/keep-awake-row.tsx`,
`desktop/src/keep-awake.ts`, rules in `desktop/src/keep-awake-rules.ts`): a long Code task or a model download shouldn't
stop because the computer went to sleep.

| Choice | While NeuralGTR works | Otherwise |
| --- | --- | --- |
| **While NeuralGTR works** (default) | the system stays awake; the screen may turn off | sleeps as usual |
| **While it works, screen on too** | the system and the screen stay on | sleeps as usual |
| **Off** | sleeps as usual | sleeps as usual |

"Working" is a Code turn running (in any session, automations included) or a local model loading, answering or
downloading. Each part tells the main process by name (`setWorking`), and Electron's `powerSaveBlocker` is held only
while at least one is working, so an idle app never keeps the computer up. Closing a laptop's lid still puts it to
sleep: no app can stop that. The choice is kept in `<userData>/keep-awake.json`. [Local Anywhere](local-anywhere.md)
has its own **Keep this computer awake** switch, for waiting while other devices are connected and nothing is working yet.

## Windows

There is one **main window**, with chats, settings and Code, and any number of **Code windows** beside it (up to 10 windows in
all), so sessions can sit next to each other or on another screen.

- **Opening one:** **File → New Window** (⇧⌘N), or the arrow button at the end of the [session tabs](code.md#session-tabs)
  to take the open session along. A tab moves to any other window from its **⋯** menu. A session is a tab in one window
  only, so its message box and approvals are never in two places: opening it elsewhere shows the window it is in.
- **A Code window** has the projects, the tabs and the Inspector. **Chats and settings** at the top of its sidebar brings the
  main window forward. It never loads or saves chats: a window keeps the whole chat list in memory and saves it whole,
  so two of them would overwrite each other's. That is why only Code opens in more windows.
- **Closing and quitting:** ⌘W closes the tab, and the window once there is none; ⇧⌘W closes the window. Its sessions stay in the
  sidebar. Quitting remembers every open window, where it was and its tabs, and the next start brings them back; a
  window whose screen is gone opens on one that is there. A window closed while others were open doesn't come back; the last one
  closed does.
- **Tray, notifications, a second start:** the app keeps running in the tray only once all windows are closed
  (`src/lifecycle.ts`). A notification opens its session in the window that has it, else in the main one. Starting the
  app again brings the last used window forward.
- **The window buttons** on Windows and Linux are drawn by the system over the page, so each page tells its window whether its
  theme is dark (`windows:look`), whatever the system's own setting.
- **The same lockdown for all** ([Security](#security)): `createWindow` in `src/main.ts` makes every one. The preload tells the
  page which kind it is; what a window may do is decided in the main process, from the window that sent the call.
- `src/windows-machine.ts` has the rules (pure, tested), `src/windows.ts` the windows and the `windows:*` calls.

## Startup

Opening the app should answer the click at once (`start()` in `desktop/src/main.ts`):

1. The window opens straight away, before anything else. Until the chat is ready it shows the window's background
   (the sidebar material on a Mac, the theme's colour elsewhere).
2. Meanwhile the main process sets up the network settings and the team policy, starts the bundled web server and asks
   its smallest route (`/api/version`) every 25 ms until it answers.
3. Then the helpers start (menus, Code's host, local models, updates) and the window loads the chat.

Measured on an Apple silicon Mac (2026-12-06, warm launches): the window shows about 0.35 s after the click and the
chat about 1 s after. Before this order the window stayed hidden until the chat was drawn, at about 1 s. The first
launch after an install takes a few seconds longer while macOS checks the new app. Most of the rest is Electron and
Chromium starting; a Rust shell (Tauri) would start a little faster but draw with each system's own web view, so the
app stays on Electron (docs/project/decisions.md, 2026-12-06).

### A window that stays at its loading screen

A page can stay at its loading screen for good, and nothing in it can notice. Handover trials in 2026-12 showed two causes:

- A script didn't come, for example because the computer's network changed while the page loaded (`net::ERR_NETWORK_CHANGED`,
  also for a server on the same computer).
- A script came at a bad moment and React repeated one step without end. Since 2026-12-30 nothing in the page's `<head>` waits
  for a script, which ended that ([Nothing in head waits](web.md#nothing-in-head-waits)).

Two things help with whatever is left:

- What the window only reads from the bundled server is asked again when no answer comes, twice at most (`askServer` in `src/policy.ts`).
- A window still at its loading screen 10 seconds after its page came loads it again, once, without the cache (`src/start-again.ts`).

`main.log` says when either happens, and for a request also why.

## Updates

Status (2026-12-10): built for every system; live from 0.1.1, with the rollout over a week from 0.2.0. Version 0.1.0
was built without a feed and doesn't update itself: its users download a newer version once, by hand.

How it works (`desktop/src/updates.ts`):

- **Feed:** the website serves it, built from the latest stable GitHub Release that has this app's update files, so that copies
  still find the last version once releases carry only the native app ([desktop-switch.md](desktop-switch.md)) (`web/src/app/updates/desktop/`, the
  rules in `web/src/lib/changelog/update-feed.ts`, tested): no storage bucket, nothing to upload besides the release
  itself. The feed's address is fixed when the app is built, `NEURALGTR_UPDATE_FEED=https://neuralgtr.com/updates/desktop`
  (written to `dist/build-info.json` by `scripts/build-info.mjs`, the repository variable of the same name for the
  **Desktop builds** workflow). It must be https (`updateFeedUrl` in `src/policy.ts`, tested). Builds without it, and
  runs from source, don't update themselves. The same build step takes `NEURALGTR_ACCOUNT_SERVER` (the account
  service's address the sign-in box starts with, [Signing in](#signing-in)).

  | System | The app asks for | The feed answers |
  | --- | --- | --- |
  | every system | `<platform>-<arch>/latest.json` | the newest version, its name, its release page and the day it was published; once there is a release of the native app, its version and page (`native`); on Linux also the AppImage and `SHA256SUMS.txt` |
  | every system | `<platform>-<arch>/notes.json?v=<version>` | the notes of the newest stable releases up to that version, newest first ([What's new after an update](#whats-new-after-an-update)) |
  | macOS | `darwin-<arch>/RELEASES.json?v=<version>` | Squirrel.Mac's JSON, pointing at the release's `NeuralGTR-darwin-<arch>-<version>.zip` (the universal zip for releases that only have one) |
  | Windows | `win32-<arch>/RELEASES`, then the package it names | the release's `RELEASES-<arch>`, then a redirect to `NeuralGTR-<version>-<arch>-delta.nupkg` (only the changes) or `-full.nupkg` |

  A universal Mac app asks with the processor it runs on, so its next update replaces it with that processor's app; an
  Intel build running under Rosetta on Apple silicon asks for `darwin-arm64` (`app.runningUnderARM64Translation`) and
  becomes native the same way. A pre-release is never offered. GitHub unreachable is a 503, so the app tries again at its next check.
- **macOS and Windows** update themselves through Electron's `autoUpdater` (Squirrel.Mac, which only accepts updates
  signed with the same Developer ID, and Squirrel.Windows, which the Windows installer already is). The download
  happens in the background, then a "Restart Now / Later" prompt, so a running task is never cut off without asking.
  On Windows Squirrel downloads only what changed: each release build makes a delta package against the release the
  feed offers at the time (`remoteReleases` in `forge.config.js`), and a copy one version behind fetches that instead
  of the whole app. Only a version tag's build does this (`NEURALGTR_SQUIRREL_DELTA=1`, set by the workflow): a build
  by hand or on a pull request still has the live release's version, so it makes the full package alone.
- **Linux**, by how the copy was installed (`linuxInstall` in `desktop/src/update-machine.ts`):

  | Copy | How it updates |
  | --- | --- |
  | AppImage | downloads the new AppImage beside itself, checks it against the release's `SHA256SUMS.txt`, swaps it in and offers **Restart Now**; when its folder can't be written to, it says a new version is out instead |
  | `.deb`, `.rpm` with our repository | the system's own updates ([Linux repositories](#linux-repositories)); **Check for Updates…** says so |
  | Snap from the store | the store, once it's published there |
  | anything else (a zip, a package without the repository, a Snap or Flatpak from a release's file, the AUR's) | the app says once per version that a new one is out, with **Download** opening its release page |
- **Staged rollout:** a new version reaches the copies over its first days, as Chrome's and Sparkle's phased updates
  do. Each copy picks a random group from 0 to 6 once and keeps it in `update-group.json` in its data folder (never
  sent); group N is offered a release after N sevenths of the rollout (`heldByRollout`). The rollout's length comes from
  the feed (`rolloutDays` in `latest.json`), set in the [admin console](admin.md#desktop-update-rollout): 7 days by
  default, 0 for everyone at once, and **Release to everyone now** ends one release's rollout; a feed that doesn't
  say, and copies on 0.4.0 or older, take 7 days. **Check for Updates…** skips the wait. **To stop a bad release**, mark it as a pre-release on GitHub: the feed then offers the release before
  it again (copies that already installed it stay on it until the fix, the next PATCH).
- **Lifecycle:** one state machine (`desktop/src/update-machine.ts`: off, idle, checking, downloading, ready, error;
  tested), driven by `desktop/src/updates.ts`. A check records who started it (the app itself, the menu or Settings),
  which decides whether it skips the rollout and whether it answers in dialogs.
- **When:** the first check 10 seconds after launch, then every 4 hours. **Check for Updates…** in the app menu (File
  menu on Windows and Linux) checks now and says when the app is up to date.
- **Settings → About** shows the same state in the window, live: the version, up to date and when it last checked,
  checking, downloading, a failure with its reason, **Restart to update** once one is ready, and a newer version this
  copy hasn't got (still held by the rollout, with **Get it now**; or one it can't install itself, with **Download**).
  Its **Check now** skips the rollout like the menu's, but answers in the page instead of dialogs. The page asks the
  main process through `updates:status`, `updates:check` and `updates:restart` and hears `updates:changed`
  (`web/src/lib/desktop/update-status.ts` checks what arrives and picks what the row says). On Windows and Linux,
  **Help → About NeuralGTR** opens it; on macOS the app menu has the system's About panel.
- **Safety:** the feed is HTTPS only, and only ever hands out files of the repository's own release on github.com;
  Squirrel.Mac checks the code signature before installing, so a tampered zip is refused.
- **Privacy:** the check sends only the app version and system in the URL, no identifiers, and nothing of it is stored.
  The download itself comes from GitHub. Apart from it, once a day the app sends an anonymous count that it was used
  (`desktop/src/install-count.ts`, [App installs](analytics.md#app-installs)), which **Settings → Your data → Share usage
  statistics** turns off; the main process keeps that choice. The privacy policy describes both.

### What's new after an update

The first time the app opens on a new version, it shows what changed in a **What's new** dialog: every release since
the version that ran before, newest first, each with its title, day and notes as written on GitHub (they are the
[changelog](web.md#changelog)), with **Full changelog** and **Got it**. It shows once per version.

- **Which notes:** the main process keeps the version last seen in `whats-new.json` in the app's data folder
  (`whatsNewSince` in `desktop/src/update-machine.ts`, tested). A fresh install records its version at once and shows
  nothing; a copy updated from a version without the dialog (it has a rollout group but no record) shows only the new
  version's notes. Up to 10 releases are listed; the rest are in the changelog.
- **Where they come from:** the feed's `notes.json`, asked with only the running version like every other check; the
  app keeps the releases since the version it had before (`pickWhatsNew`), so that version never leaves the computer.
  Offline or a failed answer shows nothing and asks again at the next launch; an answer with no release to show is
  recorded as seen.
- **In the native app** the same module (`desktop/src/whats-new.ts`) answers, from the notes beside the address its copies are
  [counted](desktop-core.md#updates) at, and `ngtr-app/src/whats_new.rs` draws the dialog. It waits for the offer to copy the earlier app's data too.
- **In the page:** it asks `updates:whats-new` when the window opens (`web/src/hooks/use-whats-new.ts`, the answer
  checked by `parseWhatsNew` in `web/src/lib/desktop/whats-new.ts`, which the main process uses for the feed's reply
  too), shows `components/chat/whats-new-dialog.tsx` (loaded only when there is something to show, notes drawn like a
  reply), and closing it sends `updates:whats-new-seen`, which records the running version. It waits while the first-run
  dialog is open, and feature tips wait for it.
- Builds without a feed and runs from source never show it.

### Publishing a release

Releases are built, signed and gathered by CI, as large apps do; the owner writes the notes and presses **Publish**.

1. Bump `version` in `desktop/package.json` and the packaging files in one `Release vX.Y.Z` commit (AGENTS.md, Versions
   and releases), push it (`git push origin main`), and once CI has passed on it, tag it:
   `git tag vX.Y.Z && git push origin vX.Y.Z`.
   Before it, turn the website comparison's **In the next release** cells for what this release ships into ticks
   (`COMPARE` in `web/src/components/site/content.ts`, docs/product/web.md#website).
2. The tag starts **Desktop builds** (`.github/workflows/desktop-builds.yml`), which first checks that CI passed on `main`
   for that commit and builds nothing if it didn't (if CI was still running, choose **Re-run all jobs** once it passes): every system's packages, the Mac apps
   signed and notarized, the Windows ones signed once [signing on Windows](#signing-on-windows) is set up, ngtr packed,
   the `.rpm` files and the [Linux repositories](#linux-repositories)' metadata signed, then `scripts/release-assets.mjs`
   names every file the way the feed reads it, with `SHA256SUMS.txt`, and a **draft** release holds them all with
   GitHub's generated notes. A tag that doesn't match `desktop/package.json`, or Mac signing secrets that are missing,
   stop it before anything is published.
3. Rewrite the draft's notes for users (they are the public changelog and the app's **What's new** dialog) and **Publish** it. From then on the feed offers
   it, in stages over a week ([Updates](#updates)), and the download links and Linux repositories serve it.
4. Publishing starts **Release channels** (`.github/workflows/release-channels.yml`): ngtr's `.tgz` from the release
   goes to npm through trusted publishing (with provenance), the Homebrew tap gets the new formula and cask
   ([Homebrew](#homebrew)), and winget gets a pull request ([winget](#winget)). Homebrew and winget run only when their
   secret exists; **Run workflow** with the tag runs them again.

npm needs no secret: `@neuralgtr/ngtr`'s settings on npmjs.com name this repository and `release-channels.yml` as its
**trusted publisher**, so the workflow signs in with its own short-lived OIDC token.

The repository settings these use (**Settings → Secrets and variables → Actions**):

| Name | Kind | What |
| --- | --- | --- |
| `NEURALGTR_UPDATE_FEED`, `NEURALGTR_ACCOUNT_SERVER` | variables | fixed in every build ([Updates](#updates), [Signing in](#signing-in)) |
| `APPLE_CERTIFICATE_P12`, `APPLE_CERTIFICATE_PASSWORD` | secrets | the Developer ID Application certificate with its private key, exported as `.p12` and base64-encoded, and its password |
| `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | secrets | an App Store Connect API key for notarization (the `.p8` base64-encoded) |
| `AZURE_ARTIFACT_SIGNING_ENDPOINT`, `AZURE_ARTIFACT_SIGNING_ACCOUNT`, `AZURE_ARTIFACT_SIGNING_PROFILE` | variables | the Artifact Signing account (optional until it exists) |
| `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID` | secrets | an Azure app registration with the **Artifact Signing Certificate Profile Signer** role |
| `LINUX_REPO_GPG_KEY` | secret | the Linux repositories' signing key ([Linux repositories](#linux-repositories)) |
| `HOMEBREW_TAP_DEPLOY_KEY` | secret | the private half of an SSH deploy key with write access, added to `NeuralGTR/homebrew-tap` |
| `WINGET_TOKEN` | secret | a classic GitHub token with `public_repo`, for winget's pull requests |

A local build is still possible for testing ([Builds](#builds)); `npm run release:assets -- <artifacts folder>` gathers
files the same way when a run's artifacts are downloaded by hand.

The native app can go into the same draft. That is off, and has settings of its own ([In a release](desktop-core.md#in-a-release)).

## Signing in

Status (2026-11-26): built. The app works as a guest with no account; signing in adds account sync and scheduled
chats from the hosted NeuralGTR service (or your own server).

**Sign in** in the account menu opens the browser on the service at once, the way native apps sign in with OAuth
(RFC 8252 with PKCE, `desktop/src/account.ts` driving `desktop/src/account-rules.ts`):

1. The app listens on a free port on `127.0.0.1`, makes a secret (the verifier) and opens
   `/link?port&state&challenge&name` on the service, where `challenge` is the SHA-256 of the secret.
2. You're signed in there already (or sign in, and come back to the same page). It says **{device} will sign in as
   {email}**; choose **Continue** (or **Use another account**).
3. The service sends the browser to `http://127.0.0.1:<port>/callback` with a one-time code, and the app trades the
   code and its secret (`POST /api/auth/device/token`) for an ordinary product session, listed under the account's
   devices as NeuralGTR Desktop with its system. The app comes to the front, signed in.

Meanwhile the app's dialog only says **Finish signing in in your browser**, with **Open the page again** and
**Cancel**; it gives up after 10 minutes. There's no code to compare: a link someone else made and sent you sends the
code to your own computer, where it's useless without their secret. The code lasts 2 minutes, is used once, and only
its hash is stored.

The service is the one the app was built with (`NEURALGTR_ACCOUNT_SERVER`); a run from source without it uses the local
dev server, `http://localhost:3000`, and a packaged build without it asks once. **Use another server** in the dialog
takes another address (`https://` only; a run from source also takes `http://localhost` and `http://127.0.0.1`).
A run from source and the installed app share the data folder, so the installed app ignores a saved sign-in to a
local `http://` server (`accountOrigin` in `desktop/src/account-rules.ts`) and starts signed out instead of sending
its account requests to a dev server.

When the app is signed in but the service doesn't answer who is signed in (it's down, unreachable or failing), the
account menu says so, **Signed in as {email}, but {host} isn't answering**, with the reason and **Try again**, rather
than offering to sign in again; nothing syncs until it answers, and **Scheduled** says the same.

The session token is kept encrypted with the system keychain (`safeStorage`, `account.bin` in the app's data folder)
and never reaches the page. Without a keychain the app still signs in, but keeps the session only until it quits, and
the dialog says so.

Once signed in, the main process forwards only the account requests (`accountRoute` in `web/src/lib/accounts/features.ts`:
who is signed in, the account's provider list `/api/providers`, `/api/sync`, `/api/schedules*`, shared chats
`/api/shared*`, reports and the account page's `/api/account*`) to the service with the token as its cookie,
and strips any `set-cookie` from replies; when a password or two-step change rotates the session, it keeps the new
token from that reply so the app stays signed in. Share links point at the service, where other people open them. Chats and
tools stay on the bundled server; its calls to the hosted models go to the service through the relay, with the session
([Hosted models](#hosted-models)). Signed out, **Scheduled** still shows in the sidebar and offers to sign in,
since schedules run on the account's server. Signing out in the page revokes the session on the
service and forgets the token, and the chats, projects, memories and settings that came from the account are removed
from the app ([sync.md](sync.md#signing-out)); a session the service ended (401) signs the app out the same way.
The account's sections are in **Settings**: profile, password, two-step, devices, usage, export and deletion
all work there. Adding a passkey and connecting Google open the browser, since both belong to the service's site. An account
made with Google has no password, so the changes that need a fresh Google sign-in (email, two-step, passkeys, deleting
it, disconnecting Google) are made on the service's site too; Settings links there.

Code sessions and automations don't sync: they belong to the computer they run on ([sync.md](sync.md#what-syncs)).
To use them from elsewhere, see [remote control](remote.md).

### Your account's providers

Status (2026-11-28): built. Providers you connected to your account (in the web app or here) show in the model
pickers of chats and Code, next to the ones kept on this computer. Their keys stay encrypted on the service and
never come to the app ([providers.md](providers.md#where-keys-are-kept)), so the bundled server can't call the
provider itself. Instead:

1. At launch the main process listens on a free port on `127.0.0.1` with a per-launch secret (`startRelay` in
   `desktop/src/account.ts`) and gives both to the bundled server, set last in its environment
   (`NEURALGTR_ACCOUNT_RELAY`, `NEURALGTR_ACCOUNT_RELAY_SECRET`), so nothing else on the computer can use it.
2. The bundled server lists the account's connections from it (no keys; cached 60 s, cleared when you add, edit or
   remove one) as connections `where: "relay"` (`web/src/lib/server/providers/relay.ts`).
3. A chat, a model list, Test connection, a picture or a video for one of them goes to the relay, which sends it on to
   the service's `POST /api/providers/relay` with your session. The service makes the request with the key and passes
   the provider's reply back as it came, streamed. It stores nothing asked or answered; it's rate-limited per account
   (240 a minute) and pictures and videos count toward the same daily caps as in the web app.

Signed out, offline or turned off (below), the list is just empty: hosted models, local models and this computer's own keys
keep working. A connection that was removed from the account answers **This provider isn't in your account any
more.**

### What goes through your account

Each thing that uses the service can be turned off for this app in **Settings → Your data → Through your account**,
so nothing of that kind leaves the computer (a browser has the same switches,
[accounts.md](accounts.md#through-your-account)): **Your account's providers**, **Sync**, **Scheduled chats** and
**Shared chats** (shared chats and projects, and Code session links). All are on after signing in. The main process keeps the choice (`account-features.json` in the
app's data folder) and enforces it: a request for a feature that's off gets a 403 saying so, whatever the page sends,
and the relay lists no providers. With **Shared chats** off, the **Share** buttons are hidden and **Share link…** says it's off; with **Sync** off,
nothing syncs, as when signed out, and connectors can't be kept in the account
([Where a connector is kept](connectors.md#where-a-connector-is-kept)).

## Security

- **The local server answers only the app's window.** `web/src/lib/surface.ts`
  (`desktopRequestAllowed`): the host must be loopback (no DNS rebinding) and the request must carry
  the `x-neuralgtr-desktop` header holding a 256-bit secret made fresh at each launch. Only the main
  process adds it, when it forwards the window's `neuralgtr://app` requests, so other programs and web
  pages on the machine get 403. Public images (icons, brand) are served without it, since Next's
  image optimizer fetches them itself.
- **No admin console** on the desktop surface (`productOnly`): `/admin` and `/api/admin/*` are 404,
  and `adminHandler` refuses there as the second layer.
- **Locked-down windows** (every one alike): sandboxed renderer, context isolation, no Node, no `<webview>`, no new
  windows; links to other sites open in the browser (web and mail links only), navigation away
  from the app is blocked.
- **Permissions:** the microphone (audio only, never the camera), location, notifications and
  clipboard writes, for the app's own pages only; everything else refused.
- **Fuses:** no `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no inspector flags, cookie encryption,
  asar integrity checks, app code loaded only from the asar.
- **The bridge:** the preload exposes only allowlisted channels, and the main process checks every
  call itself: the sender must be the app's own page (`isAppUrl`), projects are named by id (the
  page never passes a folder path to act on), and every path is resolved inside the project
  (symlinks too) before it is read or written.
- **Computer access** ([Computer access](code.md#computer-access)): on in the desktop app; every command or file
  outside the project is asked about in a native dialog from the main process, and keys and credentials
  stay blocked.
- **Agent commands and local models** start with an allowlisted environment (`commandEnv`): no
  provider keys, tokens or `NEURALGTR_*` values reach them.

## The coding agent

NeuralGTR Code has its own page: [code.md](code.md).

## First run

The first time the desktop app opens it asks **Where should your chats run?**
(`web/src/components/chat/welcome-dialog.tsx` over `web/src/hooks/use-first-run.ts`, saved as `neuralgtr.setup`, so earlier installs see it once too):

| Choice | What happens | Where messages go |
| --- | --- | --- |
| **On this computer** (recommended) | One click gets the best model for this computer and starts it, then the dialog closes into a chat with it (below) | Nowhere: they stay on the computer |
| **With your own API key** | Opens Settings → Models to connect a provider | That provider, under its terms |
| **NeuralGTR's hosted models** | Closes; chats use the hosted default | Our servers, to be answered (no training, no message text in logs) |

Closing it without a choice is the same as the hosted one. Whatever is picked, the model button under the
message box names where each chat goes ([Model picker](web.md#model-picker)).

**On this computer in one click** (`firstRunPick` and `runFirstRun` in `web/src/lib/models/local-models.ts`, the
dialog's lifecycle in `web/src/lib/models/first-run-machine.ts`): the card names what it will do, read from the
computer's memory and GPU ([Local models](local-models.md)):

- a model already here that fits, or one Ollama or LM Studio has: **Starts** it;
- else the best recommended model that fits (`top` in `suggestions`), at the size picked for this computer:
  **Gets** it (its size in GB on the card), then starts it.

The dialog stays open with the download's progress, then **Starting…**, and closes into the chat with the model picked
(`takeStartedModel`). It can be closed at any time: the download goes on in the header's **N models running**, and the
model is still picked when it runs. A failure stays on the card in plain words, and a click tries again. A model here
that may not fit is never started on its own (on a computer short of memory that can stall everything). When there is
nothing to do in one click (no llama-server, a download already running, or no recommended model fits), the card
opens Settings → Models instead, as before. No account and no settings are needed.

## Local models

Local models have their own page: [local-models.md](local-models.md).

## Hosted models

Status (2026-12-09): built. The app gets NeuralGTR's hosted models from the service it uses (the one it was built
with, `NEURALGTR_ACCOUNT_SERVER`, or the one you signed in to), the way `ngtr` and the browser extension do. It never
calls the GPUs itself and holds no key for them, so its model list is always the web's, and the same limits apply.

1. The bundled server's one model server is the main process's loopback relay, `<relay>/hosted` (`serverEnv` in
   `desktop/src/policy.ts`), with the relay's per-launch secret as its API key. Its model list, routing and chats work
   as with any model server (`web/src/lib/server/models.ts`); chats, prompts, search and tools still run in the app.
2. The relay (`relayHosted` in `desktop/src/account.ts`) sends the model list and chat completions on to the service's
   `GET /api/hosted/v1/models` and `POST /api/hosted/v1/chat/completions`, with your session when you're signed in
   and without one when you're not, and streams the reply back. A model server's wake call (`/hosted/health`) is
   answered by the relay: the service wakes its GPUs when a chat comes.
3. **Web search** goes the same way (`POST /api/hosted/v1/search`) when no engine is chosen
   ([search.md](search.md#in-the-desktop-app)).
4. The service (`web/src/app/api/hosted/`) answers only for its own models (an `ext:` id is refused) and holds them
   to the same limits as the web app's chats (`gate`, [accounts.md](accounts.md#usage-allowance)): signed in, your
   account's allowance; signed out, the guest allowance of your address. A streamed request is a message (a step after
   a tool result); one that isn't streamed (a title, a memory update, a search plan) is held to the allowance and
   charged its model time, but isn't counted as a message. The service's content setting applies, and the picker
   tags those models as it does on the web.

When the service can't be reached the picker shows only the models on this computer and your own keys, and a chat
with a hosted model says **NeuralGTR's hosted models can't be reached**. A packaged build that has no service set
answers that it needs one to sign in to. Over the allowance, the service's own message comes through, with its
`Retry-After`. An error page from a proxy in front of the service becomes **{host} didn't answer (HTTP {status})**,
never the page itself.

`NEURALGTR_API_URLS` (in `<userData>/neuralgtr.env`, `~/Library/Application Support/NeuralGTR/neuralgtr.env` on
macOS, or the environment the app was started with; the shell wins) still points the app at model servers of your own
instead, with `NEURALGTR_API_KEY` for them. A run from source doesn't take these two from `web/.env.local`
(`WEB_ENV_SKIPPED`): it reaches the hosted models through the local dev server, as a release does through the
service.

Same picker and rules as the web app: the app always shows which provider a task goes to, and
external models follow their providers' rules.

## Moving to the native app

Once the [update feed](#updates) names a release of the native app, the newest version of this app says above the message box that the new
NeuralGTR is here, with one button, **Move to the new NeuralGTR** (`desktop/src/new-app.ts`). Before there is such a release, nothing of this shows,
in any version. A version that has an update to take takes it first. What the feed said is kept in `new-app.json` in the app's data folder, so it holds
without a network too, and a feed that no longer names one takes it back.

- **On a Mac,** the copy is made first, then the release's page opens to download the new app, which can take this one's place. While an update of this
  app is being checked for, downloaded or ready, the move waits, as that update would be put where the new app may be.
- **On Windows and Linux** both apps stay, each in its own folder. The new one has to be there to take the data, so the first press opens the
  release's page when it isn't seen on this computer, and the next press goes on. This app's windows are then named **NeuralGTR (earlier version)**
  (`app.setName` stays as it is, as the data folder and the keychain's entry follow it).
- **Once everything is copied** this app no longer updates itself; the dialog says so before, and Settings → About after. It goes on reading the feed, and
  says when a newer version of itself is out (owner, 2026-12-27), as one may be a security fix: once per version and launch in a dialog, and in
  Settings → About, both with **Download**. Nothing is downloaded or put in place without that press, and on a Mac it says to open it from Downloads. On
  Linux a package's own repository or store still updates it. A feed that names no native release any more doesn't undo the move. A copy that fails or is stopped changes nothing: updates go on. While one is made no check
  starts, and one that was due runs afterwards. This app never installs or removes an app.
- **The page it opens** is the native app's release of the version the feed names, in our own repository. Any other address counts as no release.

**Settings → Your data** has the same button, also while the new app is on this computer without a release. The Flatpak can't see that, as Flatpak hides
the other apps' folders, so it has the button only once the feed names a release, and a press there opens that page first. A native dialog asks first and names what is copied; then this app gives its chats,
settings and Code sessions to the native one and keeps all of them. Nothing else starts it. The native app then takes the downloaded models from this app's
folder, as the same files ([desktop-core.md](desktop-core.md#models)). On a Mac the copy waits in a private file in this
app's data folder, until it was added, **Delete the copy** is pressed, or for 7 days
([desktop-core.md](desktop-core.md#the-whole-handover) has what is copied, how, and who could take part).

## Privacy

New promises, each to be marked in [direction.md](direction.md) only once true:

- Code stays on the user's machine unless they choose a hosted model; with a local model nothing
  leaves it.
- No telemetry of prompts, code or file names. Crash reports only with consent, without content.
- The app shows which provider each task goes to.

## Distribution

- Developer ID signing, hardened runtime, notarization, Apple silicon and Intel builds ([Builds](#builds)). The
  owner has the Apple Developer Program.
- Outside the Mac App Store: its sandbox doesn't fit an agent that runs shell commands, and the App
  Store Review Guidelines then don't apply. The Apple Developer Program License Agreement still
  does. *Verify* its current terms and record them in [decisions.md](../project/decisions.md), as AGENTS.md
  requires for a new platform.
- Every bundled executable (llama-server and its libraries, the terminal service, the input helper, the sandbox helper) signed and notarized with the app.
- Auto-update from our own feed, which the website builds from the latest GitHub Release ([Updates](#updates)).
- Model weights downloaded on demand, never bundled.

### Installing on a Mac

A Mac app opened from **Downloads** or a disk image runs from a read-only, randomised copy: it can't update itself
and isn't in Launchpad. So the first time the packaged app opens outside **Applications**, it offers to move itself
there (`desktop/src/install-place.ts`), as Mac apps downloaded from the web do. **Move** replaces an older copy in
**Applications** (macOS asks for permission if the folder needs it) and opens the app again from there; **Not Now**
is remembered and the app doesn't ask again. It never replaces the native app, which is `NeuralGTR.app` too: once that is in **Applications**
or was opened on this Mac, nothing is asked, and this app runs from Downloads.

## Phases

1. **Shell:** done: the shell, the surface, the icon, packaging, native feel, the update system.
   Left (owner): a signed and notarized build, the feed's storage. Sign-in and sync with the hosted service, and
   [hosted models](#hosted-models) from it, are done.
2. **Coding agent:** done: the Code workspace, tools, macOS sandbox, checkpoints, plan mode,
   permissions, review and commit, skills (built in, made, imported and exported in the app),
   Code in the chat shell, Settings → Code, [hooks](code.md#hooks), [MCP servers](code.md#mcp-servers), the [terminal](code.md#terminal). Left: the rest of the
   [target](code.md#target-as-capable-as-the-best-coding-agents) (
   worktrees, pull requests, headless mode).
3. **Local models:** done: add, download, start, stop, remove; in the picker.
4. **Windows and Linux:** done: frameless windows with the system's buttons, x64 and arm64 builds, the Windows
   installer, `.deb`, `.rpm`, AppImage, Flatpak, Snap and the AUR package, the command sandbox on Linux (bubblewrap)
   and Windows (restricted token; network off after a one-time administrator setup), and the Code terminal on Windows
   (the terminal service), and updates on both ([Updates](#updates)). Left: Windows code signing (certificate).
5. **Cloud coding:** version 1 built behind `NEURALGTR_CLOUD_CODING` ([cloud-coding.md](cloud-coding.md)), and Code
   sessions whose tools run on the cloud computer behind `NEURALGTR_CLOUD_SESSIONS` in the app's environment
   ([cloud-coding.md](cloud-coding.md#sessions-on-the-cloud-computer)): the main process holds each session's
   encrypted link, and only the window can start or stop a run. A paid sandbox provider and, for private repositories,
   a GitHub App are the owner's.

## What is left

Needs the owner (accounts, money or keys):

| Item | What is needed |
| --- | --- |
| Signed, notarized macOS build | `APPLE_SIGN_IDENTITY` and notarization keys on the build machine |
| Signed Windows installer | a Windows code signing certificate (so SmartScreen stops warning; updates work without it) (`WINDOWS_CERTIFICATE_FILE`, `WINDOWS_CERTIFICATE_PASSWORD`); the installer itself is built ([Builds](#builds)) |
| Cloud coding | a hosted sandbox provider and a GitHub App |
| Flatpak, Snap and AUR published | the owner's Flathub (a submission the owner writes and sends: Flathub accepts none made with AI tools), Snap Store (classic review) and AUR accounts, and a public download of the release zips for the AUR package ([Builds](#builds)) |

Not in a browser paired with the computer: [session tabs](code.md#session-tabs) and [file previews](code.md#file-previews).
Tabs belong to the computer's windows, and a preview sends a whole file, which the paired link doesn't allow. A Code window
can't add a model by typing its id: that is a setting, and settings are changed in the main window.

Can be built without the owner: the rest of the agent's target. Signing `ngtr-sandbox.exe` comes with the Windows certificate.

## Owner decisions (2026-11-25)

- **Coding-agent training data:** decided after the agent is built; not part of v8 for now.
- **Price:** the desktop app is free.
- **Branch:** the work goes on the current branch.
- **Terminal version:** it keeps the name **NeuralGTR Code**, and its command is `ngtr` (`neuralgtr` is the
  Python training CLI).

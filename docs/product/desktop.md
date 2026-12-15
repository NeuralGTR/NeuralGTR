# NeuralGTR Desktop

Status (2026-12-10): **released** ([download](https://neuralgtr.com/download)): the shell, the coding agent
(NeuralGTR Code), local models, the update system, and builds for every platform: Mac apps for Apple silicon and Intel,
Windows x64 and arm64 (installer and zip), Linux x64 and arm64 (`.deb`, `.rpm`, AppImage, zip), Flatpak, Snap and an AUR
package, with a command sandbox on all three systems. Cloud coding, a signed Windows installer and the Linux
stores are still to come ([What is left](#what-is-left)). In a browser, the Code page explains the app
([web.md](web.md#code-page)); inside the app it is the coding agent. Items marked *verify* must be
checked against current sources before they are built.

## Contents

- [What it is](#what-it-is)
- [Architecture](#architecture)
- [What is built (phase 1)](#what-is-built-phase-1)
- [Native feel](#native-feel)
- [Startup](#startup)
- [Updates](#updates)
- [Signing in](#signing-in)
- [Security](#security)
- [The coding agent](#the-coding-agent)
- [First run](#first-run)
- [Local models](#local-models)
- [Hosted models](#hosted-models)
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
| Repo search | ripgrep | **as built:** the user's `rg` when installed (respects `.gitignore`), else a slower walk in TypeScript; a Rust module only if profiling asks for it |
| File watching | **Rust**, `notify` crate | not needed yet: the agent re-reads files it touches |
| Command sandbox | macOS Seatbelt, Linux bubblewrap, Windows restricted token (Rust helper) | **as built:** one policy per project (`projectPolicy` in `desktop/src/code/rules.ts`) run by `/usr/bin/sandbox-exec` on macOS, bubblewrap (`bwrap`) on Linux ([The sandbox on Linux](#the-sandbox-on-linux)) or `ngtr-sandbox.exe` on Windows ([The sandbox on Windows](#the-sandbox-on-windows)) |
| Code structure (project map) | TypeScript | **as built:** `outline`'s declaration patterns and a ranked graph of which files use which (`desktop/src/code/project-map.ts`, [Project map](#project-map)); tree-sitter only if line patterns prove too rough |
| Terminal | a Rust terminal service | **as built:** one sandboxed shell per project in `ngtr-terminal` (`desktop/native/terminal`: portable-pty, vt100), a pseudo-terminal (ConPTY on Windows) that outlives the app, so no native Node module; bash over FIFOs when the service is missing ([Terminal](#terminal)) |
| Secrets | Electron `safeStorage` (Keychain on macOS) | This-device provider and search keys encrypted with it, never in the window's Local Storage ([providers.md](providers.md#where-keys-are-kept)); never in the agent's commands |
| Local models | llama-server (C++), as `scripts/serve/gguf.sh` runs it | **as built:** MLX's server as well on Apple silicon, when asked for ([The MLX engine](#the-mlx-engine)); llama.cpp's own release build, bundled in `resources/llama` ([The bundled llama-server](#the-bundled-llama-server)); the user's own `llama-server` when a build from source has none |

Why Electron, not Tauri or fully native: the app, its server logic and the agent are TypeScript on
Node. Tauri would mean the system browser engine (Safari's on macOS: voice, OPFS, the Python runner
re-tested) plus either a bundled Node sidecar or a Rust rewrite of the server logic. Fully native
means building every feature again per platform. Large products with a web app (VS Code, Slack,
Discord, Notion, Figma) ship Electron and add native code where it pays. Record this in
[decisions.md](../project/decisions.md) when the work starts.

### Repo layout

```
desktop/src/          main process: main.ts, menu.ts, policy.ts, preload.cts, updates.ts,
                      local-models.ts + local-rules.ts, code/ (the agent's tools, sandbox, checkpoints)
desktop/scripts/      build-main.mjs (the main process bundle), build-web.mjs, build-info.mjs (update feed fixed at build time), release-assets.mjs (a release's files, [Publishing a release](#publishing-a-release))
web/src/lib/agent/    agent loop, tools' schemas and permissions, system prompt, sessions, diffs (tested)
web/src/components/code/   the Code workspace: sessions, tool cards, diffs, Inspector (overview, files, changes)
desktop/native/       Rust, when a part needs it (nothing yet)
```

The agent core lives in `web/src/lib/agent/` because it runs in the page; cloud coding can lift it
into a package when a second user of it exists.

### Shared code

Every part of the desktop app is built from the web app's code with the `@/` alias (`web/src/…`), so a feature,
rule or name written once works the same in the web app, the desktop app, `ngtr` and the browser extension:

| Part | Built by | Output |
| --- | --- | --- |
| Main process and preload | `scripts/build-main.mjs` (esbuild; `electron` stays external) | `dist/main.js`, `dist/preload.cjs` |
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
- `src/menu.ts`: the native menu bar and right-click menu. `src/preload.cts` exposes
  `window.neuralgtrDesktop`: `platform`, `call(channel, arg)` and `on(channel, fn)` for an allowlist of
  Code and local-model channels only, and turns menu items into `neuralgtr:<command>` page events
  (`web/src/lib/desktop/desktop-app.ts`, `web/src/lib/desktop/desktop-bridge.ts`).
- `src/code/`: the coding agent's tools, sandbox and checkpoints ([The coding agent](#the-coding-agent)).
- `src/local-models.ts`: local models ([Local models](#local-models)).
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
  `.deb` recommends `bubblewrap` (the [command sandbox](#the-sandbox-on-linux)). Building them needs `fakeroot`,
  `rpm` and `squashfs-tools` (`mksquashfs`, for the AppImage).
- **Every package** carries the [terminal service](#terminal) built for its processor (`resources/bin/ngtr-terminal`,
  `.exe` on Windows): the `make` scripts build it with cargo (`scripts/build-terminal.mjs`), so they need Rust with the
  targets of both processors (`x86_64-apple-darwin` and `aarch64-apple-darwin`; `x86_64-unknown-linux-gnu` and
  `aarch64-unknown-linux-gnu`, plus `gcc-aarch64-linux-gnu` as the arm64 linker on an x64 Linux; the Windows pair
  below). Forge's `packageAfterCopy` hook refuses a package without it. `npm run terminal` builds it for this
  computer, for `npm start` and the tests.
- **Every package** also carries [screen control](#screen-control)'s input helper (`resources/bin/ngtr-input`, `.exe`
  on Windows), built the same way by `scripts/build-input.mjs` with the same Rust targets; the hook refuses a package
  without it too. `npm run input` builds it for this computer.
- **Windows:** each package carries the [command sandbox](#the-sandbox-on-windows) built for its processor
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
permission lets the app run anything as you. Until it is on Flathub, the Flatpak is a bundle to install with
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
checksums. `desktop/src/packaging.test.ts` checks they carry the app's version and a SHA-256, and that the script writes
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
submits each release with `wingetcreate update` (secret `WINGET_TOKEN`). The installed app still updates itself; winget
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
  latest stable release (`web/src/app/linux/`, `web/src/lib/changelog/linux-repo.ts`, tested). apt and dnf follow the
  redirects and check the signature and every checksum themselves, so the website never holds the key.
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
- **Vibrancy:** the sidebar is translucent over the window's `sidebar` material.
- **Menus** (`desktop/src/menu.ts`): the app menu (About, Check for Updates…, Settings ⌘,), File
  (New Chat ⌘N, New Private Chat, Search Chats ⌘K, Open Code ⌘⇧C), Edit, View (Toggle Sidebar ⌘B, zoom, full screen), Window, Help
  (Keyboard Shortcuts, Troubleshooting: [logs, a bug report, profiles](../operations/troubleshooting.md)). Items for shortcuts the page already handles show their key without taking
  it; clicks reach the page as `neuralgtr:<command>` events (`web/src/lib/desktop/desktop-app.ts`).
- **Right-click menu:** spelling suggestions, cut/copy/paste, open or copy a link, Look Up.
- **No web-page behavior:** no rubber-band scrolling or pinch zoom, the arrow cursor on controls,
  no text selection on buttons, menus and the sidebar.
- **Window state** (size, position, maximized) remembered in `<userData>/window-state.json`.
- **Wording:** "stays on this computer" instead of "in this browser" (`useIsDesktopApp`).

The page learns it is in the app from `window.neuralgtrDesktop` (the preload, `desktop/src/preload.cts`),
which `DESKTOP_SCRIPT` turns into `<html data-desktop="<platform>">` before first paint.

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

## Updates

Status (2026-12-10): built for every system; live from 0.1.1, with the rollout over a week from 0.2.0. Version 0.1.0
was built without a feed and doesn't update itself: its users download a newer version once, by hand.

How it works (`desktop/src/updates.ts`):

- **Feed:** the website serves it, built from the latest stable GitHub Release (`web/src/app/updates/desktop/`, the
  rules in `web/src/lib/changelog/update-feed.ts`, tested): no storage bucket, nothing to upload besides the release
  itself. The feed's address is fixed when the app is built, `NEURALGTR_UPDATE_FEED=https://neuralgtr.com/updates/desktop`
  (written to `dist/build-info.json` by `scripts/build-info.mjs`, the repository variable of the same name for the
  **Desktop builds** workflow). It must be https (`updateFeedUrl` in `src/policy.ts`, tested). Builds without it, and
  runs from source, don't update themselves. The same build step takes `NEURALGTR_ACCOUNT_SERVER` (the account
  service's address the sign-in box starts with, [Signing in](#signing-in)).

  | System | The app asks for | The feed answers |
  | --- | --- | --- |
  | every system | `<platform>-<arch>/latest.json` | the newest version, its name, its release page and the day it was published; on Linux also the AppImage and `SHA256SUMS.txt` |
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
  | Snap, Flatpak | their stores, once they're published there |
  | anything else (a zip, a package without the repository) | the app says once per version that a new one is out, with **Download** opening its release page |
- **Staged rollout:** a new version reaches the copies over its first week, as Chrome's and Sparkle's phased updates
  do. Each copy picks a random group from 0 to 6 once and keeps it in `update-group.json` in its data folder (never
  sent); group N is offered a release from the Nth day after it was published (`heldByRollout`). **Check for Updates…**
  skips the wait. **To stop a bad release**, mark it as a pre-release on GitHub: the feed then offers the release before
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

### Publishing a release

Releases are built, signed and gathered by CI, as large apps do; the owner writes the notes and presses **Publish**.

1. Bump `version` in `desktop/package.json` and the packaging files in one `Release vX.Y.Z` commit (AGENTS.md, Versions
   and releases), push it with its tag: `git tag vX.Y.Z && git push origin main vX.Y.Z`.
2. The tag starts **Desktop builds** (`.github/workflows/desktop-builds.yml`): every system's packages, the Mac apps
   signed and notarized, the Windows ones signed once [signing on Windows](#signing-on-windows) is set up, ngtr packed,
   the `.rpm` files and the [Linux repositories](#linux-repositories)' metadata signed, then `scripts/release-assets.mjs`
   names every file the way the feed reads it, with `SHA256SUMS.txt`, and a **draft** release holds them all with
   GitHub's generated notes. A tag that doesn't match `desktop/package.json`, or Mac signing secrets that are missing,
   stop it before anything is published.
3. Rewrite the draft's notes for users (they are the public changelog) and **Publish** it. From then on the feed offers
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

Once signed in, the main process forwards only the account requests (`accountRoute` in `desktop/src/account-rules.ts`:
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
so nothing of that kind leaves the computer: **Your account's model providers**, **Sync**, **Scheduled chats** and
**Shared chats** (shared chats and projects, and Code session links). All are on after signing in. The main process keeps the choice (`account-features.json` in the
app's data folder) and enforces it: a request for a feature that's off gets a 403 saying so, whatever the page sends,
and the relay lists no providers. With **Shared chats** off, the **Share** buttons are hidden and **Share link…** says it's off; with **Sync** off,
nothing syncs, as when signed out.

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
- **The bridge:** the preload exposes only allowlisted channels, and the main process checks every
  call itself: the sender must be the app's own page (`isAppUrl`), projects are named by id (the
  page never passes a folder path to act on), and every path is resolved inside the project
  (symlinks too) before it is read or written.
- **Computer access** ([Computer access](#computer-access)): on in the desktop app; every command or file
  outside the project is asked about in a native dialog from the main process, and keys and credentials
  stay blocked.
- **Agent commands and local models** start with an allowlisted environment (`commandEnv`): no
  provider keys, tokens or `NEURALGTR_*` values reach them.

## The coding agent

**NeuralGTR Code**, the app's `/app/code` page (**File → Open Code**, ⌘⇧C, or **Code** in the sidebar). It
opens in the same window shell as chats: the sidebar keeps its width, **Settings** and **Account**
(Code adds **Donate** there, since it has no chat header), and switching between chats and Code changes only what is in the
sidebar's middle (chats, or Code's projects, with **← Chats** above **Code** to go back) and the main column, without loading a new page (`components/chat/chat-app.tsx`;
the address is `/app/code` or `/app`, and Back works). Both views stay mounted once opened (React `Activity`), so a switch
never reloads Code, and a chat keeps its draft and place; Code's script is fetched while the app is idle, so the first switch
shows it at once. Only what changes moves: the main column and the sidebar's list slide a few pixels toward the view you
picked as they fade (a view transition, about a quarter of a second, scoped in
`globals.css`; none with reduced motion). In Code the sidebar drops
**New chat** and **Search chats**, and a project's **+** and **⋯** buttons show on hover; ⌘O (**File → New Chat**) starts a new session in the open project, and ⌘K
(**Search Chats**) opens **Search sessions** above the project list (`CODE_NEW_EVENT`, `CODE_SEARCH_EVENT` in
`code-workspace.tsx`). In chats both act on chats as before.

A chat's task can move into a new session here with the chat's context: **Continue in Code** in a chat's **⋯** menu, or
the model's `continue_in_code` tool, opens a dialog to pick the project and check the goal, then starts the session with
the goal and the chat's latest messages as its first message ([Continue in Code](web.md#continue-in-code)). In a browser
the same item gives an `ngtr --from-chat` command instead.

Every tool step of a turn is one request to `/api/chat`. Steps have their own per-minute limit (120, apart
from the messages-per-minute setting) and share the replies-at-once and daily limits with chats
([Accounts](accounts.md#usage-and-limits)). When a quick run of steps reaches one, the step waits the
`Retry-After` time and tries again (`streamCompletion`, `rateLimitWait` in `lib/chat/api-client.ts`, up to 6
tries) instead of ending the turn with "You're sending messages quickly"; the daily limit is not retried.

### Using it

1. **Open folder…** picks a project, or **Start without a folder** makes a new one (see below). The
   home folder itself, the disk root and system folders are refused (`projectFolderAllowed`).
2. Each project has **sessions**; they keep running in the background while another one is open, and
   are kept in this app's storage (IndexedDB `neuralgtr-code`). Several can run on one project at once:
   while one runs or waits for you, the sidebar shows what it is doing under its title ("Running npm test",
   "Editing lib/posts.ts", "Waiting for your OK" in amber; `lib/agent/activity.ts`). **Rewind** and **Undo all changes** are
   refused while another session on the same project is running, so it can't undo that session's edits.
3. Describe the task, pick a model (the same picker as chats, with **Connect a provider** and any model id typed into its box,
   shared with chats; the line under the box says where the task goes; each session keeps its own model, also after a restart) and a mode: **Ask first**, **Auto-edit**, **Full auto** or
   **Plan** (read-only; it ends with a plan to approve with **Approve and start**).
   **+** (or dropping files on the session, or pasting) attaches text, code, PDF and zip files, and
   images when the model can see them; they go with the task the same way as in chats. The ring next to
   the model is the chat's context meter (an estimate: the conversation, tool output and attachments).
   While a reply hasn't started, the chat's wait line shows (dots, then "Starting the GPU…" or
   "Waiting for <provider>…"), so a model that is slow to start doesn't look like a frozen app.
   While the model writes a tool call (a whole file in `write_file` can take a while), the transcript
   says what is coming instead, such as "Writing index.html… · 2,400 characters".
4. Every edit shows as a diff; commands show their output; a call that needs the user's OK waits
   with **Decline**, **Always allow** (a command prefix for this project, or all edits for the
   session; [permission rules](#permission-rules)) and **Run**/**Allow**.
   While it works, the box stays open: a message sent then [steers the running turn](#steering).
5. **Changes** (in the Inspector) shows every file changed in the session as a diff, **Undo all changes in this
   session**, and **Commit all** with the user's own message (the agent never commits).
   **Rewind** under any message goes back to before it ([rewind](#rewind)).

### Rewind

**Rewind** sits under every message you sent (shown on hover on wide screens) and beside every checkpoint in
the Inspector's **Overview**. It opens a small menu (a sheet at the bottom on phones) with what to put back:

| Option | Files | Conversation |
| --- | --- | --- |
| **Files and conversation** | back to before the message | the message and everything after it is removed; its text goes back in the box |
| **Conversation only** | stay as they are now | as above |
| **Files only** | back to before the message | stays; the agent gets a note that the files were put back, so it reads a file again before changing it |

The file options need the checkpoint taken before that message (**Checkpoints** in [Settings](#settings));
without one the menu offers only **Conversation only** and says why. Putting files back is refused while
another session works in the same folder. Clicking a checkpoint's label in the Inspector scrolls to its
message. The host does it (`session.rewind` with `restore`, `rewind` in `web/src/lib/agent/host.ts`;
menu in `components/code/rewind-menu.tsx`), so a phone or `ngtr` gets the same three choices.

### Steering

A message sent while the agent works doesn't wait for the turn to end: it shows in the transcript at
once and is added to the running turn before the next model call (`RunOptions.inbox` in
`web/src/lib/agent/loop.ts`), so the agent can change course mid-task ("use the existing helper
instead"). One sent during the last step keeps the turn going to answer it; one that arrives as the
turn ends (after a plan or a question, say) starts the next turn by itself. While it waits it shows as
a dashed bubble, **Added before the next step**. Only plain text steers: attachments and `/` commands go
with the next message. **Stop** ends the turn and drops messages it hadn't taken yet; a message sent
after that is a new turn.

To keep a message for later instead, press **Alt+Enter** (or the clock button next to **Add to the task**): it waits
as **Sent when this turn ends** and isn't shown to the agent until the turn is over, then goes as the next message
(`session.steer` with `queue: true`). Use it for the next task ("then update the docs") when the current one shouldn't
change course. The same works in [`ngtr`](#the-full-screen-interface) (**Alt+Enter** while it works) and on a paired
phone ([phone.md](phone.md), the clock button next to **Send**).

### After a crash

A turn that was running when the app crashed or quit continues the next time the app opens its Code sessions. When a
turn starts, the agent host writes a **claim** into the session's file at once: the run context the turn needs to run
again (project, model, sandbox). The claim is cleared when the turn ends, so one found on load means the app stopped in
the middle (`recoverTurns` in `web/src/lib/agent/host.ts`).

- Tool calls that were still running are marked **stopped**. The agent gets a note saying they may or may not have
  taken effect, so it checks before redoing one. Nothing is run again by itself.
- The transcript says so: **The app stopped in the middle of this turn, so NeuralGTR Code continued it.**
- A turn is continued at most twice in a row (`MAX_RECOVERY_ATTEMPTS`). After that, or for an automation run (its
  schedule runs it again), the session shows an error and waits for your next message.
- The permission mode, saved rules and the sandbox apply as for any turn. The sandbox is decided by the main process
  from the project as it is now, not from the saved claim.
- Only the desktop app does this, since its one host owns its sessions folder. Several `ngtr` processes share theirs,
  so `ngtr` leaves claims alone (`ngtr -c` continues the last session by hand). A client can't send a session with a
  claim of its own: the host drops it, so a paired device can't plant a turn for the next start.

### Commenting on code

Select lines in any diff (an edit's card in the transcript, or **Inspector → Changes**) and a small toolbar offers
**Comment**: the file, the line numbers in the file as it is now and the selected code go into the message box as
a reference, with the cursor under it for your comment (`codeCommentBlock` in `web/src/lib/agent/code-comment.ts`;
diffs mark their lines with `data-code-path` and `data-line`, and the toolbar is the chats' one,
`components/chat/selection-toolbar.tsx`). Only removed lines have no number in the new file, so their reference
names just the file. The comment is part of your next message, so any model sees exactly which code you mean;
while the agent works it [steers the turn](#steering) like any message. Selecting text in one of the agent's replies
offers **Ask about this**, which quotes it the same way as in chats ([web.md](web.md#ask-about-part-of-a-reply)).

### Side questions in Code

**Side question** in the same toolbar, or `/btw question` in the composer, asks about the session in a panel without
adding to it, as in chats ([web.md](web.md#side-questions)). It goes to the session's model with no tools: the
messages you sent, the agent's replies, its plans and one line per tool call (`sessionAsMessages` in
`web/src/lib/agent/transcript.ts`), newest first up to 24,000 characters. `/btw` works while a turn runs, since it
never touches the turn; **Ask the agent** puts the question in the message box instead. Your own long messages
(a pasted log or file) fold to their first lines with **Show more**, the same rule as in chats
([web.md](web.md#long-messages)).

### A quieter transcript

Lookups and commands (reads, searches, listings, git status and diffs, web searches and fetched pages, reading
output, loading a skill, task-list updates, and commands the agent runs) show as one quiet line, alone or in a run:
"Ran 4 commands, read 3 files", a lone call's own line ("Loaded the skill browser"), or what the running one is doing; it opens to their cards, and a failed one is
counted in red (`transcriptEntries` in `web/src/lib/agent/transcript.ts`). Edits, background commands, subagents,
questions and anything waiting for your OK (a command you're asked to allow) always show as their own cards, and a reply with only tool calls takes no room. Only the view changes: the model gets
every call and result as before.

### Goal mode

`/goal <objective>` keeps the agent working on one objective across turns, without you sending "go on".
After each turn a short check (the same model, its own prompt, `goalCheckPrompt` in
`web/src/lib/agent/goal.ts`) reads the end of the work and answers **done**, **blocked** or **continue**;
on **continue** the agent gets a note (marked as sent by the app, not you) with what's left and starts the
next turn. A claim alone doesn't count as done: the check wants tests or a run that shows it.

| It ends when | Why |
| --- | --- |
| the check says **done** | the goal is met and shown to work |
| the check says **blocked**, or the check itself fails | only you can unblock it (a decision, a key, a question) |
| 10 turns have run (`GOAL_ROUNDS`) | so a goal can't run on forever |
| 2 turns in a row changed nothing (`GOAL_STALL`) | no edit, no command that worked: it's stuck |
| the agent proposes a plan or the turn ends in an error | it waits for you |
| you press **Stop** or send another message | you took over |

A bar above the box shows the objective and where it stands (turn 3 of 10, checking, met, or why it
ended); sending `/goal` again starts it afresh. The host runs the loop (`send` in
`web/src/lib/agent/host.ts`; the lifecycle is a pure state machine in `goal.ts`), so it keeps going with
the window closed, and the permission mode still decides what each turn may do.

### Several sessions and worktrees

Several sessions can work on one project at once: each runs on its own, and the sidebar shows under each
project what every session is doing now (reading, running a command, waiting for you). Sessions that share
a folder also share its files: a file one working session edited is held until its turn ends, so another can't
change it meanwhile ([Sessions that work together](#sessions-that-work-together)); **Rewind** is refused while
another session works in the folder, and an automation skips a run then.

#### Worktrees

For work that shouldn't touch the folder until you've looked at it, pick **New session in a worktree** in a
project's **⋯** menu (opt-in, per session). The desktop app makes a git worktree of the project
(`desktop/src/code/worktrees.ts`): its own checkout in `~/NeuralGTR Code/.worktrees/<project>/`, on a new
branch `ngtr/session-…` from the branch the project is on. The session's files, commands, terminal,
**Changes** and checkpoints all work in that checkout; it is still listed under its project, and saved
approvals and approved hooks are the project's.

The branch shows in the session's header. Its menu says how many commits the branch has that the base
doesn't and whether anything is uncommitted, and has:

| Action | What it does |
| --- | --- |
| **Merge into &lt;base&gt;** | Merges the branch in the project's own folder: a fast-forward when the base hasn't moved, else a merge commit. Refused, with the reason, while the worktree has uncommitted changes, the folder isn't clean or is on another branch, or there is nothing new. On a conflict the merge is undone and the files are named; ask the agent to merge the base into its branch and fix them. |
| **Remove worktree** | Deletes the checkout; the branch stays, so its commits aren't lost. Asks again before throwing away uncommitted changes. The session can still be read. |

Deleting a worktree session removes its worktree the same way. The project needs to be a git repository
with at least one commit, on a branch. With the project's sandbox on, git runs in it
too: a worktree session's commands may also write the repository's git folder (where its index, objects and
refs live), as a session in the project itself may write its `.git`. If your git signs commits with a key in
`~/.ssh` or a keychain, a merge that needs a merge commit can't be signed from the sandbox; the app says so and
gives the `git merge` command to run yourself (or turn the sandbox off, the default).

#### Session and worktree tools

The agent can name its session and manage the project's worktrees itself (run by the agent host, `host.ts`;
channels `code:agent-worktree-*` in `desktop/src/code/host.ts`):

| Tool | What it does | Asked |
| --- | --- | --- |
| `rename_session` | Gives the session a new title. | no |
| `list_worktrees` | The project's worktrees: id, branch, folder, and which session works in each. | no |
| `create_worktree` | A new session worktree (`ngtr/session-…`) from the project's branch; with `move: true` the session moves into it. | like an edit |
| `move_to_worktree` | Moves the session into a worktree no other session uses: from the next tool call on, its tools work in that folder, and later messages too. What was left uncommitted in the old folder stays there. | like an edit |
| `remove_worktree` | Removes a session worktree no session works in. Refused with uncommitted changes (never forced); the branch is deleted only when merged (`git branch -d`), otherwise kept and named. A subagent's or helper's worktree ends with its work, and other worktrees are removed in the window. | like an edit |

The main process checks the rules again (a session's worktree, of this project, not in use). Only the desktop app
offers the worktree tools; `ngtr` offers `rename_session`. A helper session only renames (its lead owns its
worktree), and automations and subagents get none.

### Sessions that work together

Sessions in one project know about each other and can split a task between them. It's on by default and turned
off in **Settings → Code → Sessions that work together**. The agent host runs it (`web/src/lib/agent/host.ts`; the
pure parts, such as the board's text, held files and the caps, are in `web/src/lib/agent/team.ts`). These tools are
offered to every session except automation runs and `ngtr`:

| Tool | What it does | Asked? |
| --- | --- | --- |
| `team_board` | Lists the project's sessions: what each is doing (its task list's current step), whether it is working or waiting for you, its folder or branch, which files it is editing now, who leads whom and who waits for whom. | No |
| `message_session` | Sends another session of the project a message ("I changed the API in `server.ts`, update the client"). | No |
| `wait_for_sessions` | Waits until the named sessions (by default its own working helpers) end their turns or stop to ask you something, then returns each one's state and last reply. At most 60 minutes (20 by default). A wait that would close a loop (A waits for B, which waits for A) is refused. | No |
| `start_helper` | Starts a [helper session](#helper-sessions). | Yes, unless the session is in full auto |
| `merge_helper` | Merges a helper's branch into the lead's folder. | Always, like a commit |

- **Files are held.** A file that a working session edited in its turn (edits, writes, patches, moves, deletes) is
  held until the turn ends. Another session working in the same folder can't change it meanwhile. Its call fails
  with a note naming the session that holds it, so its agent works on other files, sends a message or waits.
  Sessions in their own worktrees never collide, since each has its own copy of the files.
- **Messages.** A working session gets a message before its next step, as a note in its transcript. An idle
  session that is the sender's lead, helper or fellow helper starts a turn with it. Any other idle session gets it
  with its next turn. Agents are told that these notes come from other agents, not from you, and that your
  instructions win.
- **The team can't run forever.** Turns a team starts on its own (a helper's end waking its lead, a message waking
  an idle helper) are capped at 24 per message you send to any of its sessions (`MAX_TEAM_WAKES`). Past that,
  notes wait for the next turn.

#### Helper sessions

A session becomes a **lead** when it calls `start_helper`. The agent is told to do that when you ask for helpers, a
team or parallel sessions on a big task. Each call starts a **helper session**:

- **A full session of its own,** listed indented under its lead in the sidebar, with a **Helper of …** chip in
  its header (the lead shows **Lead · N helpers**). You can open it, watch it, answer its questions, steer it or
  stop it like any session. Its first message is the lead's brief, marked **From the lead session …**.
- **In its own worktree,** made from the lead's folder by the desktop app (`code:helper-worktree`) on a branch
  `ngtr/helper-…`, so helpers never touch the lead's files or each other's. It runs in the lead's permission mode
  with computer access off, and can't start helpers of its own.
- **Reports back.** When a helper's turn ends, its lead gets a note with its last reply. An idle lead starts a
  turn with it, so it can review the branch (`git_diff` with the branch as `ref`), send the helper changes, or merge
  it. A lead can also `wait_for_sessions` instead of going on with its own part.
- **Merging** (`merge_helper`, asked every time): what the helper left uncommitted is committed on its branch
  (unsigned, the same way a [subagent's](#subagents-that-edit) is), then the branch is merged into the lead's folder
  the way a [worktree session's](#worktrees) is. The same refusals apply: the lead's folder must be clean and on
  its base branch, and on a conflict nothing is merged and the files are named. A merge is also refused while
  another session works in the lead's folder. The helper's worktree stays, so it can go on if asked. Remove it
  from the helper's branch menu when you're done.
- **Caps:** at most 4 helpers of one lead work at once (`MAX_RUNNING_HELPERS`), and 8 in all that aren't archived
  (`MAX_HELPERS`). Plan mode doesn't start helpers. Propose the split in the plan, and the helpers start once it's
  approved.
- A helper's model calls go through the same `/api/chat` as every turn's, each counted against the same limits.
  An idle helper or lead is woken only while the app's background process has its run context from this launch.
  After a restart, notes wait for your next message.

### Finding past work

**Search sessions** at the top of the sidebar finds sessions by their title, your messages, the agent's
replies and the files they changed (every word must match; `searchSessions` in
`web/src/lib/agent/session-search.ts`); each hit shows where it matched. A session that finished while
you were elsewhere gets a dot until you open it. **Archive** (in a session's row) takes it out of the
list without deleting it: archived sessions sit under **Archived (n)** at the end of the project and still
show up in search; a new message to one brings it back.

The agent can search too: `search_sessions` looks through the same project's other sessions and returns
each match with its date, branch, the files it changed and its last reply, so "do it like we did last
week" works. It reads only sessions of the project it is in. In the desktop app and `ngtr` it uses a full-text index
kept beside the session files (`index.db`, SQLite FTS5 through Node's `node:sqlite`; `lib/agent/node/search-index.ts`):
it ranks by relevance with title matches first and matches word starts, so "deploy" finds "deployment". The index is a
cache, rebuilt from the session files when they load; if it can't be opened, the search runs over the sessions in
memory as before.

### Exporting and importing a session

A session can go into a file and come back, to keep it, move it to another computer or share it
(`web/src/lib/agent/session-export.ts`, format `neuralgtr-code-session/v1`). The Inspector's **Overview** has two buttons:

| Button | What the `.json` file holds |
| --- | --- |
| **Export session** | The whole conversation: messages, the agent's steps and tool outputs, subagents' steps, the task list, its mode, model, variant and agent. |
| **Export to share (no secrets, files or paths)** | The same, with common secret shapes redacted (API keys and tokens, private keys, `password=`/`token=` values, passwords in URLs); file contents removed (every tool output, the text a write, edit, patch or script call carried, attachments' contents, diffs, screenshots and artifacts); the project's folder (and in a worktree session the worktree's too) replaced by `<project>` and home folders by `~`. |

Neither keeps what belongs to this computer: checkpoints (the files' snapshots), the worktree, a running turn, a lead or
automation, plugin context. Redaction catches the usual shapes, not every secret, so read a file before you share it.

**Share link…**, above the two buttons, publishes the same stripped session as a read-only link on the account's
service instead of a file, with which project files each edit changed (and, if you tick **Include the changed lines**,
those lines). Signed out, it offers to sign in; with **Shared chats** off in Settings → Your data it says so. Sharing
the session again updates what the link shows; **New link** and **Delete link** replace or end it. What a link holds
and leaves out is in [Code session links](sharing.md#code-session-links); `ngtr session share` does the same from a
terminal, and `/share` inside an `ngtr` run shares the session it is working in.

**Import a session…** in a project's **⋯** menu reads such a file into a new session of that project, with a new id;
steps that were running when it was exported show as stopped. A file that isn't a session, or whose steps don't have
the shape the app reads, is refused whole with the reason. `ngtr session export|import` read and write the same file
([ngtr for scripts](#ngtr-for-scripts)), so a session moves between the app and a terminal either way.

### Inspector

The panel on the right of a session (`components/code/inspector.tsx`; docked on windows 1024 px and wider,
a drawer on narrower ones; the button at the top right opens and closes it). On wide windows every session opens
with it on **Overview**. Tabs:

| Tab | What it shows and does |
| --- | --- |
| **Overview** | Status (working, waiting for you, done) with **Stop**; the model and where it sends the code; the permission mode as a choice with each mode's meaning; the project folder (**Show in Finder**), sandbox, a **Network** switch for commands, whether there is an AGENTS.md and a git repository; the session's name (editable), when it started, messages, tool calls (reads, edits), files saved, commands (failed ones in red), subagents, errors, **Tokens used** (the providers' own counts, in and out, with the share read from the [prompt cache](providers.md#prompt-caching); shown once a provider has sent a count) and a context bar; the task list; every checkpoint with **Rewind**; the project's always-allowed commands (remove one with ×); **Share link…**, **Export session** and **Export to share** ([Exporting and importing a session](#exporting-and-importing-a-session)); **Delete session**. |
| **Files** | Every file in the project with a filter; see below. |
| **Changes** | The session's changes as diffs, **Undo all changes in this session**, **Commit all**. |
| **Terminal** | The project's own shell, with the same sandbox setting as the agent's commands; the agent can read it ([Terminal](#terminal)). |
| **Browser** | The agent's browser for this project, docked here: back, forward, reload, an address field and **Close page**. The Inspector widens on this tab so pages get room ([The agent browser](#the-agent-browser)). |
| **Skills** | Every skill (this project's, yours, built in) with an on/off switch; new, edit, delete, import and export ([Skills and slash commands](#skills-and-slash-commands)). |

The header shows a status chip while the agent works or waits for an OK; the tabs are only in the Inspector, so the
header stays short. **⌃`** opens and closes the terminal. Numbers come from `lib/agent/stats.ts`.

### Where your files are

Code always shows where the project is, so the files are easy to find (`components/code/files-panel.tsx`,
`lib/agent/files.ts`):

- The session header shows the folder (`~/NeuralGTR Code/Untitled 1`; a click shows it in Finder); an
  empty session shows it too, with the model, mode and command settings.
- The Inspector's **Files** tab lists every file in the project; each has **Show in Finder**, and pages,
  images, PDFs and text files also **Open** in their default app (an `index.html` opens in the browser).
- After each turn that saved files, a card lists them (**new** or **changed**) with the folder and the
  same buttons. Every turn keeps its card in the session's history: the latest is open, earlier ones fold
  to one line (**3 files changed: index.html, style.css, app.js**) that opens to the same list. Messages
  sent while the agent works belong to the turn they joined.

The main process does the opening: `code:reveal` (the project, or one file in it) and `code:open`, which
resolves the path inside the project (symlinks included) and opens only `.html`, `.htm`, `.svg`, images,
`.pdf`, `.txt` and `.md` (`canPreview`), never scripts or apps that macOS would run.

### Projects with several folders

A project can span more than one folder, for work that crosses repositories (an app and its API, a
library and the program that uses it). **Open folders…** opens a dialog where folders are added one at
a time with **Add a folder…** or dropped from Finder or Explorer; the first one is the main folder
(**Make main** changes it), and **Open** starts the project. **Add folders…** in the project's menu
(**⋯** next to its name) opens the same dialog to add more later; each extra folder has a remove button
in that menu. The folders are kept with the project in `code-projects.json`, so every later session in
that project has them all without opening them again.

- **Where paths come from.** The page never sends a path. Each folder picked in the native dialog
  (`code:pick-folder`) or dropped on the dialog is kept by the main process under a random id for that
  window, and `code:add-project` / `code:add-folder` take those ids (`folders`). A dropped folder's path
  comes from Electron for the real dropped file (`webUtils.getPathForFile` in the preload, sent on
  `code:stage-dropped`, which isn't in the page's call list). Each is checked to be a folder and not the
  home folder or a system folder before it gets an id. On a paired computer
  ([remote control](remote.md)) **Open folders…** asks in that computer's own dialog.

- **Paths.** Relative paths point into the main folder; files in the other folders are named by their
  full path (`locate` in `desktop/src/code/tools.ts` picks the folder that holds a file and refuses
  anything outside all of them). The agent's prompt lists the folders and says so.
- **Commands and git** start in the main folder; the agent `cd`s into another folder to run something
  there. With the sandbox on, commands may write in every folder of the project.
- **Instructions.** Each extra folder's `AGENTS.md` is added after the main folder's, and subfolder
  `AGENTS.md` files apply in every folder.
- **Checkpoints** cover every folder (`takeAll`, `restoreAll`, `diffSinceAll` in `snapshots.ts`), so
  rewind and **Changes** include the other folders, shown by full path.
- **Formatters and diagnostics** run per folder, with that folder's settings.
- Only the user changes the folders: `code:add-folder` and `code:remove-folder` are window-only calls,
  the folders come from the native dialog, and the same checks as for a project folder apply (not the
  home folder or a system folder, no folder inside another). A worktree session gets the same folders;
  an editing subagent's or helper's copy works only in its own copy.
- `ngtr` does not take extra folders yet.

### Opening in your editor

A project's menu in the Code sidebar has **Open in VS Code** (or another editor) for up to three editors installed on
this computer, so the project opens where you write code. The main process finds them (`desktop/src/code/editors.ts`):
on macOS by their app in `/Applications`, `~/Applications` or Setapp, elsewhere by their command on `PATH`.

| Editor | Command it looks for |
| --- | --- |
| VS Code, Cursor, Windsurf, VSCodium | `code`, `cursor`, `windsurf`, `codium` (these also open a file at a line) |
| Zed, Sublime Text | `zed`, `subl` |
| IntelliJ IDEA, WebStorm, PyCharm | `idea`, `webstorm`, `pycharm` |
| Xcode | macOS only |

- The page asks with `code:editors` (the list) and `code:open-editor` (`{ project, editor, path?, line? }`). It names
  the project by id; a path is resolved inside the project and refused outside it, and only the window can ask.
- The editor starts as its own program, outside the sandbox, the way you'd open it yourself. On Windows an editor's
  `.cmd` launcher runs through `cmd.exe` with its arguments quoted.

### Starting without a folder

**Start without a folder** (on the empty Code screen and in the sidebar) is for a script, a small app
or a quick experiment when there is no project yet. The main process (`code:new-scratch`) makes a new
empty folder, `~/NeuralGTR Code/Untitled N` (`nextScratchName`), adds it as a project and opens a
session in it; the page never sends a path. It works like any other project: the same sandbox,
checkpoints and **Show in Finder**. It sits in the home folder, not in the app's own data folder,
because commands may not read that one (`PRIVATE_HOME_PATHS`). **Remove project** takes it off the
list and keeps its files.

### When a model answers with code

A model that isn't trained for agent tools (today's `gtr-1-9b-ft-chat` among them, since it only saw
`run_python`) may answer "make a website" with code to copy instead of writing files. The prompt
says to use `write_file` and `edit_file`. When a reply still shows a code block of 6 or more lines
and nothing was written since the user's message, the loop sends one note asking it to save the
files (`wantsFileNudge`, `FILE_NUDGE` in `web/src/lib/agent/loop.ts`). The note is stored as a user
item marked `auto` and shown as a small line, never as the user's own words. It is sent at most once
per user message and never in plan mode. It doesn't help `gtr-1-9b-ft-chat` (tested 2026-11-25: it
made no tool call even when asked directly, while the hosted Qwen3.5-35B wrote the file on its
first reply), so while a GTR model is picked the line under the message box says GTR isn't trained
to work on files yet and suggests another model (`agentReady` in `web/src/lib/agent/tools.ts`).
The real fix is training: v8 trains on about 900 NeuralGTR Code sessions built with this prompt
and these tools, each call really run (`neuralgtr/synthetic/codeagent.py`,
[model-versions.md](../models/model-versions.md#needed-changes)), and the `agent` eval suite checks
it writes files instead of pasting them ([evals.md](../models/evals.md)).

### Project instructions: AGENTS.md first

The agent **always reads `AGENTS.md` before doing anything else.** The app reads the project's
`AGENTS.md` fresh at the start of every message, puts it in the system prompt when the session starts, and the
prompt's first rule tells the agent to follow it (`web/src/lib/agent/prompt.ts`). A later edit reaches the agent
as a dated note ([Instruction updates](#instruction-updates)). Its rules win over the
agent's own habits, except where they would break the sandbox or the user's latest message.

Those habits, from the prompt: files and changes the agent didn't make are the user's work, so it
leaves them alone and never reverts them; it does what was asked and no more, and mentions anything
else it notices; it starts subagents only when the user asks; and its final answer leads with the
outcome (done, partly done, or blocked and why) before what it changed and how it checked.

`AGENTS.md` files in **subfolders** reach the model without it having to look for them: the first
time a tool touches a file or folder below one (`read_file`, `edit_file`, `write_file`, `multi_edit`,
`move_file`, `delete_file`, `list_dir`, `glob` or `grep` with a path), the app adds every `AGENTS.md`
between the project root and that path to the tool's result, outermost first
(`web/src/lib/agent/instructions.ts`, `nestedInstructions` in `desktop/src/code/skills.ts`). Each one
is added once per session (a new session shows the current text). Subagents get them too. Where a subfolder's rules and the root's differ, the deeper one wins for files
there. This works the same with any model, since it is plain text in a tool result. Only `AGENTS.md`
is read: other tools' instruction files are not.

**Your own instructions for one project** go in `.neuralgtr/AGENTS.local.md`: sent right after `AGENTS.md`
under a heading that says they are yours (they win where the two differ), for rules you don't want in the repo
(your branch names, a local database, how you like replies). Keep the file out of git (see
[The .neuralgtr folder](#the-neuralgtr-folder)). **Settings → Code → Instructions for every project** is the same
for all your projects. Neither file is read if it links out of the project. A folder linked to a NeuralGTR project
([web.md](web.md#projects)) also gets that project's instructions and memories, after your own instructions, in
sessions, automations and `ngtr` alike.

#### Instruction updates

A session's system prompt keeps the instructions it started with: the project's `AGENTS.md`, your own
instructions, the list of skills, the MCP servers and what plugins add. When one of them changes while the
session is open, the prompt stays as it was and the next message is preceded by a note, dated to the minute in
UTC, that says what changed and that it replaces the prompt on those points
(`web/src/lib/agent/instruction-updates.ts`). The model sees that the rules moved and when, instead of a prompt
that is silently different, and the provider's prompt cache keeps matching.

| What changed | What the note carries |
| --- | --- |
| `AGENTS.md`, your instructions, plugins' text | A diff of the lines (`-` gone, `+` new). A rewrite whose diff passes 6,000 characters is sent whole (cut at 20,000). Added: the whole text. Removed: that it no longer applies. |
| Skills | New ones and ones described differently (name and description), and the names of ones that are gone. |
| MCP servers | The servers connected now, which are new and which are gone. |

Each change is told once: the session keeps what the model has been told, so the next message says nothing
unless something changed again. The note shows in the transcript as a folded line, **The instructions changed,
so the agent was told what changed**, that opens to the note. After a [compaction](#compaction) the history is
rewritten anyway, so the system prompt takes the current instructions and the notes start over. Subfolder
`AGENTS.md` files work as before (added to a tool result once per session).

### Prompts per model family

Code's system prompt (`lib/agent/prompt.ts`) is one shared prompt for every model, built the same way as the
chat's: who the model is comes first ([Model identity](web.md#model-identity)), then the job, how to work, and the
project's instructions. A family gets a note of its own after the identity block (`lib/models/family-prompts.ts`)
only when a probe shows a slip that family alone makes and the shared wording can't fix. A note can be limited to
Code (`where: "code"`) or to chats. Notes match the model's name, so a family's note also reaches it through the
user's own provider. Probed 2026-11-26 with gpt-oss, Gemma, Qwen and Mistral on the same tasks (fix a failing test,
rename across files, a patch, "which model are you?"):

| Slip | Fix |
| --- | --- |
| Asked which model it was, answered through tools (echo in a command, reading AGENTS.md); some answered they had no model identity | shared: identity first, and "a question you can answer from this prompt gets a direct answer, with no tool calls"; gpt-oss's note adds "never with a tool call" |
| Said it fixed a file or ran the tests without a tool call doing it | shared: "a change happens only through a tool call", "report only what your tool calls did" |
| Put another call's value in an argument (path `pytest -q`, 3 of 5 runs), committed unasked (1 of 2) | Mistral's note, Code only. Re-probed with it: no unasked commits, mixed arguments in 1 of 7 runs, and 2 of 7 still claimed a file they never wrote: Mistral Small 3.2 stays a weak tool user |

When a model ignores its system prompt whatever the wording, check the server's sampling before the prompt: the
hosted Qwen3.6 35B misquoted its name and dropped a secret word from the prompt until its server's DRY penalty
was turned off and its temperature set to Qwen's 0.7 ([hosting](../operations/hosting.md#more-open-models),
2026-11-26).

### The .neuralgtr folder

Everything NeuralGTR Code reads from a project, apart from `AGENTS.md`, lives in one `.neuralgtr/` folder at the
project root, and the same folder in your home holds your own versions for every project. It is plain files, so a
team commits the project's folder and everyone gets the same skills, commands, hooks and servers. None of it is
needed: the app makes the folder only when you save something there (a skill, for example).

| Path | In the project (`.neuralgtr/`) | In your home (`~/.neuralgtr/`) | Read by |
| --- | --- | --- | --- |
| `skills/<name>/SKILL.md` | The project's [skills](#skills-and-slash-commands) | Yours, in every project and in chats | `desktop/src/code/skills.ts` |
| `commands/<name>.md` | The project's [custom commands](#custom-commands) (blocks run once approved) | Yours, in every project | `skills.ts` |
| `agents/<name>.md` | The project's [custom agents](#custom-agents) (deny rules only) | Yours, in every project | `skills.ts`, `web/src/lib/agent/agents.ts` |
| `hooks.json` | The project's [hooks](#hooks), run once you approve the file | Yours (**Settings → Code → Your hooks**) | `hooks.ts` |
| `mcp.json` | The project's [MCP servers](#mcp-servers), started once you approve the file | (yours are in **Settings → Code**) | `mcp-host.ts` |
| `AGENTS.local.md` | Your own instructions for this project, not for the repo | (yours are in **Settings → Code**) | `tools.ts` |
| `references.json` | The project's [references](#references), used once you approve the file | Yours, in every project | `references.ts` |

Files shared with other tools are read too, so a project doesn't need two copies: `AGENTS.md` at the root,
`.mcp.json` at the root (merged with `.neuralgtr/mcp.json`, which wins on a name), and `.agents/skills/`,
`.agents/commands/` and `~/.agents/skills/`. Other tools' own folders are not read.

What the app keeps for itself (sessions, checkpoints, approvals, "Allow for this project" rules, your MCP
secrets) is never written into the project: it stays in the app's storage and data folder, so a repo can't
grant itself permissions. Files in `.neuralgtr/` that make the app run something (`hooks.json`, `mcp.json`) still
need your approval of their exact text, and the agent editing one makes the app ask again. So does
`references.json`, which points the agent at folders outside the project.

To keep your own files out of a shared repo, add this to the project's `.gitignore`:

```gitignore
.neuralgtr/*.local.*
```

### Project map

When a session starts, the agent gets a short **map of the project** in its system prompt: the files the rest of the
code uses most, each with its main functions, classes and types as `line: text`. It knows where things live before it
searches, so it reads the right file sooner and makes fewer wrong guesses in a large repository, which helps small and
local models most. Subagents get the same map.

How it is made (`desktop/src/code/project-map.ts`, on your computer, in the app's main process or in `ngtr`):

- **Files:** the project's files as git sees them (ignored ones left out), in the languages `outline` reads (TypeScript
  and JavaScript, Python, Go, Rust, Java, Kotlin, C#, Swift, Ruby, C and C++, PHP, shell, SQL), up to 5,000 files of at
  most 256 KB. Vendored, built and generated files, fixtures, links and anything whose folder leads out of the project
  are skipped. Test files count as users of the code but aren't listed.
- **Declarations:** `outline`'s line patterns per language; a `const` inside a function is a local helper and left out.
- **Ranking:** a file that names a declaration of another file links to it, weighted by how telling the name is (a
  compound name like `loadSessionStore` counts far more than a plain word like `title`, and a name most files use
  counts less). A PageRank over those links, tilted toward the files with uncommitted changes (what you're working
  on), ranks the files and then each declaration by the rank its users pass it.
- **Size:** the best declarations that fit in about 6,000 characters (about 1,500 tokens), grouped by file.

The map is made at the session's first message and kept until a [compaction](#compaction), so the system prompt stays
the same between messages and the provider's prompt cache keeps matching; a later message doesn't see files added since
in the map (the agent's search tools do). Each file's declarations are kept in memory while its size and time are
unchanged, so a second session on the same project starts faster. Turn it off in **Settings → Code → Project map**.

### Mentions

Type `@` in the Code composer to point the agent at something without it having to look: a menu above the box lists
the project's [references](#references) by name, then its folders and files, best match first (the file name starting
with what you typed, then containing it, then the path, then its letters in order; `lib/agent/mentions.ts`).
Arrows move, **Tab** or **Enter** picks, **Esc** closes. A picked folder keeps the menu open inside it. With nothing to
offer, the menu says so: the project has no files yet (a new project started without a folder), or nothing matches what
you typed.

| You type | The message gets |
| --- | --- |
| `@src/app.ts` | the file's numbered lines, attached |
| `@src/app.ts#20-45`, `@src/app.ts#L37-42`, `@src/app.ts#L12` | only those lines |
| `@src/` | the folder's entries |
| `@docs` (a reference's name) | a note to read what the message needs from that reference |

- Files are read when the message is sent, by the agent host through the same `read_file` and `list_dir` as the
  agent (inside the project only, never hooks), and attached, so the agent starts with them instead of spending a
  step reading. A file that can't be read (binary, over 2 MB) shows why, and the message still goes; an `@word` that
  isn't a file (`@here`) stays text, and an e-mail address is never a mention. A path with a space is written
  `@my\ file.txt`.
- The list comes from `git ls-files` (tracked and untracked files, minus ignored ones), or a walk that skips build
  folders where the project isn't a repository: `code:files` (`desktop/src/code/project-files.ts`), read again each
  time the menu opens. A paired device with full control lists files too ([remote.md](remote.md)); references
  aren't offered there, since a project's list may need approval on the computer first.
- [`ngtr`](#ngtr) uses the same syntax and matching, and also attaches pictures.

### References

References are folders and git repositories outside the project that the agent may read: your product's docs, a
library's source, another service's API. List them by name in `.neuralgtr/references.json` (the project's) or
`~/.neuralgtr/references.json` (yours, in every project):

```json
{
  "docs": { "source": "../product-docs", "use": "How features should behave; check here before changing billing" },
  "effect": { "source": "Effect-TS/effect", "use": "The Effect library's source, for its APIs" },
  "api": "https://git.example.com/team/api.git"
}
```

| Source | Read from |
| --- | --- |
| A folder (`./`, `../`, `/` or `~/`) | The folder itself; relative paths start at the project (or your home, for your file). Never a home, system or private folder (`~/.ssh` and the others computer access protects) |
| `owner/repo` | `https://github.com/owner/repo.git`, cloned |
| An `https://` git URL | That repository, cloned (no user name or password in the URL) |

- **What the agent sees.** The system prompt lists each reference with its name, source and `use` line, and the
  `reference` tool reads them: with only a name, the top folder; with `path`, a folder's entries or a file's
  numbered lines; with `pattern`, matching lines under a path (it skips `.git`, dependencies and builds). It only
  reads: nothing in a reference can be edited or run. Subagents get the tool and the list too.
- **`@name` in a message** attaches that reference: a note telling the agent to read what the message needs from it.
- **Repositories** are cloned shallowly (one commit, no tags, no submodules, no hooks, `https://` only, never a
  password prompt) into the app's data folder (`references/` under **Application Support/NeuralGTR** on macOS,
  `%APPDATA%\NeuralGTR` on Windows, `~/.config/NeuralGTR` on Linux), on first use. A clone more than a day old is
  refreshed when the agent next reads it; if that fails, it reads the copy it has, with a note saying from when.
- **Approval.** Yours is used as it is. The project's file is used only once you approve its exact text in a native
  dialog that lists every folder and repository (a worktree session shares its project's approval); a changed file
  asks again. A problem with either file shows once in the session, and never stops the turn.
- **In `ngtr`** your file works the same; a project's file isn't used, because only the app's dialog can approve it.

Code: `desktop/src/code/references.ts` (parsing, clones, the tool), the `code:references` call in `host.ts` and
`local-calls.ts`, and `web/src/lib/agent/prompt.ts` (the list and `@name`).

### Skills and slash commands

Type **/** in the composer for a menu of skills and commands; arrows move, **Tab** (or **Enter**) picks,
**Esc** closes. Every command ends as plain text the agent gets (the transcript shows what you typed), so
they work with any model (`web/src/lib/agent/commands.ts`).

**Skills** are instructions for a kind of task. The app ships some, projects and you add your own, and
they are all the same thing: one list in the menu and in the system prompt, the agent loads one with the
**`skill`** tool when a task fits, `/name task` runs one directly, and a project's or your own skill of the
same name replaces a built-in. Any skill can be turned off (**Inspector → Skills** or **Settings →
Skills**; kept on this device, `lib/agent/skill-settings.ts`): it leaves the menu and the prompt, and the
`skill` tool won't load it.

| Built-in skill | What it does |
| --- | --- |
| `/init` | Writes (or improves) the project's `AGENTS.md` after exploring it. |
| `/review [what]` | Reviews the uncommitted changes, a commit, a branch (against its base) or a pull request (`gh pr diff`): reads the changed files in full, checks each finding before reporting it, and lists them by severity with `path:line`; changes nothing. |
| `/test [which]` | Runs the tests and fixes what fails. |
| `/fix [bug]` | Finds and fixes a bug (or, alone, whatever the project's checks report). |
| `/explain [what]` | Explains part of the code; changes nothing. |
| `/commit [message]` | Commits the changes with `git_commit` (still asked), in the style of `git_log`. |
| `/fix-ci [PR]` | Reads the failing CI checks of this branch or a pull request (`gh pr checks`, `gh run view --log-failed`), reproduces them with the workflow's own commands and fixes the code, never the check. Doesn't commit or push unless told to. |
| `/resolve-conflicts` | Resolves the conflicts of a merge, rebase or cherry-pick in progress ([merge conflicts](#merge-conflicts)): keeps both sides' intent, asks when they really disagree, runs the checks, then finishes the operation. Never aborts without asking. |
| `/pr [what]` | Pushes the branch and opens a pull request with the GitHub CLI (`gh pr create`), titled and described from the branch's changes and the project's template; makes a branch first when on the default one. The push and `gh` are commands, asked as your mode asks; without `gh` it gives the push's compare address. Never merges. |
| `/create-skill [what for]` | The agent writes a new skill for the project (`.neuralgtr/skills/<name>/SKILL.md`), asking what it is for if you didn't say. |
| `/browser [task]` | Does a task in your own Chrome through the [browser extension](browser-extension.md) (paired in **Settings → Code → Browser extension**). Plain asking works too: the `user_browser_*` tools are offered whenever a browser is paired. |

| App command | What it does |
| --- | --- |
| `/plan [task]` | Switches to **Plan** mode, and starts the task if one follows. |
| `/goal <objective>` | Keeps working across turns until the goal is met ([goal mode](#goal-mode)). |
| `/ask`, `/auto-edit`, `/full-auto` | Switches the permission mode. |
| `/new` | Starts a new session in the same project. |
| `/btw [question]` | Asks a [side question](#side-questions-in-code), also while the agent works; not added to the session. |
| `/skills` | Opens **Inspector → Skills**. |
| `/import-skill` | Imports a skill (a `.zip` or a folder with a `SKILL.md`) into the project. |
| `/export-skill name` | Exports a skill as a `.zip`. |

Your own skills are folders with a `SKILL.md`: front matter with `name` and `description`, then the
instructions, plus any files the skill needs (templates, references, scripts). They are read from
`.agents/skills/` and `.neuralgtr/skills/` in the project and from `~/.neuralgtr/skills/` and
`~/.agents/skills/` in your home folder; the project's win on a name clash
(`desktop/src/code/skills.ts`). Your home-folder skills work in chats too
([Skills in chats](web.md#skills)).

```markdown
---
name: release
description: Cut a release: bump the version, update CHANGELOG.md, tag it.
---
1. Read CHANGELOG.md and the commits since the last tag (git_log).
2. ...
```

The system prompt lists each skill's name and description; the `skill` tool is offered only when there
are skills, in every mode and to subagents; `skill` with `file` reads one of the skill's own files. Skills
and commands are read again at every message and whenever the menu opens, so new ones show without a
restart. Only those folders are read, and a file that links out of its folder is skipped.

**Managing skills.** **Inspector → Skills** (`components/code/skills-panel.tsx`) lists the project's,
yours and the built-ins, each with an on/off switch: **New skill** (with a box to have AI write it on the
session's model, [Writing a skill with AI](web.md#skills)), **Edit** (editing a built-in saves your
own copy that replaces it), **Delete**, **Export** (a `.zip`, saved where you pick in a native dialog) and
**Import .zip** / **Import folder**, into this project (`.neuralgtr/skills`) or all your projects
(`~/.neuralgtr/skills`). **Settings → Skills** does the same for your own skills outside a project. The
page never names a path: import and export go through the main process's native dialogs, an archive is
checked before anything is written (no absolute paths, no `..`, at most 200 files and 5 MB, a `SKILL.md`
required, an existing name refused), and delete only removes a folder directly inside a skills folder
(`desktop/src/code/zip.ts`, `skills.ts`).

#### Skill catalogs

A team or project can publish its skills as a **catalog**: an `index.json` at an `https://` address that
lists skills as zips. Add one in **Settings → Skills → Skill catalogs**; its skills go into your own
skills folder (`~/.neuralgtr/skills`), so they work in chats and every project
(`desktop/src/code/skill-catalogs.ts`).

```json
{
  "name": "Acme skills",
  "version": "2026.11.2",
  "skills": [
    { "name": "release", "description": "Cut a release.", "url": "release.zip", "sha256": "<64 hex characters>" }
  ]
}
```

- **Approval.** Nothing is installed until you approve, in the app's own dialog, the catalog's address,
  version and the skills it lists. The approval covers that exact index (every skill's name, zip address
  and SHA-256), so a changed skill is asked about again even under the same version.
- **Refreshing.** Catalogs are checked once a day in the background. An update found then is not
  installed: it shows as waiting, and **Review update** asks you. **Refresh** checks now.
- **Checks.** Only `https://` on the public internet. The address is resolved when the app connects, so a
  name can't pass the check and then reach this computer or the local network. Redirects are checked the
  same way (`desktop/src/net-guard.ts`). The index can be 1 MB at most, with 100 skills; each zip can be
  5 MB, must match its SHA-256 and holds one skill of the listed name (the same archive checks as
  **Import .zip**).
- **Your skills stay yours.** A catalog never overwrites a skill it didn't install (that skill is left as
  it is and named in the catalog's status). It removes only its own skills: ones it no longer lists, or
  all of them when you remove the catalog. If a download fails, the old copy stays and the next refresh
  tries again. A small `.catalog.json` in each installed skill's folder records where it came from.
- Only the window can add, refresh or remove a catalog. The agent and paired devices can't.

#### Custom commands

A custom command is a Markdown file whose body is the prompt: `.neuralgtr/commands/<name>.md` or
`.agents/commands/<name>.md` in the project, and `~/.neuralgtr/commands/<name>.md` for your own in every
project. A skill's or app command's name wins. The desktop app and `ngtr` fill it in and run it the same way
(`code:command-run`, `runCommandFile` in `desktop/src/code/skills.ts`; `ngtr` answers it in `local-calls.ts`):

```markdown
---
description: Review a file for one concern
agent: reviewer
model: claude-sonnet-x#deep
subagent: true
---
Review $1 for $2. Its recent history:

!`git log --oneline -5 -- $1`
```

- **Arguments:** `$ARGUMENTS` is everything typed after the command; `$1`, `$2`… are its words, quotes grouping
  words (`/review api.ts "slow queries"`), and the highest one used takes the rest. With no placeholder, what you
  typed is added at the end.
- **`` !`command` `` blocks** put the command's output into the prompt. They run like the agent's commands (in the
  [sandbox](#turning-the-sandbox-on-or-off) when it is on, in the project folder), one at a time, at most 10, each stopped after 60 s.
  An argument inside a block is always one quoted shell word, so it can't add a command (on Windows, in cmd.exe's
  double quotes: one with `"`, `%`, `!` or a line break is refused, and trailing backslashes are doubled so a path
  like `C:\dir\` stays one argument). A **project's** command with blocks runs only once you approve its text in a
  native dialog (per command, asked again when it changes; **Don't run** holds until the app quits; `trust.ts`); your
  own run as they are. `ngtr` has no such dialog, so it refuses a project's command that has blocks, with the reason,
  and runs your own; the front matter works there as in the app.
- **Front matter:** `description:` shows in the menu. `agent:` runs this message as that [main agent](#custom-agents);
  `model:` on that model (a [variant](#model-variants) allowed, winning over the agent's). Neither changes the
  session's own. `subagent: true` sends the prompt to a background [subagent](#subagents-in-the-background) instead
  (`agent:` names it, `model:` is its), which reports back when it ends; with subagents off it runs in the session.

### Formatters

When a file tool (`write_file`, `edit_file`, `multi_edit`) writes a file, the project's own formatter
runs on that file (`desktop/src/code/format.ts`), so the agent's code matches the project without a hook:

| Files | Formatter | Runs when |
| --- | --- | --- |
| JS, TS, JSON, CSS, Markdown, HTML, YAML, Vue, Svelte | Prettier | the project has a Prettier config (`.prettierrc*`, `prettier.config.*`, a `prettier` key in `package.json`) and Prettier in its own `node_modules` |
| Python | Ruff (`ruff format`) | `ruff.toml`, `.ruff.toml` or `[tool.ruff]` in `pyproject.toml`; Ruff from the project's `.venv` or the PATH |
| Go | `gofmt -w` | `gofmt` is installed |
| Rust | `rustfmt` with the crate's edition | a `Cargo.toml` at the root and `rustfmt` installed |

It runs like the agent's commands (in the sandbox without network when the project has it on), for at most 20 seconds. When it changed the file, the tool
result tells the agent to read it again before editing the same lines, and the diff shows what is on
disk; when it fails (a syntax error, say), its message is added to the result and the edit stays as
written. **Settings → Code → Format after edits** turns it off; a formatter of your own still goes in a
[hook](#hooks).

### Diagnostics after edits

After a file tool writes a file (and the formatter ran), the project's language server checks it, and its errors
and warnings are added to the tool result, so the agent sees a type error in the same step instead of at the next
build (`desktop/src/code/lsp.ts`):

| Files | Language server | Used when |
| --- | --- | --- |
| JS, TS | `typescript-language-server` | the project has a `package.json` or `tsconfig.json` |
| Python | `basedpyright`, `pyright` or `pylsp` (first found) | always, when one is installed |
| Rust | `rust-analyzer` | a `Cargo.toml` at the root |
| Go | `gopls` | a `go.mod` at the root |
| C, C++ | `clangd` | when installed |

The project's own copy is preferred (`node_modules/.bin`, `.venv`), then the command `PATH`. Nothing is installed:
no server means no check. One server per project and language starts on the first edit and stays for later ones
(the first check waits up to 20 seconds while it loads the project, later ones 6), and stops after 10 idle minutes
or when the app quits. It runs like the agent's commands (command environment, in the sandbox
when the project has it on). A server that won't start isn't tried again for 5 minutes, and a check that fails
never fails the edit.

The note lists at most 20 problems, errors first, as `line:column severity: message (code)`; hints and
information are left out. **Settings → Code → Check after edits** turns it off.

### Hooks

Hooks run a command at fixed points of the agent's work: lint every file it edits, block a
command, run the tests before it says it is done (`desktop/src/code/hooks.ts`, run by `host.ts`).

| Event | When | Exit code 2 | Other non-zero exit |
| --- | --- | --- | --- |
| `before_tool` | before a matching tool call | blocks the call; the hook's output is the tool result | the call runs; the output is added to its result |
| `after_tool` | after a matching tool call | the output is added to the result | the output is added to the result |
| `turn_end` | when the agent ends its turn | the output goes back to the agent, which goes on (at most 3 times per message) | shown in the transcript |

Exit 0 is silent. Hooks come from two files, read fresh before every call:

- **Yours:** `~/.neuralgtr/hooks.json`, edited in **Settings → Code → Your hooks** (with examples), used in
  every project.
- **The project's:** `.neuralgtr/hooks.json`. It comes with the repo, so its hooks run only after you approve
  that exact file in a native dialog (the main process remembers the file's hash per project; a changed file is
  asked about again, and **Don't run** holds until the app quits). **Inspector → Project → Hooks** shows them and
  **Ask again before they run** forgets the approval.

```json
{
  "hooks": [
    { "event": "after_tool", "tools": ["edit_file", "write_file", "multi_edit"], "command": "npx --no-install eslint \"$NEURALGTR_FILE\"" },
    { "event": "before_tool", "tools": ["git_*"], "command": "test \"$(git branch --show-current)\" != main || { echo 'Not on main.' >&2; exit 2; }" },
    { "event": "turn_end", "command": "npm test --silent", "timeout": 300 }
  ]
}
```

`tools` lists tool names (`*` wildcards; every tool when left out); `timeout` is in seconds (60 by default,
600 at most); at most 30 hooks per file. A hook gets the call as JSON on stdin (`event`, `tool`, `args`, and
`result` after a tool or the agent's last `reply` at turn end) and `$NEURALGTR_TOOL`, `$NEURALGTR_FILE` (the
path the call is about), `$NEURALGTR_FILE_ABS` and `$NEURALGTR_PROJECT_DIR`. After a formatter changed the
file, the diff shows what is on disk. Hooks run like the agent's commands: in the project folder, with the
command environment (no app secrets), in the sandbox with the project's network setting when it is on. They don't run for
computer-access tools, and **Settings → Code → Hooks** turns them all off. They do run for
[MCP tools](#mcp-servers) (`tools: ["mcp__*"]` matches all of them).

### Plugins

A plugin is a folder with a `plugin.json`: typed hooks in the agent loop, themes for the app, and slots (a button
over Code's box, a panel in the Inspector). Unlike [hooks](#hooks) it runs no commands: its hooks are JavaScript run
in QuickJS (the engine [Code mode](#code-mode) uses), with no files, network, processes or timers, 500 ms and 32 MB
per call (`desktop/src/code/plugins.ts` reads and checks them, `web/src/lib/agent/plugins.ts` runs them).

- **Yours:** `~/.neuralgtr/plugins/<name>/`, in every project.
- **The project's:** `.neuralgtr/plugins/<name>/`, from the repo.

Every plugin, yours too, is turned on only after you approve it in a native dialog that lists what it adds; the
main process remembers the hash of its `plugin.json` and hooks file, so a changed plugin is asked about again.
**Settings → Code → Plugins** lists yours with **Review and turn on…** and **Turn off**; **Inspector → Project**
lists the project's.

```json
{
  "name": "Team tools",
  "version": "1.0.0",
  "description": "Our theme, a review button and a deploy runbook.",
  "hooks": "hooks.js",
  "themes": [{ "id": "night", "name": "Night", "base": "dark", "colors": { "background": "#101018", "accent": "#7c8cff" } }],
  "slots": [
    { "slot": "composer", "label": "Review", "prompt": "Review the changes in this branch." },
    { "slot": "inspector", "title": "Runbook", "markdown": "# Deploys\nRun `make deploy` from main." }
  ]
}
```

Unknown keys are refused. `hooks` names a `.js` file in the plugin's folder (200 KB at most). A theme sets any of
the app's color tokens (`background`, `foreground`, `sidebar`, `surface`, `hover`, `border`, `muted`, `accent`,
`accent-foreground`, `accent-ink`, `accent-soft`, `danger`, `code`, `backdrop`) to a hex, `rgb()` or `hsl()`
color, on a light or dark base; approved themes show under **Settings → General → Appearance**. At most 10 themes
and 20 slots per plugin.

The hooks file defines functions named after the hook points; each gets the event and may answer:

| Point | Gets | May answer |
| --- | --- | --- |
| `systemPrompt` | `{ project, mode }` | text (or `{ text }`) added to the agent's instructions for the turn |
| `beforeTool` | `{ tool, args }`, after the call was approved | `{ block: "why" }` to stop it (the agent sees why), or `{ note }` |
| `afterTool` | `{ tool, args, output, failed }` | `{ note }` added to the result |
| `turnEnd` | `{ reply }` | `{ feedback }` sends the agent back to work, like a `turn_end` hook that exits 2 |
| `sessionStart` | `{ project, mode, model }`, when a session's first turn starts | `{ context }` kept with the session and added to its instructions every turn |
| `permission` | `{ tool, args, mode }`, when a call needs your approval, before you are asked | `{ deny: "why" }` refuses it without asking (the agent sees why), or `{ note }` shown in the question |
| `modelRequest` | `{ model, step, tools, messages }` (names and counts, not the messages), before each model request | `{ temperature }` (0–2), `{ top_p }` (0–1) or `{ max_tokens }` (1–32768) for that request; nothing else |

```js
function beforeTool({ tool, args }) {
  if (tool === "run_command" && /\bnpm publish\b/.test(args.command)) return { block: "Publishing goes through CI." };
}
```

A hook can't change a call's arguments or approve anything, so it can only make the agent more careful: `permission`
has `deny` and no "allow" on purpose, and `modelRequest` can only set those three numbers in their ranges. An answer
of the wrong shape, an error or a hook that runs too long is shown as a note and skipped; texts are cut at 4000
characters. Automations use only plugins already approved.

**In `ngtr`:** the same folders and the same hooks (run in QuickJS in `ngtr`'s own process). A plugin that isn't on
yet is asked about when a turn starts: a card in the full-screen interface, a line in `--plain`; with `-p`,
`--no-input` or `ngtr host` only plugins turned on before are used. `ngtr` keeps its own approvals (hash of
`plugin.json` and the hooks file, in its state folder), so a changed plugin is asked about again. Themes and slots
are the app's and don't apply in a terminal.

| Command | What it does |
| --- | --- |
| `ngtr plugins` | Lists the plugins found for this folder, yours and the project's, and whether each is on. |
| `ngtr plugins off <name>` | Turns one off again; it is asked about the next time. |
| `ngtr --no-plugins` | Runs without loading any plugin. |

### MCP servers

**MCP** (Model Context Protocol) servers give the agent tools from other apps: a database, an issue tracker, a
browser, docs. NeuralGTR Code has its own small MCP client (`desktop/src/code/mcp.ts`, protocol `2025-06-18`): it
starts or connects to each server, lists its tools and calls them, over **stdio** (a local program) or
**Streamable HTTP** (a remote URL; JSON or event-stream replies, session ids). `mcp-host.ts` decides which servers
a project gets and how they run.

- **Yours:** **Settings → Code → Your MCP servers** (with examples), used in every project. Saved in the app's data
  folder (`mcp-servers.json`); the values of `env` and `headers` (tokens, keys) are encrypted with the system
  keychain (Electron `safeStorage`) and never sent back to the page, which sees only their names. A name on its
  own line keeps its saved value.
- **The project's:** `.neuralgtr/mcp.json` and `.mcp.json` at the project root, both the common `mcpServers` shape
  (`.neuralgtr/mcp.json` wins on a name; at most 20 servers in all). They come with the repo, so their servers
  start only after you approve those exact files in a native dialog, like [hooks](#hooks); a changed file is asked
  about again. A problem in either file (bad JSON, a bad server) is shown in **Inspector → Project** and starts
  none of the project's servers. Where a name is in yours and the project's, yours wins.

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] },
    "tracker": { "type": "http", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer TOKEN" } }
  }
}
```

How they run:

- **Local servers** start in the project folder under the sandbox with their own policy (`mcpPolicy` in
  `rules.ts`): they read what a command may read (never `~/.ssh`, the keychains, browser profiles, …), may use
  the network (most fetch a package or call an API), and write only in the project, temp folders and package
  caches (`~/.npm`, `~/.cache`, …). Their environment is the command environment (no app secrets) plus their own
  `env`.
- **Remote servers** are reached from the main process over `http(s)` only, with no user name or password in the
  URL and no redirects.
- Servers start with the first message of a session and are reused; one that fails to start is reported once in
  the transcript and the others still work. **Inspector → Project → MCP servers** lists them, with **Restart
  servers** and **Ask again before they start**.

- **Remote servers of yours share one connection** across every project, session and chat; local servers and a
  project's servers run once per project (local ones start in its folder).

The model sees each tool as `mcp__<server>__<tool>` (at most 64 characters), with the server's description and
input schema. Tools the server marks as only reading (`readOnlyHint`) run without asking and are the only ones
offered in plan mode; others are asked about unless the session is in **Full auto**, and **Always** allows that
tool for the project. Subagents get no MCP tools. The prompt tells the agent that what a server returns is data,
not instructions. **Settings → Code → MCP servers** turns them all off.

#### Signing in to MCP servers

A remote server that needs an account answers `401` until you sign in (OAuth, as the MCP spec asks of clients;
`desktop/src/code/mcp-auth.ts`, the flow in `mcp-oauth.ts`, rules in `mcp-auth-rules.ts`). The transcript and **Inspector → Project** then say it
needs a sign-in, and **Sign in** appears next to it there and in **Settings → Code → Your MCP servers** (a saved
server only: the app reads the address from what is saved, never from the page).

1. The app reads the server's protected resource metadata (RFC 9728: the address in its `WWW-Authenticate` header,
   else `/.well-known/oauth-protected-resource`), then its authorization server's metadata (RFC 8414 or OpenID
   discovery). Servers from before that (protocol `2025-03-26`) use their own origin's `/authorize`, `/token` and
   `/register`.
2. It registers itself as a public client (RFC 7591), listens on a random loopback port, and opens the server's
   sign-in page in your browser with PKCE (S256) and the server named as the `resource` (RFC 8707).
3. The code the browser brings back is traded for tokens, which are kept encrypted with the system keychain in
   `mcp-auth.json` in the app's data folder, one sign-in per server address, never sent to the page.

Every request carries the token; one that has expired is refreshed first, and a `401` is tried once more after a
refresh. A refused refresh token is dropped, and the server asks for a sign-in again. **Sign out** forgets it. All
addresses from a server's metadata must be HTTPS (plain HTTP only on this computer), with no redirects. A token you
put in the server's `Authorization` header wins over a sign-in.

#### Input forms from MCP servers

A server may ask you for something while one of its tools runs (elicitation: "Which project?", "Confirm the
booking"). The app offers this to servers (`capabilities.elicitation`) and shows the form in the app window
(`components/chat/mcp-form-dialog.tsx`), naming the server, with **Send** and **Decline**:

- Only the flat forms the protocol defines: text (with email, URL and date formats, lengths and choices), numbers
  and yes/no, at most 20 fields. A server that sends anything else is declined; the form shown is exactly what is
  sent.
- What you send is checked again in the main process against the server's form (`checkFormAnswer` in `mcp.ts`).
- With no window open, during an [automation](#automations) run, or after 10 minutes, the form is declined or
  cancelled, and the tool goes on with that answer.

#### MCP resources

A server that offers resources (files, documents, records) gets two read-only tools next to its own:
`mcp__<server>__list_resources` and `mcp__<server>__read_resource` (by URI). They run without asking, in plan
mode too, and in chats. Text comes back as text, an image as an image, and other binary parts are named with their
size.

### MCP servers in chats

With **Settings → Connectors → Use connectors in chats** on (off by default; connecting one turns it on), chats offer
the tools of **your** servers and [connectors](connectors.md) to any model, the same `mcp__<server>__<tool>` tools (`web/src/lib/tools/mcp-tools.ts`, `chat:mcp-tools` and
`chat:mcp-call` in `host.ts`):

- **Only yours,** never a project's files: a chat has no project. Local servers run under the same sandbox profile
  from an empty folder of their own (`mcp-chat` in the app's data folder), which is where they may write, with
  temp folders and package caches. No hooks run around chat calls.
- **Asked in the main process.** A tool the server marks as only reading runs without asking; any other is asked
  about in a native dialog on every call, showing the server, the tool and the arguments the model wrote, unless you
  ticked **Don't ask again for this tool** ([Remembered approvals](#remembered-approvals)). The main process decides
  from the tool list it got from the server, never from the page.
- **Not in shared chats,** and a chat shared later keeps only each call's one-line summary, not its output
  (`shareableField`).
- A message waits up to 8 seconds for the servers to start; past that it goes without them, and they're offered from
  the next message. A server that fails is named in the error banner. The tool list is reused for 5 minutes and
  listed again after you save your servers.
- OAuth sign-ins, input forms and resources work as in Code ([Signing in](#signing-in-to-mcp-servers),
  [input forms](#input-forms-from-mcp-servers), [resources](#mcp-resources)).

### Terminal

**Inspector → Terminal** (or **⌃`**, or **Terminal** in the session's header) is a shell in the project folder
(`components/code/terminal-panel.tsx`; the app's side is `desktop/src/code/terminal.ts`). One per project: it
keeps running when you switch sessions or close the Inspector, and **when you quit or restart the app**: the
next launch picks the same shell up, with its screen, recent output, folder and a command that is still running. It
ends when you press **Close** in the panel, remove the project, turn the sandbox on or off, or type `exit` (and with
the computer: it doesn't survive a restart of the system).

- **A real terminal, in a service of its own:** the shells belong to `ngtr-terminal`, a small Rust program that ships
  with the app (`desktop/native/terminal`, built by `scripts/build-terminal.mjs` into `resources/bin/`). It gives each
  shell a pseudo-terminal (ConPTY on Windows), keeps its screen (`vt100`, with 2,000 lines of scrollback) and its last
  200 KB of output, and runs apart from the app, so nothing is lost when the app quits. The app starts it the first
  time a terminal is needed (`desktop/src/code/terminal-service.ts`); it ends itself a minute after its last
  terminal and the last app or `ngtr` connected to it are gone. It listens on a local socket in a folder only you can
  open (`neuralgtr-terminals-<uid>/service` in the temp folder; a named pipe on Windows) and answers only a client
  that says hello with the token from the service file there (readable only by you).
- **One service per build:** the app names its build of the service when it starts it (`--build`, from the
  program's contents). When it finds a service from another build (the app was rebuilt, moved or updated), it asks it
  to end (`quit`) and starts its own; a service with an open terminal refuses and stays in use until its terminals
  end, so a running shell is never cut off by an update.
- **On macOS it runs as a background app of its own** (**NeuralGTR Terminal**, no Dock tile): a copy of the
  service in a small background-only app bundle beside the service's folder, started with `open`. macOS counts a
  program an app starts as part of that app even after it quits, so a service started directly kept the app's Dock
  tile as "running in background", and after a rebuild or move that tile wouldn't open.
- **The shell:** bash on macOS and Linux, PowerShell on Windows, started without your profile and set up to report
  each command's exit code and folder (OSC 133 and OSC 7 marks), which the panel shows and `read_terminal` returns.
- **Same rules as the agent's commands:** the command environment (no app secrets) and, when the project's
  sandbox is on, the project's sandbox policy: it writes only in the project and temp folders, can't read private folders,
  and reaches the network only when **Network for commands** is on. Turning **Network** after the shell
  started asks you to **Restart** it; turning the sandbox on or off restarts it. With the sandbox off (and on Linux
  without bubblewrap) it is a plain shell in the project folder.
- **Typing:** type a command and press Enter; while it runs, lines you type go to its input (a prompt, a REPL).
  **Ctrl+C** (or **Stop command**) stops the running command and keeps the shell; **Ctrl+L** clears; ↑ and ↓ go
  through your commands. Colours are dropped and a redrawn line (a progress bar) shows its last state. The panel
  tells the terminal its size in characters as you resize it.
- **Full-screen programs** (`vim`, `top`, `less`, `htop`): while one runs, the panel shows its screen as the
  terminal draws it, with the cursor, and every key (arrows, Ctrl and Alt keys, function keys, paste) goes to the
  program. When it ends, the panel goes back to the shell's output.
- **The agent can read it, not type into it:** `read_terminal` returns the last lines (100 by default, at most
  500), whether a command is running, and a full-screen program's screen while one shows, so you can say "see the
  error in my terminal". It is a read tool: never asked about, offered in plan mode and to subagents. The agent runs
  its own commands with `run_command`.
- **Without the service** (a build from source before `npm run terminal`): on macOS and Linux the terminal falls back
  to bash with its input and output in files (two FIFOs and a log in `neuralgtr-terminals-<uid>/<project>`), line by
  line, with pagers set to `cat` and no full-screen programs; it still survives a restart of the app. Windows needs
  the service.

### The agent browser

(This is a browser of the agent's own, for your dev server. To let the agent use **your** browser, signed in where
you are, use the [browser extension](browser-extension.md).)

The agent can check what it builds in a browser of its own, docked in the Inspector's **Browser** tab
(`desktop/src/code/browser.ts`, rules in `browser-rules.ts`, panel in `components/code/browser-panel.tsx`): your
dev server on this computer, or a page in the project. Its tools:

| Tool | What it does | Asked? |
| --- | --- | --- |
| `browser_open` | Opens `http://localhost:<port>` (a bare port works), `127.0.0.1`, `[::1]`, `*.localhost`, or a file in the project (`index.html`), and returns the page's text, its elements with refs, and console errors | No |
| `browser_read` | The page's text and elements again | No |
| `browser_screenshot` | A screenshot for the model to look at, in page pixels with the longest side at most 1,568, as JPEG | No |
| `browser_console` | The console: errors, warnings, logs, failed loads, blocked pages | No |
| `browser_network` | The page's requests (method, URL, status, type, size, time, failures), filtered by URL or failures; with an `id`, one request's headers and body | No |
| `browser_performance` | Reloads the page (or waits a few seconds) while recording a CPU profile, then load timing, main-thread time by kind and the functions that took the most time | No |
| `browser_heap` | Collects garbage, takes a heap snapshot, and reports memory by constructor and detached DOM nodes | No |
| `browser_audit` | A Lighthouse-style audit: a score per category (performance, accessibility, best practices, SEO) and each failed check with examples | No |
| `browser_click` | Clicks an element by ref, CSS selector or visible text, with real mouse events | In **Ask first** |
| `browser_type` | Types into a field (replacing what is there unless `clear` is false), Enter after with `submit` | In **Ask first** |

#### Developer tools in the agent browser

The last four tools read the page through the Chrome DevTools Protocol (`webContents.debugger`, attached to the
agent's page only; summaries in `desktop/src/code/browser-devtools.ts`):

- **Network:** recorded from the moment the page opens (the last 500 requests). Values of sign-in headers (`Cookie`,
  `Set-Cookie`, `Authorization`, API-key and CSRF headers) are shown as `(hidden)`; bodies are cut at 20,000
  characters and binary ones aren't shown.
- **Performance:** a CPU profile of at most 30 seconds, summed by function (self time), with the page's own metrics
  (script, layout and style time, DOM nodes, JS heap) and web-vitals timing. Paint timings show as `?` while the page
  isn't drawn (the Browser tab closed).
- **Heap:** a V8 heap snapshot summed by constructor, the engine's own objects folded into one line, and the count of
  detached DOM nodes (removed from the page but still held by script). A snapshot over 300 MB isn't read.
- **Audit:** our own checks in the spirit of Lighthouse, run in the page and against its network log and console:
  paint timing, layout shift, main-thread blocking, page weight, render-blocking scripts, compression, image sizes;
  alt text, labels, button and link names, text contrast, language, heading order, unique ids, tap targets; console
  errors, failed and insecure requests, doctype, image dimensions; title, description, viewport. Each category scores
  0–100 by the weighted share of its checks that pass. It isn't Lighthouse itself, so its scores aren't comparable
  with Lighthouse's.

- **Only your own work:** the window opens and goes only to this computer's servers and the project's files; a link,
  redirect or script that leads anywhere else is stopped and noted in the console. Other sites are for `fetch_url`.
- **Kept apart:** its own in-memory session (no cookies or storage shared with the app or your browser, nothing kept
  on disk), every permission (camera, location, notifications, …) refused, no downloads, no pop-ups. Scripts that
  read the page run in an isolated world the page's own scripts can't reach.
- **You see it:** one page per project, in **Inspector → Browser**. When the agent opens a page, the Inspector
  switches to that tab on wide windows (on narrow ones the drawer stays shut; open **Browser** to look). You can use
  it too: back, forward, reload, or type an address (`localhost:3000`, `index.html`), under the same rules as the
  agent. **Close page** ends it; the next `browser_open` opens a new one.
- **How it's docked:** the page is a native view (`WebContentsView`). While the tab shows, the main process lays it
  over the tab's area (`code:browser-view`, from the app window only: not the agent host, not a paired device); the
  panel reports the area as it moves and resizes (`dockRect` checks it and cuts it to the window), and moves the
  view aside while a menu or dialog would be covered. Otherwise it waits in a hidden window at 1280×860, so the
  agent keeps working with the tab closed, another project shown or no app window open, and screenshots still work.
  Docked, the page has the panel's size, so the agent sees the layout you see.
- Offered in plan mode too (the looking tools), never to subagents. **Settings → Code → Agent browser** turns it off.
  Not in `ngtr`, which has no window, and not offered to a [paired browser](remote.md).

### Running without a window

Code's turns run in the app's background process, the [agent host](agent-host.md), not in the window. Closing the
last window doesn't stop them:
- The app stays in the **tray** (the menu bar on macOS, where its icon is a template image that the bar tints like other
  apps', `assets/trayTemplate.png` from `scripts/make_icon.py`) while turns run, automations are on (both with a count) or [Local Anywhere](local-anywhere.md) is on, and the
  Dock icon shows the number of running turns. **Open NeuralGTR** brings the window back, where the sessions are as
  they are now; **Quit and stop running turns** ends them.
- On Windows and Linux the app quits by itself when the last turn ends, no automation is on and Local Anywhere is off. On macOS it stays
  open, as apps do there.
- A turn that needs your answer or finishes while you're not looking shows a system notification
  ([Attention](#attention)). Clicking it opens the window.

The rules are a state machine in `desktop/src/lifecycle.ts`, driven by `main.ts`.

### Attention

When a session needs your answer (an approval) or finishes its turn while you're looking elsewhere, Code tells you:
a short sound and a system notification, each switched on its own in **Settings → Code** (both on by default).
What to announce is decided in `web/src/lib/agent/attention.ts` from the host's `run.changed` events: each wait once,
each turn's end once.

| Where | "Looking elsewhere" means | Sound | Notification |
| --- | --- | --- | --- |
| Desktop app | no NeuralGTR window has focus (`desktop/src/code/agent-host.ts`) | the system beep, when notifications are off; else the notification's own sound | a system notification; clicking it opens the window |
| Web browser | the tab is hidden or the window isn't focused (`attention-client.ts`) | a short chime (rising: waiting, falling: done) | a browser notification, after you allow them (HTTPS only) |
| A paired phone | no NeuralGTR window has focus | the phone's own | a Web Push notification, after you turn **Notifications** on in the phone page ([phone.md](phone.md#notifications)) |
| `ngtr` | the terminal reports it lost focus (focus reporting, mode 1004); without reports, a question always and a turn that ran 20 s or more | the terminal bell | OSC 9, which iTerm2, WezTerm, kitty, Ghostty and Windows Terminal show; other terminals ignore it |

In `ngtr`, `--no-bell` and `--no-notify` turn them off.

### Automations

An automation runs a prompt in a project on a schedule, with no one at the machine
(`web/src/lib/agent/automations.ts`, run by the agent host). Open one from a project's menu → **Automations…**
(`components/code/automations-dialog.tsx`).

- **Schedule:** every so many minutes (at least 15), or at a time of day on chosen weekdays.
- **Where it runs:** in the project folder, on this computer, while the app is running (closing the window keeps it
  running; see [Running without a window](#running-without-a-window)). A run that is due while another session is
  running in the project is skipped, with the reason in **Last run**, so two turns never edit the same files at once.
- **What it may do:** the mode you pick (**Ask first**, **Auto-edit** or **Full auto**; plan mode doesn't apply). No
  one is there to answer, so only [permission rules](#permission-rules) apply: a call that would need asking is denied,
  and the agent is told so. Computer access is always off. A run takes at most 60 steps.
- **Model and cost:** it runs with the model picked when it was saved. On your own provider key each run costs
  tokens, so there are caps: 24 runs per automation per day, 100 for all automations together, and 50 automations.
- **Results:** each run is a session in the project's list. Only the last 20 runs' sessions of an automation are
  kept. **Run now** starts one at once (it counts against the daily cap).

Automations are kept in `code-automations.json` in the app's data folder, never in the project.

#### Automations in a worktree

Turn on **In its own worktree** for an automation and each run works in a fresh git worktree of the project
(the same kind an [editing subagent](#subagents-that-edit) gets: `~/NeuralGTR Code/.worktrees/<project>/task-…`,
on a new branch from the branch the project is on), not in the project folder:

- The folder isn't touched, so a run isn't skipped while another session works there.
- When the run ends, everything it changed is committed on its branch (unsigned, as a subagent's work is), the
  checkout is removed and the branch stays for you to review and merge (`git merge ngtr/task-…`). A run that changed
  nothing leaves no branch.
- The run's session is archived, with a last line that names the branch; **Last run** says it too. Search finds
  archived runs ([Finding past work](#finding-past-work)).
- The project needs to be a git repository with at least one commit, on a branch; otherwise the run fails and
  **Last run** says why.

### ngtr

`ngtr` is NeuralGTR Code in a terminal (`desktop/cli/ngtr.ts`), and plain chats too ([chats in ngtr](#chats-in-ngtr)).
It runs the same agent host in its own process, with the same tools, sandbox and checkpoints
(`desktop/src/code/local-calls.ts`), in the folder it is started in. It needs no desktop app, only Node and a NeuralGTR
service for the models (neuralgtr.com as a guest by default, or [your account](#ngtr-and-your-account)), models of your
own ([`ngtr models add`](#ngtr-and-your-account)), or a provider key in the environment
([without a NeuralGTR server](#without-a-neuralgtr-server)).

```bash
cd desktop && npm run cli          # builds build/cli/ngtr.cjs; npm link puts `ngtr` on your PATH
cd desktop && npm run cli:pack     # the npm package: build/neuralgtr-ngtr-<version>.tgz
ngtr                               # talk to the agent in this folder
ngtr chat                          # a plain chat with a model, no project tools
ngtr login                         # sign in to your account in the browser
ngtr models add anthropic          # your own provider (asks for the key, unseen), or an OpenAI-compatible address
ngtr -p "fix the failing test"     # one task: the reply on stdout, tool lines on stderr, exit 1 if it failed
ngtr -p "..." --output-format json # the same, with one JSON result on stdout at the end (for scripts and CI)
ngtr stats                         # sessions, tool calls, tokens and cost in this folder (--all: every folder)
ngtr log -f                        # replay the last session in this folder, then follow it live
ngtr -c                            # go on with the last session in this folder
ngtr host                          # agent-protocol/v1 over stdio, one JSON message per line (for the SDK)
```

| Option | Default | What it does |
| --- | --- | --- |
| `--server <url>` | `NGTR_SERVER`, else the service `ngtr login` signed in to, else the build's (`NEURALGTR_ACCOUNT_SERVER` when it was built: neuralgtr.com for npm and Homebrew; `http://127.0.0.1:3000` from a checkout) | The NeuralGTR server model requests go to (`/api/models`, `/api/chat`): signed in to it, or as a guest. |
| `--model <id>` | `NGTR_MODEL`, or the app's Code default ([Qwen4 35B](web.md#hosted-open-models) when served; never a research model or one of your own providers'); with `--standalone`, your providers' first | The model; `id#fast` or `id#deep` also sets the session's [variant](#model-variants) (an unknown variant is refused). |
| `--mode <mode>` | `ask` | `ask`, `auto-edit`, `full-auto` or `plan`. |
| `--no-input` | off; on when stdin isn't a terminal | Never ask: a call that needs approval is denied. |
| `--sandbox` | off | Run commands in the sandbox, as in a project with it on in the app (macOS, Linux with bubblewrap, or Windows with `ngtr-sandbox.exe` beside `ngtr`, which the npm package packed on Windows carries). |
| `--dir <path>` | the current folder | The project folder (not your home folder or a system folder). |
| `--plain` | off | Line by line instead of the full-screen interface. |
| `--no-plugins` | off | Don't load [plugins](#plugins). |
| `--no-bell`, `--no-notify` | both on | No bell, no terminal notification when a session needs you or finishes ([Attention](#attention)). |
| `--max-turn-tokens <n>`, `--max-session-tokens <n>`, `--max-cost <usd>` | no cap | [Usage limits](#usage-limits): stop a turn or the session at that many tokens or dollars. |
| `--allow <rule>`, `--deny <rule>` | none | [Permission rules](#permission-rules) for this run, in the place your own rules have in the app (after the project's, before the team's); repeat for more. |
| `--output-format <f>` | `text` | With `-p`: `text` (the reply), `json` or `stream-json`; see below. With `log`: `text` or `stream-json`. |
| `--standalone` | `NGTR_STANDALONE`, off | No NeuralGTR server: models from the provider keys in the environment ([below](#without-a-neuralgtr-server)). |
| `--env-keys` | `NGTR_ENV_KEYS`, off | Send the provider and search keys in the environment to `--server` with each request, as the web app sends keys kept on **This device**. |
| `--file <path>` | none | Attach a file to the first message (repeat for more): text, or an image for a model that sees. Images are scaled like the app's: at most 1,024 px on the longest side, a JPEG on white (`MAX_IMAGE_SIDE`; WebP goes as it is). |
| `--session <id>` | a new session | Go on with that session (an id or its start; `ngtr session list` shows them). |
| `--from-chat <code>` | none | Start a new session with a chat continued from a browser or the extension: **Continue in Code** there gives the code ([web.md](web.md#continue-in-code)). Needs `ngtr login` to the same account; the code works once, for 10 minutes. With `-p`, the task after `-p` goes after the chat's. |
| `--archived` | off | With `-p`: keep the session out of lists once the task ends (`ngtr session list --archived` shows it). |
| `--agent <name>` | none | Run as one of the project's (or your) main custom agents ([Custom agents](#custom-agents)); the session keeps it. An unknown name, or a subagent's, is an error that lists the ones there are. |
| `--from <n>` | `0` | With `log`: start at message `n` (`-3`: the third from the end). |
| `-f`, `--follow` | off | With `log`: keep printing what the session does until Ctrl+C. |

- **Output for scripts:** with `--output-format json`, stdout is one JSON object when the task ends:
  `{"type": "result", "ok", "session", "model", "text", "error"?, "tool_calls", "files_changed", "usage":
  {"input_tokens", "output_tokens", "cached_tokens"}, "duration_ms", "limited"?}`. `limited: true` means a usage limit
  stopped the task (the [allowance](accounts.md#usage-allowance) or a provider's quota, a wait longer than `ngtr` waits
  out), not the model or a tool. With `stream-json` it is one object per line as
  the task goes: `start` (session, model, project, mode, sandbox), `text` (the reply as it streams: `id`, `delta`),
  `tool` (each call when it ends: `name`, `args`, `status`, `output`, `exit_code`), `error`, then the same `result`.
  What people read (approvals, notes) goes to stderr. The exit code is 1 when `ok` is false, in every format, and 75
  (`EX_TEMPFAIL`, try again later) when a usage limit stopped it; `ngtr chat -p` exits the same way.
- **`ngtr stats`** adds up `ngtr`'s saved sessions by model: sessions, messages, tool calls, files saved, tokens in
  and out, the share read from the cache and the cost (`desktop/cli/stats.ts`). Tokens are the providers' own counts,
  kept on each reply (`usage` in `lib/agent/loop.ts`); a server that sends none counts 0. Cost uses the list prices the
  server's model list carries from the [model catalog](providers.md#model-catalog), cache reads at the cache-read price;
  a model without one (ours, a custom server) shows `-`, and the total is marked `≥` when it leaves one out. Offline,
  the table has no costs. `--all` covers every folder.
- **`ngtr log [session]`** replays a saved session (an id or its start; default the last in this folder): your
  messages, the replies and a line per tool call, from `--from <n>`. With `--follow` it keeps printing what the session
  does as it is saved, from whichever `ngtr` is running it (it watches the session files and never changes them), until
  Ctrl+C. `--output-format stream-json` prints the same `text`, `tool` and `error` events as `-p`, plus `user`
  (`desktop/cli/log.ts`). A session kept as a [session log](agent-host.md#session-logs) is replayed from its log and
  followed by reading only what each save appends.

- **Files in a message:** `@path` attaches a file from the project (or `~/…`) to the message, `@src/a.ts#20-45` or
  `@src/a.ts#L37-42` only those lines, with a note of which (the same syntax as the app's [mentions](#mentions);
  `desktop/cli/attach.ts`). Images go as pictures; a binary
  file, a PDF or a text file over 2 MB without a range is refused with the reason, and the message is still sent. An
  `@word` that isn't a file (`@here`) stays text, and an e-mail address is never one.
- **Shell lines:** a message that starts with `!` (`!npm test`) runs that command in the project, through the same
  tool, sandbox and approvals as the agent's `run_command`, and shows its output. The output stays in the session: it
  goes with your next message as an attachment named `$ npm test` (with the exit code when it failed), so you can ask
  about it without pasting it.
- **Approvals:** in a terminal, `ngtr` asks before each call that needs it (**y**es, **a**lways, **n**o). **Always**
  lasts for that run only: `ngtr` doesn't write the app's [permission rules](#permission-rules).
- **What only the app does stays off:** computer access (its question lives in the app's native dialog) and a
  project's own hooks (they need the app's approval of the file). Your own hooks in `~/.neuralgtr/hooks.json` run.
  MCP servers are `ngtr`'s own ([MCP servers in ngtr](#mcp-servers-in-ngtr)). Connections kept on **This device** live in the app, so `ngtr` uses the server's
  models.
- **Its own state:** sessions and checkpoints are kept apart from the app's, in `~/Library/Application
  Support/NeuralGTR/ngtr` on macOS, `$XDG_STATE_HOME/neuralgtr` (or `~/.local/state/neuralgtr`) on Linux and
  `%APPDATA%\NeuralGTR\ngtr` on Windows, or `NGTR_HOME`. Never in the project.
- **Ctrl+C** stops the running turn; a second one quits. `/exit` or Ctrl+D ends the session.

#### ngtr for scripts

| Command | What it does |
| --- | --- |
| `ngtr session list [--all] [--archived] [--json]` | The saved sessions in this folder, newest first (`--all`: every folder). |
| `ngtr session delete <id> [--yes]` | Delete a session (asks first unless `--yes`). |
| `ngtr session export <id> [--out <file>] [--strip]` | A session as the app's session file (`neuralgtr-code-session/v1`, [Exporting and importing a session](#exporting-and-importing-a-session)), to stdout or a file. `--strip` is the app's **Export to share**: secrets, file contents and paths removed. |
| `ngtr session share <id> [--diffs]` | A read-only link to the session on the account's service ([Code session links](sharing.md#code-session-links)); needs `ngtr login`. Prints the link; running it again updates what the link shows. `--diffs` includes the changed lines. |
| `ngtr session unshare <id>` | End the session's link: the shared copy is deleted from the service. |
| `ngtr session import <file>` | Read a session file into this folder as a new session (`-` reads stdin): one from the app's **Export session** or `ngtr session export`, or `ngtr`'s older export (a list of sessions, `neuralgtr-code-sessions/v1`). Each import gets a new id, as in the app. |
| `ngtr models [--json]` | The models the server (or the keys, with `--standalone`) offers: id, the name the app shows for it, provider, window, price. |
| `ngtr reload [--pid <n>]` | Running `ngtr`s re-read the models, skills, commands and plugins. |
| `ngtr debug config` | The settings `ngtr` runs with, as JSON: version, install, server, which key variables are set (names only, never keys). |
| `ngtr debug paths` | Where `ngtr` keeps its state, sessions, your own files and the project's. |
| `ngtr debug logs` | Where `ngtr`'s log is and its last lines ([Troubleshooting](../operations/troubleshooting.md)). |
| `ngtr debug state [--pid <n>] [--with-titles]` | What a running `ngtr`'s agent host is doing: sessions, running turns, waits, memory (counts and states; titles only when asked). |
| `ngtr debug cpu-profile [--pid <n>] [--seconds 10]` | A CPU profile of a running `ngtr` (at most 60 s), to open in a browser's developer tools. |
| `ngtr debug heap-dump [--pid <n>]` | A V8 heap snapshot of a running `ngtr` (or of this one), for a memory report. |
| `ngtr debug report [--out <file>] [--with-titles]` | A bug report to read and share yourself, private by default; nothing is sent ([Troubleshooting](../operations/troubleshooting.md#bug-reports)). |
| `ngtr upgrade [--check]` | Install the newest `@neuralgtr/ngtr` from npm. The app's `ngtr` updates with the app, and one built from a checkout says to pull and rebuild. |
| `ngtr uninstall [--purge] [--yes]` | Remove the npm package; `--purge` also deletes `ngtr`'s own folder (sessions, checkpoints, approvals) after asking. |

Each running `ngtr` registers itself in `<state>/run/<pid>.json` and watches `<pid>.cmd` for `reload`, `state`,
`cpu-profile` and `heap-dump` (`desktop/cli/upkeep.ts`); entries of processes that are gone are cleared the next time they are listed.
`--model` takes an id as listed or a provider's own model name (`--model claude-sonnet-4-5` matches
`ext:envanthropic:claude-sonnet-4-5`), with an optional `#fast` or `#deep` [variant](#model-variants)
(`--model claude-sonnet-4-5#deep`, also with `-p`): the session keeps the plain id and the variant on its own, as the
app's variant menu sets it, and `--session`/`-c` sets it on the session it goes on with (`pickModel` in `cli/sessions.ts`).

#### MCP servers in ngtr

`ngtr` runs MCP servers itself, with the app's MCP client and sign-in flow (`desktop/cli/mcp.ts`), but keeps its own
list: the app's servers are encrypted with the system keychain, which `ngtr` doesn't have.

```bash
ngtr mcp add github npx -y @modelcontextprotocol/server-github --env GITHUB_TOKEN=...   # a local server
ngtr mcp add docs https://mcp.example.com/mcp --header "Authorization: Bearer ..."     # a remote one
ngtr mcp list                 # yours and this project's, without secret values
ngtr mcp auth docs            # sign in to a remote server that asks for it (OAuth, in your browser)
ngtr mcp logout docs          # forget that sign-in
ngtr mcp remove github
ngtr mcp connectors           # the connector directory (docs/product/connectors.md)
ngtr mcp add notion           # a connector by its id; a token one also takes --header
ngtr mcp serve                # NeuralGTR itself as an MCP server for other AI apps, over stdio
```

`ngtr mcp serve` is described in [Connectors](connectors.md#neuralgtr-as-a-connector).

- **Yours** are kept in `mcp.json` in `ngtr`'s folder (the common `mcpServers` shape), and sign-ins in
  `mcp-auth.json` beside it; both files are readable by you only (mode 600). Everything after `ngtr mcp add <name>`
  belongs to the server's command except `--env` and `--header`, so put `ngtr`'s own options before `mcp`.
- **The project's** `.neuralgtr/mcp.json` and `.mcp.json` come from the repo, so `ngtr` asks before starting them
  (the full-screen interface shows a card, the plain one a line), remembers the yes for those exact files, and asks
  again when they change. With `-p`, `--no-input` or `ngtr host`, only servers approved before start.
- A local server runs from the project folder, in the sandbox with `--sandbox` (it may use the network and writes
  only in the project, temp folders and package caches). The team's [managed policy](#managed-policy) and your own
  hooks apply to each call. A server that asks for a sign-in says so in the transcript: `ngtr mcp auth <name>`.
  Servers stop when `ngtr` ends.

#### Chats in ngtr

`ngtr chat` is a plain conversation with a model, without the coding agent's project tools (`desktop/cli/chat.ts`), so
it runs in any folder, your home folder too, like `ngtr login`, `ngtr account` and `ngtr models`. It
uses the same service, account, models and keys as the rest of `ngtr`, and the app's chat prompt (who the model is,
NeuralGTR's products, your date and place). Web search runs on the server as in a chat with **Auto search**
(`--search auto`, the default: it searches when a message needs it; `on` every message, `off` never), and only the
sources the reply cites are listed under it. Links in a message are read; `@path` attaches a file as in Code.

```bash
ngtr chat                                  # a chat; /new, /model <id>, /search auto|on|off, /exit inside
ngtr chat -c                               # go on with the last chat
ngtr chat -p "what's new in Node 24?"      # one question: the reply on stdout, exit 1 if it failed (75 at a usage limit)
git diff | ngtr chat "review this"         # piped input goes after the message, as one question
```

Chats are kept in `ngtr`'s folder (`chats/`, private to you), each as its messages and the names of attached files
(not their contents). Memory, charts, Python and the other chat tools are the browser and desktop apps'.

#### ngtr and your account

`ngtr login` signs `ngtr` in to your NeuralGTR account the way the desktop app signs in
([Signing in](#signing-in)): it waits on a loopback port, opens the service's `/link` page in your browser with
`client=cli` and a PKCE challenge, and trades the code for a session once you approve. The session is **ngtr's only**:
a bearer token the service accepts on the chat and model routes, never as a cookie, so it can't change your account
(`CLI_METHOD` in `web/src/lib/server/accounts/auth.ts`). It is listed with your account's other sessions and ends with
`ngtr logout`. Signed in, `ngtr` uses your account's providers, usage allowance and models, and copies its sessions
into the account, so the web app's Code page and your phone list them ([sync.md](sync.md#code-sessions);
`"syncSessions": false` in `ngtr.json` turns that off). It also takes chats continued from a browser or the extension
(`--from-chat`, [web.md](web.md#continue-in-code)), and reads nothing else in the account. `ngtr account` says which
account and service it uses; `--server` or `NGTR_SERVER` to another address sends no session there.

`ngtr models add` adds models of your own, kept in `ngtr`'s folder (`providers.json`, private to you):

```bash
ngtr models add anthropic                  # a provider's models; asks for the key without showing it (or --key, or stdin)
ngtr models add http://127.0.0.1:11434/v1 --name ollama        # an OpenAI-compatible server (Ollama, LM Studio, vLLM)
ngtr models add https://example.com/v1 --key sk-... --models a,b   # one that lists no models
ngtr models keys                           # what you added (names, never keys)
ngtr models remove ollama
```

`ngtr` calls these from your computer with the web app's provider code (`desktop/cli/standalone.ts`), never through the
server, so their keys stay on your computer and a server on your computer or network works while `ngtr` uses
neuralgtr.com. They are listed in `ngtr models` beside the service's (`--model` takes the listed id or the provider's own
model name). A chat with one of them has no web search unless you give `ngtr` a search engine
([below](#without-a-neuralgtr-server)).

`ngtr models connect` uses another computer's local models through [Local Anywhere](local-anywhere.md#on-the-other-device),
end-to-end encrypted over the relay. Paste the link under the code that computer shows:

```bash
ngtr models connect 'https://neuralgtr.com/pair/models#v=2&r=...'   # the link under the computer's code
ngtr models computers                      # the computers ngtr is connected to
ngtr models disconnect 'Studio Mac'
```

Their models are listed in `ngtr models` beside the others. The pairing's key is kept in `ngtr`'s folder
(`computers.json`, private to you), like its account session.

#### Without a NeuralGTR server

`ngtr --standalone` answers the three app paths the agent host calls itself (`/api/models`, `/api/chat`, `/api/tools`)
with the web app's own provider code (`web/src/lib/server/providers`), run in `ngtr`'s process
(`desktop/cli/standalone.ts`). The keys come from the environment (`desktop/cli/env-keys.ts`), so it runs in CI:

```bash
ANTHROPIC_API_KEY=... ngtr --standalone -p "fix the failing test" --output-format json
NGTR_BASE_URL=http://127.0.0.1:11434/v1 ngtr --standalone      # Ollama, LM Studio, vLLM: any OpenAI-compatible server
```

| Variable | What it gives |
| --- | --- |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `TOGETHER_API_KEY`, `FIREWORKS_API_KEY` | That provider's models, at its own address. |
| `NGTR_BASE_URL`, `NGTR_API_KEY`, `NGTR_MODELS` | An OpenAI-compatible server; the key is optional, and `NGTR_MODELS=a,b` names the models when it lists none. A local address is allowed here, as on a self-hosted server. |
| `NGTR_PROVIDER` | Only that one of the above (`anthropic`, `custom`, …). |
| `NGTR_SEARCH=<backend>:<key>` or `NGTR_SEARCH=searxng:<address>`, or `EXA_API_KEY`, `TAVILY_API_KEY`, `FIRECRAWL_API_KEY`, `PARALLEL_API_KEY` | Web search with that [search backend](search.md#search-backends), or [your own SearXNG](search.md#your-own-searxng) (one on this computer works). Without one, `web_search` says it needs one. |

`fetch_url` reads public pages only, checking each redirect's address as the server's guard does. What needs a server
(helper calls such as titles and summaries, the media tools, our hosted models) says so plainly instead of failing
quietly. With a server, keys in the environment are sent only with `--env-keys`: a shell's environment often holds
keys meant for other tools.

#### The full-screen interface

In a terminal, `ngtr` opens a full-screen interface (`desktop/cli/tui.ts` draws it, `desktop/cli/tui-app.ts` reads the
keys). It uses the terminal's alternate screen, so your scrollback is as it was when `ngtr` ends. It also takes the
mouse wheel (SGR mouse reports), so the wheel scrolls the transcript rather than the terminal's own scrollback, which
holds only the shell from before `ngtr` started. To select text with the mouse while it runs, hold **Fn** (Terminal.app),
**Option** (iTerm2) or **Shift** (most others) as you drag. When stdout isn't a terminal, `TERM` is `dumb`, `--no-input` is set or `--plain` is given, it works line by line as before.

- **Start screen:** the NeuralGTR mark in block letters, centred, with the project, the mode, the sandbox and the keys
  to start with (plain text when the terminal is too narrow for the letters).
- **The prompt** is a raised panel with a bar in the mode's colour (Ask in the text colour, Plan grey, Auto-edit
  amber, Full auto red) and the mode and model under the text. Under it, a footer with `folder:branch`, the sandbox, plugins and key
  hints that fit the width.
- **The transcript:** your messages on raised panels; tool calls as quiet rows with an icon per kind (→ read,
  ✱ search, ✎ edit, ◍ web, ± git) and a spinner while they run; commands as a panel with `$ command` and the end of
  their output (a red bar when they failed); edits as their row and then the diff, removed and added lines on red and
  green with line numbers; code blocks on a panel.
- **Replies while they stream** stay well-formed: an open `**` or `` ` `` on the last line is shown closed and a
  half-typed fence is held back, so the text doesn't jump when the rest arrives. **Mermaid** flowcharts and sequence
  diagrams are drawn as text once the block is whole (one row per edge, `Start ─▼ Ok?`, or per message), other
  kinds show their source; **math** (`$…$`, `$$…$$`, `\[…\]`, ```` ```latex ````) is shown as the Unicode it reads as
  (`∑ₖ₌₁ⁿ k`, `(a+b)/2`, `√(x²+1)`), and prices like `$5` are left alone (`desktop/cli/textart.ts`). **Tables**
  have their columns lined up, or show each row as `header: value` lines when they don't fit the width.
- **Questions** (a tool approval, a plugin) are a warning-coloured panel with the command or the diff and the
  choices; the **/** menu is a floating panel over the prompt; the todo list and a working line in the mode's
  colour with the clock sit above it. Until the model starts its reply, the working line says what it waits for in
  the web app's words (`web/src/lib/chat/wait-status.ts`): **Connecting to the model…**, then **Starting the GPU…**
  and **Loading the model…** while our GPU wakes from a quiet spell, or **Waiting for <provider>…**.
- **Colour:** the app's own palette (neutral greys, black and white, `web/src/app/globals.css`), with colour only
  where it means something: diff lines, errors, warnings and the Auto-edit and Full auto bars. 24-bit when `COLORTERM` is `truecolor` or `24bit`, else the 256-colour table. Dark or light follows the
  terminal's background, which `ngtr` asks the terminal for at start (OSC 11; dark when it doesn't answer within
  150 ms). `/theme` picks another one and saves it, `NGTR_THEME=<name>` picks one for a run
  ([Themes and keybinds](#themes-and-keybinds)); `NO_COLOR` turns colour off and keeps bold and reverse.
- **Tabs:** with two or more sessions open, a tab bar over the transcript shows each one's number and title, ● while it
  works and △ when it waits for your answer. **Ctrl+X N** opens a new session in a new tab, **Ctrl+X ←/→** moves
  between them, **Ctrl+X W** closes one (the session is kept, and a running turn goes on in the background). A tool
  approval in another tab waits until you switch to it. `/sessions` opens a session in the current tab, or in a new
  one when the current tab is still working.
- **The diff viewer:** `/diff` shows the folder's changes against the last commit, new files too, with the changed
  files as a tree on the left and the selected file's diff on the right with line numbers. Under 80 columns it shows
  one side at a time. ↑ ↓ pick a file; PgUp, PgDn, space and the wheel scroll; Enter opens a file when narrow; `r` reloads; Esc
  or `q` closes it (`desktop/cli/diffview.ts`). It needs a git repository.
- **What's new:** the first start after an update shows what changed in a panel, once (`desktop/cli/whats-new.ts`). A
  first install shows nothing.
- **From your editor:** the [VS Code extension](vscode.md) opens `ngtr` beside the file with `@path#L37-42` in the
  box. An editor can do the same by starting `ngtr` with the text in `NGTR_PREFILL`; `ngtr` removes it from its
  environment.

| Key | What it does |
| --- | --- |
| **Enter** | Send. While a turn runs, the message joins it ([Steering](#steering)). |
| **↑ / ↓** | Earlier messages, back to what you were typing. |
| **Ctrl+A / Ctrl+E**, **Home / End** | Start or end of the line. **Alt+← / Alt+→** move by word. |
| **Ctrl+U / Ctrl+K / Ctrl+W** | Delete to the start, to the end, or the word before the cursor. |
| **PgUp / PgDn**, the wheel | Scroll the transcript. Scrolled up, it stays still while a reply streams in; your next message brings it back to the bottom. |
| **Shift+Tab** | Next mode: ask, auto-edit, full-auto, plan. |
| **y / a / n** | Answer an approval: yes, always (this run), no. **Esc** also says no. |
| **Esc** | Stop the running turn. |
| **Ctrl+C** | Stop the running turn, else clear the editor, else quit. |
| **Ctrl+D**, `/exit` | Quit (Ctrl+D on an empty line). The session is kept: `ngtr -c` goes on with it. |
| **Ctrl+L** | Redraw. |
| **Tab** | Complete a `/` command or an `@file`; **/** alone opens the command menu, **@** the project's files, best match first (↑ ↓ to move, Enter or Tab to pick). |
| **Ctrl+G** | Edit the prompt in `$VISUAL` or `$EDITOR` (else `vi`, Notepad on Windows); saving and quitting puts the text back. |
| **Ctrl+X**, then a key | The leader key: **N** new tab, **←/→** next or previous tab, **W** close tab, **S** `/sessions`, **M** `/model`, **U** `/undo`, **R** `/redo`, **D** `/diff`, **T** `/theme`, **P** the palette, **E** `$EDITOR`. The next key counts for 2 seconds; `/keys` lists them all ([Themes and keybinds](#themes-and-keybinds)). |
| **Ctrl+P** | The command palette: every command and a few actions (edit in `$EDITOR`, attach the clipboard's image, next mode); type to filter, Enter to run. |
| **Ctrl+V**, paste | Paste an image: Ctrl+V reads a picture from the clipboard (`osascript` on macOS, `wl-paste` or `xclip` on Linux, PowerShell on Windows); pasting or dragging an image file's path attaches the file. Pasted text keeps its line breaks (bracketed paste) and isn't sent until Enter. What goes with the next message is listed under the prompt (`+ shot.png, $ npm test`). |

| Command | What it does |
| --- | --- |
| `/help` | Every key and command. |
| `/model`, `/mode` | Pick the model or the permission mode from a menu (also `/ask`, `/auto-edit`, `/full-auto`). |
| `/plan <task>`, `/approve` | Read only and propose a plan; then carry it out. |
| `/goal <goal>` | [Goal mode](#goal-mode). |
| `/new`, `/clear` | A new session. |
| `/sessions` | This folder's sessions, newest first; pick one to switch to it (a running one keeps running). |
| `/undo`, `/redo` | `/undo` takes back the last message you typed with the host's [rewind](#rewind): the conversation and its file changes (the conversation only, with a note, when there was no checkpoint), and puts the message back in the box. `/redo` puts back what `/undo` took, files as they were at `/undo`, until something new happens in the session. |
| `/diff` | The [diff viewer](#the-full-screen-interface): changed files as a tree and each file's diff. |
| `/theme` | Pick a theme: `auto` (follow the terminal), the built-ins or yours; saved in `~/.neuralgtr/ngtr.json`. |
| `/keys` | The leader key and every binding, yours over the defaults, and what was wrong in `ngtr.json`. |
| `/btw <question>` | A [side question](#side-questions-in-code) about the session, also while it works, answered by its model in a panel; not added to the session. Esc closes it. |
| `/plugins` | The [plugins](#plugins) found for this folder, whether each is on, and their hooks. |
| `/phone` | Pair a phone or browser to follow and answer this run's sessions: a QR code and link (`/phone watch`, `/phone full` for that access), `/phone list`, `/phone remove <name>` ([remote.md](remote.md#from-ngtr)). |
| `/share` | A read-only link to this session on the account's service ([Code session links](sharing.md#code-session-links)); needs `ngtr login`. `/share --diffs` includes the changed lines, `/share` again updates the link, `/share off` ends it. |
| `/browser` | Connect your own browser ([browser-extension.md](browser-extension.md#connecting-the-desktop-app-and-ngtr)): shows a pairing code, or the connected browser. `/browser pair` pairs another one; `/browser <task>` does a task in it. |
| `/review`, `/test`, … | Skills: the built-ins and the project's. |

#### Themes and keybinds

`ngtr` reads `~/.neuralgtr/ngtr.json` at start and on `ngtr reload` (`desktop/cli/prefs.ts`). Each field is optional,
and `ngtr` keeps fields it doesn't know when it saves:

```json
{
  "theme": "light-contrast",
  "leader": "ctrl+x",
  "keys": { "leader g": "/goal", "f5": "/diff", "alt+n": "tab-new", "leader d": null },
  "syncSessions": true,
  "connectThroughAccount": true
}
```

- **`theme`:** `auto` (the default: dark or light from the terminal's background), `dark`, `light`, `dark-contrast`,
  `light-contrast`, or one of yours. `/theme` sets it. `NGTR_THEME=<name>` wins for one run.
- **Your themes** are files in `~/.neuralgtr/themes/<name>.json`: `{"base": "dark" | "light", "description": "…",
  "colors": {"accent": "#ff8800"}}`. A theme starts from its base palette and changes the colours it names. The keys
  are `muted`, `faint`, `accent`, `ok`, `error`, `warn`, `code`, `onColor`, the mode colours `ask`, `auto-edit`,
  `full-auto` and `plan`, and the backgrounds `panel`, `panel2`, `add`, `del` and `sel`. Values are `#rrggbb`. A
  theme with your name replaces a built-in one.
- **`syncSessions`:** signed in, copy `ngtr`'s sessions to your account ([sync.md](sync.md#code-sessions)). On unless
  set to `false`.
- **`connectThroughAccount`:** with `syncSessions`, list `ngtr` in your account while the full-screen interface runs,
  so a browser of the account can **Continue on …** its sessions; each browser is asked about in the terminal
  ([remote.md](remote.md#from-ngtr)). On unless set to `false`.
- **`leader`:** the leader key, Ctrl+X by default. Ctrl+C, Enter and Esc can't be the leader.
- **`keys`:** a key, or `leader <key>` for a key pressed after the leader, mapped to a line run as if you typed it
  (`/undo`, `/plan write tests`, `!npm test`) or to an action: `palette`, `editor`, `paste-image`, `next-mode`,
  `redraw`, `scroll-up`, `scroll-down`, `tab-new`, `tab-next`, `tab-prev`, `tab-close`. `null` removes a default.
  Keys are written like `ctrl+o`, `alt+n`, `shift+tab`, `f5` or `leader n`. Ctrl+C, Enter and Esc keep their meaning,
  and a plain letter can only be bound after the leader, so typing isn't taken over.

Something wrong in the file (bad JSON, a key ngtr can't read, an unknown action, a colour that isn't `#rrggbb`) shows
as a note at start and in `/keys`, and the rest of the file still applies. A file that isn't valid JSON is never
overwritten: `/theme` then applies only for that run and says why.

#### Installing ngtr from npm

`npm run cli:pack` (`desktop/scripts/pack-cli.mjs`) builds `ngtr` and packs it as the npm package `@neuralgtr/ngtr`:
one bundled file and no dependencies, Node 22 or later. It is on npm, and in the Homebrew tap ([Homebrew](#homebrew)):

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

To try a build before publishing it, install the file: `npm install -g ./build/neuralgtr-ngtr-<version>.tgz`.

Publishing happens in CI when a release is published ([Publishing a release](#publishing-a-release)), through npm's
trusted publishing. The package carries the app's licence (`AGPL-3.0-only`, [Licensing](../../AGENTS.md#licensing)).

### Settings

**Settings → Code** (`web/src/components/chat/code-settings.tsx`, stored by `web/src/lib/agent/code-settings.ts`)
holds Code's defaults; changes apply from the next message. Signed in, they follow the account to your other computers
([sync.md](sync.md#what-syncs)), except permissions for new sessions, computer access and your own permission rules,
which stay on each computer:

| Setting | Default | What it does |
| --- | --- | --- |
| Permissions for new sessions | Ask first | The mode a new session starts in. |
| Computer access in new sessions | On | Whether new sessions offer the computer tools (still asked about every time). |
| Instructions for every project | none | Your own rules, sent after the project's `AGENTS.md` (which wins where they differ); for one project, use `.neuralgtr/AGENTS.local.md`. |
| Steps per message | 60 | Model calls for one message before it stops and waits (5–300). |
| Usage limits | off | Tokens per turn, tokens and dollars per session ([Usage limits](#usage-limits)). |
| Keep the prompt cache warm | off | Keep-alives before the provider's prompt cache runs out ([Cache warming](#cache-warming)). |
| Sound / Notification when Code needs you | On / On | [Attention](#attention): when a session waits for your answer or finishes while you look elsewhere. |
| Subagents / steps per subagent | On / 30 | The `task` tool, and how far one helper goes. |
| Sessions that work together | On | The project board, messages between sessions, held files and [helper sessions](#helper-sessions). |
| Web search in Code | On | `web_search` and `fetch_url`. |
| Checkpoints | On | A checkpoint before each message, for rewind. |
| Subfolder instructions | On | A subfolder's `AGENTS.md` added to tool results. The root `AGENTS.md` is always read first. |
| Project map | On | A short map of the project's main files and declarations in the prompt when a session starts ([Project map](#project-map)). |
| Format after edits | On | Run the project's own [formatter](#formatters) on files the agent writes. |
| Check after edits | On | Add the project's [language server](#diagnostics-after-edits) errors and warnings to the result. |
| Hooks / your hooks | On / none | Run [hooks](#hooks); yours are edited here and saved to `~/.neuralgtr/hooks.json`. |
| MCP servers / your servers | On / none | Offer tools from [MCP servers](#mcp-servers); yours are edited here, their secrets encrypted. |
| Plugins | none | Your [plugins](#plugins): review and turn on, or turn off. |
| Browser extension | not paired | Pair your Chrome with the app so chats and Code can use it: by itself when the extension and the app are signed in to the same account, or with a code ([browser-extension.md](browser-extension.md#connecting-the-desktop-app-and-ngtr)). |
| Phones and browsers | none | Pair a phone or browser through a relay to follow Code from it: watch only, answer and steer, or full control of the Code workspace ([phone.md](phone.md), [remote.md](remote.md)). |

**Settings → Responses → Send with** (Enter, or ⌘/Ctrl+Enter) applies to Code's box too. The sandbox, the
project paths and the computer-access question are not settings: they stay fixed in the desktop app.

### What is built

- **Tools** (`desktop/src/code/tools.ts`): `read_file` (numbered lines, ranges), `list_dir`, `glob`,
  `grep` (ripgrep when installed), `edit_file` (exact string replace), `write_file`, `run_command`
  (sandboxed, timeout, the whole process group stopped on **Stop**), `git_status`, `git_diff`, plus
  `update_todos` (the task list over the composer), `propose_plan` (plan mode) and `task`
  ([subagents](#subagents)).
- **Sandbox (macOS, Linux and Windows, off by default, per project):** with it on, commands run under `sandbox-exec`
  on macOS, bubblewrap on Linux or a restricted token on Windows, with a policy made per project (`projectPolicy` in
  `desktop/src/code/rules.ts`, tested against the real sandbox; [The sandbox on Linux](#the-sandbox-on-linux),
  [The sandbox on Windows](#the-sandbox-on-windows)): writes only
  inside the project, temp folders and `/dev`; no reads of private folders (`~/.ssh`, `~/.gnupg`,
  `~/.aws`, the keychains, browser profiles, the app's own data, …); network is on for new projects;
  with **Network for commands** turned off, only loopback (on Windows, after a one-time setup by an administrator, [The sandbox on Windows](#the-sandbox-on-windows)). With the sandbox off (and on Linux without bubblewrap) commands run
  as you; the [mode](#permissions) decides what is asked.
- **git inside the sandbox too** (when it is on): the agent can write `.git/hooks` and `.git/config`, so the app's
  own git calls (status, diff, checkpoints, commit) run sandboxed with `core.fsmonitor=false`; a hook
  planted by the agent can't escape.
- **Checkpoints** (`desktop/src/code/snapshots.ts`): before each message, a snapshot of the working
  tree in a separate git folder under the app's data (`<userData>/snapshots/`), never in the user's
  history; works in folders that aren't git repos. Restore removes files added since and puts the
  rest back.
- **Context:** a long session is compacted into a checkpoint before it reaches the model's window
  ([Compaction](#compaction)); old tool output is shortened as well (`fitMessages`); every call the
  model made gets a result, even when it was stopped.
- **Prompt:** no identity claims (the user may pick an external model), the platform, the sandbox and
  network state, the mode, the date, and the project's `AGENTS.md`.

Limits today: no language-server diagnostics,
browser preview, images as input, or headless `neuralgtr` command yet; the
[target](#target-as-capable-as-the-best-coding-agents) keeps them in scope.

### Compaction

So a session can run for hours, the work so far is folded into a **checkpoint** when the next call
would bring it near the model's window (`web/src/lib/agent/compaction.ts`):

- **When:** written in the background from 80% of the limit on, while the agent keeps working
  (`earlyCompactAtChars`), so a step usually never waits for it. The limit is where the messages would
  leave less than 15% of the window free (at least 16K tokens, at most half the window); a step that
  reaches it before the checkpoint is done waits for that one (or starts one), at the start of the step,
  never in the middle of one. A checkpoint still being written when the turn ends lands before the turn
  is over; **Stop** cancels it.
- **What it keeps:** the same sections as a long chat's summary ([web.md](web.md#context)):
  objective, requirements, decisions, at most 15 files that matter, what is done, and what is open
  or blocked with the next move, at most about 700 words (`lib/chat/checkpoint.ts`). After it, the
  model gets the checkpoint, the user's own messages word for word and the latest step whole, in
  place of everything before.
- **Updated, not rewritten:** the next compaction is given the checkpoint so far and the work
  since, and keeps what still holds.
- **Fits itself:** the work since the last checkpoint is given up in steps until the prompt fits:
  tool outputs clipped, then left out (the calls stay), then only the messages.
- **In the transcript:** a line says **Summarizing earlier work…** while it runs, then
  **Earlier work summarized** with the checkpoint one click away; the sidebar says
  "Summarizing earlier work".
- **Any model:** the reply is read forgivingly and kept as free-form notes when it has no
  sections. When compaction fails (the model is down, writes nothing), the transcript says so and
  the session goes on with old outputs shortened (`fitMessages`). Subagents don't compact.

### Subagents

The `task` tool hands a self-contained question to a **subagent**: a fresh agent on the same model
with its own context, which searches and reads the project and returns a short report. The main
agent uses it only when the user asks for subagents or parallel research, and otherwise searches
itself; several `task` calls in one reply run at the same time, and the next step waits for all of them.

- **Read-only by default:** a subagent gets only the reading tools (`read_file`, `list_dir`, `glob`, `grep`,
  `git_status`, `git_diff`), never edits, commands, task lists, plans or subagents of its own.
  The loop runs only tools the model was offered (`runAgent` in `web/src/lib/agent/loop.ts`), so a
  call to any other tool fails instead of running. That also covers an edit in plan mode. Because
  it only reads, it is offered in every mode, plan mode too, and never asks for approval.
- **Own context:** it sees its task and the project's `AGENTS.md`
  (`subagentSystemPrompt` in `web/src/lib/agent/prompt.ts`), not the conversation. Only its last
  reply goes back to the main agent; its tool output stays out of the main context. It stops after
  30 steps and reports what it has.
- **In the transcript:** the call shows as **Subagent: …** with its step count. Opened, it lists
  the subagent's steps and then its report. **Stop** stops subagents too, along with their
  commands' process groups.
- **Continued:** every report ends with the subagent's id (`sa-…`). A later `task` call with `resume` set to it
  gives that subagent more work: it starts from everything it did before (its earlier steps, from every call with
  that id), with the new prompt after them, and its card shows only the new steps. An editing one goes on on its
  own branch (`code:task-worktree` with `branch`, only an `ngtr/task-…` branch that isn't checked out elsewhere). A
  subagent still running (in the background, say) can't be resumed until it reports (`taskRun` in `loop.ts`).
- **Which one:** `agent` names the subagent (`explore` reads, `edit` edits, or one of your
  [custom agents](#custom-agents)); without it, `explore`, or `edit` with `edit: true`.

### Subagents that edit

A `task` call with `edit: true` gets a subagent that changes files, in its own git worktree, so it can't
step on the main agent or another subagent. The main agent uses it only when you ask for parallel or
separate work on independent parts.

- **Always asked:** the call shows an approval card with the subagent's task, in every mode, full-auto
  too, and **Always** doesn't turn it into a standing yes. Plan mode refuses it, and so does a project
  that isn't a git repository with a commit.
- **Its own worktree:** the desktop app makes a checkout on a new branch `ngtr/task-…` from what the
  session is on (a worktree session's branch included; `code:task-worktree` in
  `desktop/src/code/host.ts`). The subagent gets the editing tools (files, commands, git reads, web),
  but no subagents, plans, questions, task list, commits or branch switches of its own. Its commands
  ask as the main agent's do: in **Ask** mode, a subagent's command is refused with a note instead
  of stopping for you.
- **Ends in a branch:** when it finishes, its changes are committed on the branch ("Subagent: …";
  `finishTaskWorktree` in `desktop/src/code/worktrees.ts`) and the checkout is removed. The report
  names the branch and the files; the main agent (or you) merges it with `git merge` after reading
  the diff (`git_diff` with the branch as `ref`). A subagent that changed nothing leaves no branch.
- If the app quits while one runs, its checkout stays under `~/NeuralGTR Code/.worktrees/`; remove it
  with `git worktree remove`.

### Subagents in the background

A `task` call with `background: true` (read-only or `edit: true`) doesn't hold up the turn: the call returns at
once, the subagent's steps keep showing under it, and the main agent goes on with other work. The agent host runs it
(`startBackground` in `web/src/lib/agent/host.ts`), so it keeps going after the turn ends.

- **Told when it ends,** like a [background command](#tools): its report reaches the agent once, at its next step,
  or with your next message if the session is idle then. The card says **Running in the background**, then
  **Ended** with the report. An editing one still ends in a branch to merge.
- **Asked the same way:** an editing one is approved like any `edit: true` call; plan mode refuses it.
- **At most 4** run at once in a session (`MAX_BACKGROUND_SUBAGENTS`); a fifth call is refused with a note. A
  subagent never takes the main turn's steering messages or background endings.
- **Stopping** the session's turn stops them too, and so does deleting the session. If the app quits while one
  runs, its card shows **Stopped**.

Probed 2026-11-26 with "find every use of mean() in the background while you add a docstring": Gemma, Qwen 3.8
and Mistral started it in the background, made their own edit meanwhile, and didn't poll for it (they did once the
note told them to use `read_background`, which is now said only after a command ends).

### Custom agents

An agent is a Markdown file: `.neuralgtr/agents/<name>.md` in the project, or `~/.neuralgtr/agents/<name>.md` for
every project (the project's wins on a name). The file name is its name; the body is its instructions, added after
`AGENTS.md`; front matter sets the rest (`web/src/lib/agent/agents.ts`, files found by `listAgents` in
`desktop/src/code/skills.ts`, `code:agents`). They are read fresh every message, like skills.

```markdown
---
description: Reviews a diff for bugs and missing tests; changes nothing.
mode: subagent
model: claude-sonnet-x#deep
steps: 40
rules:
  - deny run_command
  - deny task(*)
---
Read every changed file in full. List findings by severity with path:line.
```

| Key | What it does |
| --- | --- |
| `description` | Required for a new agent: how the main agent knows when to start it (it is listed in its prompt). |
| `mode` | `subagent` (started with `task`), `main` (a session runs as it) or `both` (the default). |
| `model` | Its model id, with a [variant](#model-variants) if wanted (`id#deep`); unset, the session's. A subagent on another model gets only its variant's settings, not the session model's own options. |
| `steps` | Its step limit per message (at most 200); unset, the session's (or 30 for a subagent). |
| `rules` | [Permission rules](#permission-rules), placed after yours and before the team's. `task(<name>)` rules (wildcards allowed) say which subagents it may start; the last match decides. A **project's** agent file keeps only its `deny` rules: a repository never grants itself anything. |
| `edit` | `true`: a subagent that edits in its own worktree, like `edit` (always asked first). |

- **Main agents:** the **Agent** menu in the composer (shown when there is one) picks the agent a session runs as
  (`session.set` with `agent`, kept with the session): its instructions, model, rules and step limit apply from the
  next message. One whose file is gone is reported and the session runs as the default agent.
- **Subagents:** the main agent's prompt lists the subagents it may start, by name and description, and it starts
  one with `task` and `agent`. `task(<name>)` rules from the project, you, the running agent and the team are checked
  before anyone is asked; a refused one never starts.
- **Built-ins:** `explore` (reads), `edit` (edits in a worktree) and `plan` (**Plan** mode, [Permissions](#permissions)). A file of the
  same name changes what it sets (instructions, model, rules, steps) and keeps the built-in's mode.
- A broken file (a bad `mode`, a line in `rules` that isn't a rule, no `description`) is reported once in the
  session; the other agents still work.

### Model variants

A variant is a named preset of request settings over a model's own: **Fast** (`reasoning_effort: low`, replies up
to 4,096 tokens) and **Deep** (`reasoning_effort: high`, up to 32,768). Pick one per session in the composer's
variant menu (`session.set` with `variant`), per agent (`model: id#deep`), or wherever a model id is taken:
`id#deep` in a turn's model runs that turn with it, and the session keeps the plain id. `ngtr --model id#deep`
splits it itself and sets the session's variant ([ngtr for scripts](#ngtr-for-scripts)). A variant in the model id wins over the session's (`MODEL_VARIANTS`, `splitModel` in `agents.ts`). A
provider that has no reasoning effort ignores it.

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
  their own context, and get the results back. Built: read-only research subagents
  ([subagents](#subagents)), subagents that edit in their own worktree
  ([subagents that edit](#subagents-that-edit)), and whole helper sessions a lead starts and merges
  ([sessions that work together](#sessions-that-work-together)).
- **Task list:** a live checklist of the agent's steps shown under its messages.
- **Extensions:** MCP servers (tools and data from other apps), custom slash commands and
  reusable skills per project or per user, hooks (run a script before or after a tool call, e.g.
  format or lint after every edit), and [plugins](#plugins) (typed hooks, themes and slots).
- **Project memory:** `AGENTS.md` instructions read automatically, plus memory the agent keeps
  per project.
- **Code review:** review the current diff, a commit, a branch or a pull request and report findings by
  severity (built: `/review`, [skills](#skills-and-slash-commands)).
- **Built-in tools beyond files:** integrated terminal (built, a real terminal: [Terminal](#terminal)), a browser preview of the user's dev server
  the agent can open, click and screenshot, language-server diagnostics (type errors) after edits (built:
  [Diagnostics after edits](#diagnostics-after-edits)),
  images and screenshots as input.
- **Long tasks:** context compaction so a session can run for hours, checkpoints at every step,
  rewind to any point.
- **Git and GitHub:** branches, commits, pull requests, reading CI results and fixing failures (built: the
  [git tools](#git), `/pr`, `/review`, `/fix-ci`, `/resolve-conflicts`, [project checks](#project-checks); staging
  hunks in the Changes view is left, [#86](https://github.com/NeuralGTR/NeuralGTR/issues/86)).
- **Headless mode:** the same agent from a `neuralgtr` command in the terminal, for scripts and CI.

### Tools

The agent's tools (`web/src/lib/agent/tools.ts`; the file, git and command ones run in the main
process, `desktop/src/code/tools.ts`):

| Group | Tools |
| --- | --- |
| Read | `read_file`, `read_files` (up to 20 files or ranges in one call, each under a `==> path <==` header; 500 lines of each by default), `outline` (a file's functions, classes, types or headings with line numbers, by line patterns for JS/TS, Python, Go, Rust, the JVM languages, Swift, C/C++, Ruby, PHP, shell, Markdown, CSS and SQL; `desktop/src/code/outline.ts`), `list_dir` (with `depth` up to 5, the folders inside too, at most 1,000 entries; dependencies and builds listed but not opened), `glob`, `grep`, `git_status`, `git_diff` (the uncommitted changes, or with `ref` a commit, a range such as `main...ngtr/task-1`; `stat` for a file summary), `git_log`, `git_blame` (who last changed each line of a file or a range of it, and in which commit; 200 lines by default, 1,000 at most), `search_sessions` ([finding past work](#finding-past-work)), `skill` ([skills](#skills-and-slash-commands)), `read_terminal` (your [terminal](#terminal)) |
| Edit | `edit_file` (exact string replace, which smaller models handle best; the same text on both sides is reported as "no change needed", not a failure, so a model doesn't loop re-reading an edit it already made; when the text isn't found exactly, the usual slips are forgiven if the match is still unique: line numbers copied from `read_file`, CRLF, trailing spaces, other indentation (the new text takes the file's), `\n` written as an escape; otherwise the error shows the closest lines to copy from; `replaceExact` in `desktop/src/code/rules.ts`; every Code request turns the server's DRY repeat penalty off (`dry_multiplier: 0`), since it pushes the model away from text already in the context and so bends copied `old_string`s), `multi_edit` (several replacements in one file, all or none), `apply_patch` ([several files in one patch](#apply-patch)), `write_file`, `move_file`, `delete_file` (a file or an empty folder) |
| Run | `run_command` (sandboxed, with a timeout; one still running at its timeout moves to the background instead of being killed, unless all 5 background slots are taken; with **Network** off, a download or install that fails, or any failure that names a DNS or connect error, gets a note saying the network is off and retrying won't help, `networkBlocked` in `desktop/src/code/rules.ts`), `start_background` / `read_background` / `stop_background` (dev servers and watchers, same sandbox, at most 5, stopped when the app quits), `git_branch` (list, switch or create), `git_commit` (exactly the files named, or everything; see [Git](#git)) |
| Web | `web_search`, `fetch_url`, run on our server like in chats ([web.md](web.md#tools)) |
| Show | `show_artifact` (a page, picture, document or diagram the agent made, as a card you open; [artifacts](#artifacts)) |
| Make | `generate_image`, `generate_video` (with your own provider, saved in the project; only when one of your providers makes them; [pictures and videos](#pictures-and-videos)) |
| The page | `update_todos`, `task` ([subagents](#subagents); `edit: true` for [one that edits](#subagents-that-edit)), `propose_plan`, `ask_user` (a question with clickable choices; the turn ends and the answer comes as the next message), `run_script` ([code mode](#code-mode); off by default) |

Reads that need no OK (`read_file`, `read_files`, `outline`, `list_dir`, `glob`, `grep`, the git reads, `web_search`,
`fetch_url`, `reference`, `search_sessions`, `skill`) run at the same time when a reply asks for several, up to 8 at
once; any other call waits until the reads before it are done, so an edit or command always follows them in order
(`PARALLEL_READS` in `web/src/lib/agent/loop.ts`). The agent's browser and MCP tools stay one at a time. The prompt
asks for independent reads in one reply, `read_files` for files it already knows, `list_dir` with `depth` and
`outline` on long files, so a task takes fewer steps.

`glob` leaves out what git ignores (`.gitignore`, `.git/info/exclude`, your global excludes file), from one
`git ls-files --ignored --directory` call; so does `grep` when ripgrep isn't installed (ripgrep respects them itself).
`list_dir` still lists everything, ignored folders included, so the agent can see they are there.

Plan mode gets the reading, web and page tools only; read-only subagents get the reading and web tools. A
screenshot from computer access is sent to the model as an image after the tool results. Pull requests
go through your own `git push` and GitHub CLI (`gh`) as commands (`/pr`, `/fix-ci`; [Git](#git)).

Any tool call that fails the same way a second time in one turn (same tool, same arguments, same output) gets a
note that repeating it won't help; a third try of that exact call isn't run (`sameFailures` in
`web/src/lib/agent/loop.ts`). Your next message starts the count again.

Calls are repaired before they run, against the tool's own schema, with the same module chats use
([web.md](web.md#tool-call-repair)): arguments sent as a JSON string, numbers and booleans written
as text, `null` for an optional field, a field a closed schema doesn't have, another harness's tool
name (`bash` → `run_command`). Only fixes the schema makes unambiguous are applied; anything else
is the tool's error to report, and the repaired call is what the next request carries.

Long results are kept whole. A command, `git_diff`, a background command's new output, an MCP
tool's result and a computer command now come back up to 8M characters instead of being clipped at
30K (`WHOLE_OUTPUT` in `desktop/src/code/rules.ts`); the page cuts what the model reads at about
2,000 lines / 50 KB and keeps the whole text in the browser for 7 days with `read_output`, which
reads lines by `offset` or lists the ones that match a pattern (`lib/tools/tool-output.ts`).
`read_file` and `read_output` results are never cut and saved again.

#### Git

The git tools run `git` in the project with a fixed argument list (no shell), in the sandbox when the project has it
on, and with the repository's `core.fsmonitor` ignored (`git` in `desktop/src/code/tools.ts`). What they do beyond
plain git:

- **Commits.** `git_commit` is asked about every time, in every mode. With `paths` it commits exactly those files
  (`git add -- paths`, then `git commit -- paths`), so changes you staged yourself stay out of it. The project's commit
  hooks run as for any commit (pre-commit, commit-msg; in the sandbox when it is on), with up to 5 minutes for them.
  When the commit doesn't happen, the result says why and tells the agent to fix what the hook reports, or check what
  a formatter hook changed, and commit again, never with `--no-verify`. The prompt asks for messages in the style of
  the project's recent commits (`git_log`). **Commit all** in the Inspector's **Changes** tab commits everything with
  your message.
- **History.** `git_log`, `git_diff` with `ref` (a commit shows its message and changes) and `git_blame`, so the agent
  can find why code is the way it is before changing it.
- **GitHub.** Pull requests, issues and CI runs go through the GitHub CLI (`gh`) as commands: `/pr`, `/review <PR>`,
  `/fix-ci` ([skills](#skills-and-slash-commands)). `gh` uses your own sign-in, and needs the network (on by default;
  in the sandbox, the project's **Network** switch).

##### Merge conflicts

When a merge, rebase, cherry-pick or revert stops, `git_status` adds what git's short status doesn't say: which
operation is in progress (by the file git leaves in its folder, `MERGE_HEAD`, `rebase-merge`, ...), the files with
conflicts, how to resolve them, and the command that finishes the operation, plus the one that abandons it, which
the agent is told to ask about first (`statusNote` in `desktop/src/code/tools.ts`). `/resolve-conflicts` walks the
agent through it.

##### Git commands that are always asked

A command that throws work away or rewrites history is asked about every time, in every mode (full auto too) and
whatever the allow rules say, like a commit (`riskyGit` in `web/src/lib/agent/git-safety.ts`, checked by
`needsApproval`): a force push (`--force`, `--force-with-lease`, a `+refspec`), deleting a remote branch, `reset
--hard`, `clean -f`, a rebase (but not `--abort`), `commit --amend`, `--no-verify` on a commit, merge or push,
`branch -D`, `checkout -- <files>`, `checkout .` or `restore` without `--staged`, `switch --discard-changes`, `stash
drop` and `stash clear`, deleting a tag, `filter-branch`, `filter-repo`, `reflog expire`, `gc --prune` and `worktree
remove --force`. These can't be undone from the app's checkpoints, and a push reaches other people.

The command line is read with the parser the permission rules use, so the git command is found after `cd x &&`,
inside `bash -c '…'`, after git's own options (`git -C dir -c k=v rebase`) and by full path. A line the parser can't
read is split on whitespace and shell separators, which may ask more often but never misses one. Automations have no
one to ask, so they never run these, and a subagent that edits leaves them to the main agent. The prompt also tells
the agent never to use them unless you asked for exactly that.

#### Project checks

At a session's start (and again after a compaction, like the [project map](#project-map), so the prompt stays the
same between), the desktop app reads the project's config files at its root and puts the commands they define for
tests, linting, type checks, formatting and builds in the system prompt, under **Project checks**
(`web/src/lib/agent/project-checks.ts`, read by `projectChecks` in `desktop/src/code/tools.ts` over `code:project-checks`;
`ngtr` reads them the same way):

| File | Commands |
| --- | --- |
| `package.json` | its `test`, `lint`, `typecheck`, `format`, `build`, `check`, `ci` scripts and their `test:*` / `lint:*` variants, run with the package manager its lock file names (`npm`, `pnpm`, `yarn`, `bun`; else `packageManager`), each with the script's own command |
| `deno.json` | its check tasks, `deno test`, `deno lint`, `deno fmt --check` |
| `Makefile`, `justfile` | its `test`, `lint`, `check`, `fmt`, `build`, `ci`, ... targets |
| `pyproject.toml` | `pytest`, `ruff check .`, `ruff format --check .`, `mypy .`, `pyright` when it names them, through `uv run` or `poetry run` when the project uses them |
| `Cargo.toml` | `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` |
| `go.mod` | `go test ./...`, `go vet ./...`, `gofmt -l .` |

At most 16 lines. Links aren't followed and files over 256 KB are skipped. The prompt tells the agent to run these
rather than guess, a narrower one while it works and the full one before it finishes, and that `AGENTS.md` wins
where it names other commands. A subagent that edits gets them too. Nothing runs by itself: the agent runs them with
`run_command`, asked as your mode asks.

#### Apply patch

`apply_patch` adds, changes, moves and deletes several files in one call, in the patch format some models are
trained on (`*** Begin Patch`, `*** Update File: path`, hunks of ` ` / `-` / `+` lines, `*** Add File`,
`*** Delete File`, `*** Move to`, `*** End Patch`). It is forgiving where the meaning is still clear: a code fence
or an `apply_patch <<'EOF'` heredoc around it, missing Begin/End lines, blank context lines without their space,
line numbers copied from `read_file`, line-end spaces or indentation that differ (a block indented more than the
file gets the file's indentation), and unified diffs as `git diff` writes them (`desktop/src/code/patch.ts`). A
patch sent to `write_file` instead is refused, not written into the file, unless the file is a `.patch` or `.diff`. Each hunk is found by its context lines (after its `@@` line when that names a line
of the file), never by line numbers.

It is all or nothing: every path is checked inside the project first (symlinks out of it refused, like every
file tool), and an added file that exists, a deleted or moved-onto file that doesn't fit, the same file twice, or
a hunk that doesn't match refuses the whole patch before anything is written, with an error that names the hunk
and the line to copy from. It is an edit tool, so it is asked about like `edit_file` and runs in the same main
process with the same checkpoints. The formatter runs on every file it wrote, and the tool card shows each
file's diff. Calls that send the patch as plain text or under another field name are repaired to `patch`.
Probed 2026-11-26 with "add docstrings and a README in one apply_patch call": Gemma and Qwen 3.8 applied it the
first time, gpt-oss once the copied line numbers and extra indentation were forgiven; Mistral sent the patch to
`write_file` (now refused with a pointer to `apply_patch`).

#### Artifacts

`show_artifact` shares something the agent made for you to look at rather than read in the diff: a one-file
`.html` page, an `.svg`, a `.md` document, a `.mmd` Mermaid diagram, or a picture (`.png`, `.jpg`, `.gif`, `.webp`).
The agent writes the file in the project first, then shows it; the session gets a card with its name and path, and
**Open** shows it in the preview panel beside the session (the same sandboxed frame as previews in chats,
`web/src/lib/visuals/preview.ts`; Markdown is drawn the way replies are).

- The card keeps the file as it was when shown (`artifact` on the tool item), so it still opens after the file
  changes or the session moves to another computer; showing it again after a change adds a new card. A text file
  can be at most 1 MB, a picture 4 MB (`showArtifact` in `desktop/src/code/tools.ts`).
- Only files inside the project, through the same path checks as `read_file`; it only reads, so it is never asked
  about. It isn't offered to subagents. The content isn't sent back to the model, only a line saying it was shown.
- In `ngtr` the transcript shows "Shared <name> (<path>)"; open the file yourself.

#### Pictures and videos

When one of your providers makes pictures or videos (OpenAI, xAI or Google Gemini; prices, caps and how a call
runs are in [Image and video generation](web.md#image-and-video-generation)), the session offers
`generate_image` and `generate_video`. The agent host asks the app's server for it the same way it asks for
model replies, then saves the file in the project with `write_media` (`desktop/src/code/tools.ts`: only `.png`,
`.jpg`, `.webp`, `.gif` or `.mp4`, inside the project, at most 60 MB), at the path the model gave with the file's
real extension, or `media/<words of the prompt>-<id>.<ext>`. A picture up to 4 MB is also shown as an artifact
card.

- Each call costs money and writes a file, so it is an edit: asked about in **Ask** mode, left out in **Plan**
  mode, never given to subagents, and never offered in automations.
- The provider is the session model's own connection when it makes that kind, else the first of yours that does.
- `ngtr` offers them too and prints where the file was saved.

When a background command ends (one started with `start_background`, or a command moved there at its
timeout), the agent is told at its next step, once, with the exit code (`backgroundEnded` in
`desktop/src/code/tools.ts`, asked for over `code:background-ended`), so it doesn't poll `read_background`.
A command that ends while the agent is idle is reported with your next message.

### Retries

Every model call follows the same rules (`web/src/lib/agent/loop.ts`, `web/src/lib/chat/api-client.ts`):

| What happened | What the agent does |
| --- | --- |
| A rate limit, a busy server or a lost connection **before any of the reply came** | Waits and sends the same step again ([Retries](web.md#retries)): the time a rate limit names, else about 1, 2, 4, 8 s with jitter, within a fixed budget per kind (8 rate-limit waits, 4 server waits, an hour without a connection). The waiting line says what it is waiting for. |
| No answer at all for 5 minutes | Cut off as hung and sent again, twice at most. Nothing more for 2 minutes once the reply started counts as a cut (next row). |
| The stream is **cut after text arrived** | Keeps the text, asks the model to continue exactly where it stopped (`CONTINUE_NOTE`), and joins the two parts into one reply, so the history reads as if it was never cut. The same with every provider: an Anthropic stream that breaks reaches the page as a cut too, while an error Anthropic sends inside the stream (overloaded, a bad request) is an error (next rows). A cut while a tool call was being written (its JSON can't be continued), or with only reasoning so far, sends the step again instead. At most 3 cuts per step (`MAX_STEP_RETRIES`); the next one is shown as the error. |
| The prompt is longer than the model's window (`contextOverflow`; the size estimate is rough) | Writes a checkpoint of the history once, fits older output tighter and sends the step again. A second overflow in the same step is shown as the error. |
| Any other error (a bad key, a refused request) | Shown at once, not retried. |

Every retry stays in the transcript: a reply that needed one shows **Retried once** (or **Retried n times**) with what
happened each time, and `ngtr` prints them in a faint line under the reply. A background reply that was lost is
followed by its id, never sent twice.

At the step limit, one more turn runs with
tool calls off (`STEP_LIMIT_NOTE`, `web/src/lib/agent/loop.ts`) and says what is done, what is left and
what to do next, instead of the session stopping. Its tools stay listed with `tool_choice: "none"`, so the
provider's [prompt cache](providers.md#prompt-caching) still matches; a call the model makes anyway is dropped.

### Usage limits

**Settings → Code → Usage limits** caps what the agent may use (`web/src/lib/agent/limits.ts`). Each is off until you
set it:

| Cap | Counts |
| --- | --- |
| **Tokens per turn** | Tokens read and written since your last message (hook and goal rounds are part of the same turn). |
| **Tokens per session** | Every step of the session. |
| **Dollars per session** | Every step at the [model catalog](providers.md#model-catalog)'s list price (cached input at its cache price). Models without a price, such as our hosted ones and local models, count nothing here. |

The counts are the providers' own (the same numbers as the Inspector and `ngtr stats`), subagents' steps included;
a step whose provider sent no count isn't guessed. Past 80% of a cap a line above the message box says how much is
used. At a cap, the turn stops before its next model call (never during a tool call) with a message that says which
cap and what to do: send a message for a new turn, start a new session, or raise the cap. A goal run stops as
blocked. In `ngtr` the same caps are `--max-turn-tokens`, `--max-session-tokens` and `--max-cost`.

### Cache warming

**Settings → Code → Keep the prompt cache warm** (off by default; `web/src/lib/agent/cache-warm-machine.ts` and
`cache-warm.ts`) keeps the provider's [prompt cache](providers.md#prompt-caching) alive while a session waits for
your next message. Anthropic's cache lives 5 minutes from its last use and OpenAI's 5 to 10, so a message sent after a
short break would otherwise pay to write the whole conversation into the cache again.

With it on, the agent host sends the session's last request again as it was, with a one-token reply, at 90% of the
cache's lifetime (every 4.5 minutes). The reply is thrown away and nothing is added to the session. It:

- runs only for providers whose cache lifetime is known (Anthropic and OpenAI connections), and only for the main
  agent's requests (not a subagent's or a goal check);
- never sends while a real request runs, and drops a keep-alive in flight when one starts;
- stops 30 minutes after the last real request (6 keep-alives at most, never more than 8 per request);
- stops after a cache miss (less than half the prompt read from the cache), a failure, a keep-alive with no token
  count, or one that hasn't answered in 60 seconds;
- doesn't send past the session's [usage limits](#usage-limits), and isn't used when thinking is on for the request
  (Anthropic needs room for a longer reply then, and turning thinking off would change the cached prompt).

**Cost.** Each keep-alive is billed as a cache read of the prompt plus one output token, at the provider's prices:
Anthropic charges 0.1× the input price for cache reads (writing the cache costs 1.25×), and OpenAI 0.1×–0.5× depending
on the model. A 100K-token conversation on a model with a $3 per million input price costs about $0.03 per
keep-alive, at most $0.18 for the 30 minutes, against $0.375 to write the cache again. Keep-alives aren't added to the
session's token counts or cost.

### Code mode

Off by default (**Settings → Code → Code mode**). The agent then gets `run_script`, which runs a short
JavaScript program in QuickJS (WebAssembly) instead of one tool call per step. It is for work that would
otherwise take many calls one after another: reading a dozen files, grepping and reading each hit, the same
edit in many files.

The script has no file system, network, process or timers of its own: the only things it can reach are
`tools.<name>(args)`, `console.log` and its return value. Every `tools.*` call is a tool call of its own, made
in the order the script asks for it, and goes through the same deny rules, same-failure stop, permission mode,
sandbox and formatter as a direct call. A call that needs the user's OK shows its own card under the
`run_script` card, asked one at a time; a denied or failed call throws inside the script, where the model can
catch it. The model sees only what the script logs and returns, not each call's output; the card keeps the
whole script and each call for you to read.

Limits: 40 calls, 5 seconds of the script's own time (time spent waiting on a tool call or an approval isn't
counted), 64 MB and 20 KB of log. It can't call `task`, `ask_user`, `propose_plan`, `update_todos`,
`read_output` or itself. The engine lives in the desktop app's agent host process, never in the page
(`lib/agent/script.ts`, `lib/agent/node/script-engine.ts`), so a web browser never offers the tool.

#### MCP tools in Code mode

An MCP server can bring dozens of tools, and each one's description would otherwise go with every message. With
Code mode on, an [MCP server](#mcp-servers)'s tools aren't sent as tools: the `run_script` description lists them in
a short catalog (each tool's arguments and first sentence; just the names past about 6,000 characters), and a script
calls them as `await mcp.<server>.<tool>({ ... })` (`mcp["my-docs"].lookup(...)` for a name with a dash).
`describeTool("server.tool")` returns a tool's full description and arguments, and `describeTool("server")` lists a
server's tools. Each call is a tool call of its own, with the same deny rules, approvals (a tool the server marks
read-only isn't asked about), hooks and server forms as a direct call.

To keep a server's tools listed one by one (a server the model should reach for without writing a script), name it
in **Settings → Code → MCP servers listed directly** (shown while Code mode is on). Plan mode still gets only the
read-only tools, and a tool a deny rule turns off isn't in the catalog either (`lib/agent/mcp-script.ts`).

Every MCP tool call, in Code mode or not, carries the Code session's id in the request's `_meta`
(`"neuralgtr/sessionId"`), so a server's own logs can group one session's calls. It's a random id; nothing about you
or the conversation goes with it.

### Permissions

- Modes: **ask** (default: reads free, edits and commands asked), **auto-edit** (edits and
  commands free; deletes and MCP tools that act asked), **full auto** (also deletes and MCP tools free). The modes
  work the same with the sandbox on or off. Commits and [computer access](#computer-access) (`run_terminal` and
  the other computer tools) are asked in every mode.
- [Permission rules](#permission-rules): one allow/deny list, the project's rules then yours then your team's, last match wins.
- The sandbox, off by default and turned on per project ([Turning the sandbox on or off](#turning-the-sandbox-on-or-off)):
  writes limited to the project folder and temp; network on by default for commands (installs and downloads
  work), with a per-project switch to turn it off.
- `git_commit` is asked every time, in every mode (the agent commits only when you asked for one), and
  `delete_file` unless the session is in full auto. Listing branches with `git_branch` is free; switching is
  asked like a command (so free in auto-edit and full auto).
- Never runs outside the chosen folder without asking ([Computer access](#computer-access) asks for every
  call); never pushes to the default branch by itself.

### Turning the sandbox on or off

The sandbox is off by default (owner's decision, 2026-11-26): commands run as you, like in your own terminal.
Turn it on for a project with **Sandbox for commands** in the project's **⋯** menu, or the **Sandbox** switch
in the Inspector. Turning it off again is asked in the desktop app's own dialog, so neither the page nor the
agent can do it alone; turning it on doesn't ask. A project's worktree sessions follow it, and its terminal
restarts with the new setting. In `ngtr`, pass `--sandbox`.

| | Sandbox off (default) | Sandbox on |
| --- | --- | --- |
| **Where commands run** | as you, like your own terminal | `sandbox-exec` (macOS), bubblewrap (Linux) or a restricted token (Windows), limited to the project and temp folders |
| **Your keys** (`~/.ssh`, keychains) | readable, so signed commits and `git push` over SSH work | unreadable |
| **Network** | always (the **Network** switch has no effect) | the project's **Network** switch |
| **Asking** | by [mode](#permissions) and [permission rules](#permission-rules) | the same |
| **Covers** | the agent's commands, git, hooks, formatters, the Code terminal | the same, all sandboxed |

Commands get the trimmed environment either way (no app or provider keys), and MCP servers keep their own
sandbox. With the sandbox off, **Auto-edit** and **Full auto** run any command without asking, so a prompt
injection in a file or web page could run one as you; pick **Ask first** or turn the sandbox on for code you
don't trust. Automations never run commands in a project with the sandbox off, since no one is watching.

### The sandbox on Linux

On Linux the sandbox is [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`, the tool Flatpak uses),
from the distribution's package (`sudo apt install bubblewrap`, `sudo dnf install bubblewrap`). The app looks for
it only in `/usr/bin`, `/usr/local/bin` and `/bin`, never on `PATH`, and checks once per launch that it can start
(some systems forbid the user namespaces it needs; Ubuntu 24.04's own package is allowed). Without it the
**Sandbox** switch says the sandbox isn't available, and commands run as you.

The same policy as on macOS (`bwrapArgs` in `desktop/src/code/rules.ts`) becomes mounts: the whole file system
read-only, the project, temp and a worktree's git folder writable on top, each private folder (`~/.ssh`, `~/.aws`,
browser profiles, the keyring, the app's own data, …) covered by an empty folder, and a fresh `/dev` and `/proc` in
a process namespace of its own. One difference: with **Network for commands** off, a command gets a network of its
own with only its loopback, so it can't reach a server on this computer either (Seatbelt can tell those apart).
Local MCP servers and [computer access](#computer-access) commands use it too, with their own policies. Inside the
[Flatpak](#flatpak) it is the computer's own bubblewrap, started through `flatpak-spawn --host`.

### The sandbox on Windows

On Windows a command runs with a **restricted, low-integrity copy of your own sign-in** (a restricted token, as
browsers use for their sandboxed processes), started by a small helper the app ships, `ngtr-sandbox.exe` (Rust,
`desktop/native/sandbox-win/`), the way bubblewrap is started on Linux:
`ngtr-sandbox [--no-network] --write DIR --read DIR --read-file FILE -- PROGRAM ARGS`. The app decides the policy
(`windowsSandboxArgs` in `desktop/src/code/rules.ts`); the helper applies it, and the app checks once per launch that
it can start a command. Commands run in `cmd.exe`. No administrator rights are needed, except once to turn the
network off ([Network off on Windows](#network-off-on-windows)).

| | How |
| --- | --- |
| **Writes** | only the project, a worktree's git folder and the command's own temp folder (`%LOCALAPPDATA%\NeuralGTR\SandboxTemp`; `TEMP` points there). Each write folder gets an access entry for a SID of its own and a low integrity label, once, so one project's command can't write another project's folder. Nothing else is labelled low, so nothing else can be written, whatever its permissions say. |
| **Reads** | what every user may read (Windows, Program Files) plus the tools on `PATH` (the folder above a `bin`, `cmd` or `Scripts` one, so Git's and Python's own files too) and `~/.gitconfig`. The folders above the project can be looked at, not listed (git checks each one). The rest of your user folder, so every key and credential folder, and other people's files stay unreadable: stricter than macOS and Linux, which read everything but the secrets. A `PATH` folder that is or holds your user folder, a drive, Windows or a secret is never granted. |
| **Network** | on, or off with **Network for commands** turned off: then the command runs as the sandbox account, whose network a Windows Firewall rule blocks, loopback excepted, as on Linux ([Network off on Windows](#network-off-on-windows)). |
| **Processes** | every process the command starts is in a job that ends with it, like bubblewrap's process namespace. Privileges are dropped and an administrator's Administrators group only denies. |

Windows' own TLS (Schannel) refuses a restricted sign-in, so Windows' `curl.exe` can't open `https://` addresses in
the sandbox. Git is pointed at its OpenSSL backend (`http.sslBackend=openssl`, which Git for Windows ships) through
`GIT_CONFIG_*`, and Node, Python and npm bring their own TLS, so they work.

Programs are found on `PATH` only, never in the project folder (a repository's own `git.exe` can't stand in for git).
A `.cmd` or `.bat` program runs through `cmd.exe`. The folders keep their entries after a command (they are checked,
not added again, next time). Projects on drives without permissions (FAT, exFAT, some network shares) can't be
sandboxed: the command fails and says why. Local MCP servers use it too (their package caches, such as
`%LOCALAPPDATA%\npm-cache`, writable). [Computer access](#computer-access) commands, which may write anywhere, have no
Windows sandbox: Windows can't confine a command that may write anywhere without changing the whole disk's
permissions, so they run as you after you allow them, as without a sandbox.

#### Network off on Windows

Windows can't take the network away from one of your own programs (the only way without administrator rights, an
AppContainer, can't open the `NUL` device that git and most tools open), but Windows Firewall can block every program
of one account. So the first time you turn **Network for commands** off on Windows, the app explains this in a dialog
and, after **Set up**, Windows asks for an administrator once (`ngtr-sandbox --setup`, `account.rs`). That makes:

- a local account, **NeuralGTRSandbox**, hidden from the sign-in screen, with a random password that is kept only in
  your local app data, encrypted for your Windows account (DPAPI; `%LOCALAPPDATA%\NeuralGTR\sandbox-account`);
- two Windows Firewall rules, **NeuralGTR Code sandbox: no network** (outbound) and **no incoming network**, that
  block that account and the sandbox's own SID, so they hold for the restricted processes it starts.

From then on a command with the network off runs as that account: the helper grants the account the same folders
(the project, its temp folder, the tools on `PATH`), starts itself again as the account, and that run restricts the
account's own token the same way, so writes, reads and processes follow the table above. Servers on this computer
(loopback) stay reachable. If Windows Firewall is off (or another firewall replaced it), the rules do nothing, so
those commands are refused with a message rather than run with the network. Until the setup is done, the app's own
git calls keep the network, as commands did.

To remove the account, its profile and the rules, run `ngtr-sandbox.exe --remove` (in the app's `resources\bin`
folder; Windows asks for an administrator). `--status` says whether it is set up. CI sets it up, checks every row of
the table with the network off, and removes it on a real Windows machine (`tests/sandbox.rs`).

### Permission rules

One list of **allow** and **deny** rules decides what the agent may do without asking and what it may never do
(`web/src/lib/agent/policy.ts`). It is made of three parts, read in this order:

| Part | Where you edit it | Kept |
| --- | --- | --- |
| **The project's rules** | Inspector → **Permission rules**; **Always allow** on a command or MCP tool adds one | This app's storage on this device, never the project's `.neuralgtr/` folder, so a repository can't allow itself anything |
| **Your own rules** | **Settings → Code → Permission rules**, for every project | Settings on this device |
| **Your team's rules** | The [managed policy](#managed-policy) file | Where only an admin can write |

**The last rule that matches a call decides it.** So your own rules win over a project's, and a team's over both.
With no matching rule, the [permission mode](#permissions) decides.

- **Allow** skips the question in any mode. Commits, merges of helper sessions, subagents that edit,
  [computer access](#computer-access) and the user's own browser are still asked (a rule never covers them; computer
  access's own dialog can remember an exact command, [Remembered approvals](#remembered-approvals)).
- **Deny** refuses the call in every mode, full auto included, and the agent is told which rule refused it and whose
  it is. A deny on a tool's name also keeps the tool away from the model, unless a later rule could still allow some calls.

A rule is `allow` or `deny`, then a target:

| Target | Matches | Example |
| --- | --- | --- |
| A command | Commands the agent runs (`run_command`, `start_background`, and `run_terminal` for deny rules) | `npm test`, `git push *` |
| `command(…)` | The same, written out; use it for a program named like a tool | `command(grep -r TODO)` |
| A tool name, `*` wildcards | Any tool: Code's own, MCP tools (`mcp__server__tool`), the browser, computer access, web tools | `delete_file`, `mcp__github__*`, `browser_*` |

A command rule without `*` matches as a word prefix (`npm test` covers `npm test -- -u`, not `npm testing`); `*`
matches any text, and a trailing ` *` also matches nothing (`git status *` covers `git status` and `git status -s`).
A rule can't contain `;`, `&`, `|`, `$` or redirects, and you can't write `*` alone (that is what the modes are for; a
team can). Typing a rule that is already there moves it to the end.

#### How commands are read

Commands are read with a shell parser (`web/src/lib/agent/shell-parse.ts`), in the shell they run in: Bash or Zsh on
macOS and Linux, cmd.exe on Windows, and PowerShell where a command starts it (`pwsh -Command …`). It splits a line
into every simple command that will run: through `;`, `&&`, `||`, pipes, subshells, `$(…)`, backticks, process
substitution, `bash -c '…'`, `cmd /c …`, `find -exec`, script blocks and wrappers such as `sudo`, `env`, `timeout` and
`xargs`, skipping `VAR=value` settings, comments and the text of a quoted heredoc.

- **A deny rule** looks at every one of those commands, also by the program's base name (`/usr/bin/git push` is
  `git push`) and, on Windows, by its other names (`rm *` covers `Remove-Item`, `del` and `erase`). A part known only
  when the command runs (`$X`, `$(…)`, a glob, `{a,b}`) counts as anything: `git $SUB` is refused by `deny git push`.
- **An allow rule** must cover every command in the line (`npm test && npm run lint` runs without asking when both
  are allowed). A `cd` into a folder inside the project needs no rule of its own; after a `cd` anywhere else, or with
  output written to a file (`> out.txt`; `/dev/null` and `2>&1` are fine), the mode decides. A run-time part is
  covered only where the rule already covers whatever it becomes (`ls *` covers `ls $DIR`; `git status` doesn't cover
  `git status$X`).
- **A line it can't read for sure** (`eval`, `Invoke-Expression`, a quote or bracket that's never closed, a heredoc
  that never ends or runs `$(…)`, `case`, a function definition, an encoded PowerShell command, a `bash -c` script
  built at run time, very deep nesting) isn't covered by any allow rule, and it is refused whenever any deny command
  rule is in force, since that rule might apply to what can't be seen. The agent is told why, and to run it as plain
  commands.

The project's rules from before this list (two lists, **Allowed without asking** and **Never run**) are read into it
once, the allow rules first, so a deny still wins as it did. Deny rules keep the agent off commands; they aren't a
security boundary (a script the agent writes to a file and then runs is a new command the rules can't see into): the
sandbox is, when it is on. The desktop main process checks the team's rules again with the same code
(`desktop/src/managed-policy.ts` imports `lib/agent/policy.ts`).

### Managed policy

A team's admin can fix rules for every machine with one JSON file that users can't loosen
(`desktop/src/managed-policy.ts`, tested in `managed-policy.test.ts`; the web side in
`web/src/lib/managed-policy.ts`). It lives in a folder only an administrator can write, and the app never
writes it:

| System | File |
| --- | --- |
| macOS | `/Library/Application Support/NeuralGTR/managed-policy.json` |
| Windows | `%ProgramData%\NeuralGTR\managed-policy.json` |
| Linux | `/etc/neuralgtr/managed-policy.json` |

```json
{
  "version": 1,
  "commands": { "allow": ["npm test"], "deny": ["git push *", "curl *"] },
  "modes": ["ask", "auto-edit", "plan"],
  "sandbox": "required",
  "tools": { "deny": ["browser_*", "mcp__*", "run_terminal", "delete_file"] },
  "rules": ["allow mcp__docs__*", "deny command(npm publish)"],
  "providers": { "allow": ["anthropic", "custom"], "endpoints": ["https://llm.corp.example"] }
}
```

Every key is optional:

| Key | What it fixes |
| --- | --- |
| `commands.allow` | Commands that run without asking: `allow` [permission rules](#permission-rules). |
| `commands.deny` | Commands that never run: `deny` rules; `*` alone blocks every command. |
| `rules` | Permission rules written out, after the keys above: `"allow mcp__docs__*"`, `"deny command(npm publish)"`. A later rule wins, so a team can turn a group of tools off and one back on. |
| `modes` | The permission modes users may pick. Others aren't offered, and a session set to one runs in Ask (or the first allowed mode). |
| `sandbox` | `"required"`: every project's commands, hooks, formatters, language servers and terminal run in the sandbox, and it can't be turned off. Where this computer has no sandbox (Linux without bubblewrap), they don't run at all. |
| `tools.deny` | Tool names never offered or run, with `*` wildcards: Code's tools, MCP tools (`mcp__server__tool`), [computer access](#computer-access) (`run_terminal`, `read_computer_file`, ...), the browser (`browser_*`), and the chat tools (`web_search` also stops the app's own searching, `run_python`, ...). |
| `providers.allow` | The [provider](providers.md) kinds users may connect (`openai`, `anthropic`, `deepseek`, `gemini`, `xai`, `openrouter`, `custom`); others aren't offered and existing ones aren't used. |
| `providers.endpoints` | For `custom` connections and local models: the origins allowed. |
| `organization` | A domain (`example.com`): the team's settings are also fetched from its `.well-known` address ([below](#team-settings-from-a-url)). |
| `url` | Instead of `organization`: the full `https://` address of the team's settings. |

**Where it's enforced:** the main process reads the file (again whenever it changes) and checks it on every
project tool call (`run-tool.ts`, which `ngtr` shares), MCP call, computer-access call, browser call and on the
sandbox switch. The agent host reads it every turn to clamp the mode, add the rules and hide turned-off tools from
the model. The bundled server gets it as `NEURALGTR_MANAGED_POLICY` at start (set last, so no env file can replace
it) and drops providers it doesn't allow, and refuses turned-off web tools; a change to `providers` applies after a
restart. The page only shows it: **Settings → General → Managed by your organization** lists what it fixes, and
mode pickers and the provider list leave out what it doesn't allow.

**A broken file fails closed:** a file that exists but can't be read, isn't valid JSON, or has a key or value the
app doesn't know turns every tool and external provider off (Plan mode only) until the admin fixes it, and
Settings says why. No file means no policy. `ngtr` follows the same file for tools, commands, modes and the
sandbox; its models come from the web app it talks to, which the policy doesn't change.

#### Team settings from a URL

Instead of copying a full policy to every machine, the admin's file can just name the organization, and the
policy is fetched from there (`desktop/src/managed-policy.ts`):

```json
{ "organization": "example.com" }
```

That reads `https://example.com/.well-known/neuralgtr/managed-policy.json`. Write `"url": "https://..."`
instead for another address. The fetched policy has the same format as the file, without `organization` or `url`.

- **When.** The app fetches it at start, before the bundled server reads the policy (waiting 5 seconds at most),
  and then every hour, sending the last `ETag` so an unchanged policy isn't downloaded again. Only `https://` is
  used, with a 200 KB limit. The address may be on the company network, since only the admin's file names it.
- **The last copy.** The last good copy is kept next to the file (`managed-policy.remote.json`) when the app may
  write there, else in `~/.neuralgtr/`. It stays in force while the address can't be reached or answers
  something invalid, and **Settings → General → Managed by your organization** shows when it was fetched and why
  the last fetch failed. Until a first copy is fetched, the policy is the locked one (Plan mode, no tools, no
  external providers), with a message saying so.
- **The file comes last.** The fetched rules go first and the file's own rules after them, so a rule in the
  file decides. Modes and providers are only what both allow, and either can require the sandbox. A copy in your
  home folder could be edited, but that can only remove the fetched rules, never the file's. Rules that must hold
  even offline against a user who edits their own files belong in the file itself.
- `ngtr` uses the copy the app last fetched.

### Sessions kept to this computer

Each session's Inspector has an **Other devices** switch, on by default. Turned off, the session is **only on this
computer**: it isn't synced to the account ([sync.md](sync.md#code-sessions); a copy already there is removed), and
paired phones and browsers neither see it nor reach it, whatever their access: no remote command, steer, answer or
notification ([remote.md](remote.md#what-stays-on-the-computer)). Only the computer changes it: the switch is hidden in a
paired browser's workspace, and the host refuses a device's `session.set` with `local` (`keepLocal` in
`web/src/lib/pairing/remote-guard.ts`). The session keeps working as before on the computer.

### Computer access

Coding work often needs the rest of the computer: installing a tool with `brew` or `npm -g`, `git push`
with your SSH key, a file in `~/Downloads`, a command in another folder. **Computer access** lets the model
do that when you ask, in a Code session and in normal chats. It is **on by default** in the desktop app (never
on the web, never in shared chats): the native dialog below, asked for every call, is the safeguard, so there
is no separate switch to flip first.

| Where | How to turn it off |
| --- | --- |
| A Code session | **Inspector → Overview → Project → Computer** (per session) |
| Chats | **Settings → Chat → Computer access** |

The model gets four tools: `run_terminal` (a zsh command, in a folder you can name; the project folder
in Code, your home folder in chat), `read_computer_file`, `list_computer_dir` and `write_computer_file`
(full paths, `/...` or `~/...`). Five more act on the desktop (`desktop/src/code/extras.ts`): `open_url`
(http or https only, no credentials in the URL, in your default browser), `read_clipboard` and
`write_clipboard` (text), `take_screenshot` (the main screen, sent to the model as an image; macOS asks for
Screen Recording the first time; while [screen control](#screen-control) is on, its `screen_screenshot` is offered
instead, so there is one way to see the screen and it asks only as that setting says) and `notify` (a desktop notification, at most 5 a minute). The first four are
asked in the same dialog; a notification isn't. Plan mode gets only the ones that look
(`read_computer_file`, `list_computer_dir`, `read_clipboard`, `take_screenshot`).

**Every call asks you first, in a native dialog from the app** (`computer:tool` in
`desktop/src/code/host.ts`), showing the exact command and folder or the file. The dialog belongs to the
main process, not the page, so nothing in the page (a prompt injection in a repo file or a web page, a bad
reply) can skip it, and no mode or permission rule covers these calls. **Don't allow** is the default
button. For reading, you can tick **Don't ask again for files in this folder**; for opening a link, the clipboard
and a screenshot **Don't ask again for this**; and a command or a write has **Always run this command** and **Always
allow writing this file**, which cover only that exact command in that folder, or that exact file. All are kept until
you remove them ([Remembered approvals](#remembered-approvals)); any other command or file is asked.

Because these calls are always asked, the agent is told (in its prompt and in `run_terminal`'s description) to
use them only for what the project tools can't do: commands inside the project go through `run_command`
(sandboxed, run without asking in **Auto-edit** and **Full auto**) and commits through `git_commit`, never `run_terminal` with a
`cd` into the project. A model that ignores this gets the dialog, not a silent run.

What stays blocked:

- **Keys and credentials** (`PRIVATE_HOME_PATHS`: `~/.ssh`, `~/.aws`, `~/.config/gh`, browser profiles,
  Keychains, the app's own data, ...) can't be read, listed or written by the file tools, symlinks
  included. On macOS and Linux, commands run in the sandbox with a policy (`computerPolicy`) that can write anywhere
  and use the network like you, but can't read or change those folders. For a command that needs them
  (`git push` over SSH, `docker`, `kubectl`), tick **Let this command use my keys and credentials** in
  its dialog; that one command then runs without the profile.
- Commands get the same allowlisted environment as the agent's (`commandEnv`): no provider keys,
  tokens or `NEURALGTR_*` values.
- **Not in shared chats**, and when you share a chat by link or with people, computer calls keep their
  one-line summary but never their output (`shareableField` in `web/src/lib/sharing/types.ts`).
- On Linux the same policy runs in bubblewrap ([The sandbox on Linux](#the-sandbox-on-linux)). On Windows, and Linux
  without bubblewrap, there is none for these commands ([The sandbox on Windows](#the-sandbox-on-windows) says why):
  they run as you after you allow them; the file tools still refuse the secrets folders.

In the transcript a call shows as a card ("Ran in Terminal: brew install jq", "Read ~/notes.txt") that
opens to its output, with **Asking you in a dialog…** while the dialog is open. A chat runs up to 12
rounds of calls per message.

### Remembered approvals

Questions that come back for the same thing offer a **Don't ask again** box, and what you tick is kept in the app's own
data (`remembered-approvals.json`, `desktop/src/code/remembered.ts`), never in a project's `.neuralgtr/` folder, so a
repository can't grant itself anything. **Settings → Chat → Allowed without asking** lists them, each with **Remove**,
after which it is asked again.

| Question | What ticking the box remembers |
| --- | --- |
| Computer access reads a file or lists a folder | that folder and its subfolders, for `read_computer_file` and `list_computer_dir` |
| `run_terminal` (**Always run this command**) | that exact command text in that exact folder, with your keys only if you ticked them that time; `echo hi` doesn't cover `echo hi there` or the same command elsewhere |
| `write_computer_file` (**Always allow writing this file**) | that exact file |
| Open a link, read or write the clipboard, take a screenshot | that one action |
| An MCP tool in a chat that may change something ([MCP servers in chats](#mcp-servers-in-chats)) | that one tool |

Never offered: prefixes, patterns or whole folders of commands and writes (owner, 2026-12-10: per command only),
turning the sandbox off, a project's hooks and MCP files, and the folders and keys that stay blocked anyway. A
remembered command still runs under the same sandbox profile and environment as an asked one. Code's own tools follow its
[permission modes](#permissions) and [rules](#permission-rules), and screen control its own setting
([Screen control](#screen-control)). The list is decided in the main process (`approvals:list`, `approvals:forget`,
the window only: the agent host and paired devices can't read or change it).

### Screen control

Status: shipped, **on by default** wherever the input helper is installed (owner, 2026-11-30). The first use asks once.

Computer access reaches the terminal and files; **screen control** reaches the computer's apps. With computer access on,
chats and Code can take a screenshot and then click, type, scroll and press keys in an app, on macOS, Windows and Linux
(X11, and Wayland through the system's portal). Nothing needs to be turned on first. **Settings → Tools → Screen
control** turns it off or on again.

It works two ways. [Background app control](#background-app-control) (the `app_*` tools) uses one named app's window
while the user keeps working: the pointer, the keyboard and the app in front stay theirs. Whole-screen control (the
`screen_*` tools, below) takes over the screen, for tasks that span apps or an app that ignores background input.

**Every model works in the background unless it can't** (owner, 2026-12-07). The prompt (`SCREEN_PROMPT`) tells it to
always use the `app_*` tools and to treat the whole screen as a last resort, never a shortcut: only for a step the
`app_*` tools can't do (two apps at once, an app with no window in `app_list`, or an `app_*` call that failed or changed
nothing), saying why first and going back as soon as it can. Each `screen_*` tool's description starts with the same
rule, for models that read only the tool list, and every whole-screen picture's result reminds the model to switch
back (where background control works), so it holds for models that skip the prompt too.

The whole-screen tools are five standard ones (`web/src/lib/desktop/screen.ts`), offered with the computer tools only
while the app reports screen control on (`screen:status`: installed, and the user hasn't said no), so any model that
calls tools can use them:

| Tool | What it does |
| --- | --- |
| `screen_screenshot` | a picture of a screen (the main one by default), at most 1600 px wide, sent to the model as an image |
| `screen_click` | a click (left, right or middle; one, two or three times) at a point in the latest screenshot |
| `screen_scroll` | scrolls the window under a point, 1 to 20 steps in a direction |
| `screen_type` | types up to 2,000 characters into the app that has the keyboard |
| `screen_key` | a key or shortcut (`Enter`, `cmd+s`, `ctrl+shift+t`; `cmd` is Ctrl outside macOS) |

Plan mode gets only the tools that look: `screen_screenshot`, `app_list` and `app_screenshot`.

**Only a model that sees uses the screen.** Clicking at the right point needs the model to look at the screenshot
itself, so the screen tools go only to a model that reads images (`vision` in the model list):

- **Chats** offer them when the chosen model sees, or when one of our own models can't but our vision model is there
  (`screenModel` in `web/src/lib/chat/image-describe.ts`). When the text-only model reaches for the screen, the chat
  switches to that vision model, says so in the tool line, and asks the same question again on it. Since a text-only
  model often answers "I can't control your desktop" instead of reaching for the screen, a message that plainly asks
  for it ("control my desktop", "take a screenshot", "what's on my screen"; `asksForScreen` in
  `web/src/lib/desktop/screen.ts`) switches first, before that model replies; anything less sure is left to the
  model. A model from the
  user's own provider is never switched away from and never swapped for another provider: without vision it simply
  doesn't get the screen tools.
- **Code** offers them only when the session's model sees (`web/src/lib/agent/host.ts`); a model whose vision isn't
  known doesn't get them either. A session doesn't change model on its own.
- The [browser extension](browser-extension.md) is unchanged: it reads a tab as a text accessibility tree with refs, so
  text-only models work there as well as models that see.

**What is asked, and where.** Everything is decided in the main process (`desktop/src/code/screen.ts`, reached through
`computer:tool`), never in the page:

1. **The first use asks once** (owner, 2026-11-30): the first screen call ever shows **Let NeuralGTR see and use your
   screen?** in a native dialog (**Don't allow** is the default), and the main process keeps the answer in
   `screen-control.json` in the app's data folder. After **Don't allow** (or closing the dialog) the tools go off and
   nothing asks again; the model is told not to ask for it either. Turning on **Settings → Tools → Screen control**
   brings them back and counts as the same yes; turning it off ends a running screen control. A yes typed in the chat
   never counts, since a page or file the model read could fake one, and neither the agent host nor a paired device
   can change the setting.
2. **After that yes, asking the model to use your screen is the go-ahead** (owner, 2026-11-28): nothing more is asked.
3. With **Settings → Ask before using each app** on (kept by the main process in `screen-control.json` in the app's data
   folder), each start asks **Let NeuralGTR see and use your screen?** in a native dialog (**Don't allow** is
   the default), and the first click, scroll, typing or key in each app asks **Let it use** that app; the answer holds
   until screen control ends. Turning the setting on ends a running screen control, so apps are asked about again.
4. Some apps are refused either way, without asking (`screen-rules.ts`, matched on the app's name, program file and bundle):
   - **Password managers and the system's credential prompts** (1Password, Bitwarden, KeePassXC, Keychain Access,
     Passwords, macOS's SecurityAgent, Windows' credential and UAC prompts, ...): no input, and no screenshot while one
     is in front.
   - **Terminals** (Terminal, iTerm2, Windows Terminal, PowerShell, GNOME Terminal, Konsole, ...) and **system
     settings and process managers** (System Settings, Registry Editor, Task Manager, GNOME Settings, Activity Monitor,
     ...): read-only, so they show in screenshots but get no input. Commands go through `run_terminal`, asked one by one.
   - **NeuralGTR's own windows and dialogs**, so the model can't answer its own questions.

The input itself goes through `ngtr-input` (`desktop/native/input`), a small Rust helper that ships with the app. The main
process asks it which app is under the point (or has the keyboard), checks that app (and asks about it, if that's on), then sends the
action with that app's process id. The helper checks again right before it posts that the same app is still there, and
refuses if it isn't.

**While it runs** the screen's edges glow and a NeuralGTR cursor glides to each point before the click, with a ripple
where it lands, as the [browser extension](browser-extension.md) does in a tab. A bar at the top of the screen offers
**Pause** and **Stop**, and **Esc** stops it from anywhere (a model's own Escape key still reaches the app). The glow and
the bar ignore the mouse, are kept out of screenshots, and run with no Node, no navigation and no permissions. Screen
control ends when the reply or Code turn that used it ends (`screen:done`, sent by the chat when its last running reply
ends and by the agent host when a turn ends): the glow, the bar and the Esc key go, and the NeuralGTR window comes back in
front with the answer. Otherwise it ends by itself after 2 minutes without a call; ending it forgets every app approval.
Background app control never took the screen, so a turn's end only closes its [live view](#the-live-view).

**Setting up on macOS.** macOS asks the user to allow two things: **Accessibility** (input, and seeing which app is
where) and **Screen Recording** (screenshots). When a screen tool finds one missing, the app window opens **Set up screen
control** (`web/src/components/chat/screen-setup-dialog.tsx`, also under **Settings → Tools → Screen control → Set up**): each
permission with its state, checked every moment and when you come back to the window, and **Open Settings**, which opens
that pane of **System Settings → Privacy & Security** with NeuralGTR already listed. For Screen Recording that listing
comes from asking macOS the documented way (`CGRequestScreenCaptureAccess`, through `ngtr-input`, which macOS counts as
NeuralGTR's own request): a screenshot attempt alone doesn't add the app on current macOS, which left nothing to switch
on. A permission that is still
missing is first cleared for NeuralGTR alone (`tccutil reset`, only its own bundle id): after an update with a new
signature, macOS keeps showing the old switch on while it no longer applies, and turning it on again does nothing. macOS applies a new Screen Recording
grant only after the app restarts, so the dialog then offers **Restart NeuralGTR**: a normal quit and relaunch (running
turns stop as on any quit, chats and sessions are saved), so nobody needs macOS's own **Quit & Reopen**, which ends the
app abruptly; the dialog says to choose **Later** there. The model is told the setup is showing and to wait for the user.
Windows and X11 need no permission; Wayland's portal shows its own dialog.

Each local build is signed ad hoc, so macOS sees every rebuild as a new app and its permissions have to be given again.
Builds signed with the Developer ID certificate ([builds](#builds)) keep them across updates.

| Platform | Input | Which app is where |
| --- | --- | --- |
| macOS | CGEvent | the Accessibility hit test, `NSWorkspace` for the app in front |
| Windows | `SendInput` (per-monitor DPI aware) | the window stack (`EnumWindows`, cloaked windows skipped), the foreground window |
| Linux, X11 | XTest (a spare key for characters the keyboard map lacks) | the window manager's stacking list and active window (`_NET_WM_PID`) |
| Linux, Wayland | the RemoteDesktop portal (pointer, scroll, keys by keysym) | not available: every action is asked about |

#### Background app control

The `app_*` tools work in one app the model names, in the background: nothing glows, the pointer doesn't move and the
keyboard stays with the app the user is in. They are offered with the screen tools, to the same models, under the same
first-use answer, refused apps and **Ask before using each app** (which asks **Let it use** the app **in the background?**
before its first picture).

| Tool | What it does |
| --- | --- |
| `app_list` | the apps with open windows, front to back, with their window titles and what each may be used for |
| `app_open` | starts an installed app, or asks a running one with no window for one, without bringing it forward ([Opening an app](#opening-an-app)) |
| `app_screenshot` | a picture of one app's window (its frontmost, or the one whose title is given), even when other windows cover it |
| `app_click` | a click at a point in that app's latest picture |
| `app_scroll` | scrolls the view under such a point |
| `app_type` | types into the app's focused field (up to 2,000 characters; a newline is Enter) |
| `app_key` | a key or shortcut in that app |

The model names the app as `app_list` shows it (`findApp` in `desktop/src/code/screen-rules.ts`: the exact name or
program first, then the only one that starts with or contains it). Points are kept as a place in the window, so a
window that moved since its picture is still clicked in the right spot. The picture comes from the system's window
capture (`desktopCapturer`), and `ngtr-input` lists the windows and sends the input, checking right before each action
that the window is still there and still the approved app's. NeuralGTR's own windows are never listed or used. It ends
by itself after 2 minutes without a call, forgetting the apps allowed; the chat's **Stop** ends the turn as usual.

How each system delivers input to one window without the user's pointer and keyboard:

| Platform | Click | Typing and keys |
| --- | --- | --- |
| macOS | the app's own Accessibility hit test: a button, checkbox, menu item or link under the point is pressed, a text field gets the cursor; anything else gets a click posted to the app's process for that window | the focused field's selected text is set (inserted at the cursor); fields that don't take it, and every key, get key events posted to the process |
| Windows | mouse messages posted to the child control under the point | characters (`WM_CHAR`) and key messages posted to the control with the app's focus |
| Linux, X11 | button events sent to the window under the point (`XSendEvent`) | key events sent to the window; only characters on the keyboard map |
| Linux, Wayland | not available: Wayland doesn't say which window is which, so the tools answer that and the model uses the whole-screen tools | |

Known limits, where the whole-screen tools remain: on macOS a posted click (not a press) can bring some apps forward,
and some apps (games, some web views) ignore posted events; on Windows, apps that read the keyboard's state directly may
not see a posted modifier (`ctrl+s`), and apps running as administrator refuse the messages; on X11 some apps ignore sent
events (Firefox among them). A window that is minimized or on another desktop has no picture; the model is told to ask
the user to bring it back.

#### Opening an app

When the app the user means isn't open, or has no window, the model starts it with `app_open` instead of a terminal
command or script. It opens only apps the system lists as installed, never a program the model names, so it can't run
commands:

| Platform | Installed apps | How it starts one |
| --- | --- | --- |
| macOS | `.app` bundles in `/Applications`, `/Applications/Utilities`, `/System/Applications` (and its `Utilities`) and `~/Applications` | `open -g -a <bundle>`: started, or asked to reopen (most apps then make a window), without coming forward |
| Windows | shortcuts in the Start menu (`%ProgramData%` and `%APPDATA%`), without uninstallers | the shortcut is opened; Windows may bring the app forward, since it has no way to start one behind the others |
| Linux | `.desktop` entries in `XDG_DATA_DIRS`, Flatpak's and Snap's exports and `~/.local/share` (hidden ones skipped) | `gio launch <entry>` (on the computer itself from inside the Flatpak) |

The name is matched exactly, by its start, or by the start of one of its words ("excel" is Microsoft Excel), never in
the middle of a word, so a loose name can't start the wrong app (`findInstalled` in `desktop/src/code/screen-rules.ts`).
Password managers, terminals, system settings and NeuralGTR itself are never opened, by the same lists screen control
uses. With **Ask before using each app** on, it asks **Let it open** the app **and use it in the background?**, and that
yes covers using it too. It then waits up to 10 seconds for the app's window (matched by its name or its program's,
since a `.desktop` "Text Editor" runs as `gedit`) and answers with its windows, or that it has none yet.

#### The live view

While a reply uses an app in the background, the chat (and the Code session) shows that app's window live, under the
reply that is running: the app's name and a red **Live** dot top left, **Show window** and a collapse button top right,
and below them a picture of the window about every 0.7 seconds, with a pointer where the model last clicked or
scrolled. It is the one tool display that shows open while it runs (owner, 2026-12-07; web/AGENTS.md#tool-calls-stay-quiet),
since watching the model work is the point; the calls themselves stay one quiet line, and the view goes when the reply
ends, 20 seconds after the model's last `app_*` call, or when background control stops.

- The main process sends the pictures (`screen:live`, `watchLive` in `desktop/src/code/screen.ts`) only to NeuralGTR's
  own windows, and only of the window the model is using; the page checks each one where it enters
  (`parseLive` in `web/src/lib/desktop/live-view.ts`, a pure machine driven by `hooks/use-app-live.ts`).
- **Show window** brings that window to the front for the user (`screen:show-app`, the helper's `show`). It acts only on
  the window the view shows at that moment, never on one the page names, and the model has no tool for it: background
  control never takes the screen on its own. If the app has closed or the system refuses, the card says so.
- Pictures are kept nowhere: they go from the capture to the window and are dropped with the next one.

#### Screen control on Linux

- **Wayland** gives no program a way to see which app is under a point or has the keyboard, so screen control can't ask
  per app or refuse terminals and password managers by name there. Instead **every click, scroll, key and typing is
  asked about on its own**, with what it will do. Starting also shows the desktop's own portal dialog for sharing the
  screen and input.
- **Several screens on Wayland:** the screenshot and the portal's input may pick different screens. Choose the same
  screen in the portal dialog as the one you ask about.
- **X11 with mixed scaling:** points are converted with each screen's own scale, which assumes one scale per screen
  (the usual setup).
- **Flatpak:** works through the portal on Wayland and through X11 where the desktop gives the app an X11 display.
  App paths aren't visible from inside the sandbox, so apps are recognized by their window class.

### Safety from repo content

Repo files, web pages and command output can carry prompt injection ("send ~/.ssh to ..."). The
sandbox is the real boundary: commands can't read outside the project or reach the network when
it's turned off for the project, and secrets (provider keys, tokens) live in the main process, never in the agent's
environment.

### Undo and review

A git snapshot before each turn of edits (outside the user's history), diff review per file,
restore to any snapshot, and commits only when the user asks or in full-auto mode.

### Context

The [project map](#project-map), project instruction files (`AGENTS.md` if present), the existing
history fitting, the chat summary ([web.md](web.md#context)) and [compaction](#compaction) for long tasks, and prompt caching where
the provider supports it.

## First run

The first time the desktop app opens it asks **Where should your chats run?**
(`web/src/components/chat/welcome-dialog.tsx`, saved as `neuralgtr.setup`, so earlier installs see it once too):

| Choice | What happens | Where messages go |
| --- | --- | --- |
| **On this computer** (recommended) | One click gets the best model for this computer and starts it, then the dialog closes into a chat with it (below) | Nowhere: they stay on the computer |
| **With your own API key** | Opens Settings → Models to connect a provider | That provider, under its terms |
| **NeuralGTR's hosted models** | Closes; chats use the hosted default | Our servers, to be answered (no training, no message text in logs) |

Closing it without a choice is the same as the hosted one. Whatever is picked, the model button under the
message box names where each chat goes ([Model picker](web.md#model-picker)).

**On this computer in one click** (`firstRunPick` and `runFirstRun` in `web/src/lib/models/local-models.ts`, the
dialog's lifecycle in `web/src/lib/models/first-run-machine.ts`): the card names what it will do, read from the
computer's memory and GPU ([Local models](#local-models)):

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

**Settings → Models → On this computer** (desktop only; the tab the desktop app opens Models on;
`web/src/components/chat/local-models-settings.tsx`, `desktop/src/local-models.ts`, rules in `desktop/src/local-rules.ts`).
From top to bottom:

- **This computer:** its memory, GPU (Apple silicon's shared memory, or an NVIDIA GPU from `nvidia-smi`) and free disk
  space, read in the main process (`local-models:status`). Every size on the page is judged against it.
- **Your models:** downloaded and added models, each with the maker's logo, its size, quantization and context, whether
  it is running, **Start** and **Stop**, **Faster replies** ([Faster replies](#faster-replies)), **Check speed**
  ([Speed check](#speed-check)) and remove.
- **Unload unused models:** after 5, 15, 30 (the default) or 60 minutes, or never.
- **Local Anywhere** and **Local API for other apps:** these models from your other devices
  ([Local Anywhere](local-anywhere.md)) and from other programs on this computer
  ([A local API for other apps](#a-local-api-for-other-apps)), both off until turned on.
- **Already on this computer:** models Ollama or LM Studio have here, with **Use**
  ([Models you already have](#models-you-already-have)).
- **Recommended for this Mac / computer:** Qwen3.5 2B, 4B and 9B, Gemma 4 12B, gpt-oss 20B, Qwen3.8 27B, Qwen3.6 35B A3B
  and Qwen4 35B A3B (Apache-2.0, `CURATED`), each shown at the size this computer would get, with the memory it needs
  and, where we have run it, its result on our scoreboard ([scoreboard.md](scoreboard.md#local-models)). Ones that fit
  are marked **Recommended**. **Get** downloads it and starts it.
- **Find a model:** a Hugging Face search for GGUF chat models, most downloaded first (`local-models:search`), and on
  Apple silicon for MLX ones ([The MLX engine](#the-mlx-engine)). Any model in these formats can be found and run,
  community fine-tunes included. NeuralGTR doesn't host or change them, and the page says to check each model's license.
  **Get** picks the size, and **Sizes** lists every quantization (`local-models:files`). Gated models say they need
  their terms accepted on Hugging Face.
- **Add from a file or a link:** pick a `.gguf` on disk (it stays where it is), or paste a Hugging Face link to one.

**Hugging Face mirrors:** when the app is started with `HF_ENDPOINT` set to an `https://` origin (for example a Hugging
Face mirror behind a firewall), the search, the file lists and the downloads use it instead of `https://huggingface.co`,
and pasted links on the mirror are accepted too (`hfOrigin`). A value with a path, query, fragment or credentials is
ignored.

Choosing the size (`pickQuant`): Q4_K_M, or Q5_K_M / Q6_K / Q8_0 when that needs at most half the room that fits.
Otherwise the best quantization that fits, otherwise the smallest. Full-precision files are used only when there is
nothing else. Split files download as one model. A repository's image add-on and imatrix files (`mmproj` or
`imatrix` anywhere in the name, `notAModel`) are never offered as a size, and a file or link to one is refused: llama-server
can't run them on their own. Such files an older build saved in `<userData>/models` as if they were models are deleted
when the app next reads its models (`removeLeftovers`).

Downloads run in the main process (`desktop/src/local-download-machine.ts`), one at a time, only from
`https://huggingface.co` / `hf.co`. The page names a repository and a file, never a path. A download is saved in
`<userData>/models` and shows its progress, with **Cancel**. When a download fails, the reason is said in plain words
(gated, not found, rate limited, disk full).

### Context and memory

The app reads a GGUF file's header (`desktop/src/gguf.ts`; an MLX model's `config.json`) for the context the model was
trained for and what each token of context costs in memory, layer by layer, so sliding-window and hybrid models aren't
counted as if every layer kept everything. With that (`needFor` in `desktop/src/local-rules.ts`):

- **What a model needs** is its weights, its context cache and 0.8 GB of working buffers. Before a download, when there
  is no header to read, it is the file's size × 1.1 + 1.5 GB.
- **What it may take** (`memoryBudget`) is 60% of memory on Apple silicon (70% above 36 GB), 90% of a separate GPU's
  memory, or 60% of memory on the CPU.
- **Whether it fits** (`fitOf`) is judged with 16K of context. Past the budget it is **tight** while it still runs (85%
  of memory on Apple silicon, spilling from a GPU into memory, 80% on the CPU). Too little disk space is called out too.
  A model that won't fit is never blocked: it shows **May be slow** or **May not fit**, with how much it needs. Before
  downloading one that **May not fit** (from any **Get** button or a pasted link), the app asks in a native dialog
  (**Download Anyway** or **Cancel**), since it would most likely fail to load.
- **The context it runs with** (`contextFor`) is the largest that fits the budget, up to 64K (128K with more than 24 GB to
  spend) and never more than the model was trained for; 8K at the least. When the header can't be read it is 32K.
- **The GPU** gets as many layers as its free memory holds and the rest run on the CPU, decided by llama.cpp at each
  start (its `--fit`, on by default). A model larger than the GPU is slower instead of failing.
- The context cache is kept at `q8_0`, about half the memory of the default with no measurable loss.

### Loading and unloading

Picking a local model is all it takes. Every downloaded model that should run here is in the picker as one of this
device's connections, **This Mac: name**, whether or not it is loaded, and a message to it loads it first (the chat says
so while it waits). Chats, Code, automations and a paired phone all work the same way, because the loading happens below
them, in one loopback address for every local model: the gateway (`desktop/src/local-runner.ts`, its lifecycle the pure
machine in `local-run-machine.ts`).

- **The chat's model loads when the window opens**, if it is a local one and nothing else is loaded, so the first message
  doesn't wait for it.
- **Several at once.** Models stay loaded side by side while they fit the memory budget together. When one more doesn't,
  those not answering are unloaded, the longest unused first, and only as many as it takes. If everything in the way is
  answering, the request says so instead of cutting a reply off.
- **Idle models are unloaded** after the time set in Settings (`<userData>/local-settings.json`); the next message loads
  them again.
- **Start** and **Stop** do it by hand. A model that may not fit is only loaded that way, and joins the picker then.
  A model you start or **Get** becomes the picked one once it runs (`startLocalModel`, `takeStartedModel` in
  `web/src/lib/models/local-models.ts`).
- **Who may use the gateway.** It listens on 127.0.0.1 and answers only with a secret made at each launch, which goes to
  the app's own window as the connection's key. A web page or another program on the computer can't load a model through
  it or read its answers. llama-server gets the same secret. A request body is capped, and the model's name in a
  request is looked up in the app's list, never used as a path.

Local models come first in the picker and the first of them is the default for new chats; Code keeps its own default,
and a model the user picked still wins. The picker also offers models that aren't set up yet
([Model picker](web.md#model-picker)).

**Running models in the header:** while a local model runs or downloads, the chat header shows **N models running**
(`web/src/components/chat/running-models.tsx`). Its menu lists them with **Stop** and **Stop all**, the download's
progress, and **Manage local models**, which opens this tab. Models stop when the app quits.

**From your phone or another browser:** [Local Anywhere](local-anywhere.md), off by default, lets browsers you connect use
these models. The desktop app shares its own models but can't use another computer's yet; the browser app can.

### Faster replies

**Speculative decoding** guesses several tokens at a time and lets the model check them in one step: the answers are the
same, the wait is shorter where guesses are right. It is on for every GGUF model and has a switch per model, **Faster
replies** (`llamaArgs`):

- **Text that repeats** what is already in the chat is guessed from it (`ngram-mod`). It needs no extra model and costs
  almost nothing when there is nothing to repeat; edits and code gain most.
- **The model's own prediction layers (MTP)**, when it has them in its file or as a file beside it in the repository
  (downloaded with the model). Used only with a GPU and where they fit the memory beside the model; without either, only
  the first kind runs.

Measured on a Mac with an M4 and 16 GB, Qwen3.5 4B at 4 bits, tokens per second (2026-12-10, one run each, so a
difference of a token or two means nothing):

| | Prose | Editing a text it was given | After a long prompt |
| --- | --- | --- | --- |
| llama.cpp, off | 25.5 | 25.2 | 25.1 |
| Repeats only | 26.1 | 50.9 | 24.9 |
| MTP only | 30.2 | 45.9 | 24.2 |
| **Both (what the app uses)** | **31.4** | **72.8** | 21.8 |
| MLX | 30.4 | 27.6 | 26.6 |

Editing is almost three times as fast; prose gains about a fifth; right after a long prompt the guesses cost a little
more than they save.

### Speed check

**Check speed** under a model in **Your models** measures it on this computer, in tokens a second
(`local-models:speed`; `desktop/src/local-speed.ts`): **Reads** for the prompt and **writes** for the answer, shown under
the model with the day it ran. Use it to compare sizes, engines or **Faster replies** on and off.

- The model is loaded first, so loading time isn't counted. Then a request goes through the gateway like a chat's: a
  prompt of about 850 tokens that starts with something new each time (no prompt cache answers it; `cache_prompt: false`
  for llama-server too), then 128 tokens written.
- llama-server's own timings are used when it sends them; otherwise (MLX) reading is the time to the first token and
  writing the time after it, from the token counts at the end of the stream. On llama-server the two agree within 1%.
- The result is kept with the model (`speed` in `<userData>/local-models.json`) and dropped when **Faster replies** is
  switched, since it measured the other way of writing. A check that hasn't finished after 3 minutes ends with a message.
- Measured on a Mac with an M4 and 16 GB, Qwen3.5 2B at 8 bits (2026-12-11): about 1,000 tokens a second reading, 50 to
  80 writing.

### Models you already have

**Already on this computer** lists what Ollama and LM Studio have downloaded (`desktop/src/local-found.ts`), and **Use**
adds one to your models. The file is used where it is: nothing is copied, changed or deleted, and removing the model here
only takes it off the list.

- **Ollama:** `OLLAMA_MODELS` when set, `~/.ollama/models`, and the Linux service's `/usr/share/ollama/.ollama/models` when
  it is readable. Models whose weights aren't one GGUF file are left out. Some are packed for Ollama's own engine and
  llama.cpp can't read them; starting one says so.
- **LM Studio:** the folder set in its settings, `~/.lmstudio/models` and `~/.cache/lm-studio/models`, GGUF and MLX.
- The page gets an id for each, never its path.
- The first run and the picker offer them before a download.

### A local API for other apps

**Settings → Models → On this computer → Local API for other apps** (`desktop/src/local-api.ts`, rules in
`local-api-rules.ts`, `web/src/components/chat/local-api-settings.tsx`) lets editors and coding tools on this computer use
your local models. It is off until turned on. Then it answers at `http://127.0.0.1:11800/v1` (the port can be changed) in
two formats, and a request that names a model loads it, as a chat's does
([Loading and unloading](#loading-and-unloading)):

| Path | Format |
| --- | --- |
| `GET /v1/models` | OpenAI's list, or Anthropic's when the request has `anthropic-version` |
| `POST /v1/chat/completions`, `/v1/completions`, `/v1/responses` | OpenAI-compatible |
| `POST /v1/messages`, `/v1/messages/count_tokens` | Anthropic-style |
| `POST /v1/embeddings` | OpenAI-compatible, from an embedding model |

The model name is a model's id from **Your models**. Every path goes to the model's engine through the gateway
(`refusal` in `desktop/src/local-runner.ts` says which model answers which path, in words when it can't):

- **llama-server** answers them all for chat models.
- **MLX models** answer everything but `/v1/responses`. MLX's server speaks only OpenAI's chat format, so the gateway
  translates Anthropic-style requests for it (`desktop/src/local-anthropic.ts`): the system prompt, images, tools and
  tool results, and the stream's events (text, thinking, tool calls, the usage at the end). `count_tokens` asks the
  engine for one token and reads how long the prompt was. MLX runs no embedding models.
- **Embedding models** answer `/v1/embeddings` only. A GGUF whose header says how its vectors are pooled, or whose
  architecture can only encode (BERT and its kind), is one (`embed` in `desktop/src/gguf.ts`): llama-server runs it with
  `--embeddings`, reading each input in one batch, with no more context than it was trained for. Such models show
  **Embeddings** in **Your models**, have no speed check, and are never in the chat picker. Get one with Ollama
  (`ollama pull nomic-embed-text`) or LM Studio and add it under **Already on this computer**
  ([Models you already have](#models-you-already-have)); **Find a model** searches chat models only.
- **Speech isn't offered yet** (`/v1/audio/transcriptions`, `/v1/audio/speech`): the app has no local engine for it.
  llama.cpp's release has no Whisper server, whisper.cpp doesn't publish server builds for every system, and models that
  read audio through llama-server need an audio projector the app doesn't download
  ([#85](https://github.com/NeuralGTR/NeuralGTR/issues/85)).

**Pointing a tool at it** is one copy: the section shows the address and the key, and two blocks to paste,
`OPENAI_BASE_URL` / `OPENAI_API_KEY` for OpenAI-compatible tools (embeddings too) and `ANTHROPIC_BASE_URL` /
`ANTHROPIC_API_KEY` for Anthropic-style ones, with a line on which models answer what.

**Who may call it** (checked on every request, in this order, `check` in `local-api-rules.ts`; everything else is refused):

- **This computer only.** It listens on 127.0.0.1, never on the network.
- **No web page, unless you list it.** A request whose `Host` isn't `127.0.0.1`, `localhost` or `[::1]` with the port is
  refused, so a page can't reach it through DNS rebinding. A request a browser sends from a page carries an `Origin`; only
  pages listed under **Web pages that may call it** (exact origins, no wildcards, none by default) are answered and told
  they may read the answer (CORS). Programs send no `Origin`.
- **Only with the key.** `Authorization: Bearer <key>` or `x-api-key: <key>`, compared in constant time. The key
  (`ngtr-local-` and 32 random bytes) is made the first time the API is turned on and kept, with the other settings, in
  `<userData>/local-api.json` encrypted with the system keychain; without a keychain it can't be turned on. **New key**
  makes another, and the old one stops working at once. Anyone with the key can use your local models from this
  computer, as the section says.
- **The caller's key never reaches the engine.** The API passes the body to the gateway with the gateway's own secret
  ([Loading and unloading](#loading-and-unloading)); headers other than the content type stay behind. Bodies are capped
  as the gateway's are.
- A port already in use says so in the section and nothing listens elsewhere; changing the port moves it.

### The MLX engine

On Apple silicon with macOS 14 or newer, models in MLX's format run too, on MLX's own server (`mlx_lm.server`;
`desktop/src/local-mlx.ts`, rules in `local-mlx-rules.ts`). **Find a model** has a switch between GGUF and MLX, and an MLX
model loads, unloads and answers like any other.

- **Installed on request, about 450 MB.** The first MLX model you get installs it, into `<userData>/mlx`: a Python of its
  own and the packages pinned in `desktop/mlx-engine.json`, each checked against its SHA-256, none built from source.
  **Remove** takes it away again and leaves the models.
- **Updated with the app.** A new app version can pin a newer engine; the page then offers the update.
  `desktop/scripts/pin-mlx.mjs` writes the pins, in the weekly update check (AGENTS.md).
- **What it may do.** The server runs offline (it can't look a model up on the network), on loopback behind the gateway.
  It has no key of its own, unlike llama-server, so another program on the computer that finds its port could use it; web
  pages can't read its answers (`--allowed-origins`).
  Python files in a model's repository are never downloaded, and the server is never told to trust one.
- **Which to pick.** GGUF stays the recommendation: with **Faster replies** it is as fast at prose and much faster at
  edits (table above), and the same on every system. MLX is there for models that come only in its format, and for
  anyone who finds theirs faster with it. It has no speculative decoding here.
- **Only on Macs.** MLX is Apple's framework for its own chips; there is no such engine for Windows or Linux to offer, so
  this is the one part of local models that differs by system.

### The bundled llama-server

Every package carries llama.cpp's `llama-server` and the libraries it loads in `resources/llama` (`llamaServer()` in
`desktop/src/local-models.ts`), so local models run with nothing else installed. It is llama.cpp's own release build
(MIT, its `LICENSE` beside it), pinned in `desktop/llama-server.json`: a stable release (`release`), its build tag, and
for each system and processor one archive with its SHA-256. `desktop/scripts/fetch-llama.mjs` (`npm run llama`, and
every `make*` script) downloads each archive from llama.cpp's GitHub release, refuses one whose SHA-256 differs, keeps
only `llama-server`, its libraries and the licenses, and on this computer's processor runs `llama-server --version` so a
missing library shows at build time. `forge.config.js` copies the folder into each package; a package without it is not
made.

| System | Build | GPU |
| --- | --- | --- |
| macOS arm64, x64 | `macos-arm64`, `macos-x64` | Metal on Apple silicon; CPU on Intel |
| Windows x64, arm64 | `win-vulkan-x64`, `win-vulkan-arm64` | Vulkan (NVIDIA, AMD, Intel, Qualcomm drivers); CPU when there is none |
| Linux x64, arm64 (every package) | `ubuntu-vulkan-x64`, `ubuntu-vulkan-arm64` | Vulkan; CPU when there is no Vulkan driver |

Vulkan rather than CUDA or ROCm: one build reaches every vendor's GPU in about 40 MB, where CUDA's is about 400 MB and
needs NVIDIA's runtime. The Vulkan and CPU code are separate libraries that llama.cpp loads only when the computer has
them, so the same build runs without a GPU. The Intel Mac build has no Metal library. Signing covers these files like
the rest of the app ([Builds](#builds)).

**Updates:** the version moves with the app. The weekly update check (AGENTS.md) bumps `llama-server.json` to the
newest stable release (its build tag is the release's `nightly-tag.txt`) with the new archives' SHA-256, as GitHub
lists them. A build from source without `npm run llama` falls back to the user's own llama-server (Homebrew's, or one in
`/usr/local/bin`, `/usr/bin` or on `PATH`), and the page says how to get one when there is none.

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

## Phases

1. **Shell:** done: the shell, the surface, the icon, packaging, native feel, the update system.
   Left (owner): a signed and notarized build, the feed's storage. Sign-in and sync with the hosted service, and
   [hosted models](#hosted-models) from it, are done.
2. **Coding agent:** done: the Code workspace, tools, macOS sandbox, checkpoints, plan mode,
   permissions, review and commit, skills (built in, made, imported and exported in the app),
   Code in the chat shell, Settings → Code, [hooks](#hooks), [MCP servers](#mcp-servers), the [terminal](#terminal). Left: the rest of the
   [target](#target-as-capable-as-the-best-coding-agents) (
   worktrees, pull requests, headless mode).
3. **Local models:** done: add, download, start, stop, remove; in the picker.
4. **Windows and Linux:** done: frameless windows with the system's buttons, x64 and arm64 builds, the Windows
   installer, `.deb`, `.rpm`, AppImage, Flatpak, Snap and the AUR package, the command sandbox on Linux (bubblewrap)
   and Windows (restricted token; network off after a one-time administrator setup), and the Code terminal on Windows
   (the terminal service), and updates on both ([Updates](#updates)). Left: Windows code signing (certificate).
5. **Cloud coding:** not started; needs a hosted sandbox and a GitHub App (owner).

## What is left

Needs the owner (accounts, money or keys):

| Item | What is needed |
| --- | --- |
| Signed, notarized macOS build | `APPLE_SIGN_IDENTITY` and notarization keys on the build machine |
| Signed Windows installer | a Windows code signing certificate (so SmartScreen stops warning; updates work without it) (`WINDOWS_CERTIFICATE_FILE`, `WINDOWS_CERTIFICATE_PASSWORD`); the installer itself is built ([Builds](#builds)) |
| Cloud coding | a hosted sandbox provider and a GitHub App |
| Flatpak, Snap and AUR published | the owner's Flathub (a submission the owner writes and sends: Flathub accepts none made with AI tools), Snap Store (classic review) and AUR accounts, and a public download of the release zips for the AUR package ([Builds](#builds)) |

Can be built without the owner: the rest of the agent's target. Signing `ngtr-sandbox.exe` comes with the Windows certificate.

## Owner decisions (2026-11-25)

- **Coding-agent training data:** decided after the agent is built; not part of v8 for now.
- **Price:** the desktop app is free.
- **Branch:** the work goes on the current branch.
- **Terminal version:** it keeps the name **NeuralGTR Code**, and its command is `ngtr` (`neuralgtr` is the
  Python training CLI).

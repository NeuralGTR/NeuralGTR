# NeuralGTR Desktop

NeuralGTR on your own computer: chats, NeuralGTR Code and local models in one app for macOS, Windows and Linux. This page covers what the app
is, how it is installed, updated and released, and how it works with your account. How it is built inside is in [The desktop app](desktop-core.md).

Status (2026-12-31): **released** ([download](https://neuralgtr.com/download)) for macOS on Apple silicon and Intel, and for Windows and
Linux on x64 and ARM. The app before it was built on Electron; its last version is 0.7.0 ([The Electron app](#the-electron-app)).

## Contents

- [What it is](#what-it-is)
- [Shared code](#shared-code)
- [Builds](#builds)
- [Windows](#windows)
- [Keeping the computer awake](#keeping-the-computer-awake)
- [Updates](#updates)
- [Publishing a release](#publishing-a-release)
- [Signing in](#signing-in)
- [Security](#security)
- [First run](#first-run)
- [Hosted models](#hosted-models)
- [Privacy](#privacy)
- [Distribution](#distribution)
- [The Electron app](#the-electron-app)
- [What is left](#what-is-left)
- [Owner decisions (2026-11-25)](#owner-decisions-2026-11-25)

## What it is

The NeuralGTR workspace as an app, with a **Code** section: open a folder or clone a repo, give a task, and an agent reads, edits, runs
commands and tests, shows diffs, and commits or opens pull requests ([code.md](code.md)). Models are the same as in the web app: hosted open
models, the user's own providers ([providers.md](providers.md)), or models that run on the computer ([local-models.md](local-models.md)).

- **Private.** The agent works on the user's own machine. Code reaches our servers only if the user picks a hosted model; with a local model
  nothing leaves the machine.
- **Git works already,** with the user's own git and GitHub credentials.
- **No browser around it.** The window is drawn by the app itself, in Rust ([The window](desktop-core.md#the-window)); websites and pages
  that are shown in it run in an [engine of their own](desktop-core.md#the-browser-engine).

## Shared code

Rust draws the window and talks to the system. What is behind it, the chats, the agent and its tools, accounts and local models, is TypeScript,
the same code as in the web app (`web/src/…`, imported with the `@/` alias). So a feature, rule or name written once works the same in the web app,
the desktop app, `ngtr` and the browser extension:

| Part | Where | Built by |
| --- | --- | --- |
| The window and the installed program | `app/` | cargo, in the scripts of `app/packaging/` |
| The app's host, a Node process with everything behind the window ([The app host](desktop-core.md#the-app-host)) | `desktop/src/` | `desktop/scripts/build-main.mjs`: `dist/app-host.js`, `dist/app-host-child.cjs`, `dist/app-host-chats.cjs` |
| The agent's host | `web/src/lib/agent/` | `desktop/scripts/build-agent.mjs`: `build/agent-host/host.cjs` |
| `ngtr` | `desktop/cli/` | `desktop/scripts/build-cli.mjs`: `build/cli/ngtr.cjs` |
| The bundled server | `web/` | `desktop/scripts/build-web.mjs` (the Next.js standalone build): `build/web/` |
| Rust helpers: the terminal service, screen control's input, the Windows sandbox | `desktop/native/` | `desktop/scripts/build-*.mjs` |

Type checking is `npm run lint` in `desktop/` (`tsconfig.json` resolves `@/` like the bundles). The host imports, rather
than copies: the corporate-network settings (`lib/network/corporate.ts`), the team policy's rules and shell parser
(`lib/agent/policy.ts`, `lib/agent/shell-parse.ts`), the SSRF guard's address rules, the log file, the `SKILL.md` format
(`lib/tools/skill-file.ts`), the paired devices' call list, the attention notifications and its words (`lib/i18n/core.ts`). How a model is
named is one function for every app, `modelTitle` in `lib/models/model-strengths.ts`.

The bundled server is the web app with `NEURALGTR_SURFACE=desktop` ([services.md](../operations/services.md)): product routes only, no admin
console, local model servers allowed (`NEURALGTR_LOCAL_PROVIDERS=1`) and accounts off, as those are the service's ([Signing in](#signing-in)).

## Builds

`app/packaging/` has a script for each system, which builds what it needs and makes the packages ([Packages](desktop-core.md#packages) has the commands, how to try them, and signing):

| System | Packages |
| --- | --- |
| macOS | `.dmg` to download and `.zip` for updates, one of each per processor |
| Windows | an installer per processor, for one user and without an administrator |
| Linux | `.deb`, `.rpm`, AppImage, `.tar.xz`, Flatpak, Snap and a recipe for Arch, for both processors |

`native-builds.yml` builds, starts and uses them all in CI, unsigned; a version tag starts `release.yml`, which signs them
([Publishing a release](#publishing-a-release)). Every package carries the [terminal service](code.md#terminal),
[screen control](code.md#screen-control)'s input helper, [ripgrep](code.md#search) and the
[bundled llama-server](local-models.md#the-bundled-llama-server), built or fetched for its processor. `npm run terminal`, `input`, `ripgrep` and `llama`
in `desktop/` get them for this computer, for the tests and a run from source.

**A build that should sign in sets the account service.** The address is fixed at build time (`NEURALGTR_ACCOUNT_SERVER`, an `https://` origin,
the site from [Hosting](../operations/hosting.md)). Without it a package asks for the address the first time you sign in, and a run from source
signs in to `http://localhost:3000` ([Signing in](#signing-in)). CI reads it from the repository variable of the same name.

- **One web build for every processor:** images are unoptimized (`NEXT_IMAGES_UNOPTIMIZED=1` in `desktop/scripts/build-web.mjs`) and
  `sharp`, the only native module it had, is left out, so the same files serve x64 and ARM.
- **No website in it:** the bundled server answers the website's and the docs site's addresses with the chat, so the pages Next
  prerendered for them in every language are left out (`desktop/scripts/without-site.mjs`): 114 MB instead of 418 on 2026-12-24.

### Nothing is written into the app

The bundled server keeps refreshed pages in memory only (`NEXT_KEEP_CACHE_IN_MEMORY=1` in
`desktop/scripts/build-web.mjs`, Next's `isrFlushToDisk`). Next would otherwise save them next to its own files, inside
the installed app, and on macOS an added file breaks the app's signature: `codesign --verify --deep --strict` fails after
the first run, and the system or a security tool may take the app for a modified one. The build stops if the setting is
missing. Anything the app saves belongs in [its data folder](desktop-core.md#its-name).

The bundled server's other settings come from `neuralgtr.env` in the data folder, from `web/.env.local` while developing, or from the
environment the app was launched with; only `NEURALGTR_*` keys are read. Hosted models need none of them: they come
from the service ([Hosted models](#hosted-models)).

### Signing on Windows

The app's `.exe` files and the installer are signed with **Azure Artifact Signing** (Microsoft's signing service,
formerly Trusted Signing), the inexpensive way to sign that Windows SmartScreen trusts: about US$10 a month for the
Basic plan, set in the Azure portal. `app/packaging/windows.mjs` signs with it when three settings are there:
`AZURE_ARTIFACT_SIGNING_DLIB` (Microsoft's signtool plugin, the NuGet package `Microsoft.ArtifactSigning.Client`),
`AZURE_ARTIFACT_SIGNING_METADATA` (a JSON file with the account's `Endpoint`, `CodeSigningAccountName` and
`CertificateProfileName`) and `WINDOWS_SIGNTOOL_PATH` (the Windows SDK's `signtool.exe`); the plugin signs in to Azure
with `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` and `AZURE_TENANT_ID`. A certificate file still works instead
(`WINDOWS_CERTIFICATE_FILE`, a `.pfx`, and `WINDOWS_CERTIFICATE_PASSWORD`). The release build sets all of this up from
repository settings ([Publishing a release](#publishing-a-release)).

**Status: not set up yet**, so Windows packages are unsigned: SmartScreen warns before the installer runs
(**More info → Run anyway**, as the download page says), and the release build goes on without signing until the
`AZURE_ARTIFACT_SIGNING_ACCOUNT` variable exists. Updates work the same signed or not.

### Flatpak

A coding agent needs the computer's own tools, which a Flatpak doesn't see (it has the runtime's `/usr`), so the app has the host file system
(`--filesystem=host`, `/tmp`) and may start programs on the computer (`--talk-name=org.freedesktop.Flatpak`): inside the Flatpak, Code's
commands, git, hooks, formatters, MCP servers and the terminal run through `flatpak-spawn --host` with the same trimmed environment
(`desktop/src/code/host-command.ts`), and the command sandbox is the computer's bubblewrap, as with the `.deb`. That
permission lets the app run anything as you. Until it is on Flathub, the Flatpak is a file to install ([Flatpak, Snap and
Arch](desktop-core.md#flatpak-snap-and-arch)): Flathub's rules don't accept a manifest written with AI tools or a submission made
by one, so that step is the owner's ([decisions.md](../project/decisions.md#2026-11-26-windows-command-sandbox-is-a-restricted-token-flatpak-snap-and-aur-packages)).
One difference: the Code terminal ends when the app quits (its service lives in the app's sandbox), where elsewhere it carries on to the next launch.

The Snap has **classic** confinement for the same reason: strict confinement can't run the computer's compilers, package managers and
bubblewrap. The Snap Store reviews classic snaps by hand before they can be published (the owner's step).

### Homebrew

NeuralGTR's own tap, the public repository `NeuralGTR/homebrew-tap`, has `ngtr` as a formula (macOS and Linux) and the Mac
app as a cask:

```bash
brew install neuralgtr/tap/ngtr              # ngtr, from npm, with Homebrew's Node
brew install --cask neuralgtr/tap/neuralgtr  # the notarized Mac app, from the GitHub release
```

Their templates are here, `desktop/packaging/homebrew/Formula/ngtr.rb` and `app/packaging/neuralgtr.rb`. At each release the **Release channels**
workflow ([Publishing a release](#publishing-a-release)) writes the tap's files from them and the release's `SHA256SUMS.txt`
(`desktop/scripts/homebrew.mjs`), runs `brew style` and `brew audit --strict`, and pushes the tap with its deploy key.
`desktop/src/packaging.test.ts` checks that the script writes them right.

- **The formula** points at npm's tarball (the release's own `.tgz`, published by the same workflow).
- **The cask** has one zip per Mac processor and says `auto_updates true`, as Homebrew asks of apps that update themselves: `brew upgrade`
  leaves the app to its own updater unless run with `--greedy`. That puts it in the Electron app's place where that one was installed; its data stays, and the
  cask says how to bring it over. `brew uninstall --zap` deletes this app's data only.
- **A Homebrew install of `ngtr` knows it is one** (`installKind` in `desktop/cli/upkeep.ts`): `ngtr upgrade` and `ngtr uninstall` say to use
  `brew upgrade ngtr` and `brew uninstall ngtr` instead of changing npm's copy behind Homebrew's back.

Homebrew's own lists (homebrew-core, homebrew-cask) only take projects that are already widely used; the tap is how a newer one ships.

### winget

Windows' package manager installs NeuralGTR from the community repository `microsoft/winget-pkgs`, as the package `NeuralGTR.NeuralGTR`
(`winget install NeuralGTR.NeuralGTR`). Its first version was sent by hand (2026-12-10). After that the **Release channels** workflow sends each
release (secret `WINGET_TOKEN`): `app/packaging/winget.mjs` writes the whole entry, as `wingetcreate update` wants an earlier version with an
installer of the same kind. `winget upgrade --all` passes over a copy of the Electron app, whose installer was of another kind; who names the package gets
this app beside it. The installed app updates itself; winget sees the new version too.

The entry goes through the token's account's fork of that repository. Once the fork is far behind, the job ends with "The forked repository could
not be synced" (0.7.0 and 0.7.1, 2026-12-31). Bring it up to date before a release, or then, and run the failed job again:

```bash
gh repo sync <account>/winget-pkgs -b master
```

### Linux repositories

The `.deb` and `.rpm` update with the system's own updates, as Chrome's, VS Code's and Slack's do: installing either
adds NeuralGTR's package repository ([where](desktop-core.md#linux-repositories)), and from then on **Software Updater**, `apt upgrade` or `dnf upgrade` installs
new versions.

- **Nothing is hosted besides the release.** The release job signs the repositories' metadata (`apt-ftparchive`:
  `Packages`, `Release`, `InRelease`; `createrepo_c`: `repodata/`, with `repomd.xml.asc`) and the `.rpm` files
  themselves (`rpmsign`), and puts the metadata in the GitHub Release (`desktop/scripts/linux-repo.mjs`). The website answers every repository path with
  a redirect to that file of the latest stable release that has a repository (`web/src/app/linux/`, `web/src/lib/changelog/linux-repo.ts`, tested). apt
  and dnf follow the redirects and check the signature and every checksum themselves, so the website never holds the key.
- **No package is left out without a word.** apt's lists go by the processor that each package names, not by its file's name, which
  `apt-ftparchive --arch` would want to end in `_amd64.deb`. The script fails when a `.deb` or `.rpm` of the release isn't in its list
  (`desktop/scripts/linux-repo-lists.mjs`).
- **The key:** an OpenPGP signing key without a passphrase, made once by the owner
  (`gpg --quick-gen-key "NeuralGTR packages" ed25519 sign never`; fingerprint `3341 4800 0CF3 8845 8097  55A7 3D3E 806A 4975 3252`). Its public half is
  committed (`app/packaging/linux/neuralgtr.asc`), so every package carries it; its secret half (`gpg --armor
  --export-secret-keys`) is the GitHub Actions secret `LINUX_REPO_GPG_KEY`. CI's package runs sign the
  metadata with a throwaway key and check it, so the step is tried before a release needs it.
- An admin can keep the repository out with `add_repository=false` in `/etc/default/neuralgtr`, as Chrome's packages allow.

## Windows

There is one **main window**, with chats, settings and Code, and any number of **Code windows** beside it (up to 10 windows in
all), so sessions can sit next to each other or on another screen.

- **Opening one:** **File → New Window** (⇧⌘N), or the arrow button at the end of the [session tabs](code.md#session-tabs)
  to take the open session along. A tab moves to any other window from its **⋯** menu. A session is a tab in one window
  only, so its message box and approvals are never in two places: opening it elsewhere shows the window it is in.
- **A Code window** has the projects, the tabs and the Inspector. **Chats and settings** at the top of its sidebar brings the
  main window forward.
- **Closing and quitting:** ⌘W closes the tab, and the window once there is none; ⇧⌘W closes the window. Its sessions stay in the
  sidebar. Quitting remembers every open window, where it was and its tabs, and the next start brings them back.
- **A notification** opens its session in the window that has it, else in the main one. Starting the app again brings the last used window forward.

How it is built: [Several windows](desktop-core.md#several-windows), [Menus and the tray](desktop-core.md#menus-and-the-tray).

## Keeping the computer awake

**Settings → General → This computer → Keep this computer awake** (`desktop/src/keep-awake.ts`, rules in `desktop/src/keep-awake-rules.ts`): a long Code task or a model download shouldn't
stop because the computer went to sleep.

| Choice | While NeuralGTR works | Otherwise |
| --- | --- | --- |
| **While NeuralGTR works** (default) | the system stays awake; the screen may turn off | sleeps as usual |
| **While it works, screen on too** | the system and the screen stay on | sleeps as usual |
| **Off** | sleeps as usual | sleeps as usual |

"Working" is a Code turn running (in any session, automations included) or a local model loading, answering or
downloading. Each part tells the host by name (`setWorking`), and the app asks the system to stay awake only
while at least one is working, so an idle app never keeps the computer up. Closing a laptop's lid still puts it to
sleep: no app can stop that. The choice is kept in `keep-awake.json` in the data folder. [Local Anywhere](local-anywhere.md)
has its own **Keep this computer awake** switch, for waiting while other devices are connected and nothing is working yet.

## Updates

The app looks for a newer version 10 seconds after the start and every four hours, downloads it, and puts it in place when it closes.
**Restart Now** in its dialog, or in **Settings → About**, does it at once, and **Check for Updates…** in the menu looks now. A copy that the system,
a store or a package manager updates says so instead ([how each is updated](desktop-core.md#updates)).

- **Staged:** a version reaches the copies over seven days, unless [the release says otherwise](desktop-core.md#in-a-release). A check the user asks for doesn't wait.
- **To stop a bad release,** mark it as a pre-release on GitHub: the feed then offers the release before
  it again (copies that already installed it stay on it until the fix, the next PATCH).
- **Safety:** the app takes only what is signed with the update key it was built with ([what is refused](desktop-core.md#updates)).
- **Privacy:** the check sends only the app version and system in the URL, no identifiers, and nothing of it is stored.
  The download itself comes from GitHub. Apart from it, once a day the app sends an anonymous count that it was used
  (`desktop/src/install-count.ts`, [App installs](analytics.md#app-installs)), which **Settings → Your data → Share usage
  statistics** turns off. The privacy policy describes both.

### What's new after an update

The first time the app opens on a new version, it shows what changed in a **What's new** dialog: every release since
the version that ran before, newest first, each with its title, day and notes as written on GitHub (they are the
[changelog](web.md#changelog)), with **Full changelog** and **Got it**. It shows once per version.

- **Which notes:** the main process keeps the version last seen in `whats-new.json` in the app's data folder
  (`whatsNewSince` in `desktop/src/whats-new.ts`, tested). A fresh install records its version at once and shows
  nothing. Up to 10 releases are listed; the rest are in the changelog.
- **Where they come from:** `/updates/desktop/<platform>-<arch>/notes.json?v=<version>` (`web/src/lib/changelog/update-feed.ts`), asked with only the running version like every other check; the
  app keeps the releases since the version it had before (`pickWhatsNew`), so that version never leaves the computer.
  Offline or a failed answer shows nothing and asks again at the next launch; an answer with no release to show is
  recorded as seen.
- **In the window** `ngtr-app/src/whats_new.rs` draws the dialog. It waits for the setup of the first start, and closing it records the running version.
- Builds without the [address that counts](desktop-core.md#updates) and runs from source never show it.

## Publishing a release

Releases are built, signed and gathered by CI, as large apps do; the owner writes the notes and presses **Publish**.

1. Bump `version` in `desktop/package.json` (and the files that `desktop/src/packaging.test.ts` holds to it) in one `Release vX.Y.Z` commit (AGENTS.md, Versions
   and releases), push it (`git push origin main`), and once `ci.yml` and `browser-engine.yml` have passed on it, tag it:
   `git tag vX.Y.Z && git push origin vX.Y.Z`. Start both by hand on that commit, as a push that didn't touch the browser engine skips its tests, and
   [skipped isn't passed](desktop-core.md#in-a-release).
   Before it, turn the website comparison's **In the next release** cells for what this release ships into ticks
   (`COMPARE` in `web/src/components/site/content.ts`, docs/product/web.md#website).
2. The tag starts **Release** (`.github/workflows/release.yml`), which first checks that CI passed on `main` for that commit and builds nothing if it
   didn't (if CI was still running, choose **Re-run all jobs** once it passes). It builds, signs and starts every system's packages, packs `ngtr`, and makes
   a **draft** release with all of them, `SHA256SUMS.txt`, the signed update answer, the [Linux repositories](#linux-repositories)' metadata and
   GitHub's generated notes ([what it checks](desktop-core.md#in-a-release)). A tag that doesn't match `desktop/package.json`, or signing settings that are
   missing, stop it before anything is published.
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
| `NEURALGTR_ACCOUNT_SERVER` | variable | the account service, fixed in every build ([Signing in](#signing-in)) |
| `NGTR_UPDATE_FEED`, `NGTR_UPDATE_KEYS` | variables | the update feed's address and the public update keys, fixed in every build ([In a release](desktop-core.md#in-a-release)) |
| `NGTR_UPDATE_SIGNING_KEY` | secret | the private update key |
| `NEURALGTR_UPDATE_FEED` | variable | where copies are counted and read the notes and the recommended models ([Updates](desktop-core.md#updates)) |
| `APPLE_CERTIFICATE_P12`, `APPLE_CERTIFICATE_PASSWORD` | secrets | the Developer ID Application certificate with its private key, exported as `.p12` and base64-encoded, and its password |
| `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | secrets | an App Store Connect API key for notarization (the `.p8` base64-encoded) |
| `AZURE_ARTIFACT_SIGNING_ENDPOINT`, `AZURE_ARTIFACT_SIGNING_ACCOUNT`, `AZURE_ARTIFACT_SIGNING_PROFILE` | variables | the Artifact Signing account (optional until it exists) |
| `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID` | secrets | an Azure app registration with the **Artifact Signing Certificate Profile Signer** role |
| `LINUX_REPO_GPG_KEY` | secret | the Linux repositories' signing key ([Linux repositories](#linux-repositories)) |
| `HOMEBREW_TAP_DEPLOY_KEY` | secret | the private half of an SSH deploy key with write access, added to `NeuralGTR/homebrew-tap` |
| `WINGET_TOKEN` | secret | a classic GitHub token with `public_repo`, for winget's pull requests |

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

The session token is kept encrypted with a key from the system's [keychain](desktop-core.md#the-keychain) (`account.bin` in the app's data folder)
and never reaches the window. Without a keychain the app still signs in, but keeps the session only until it quits, and
the dialog says so.

Once signed in, the host forwards only the account requests (`accountRoute` in `web/src/lib/accounts/features.ts`:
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

Providers you connected to your account (in the web app or here) show in the model
pickers of chats and Code, next to the ones kept on this computer. Their keys stay encrypted on the service and
never come to the app ([providers.md](providers.md#where-keys-are-kept)), so the bundled server can't call the
provider itself. Instead:

1. At launch the host listens on a free port on `127.0.0.1` with a per-launch secret (`startRelay` in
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
**Shared chats** (shared chats and projects, and Code session links). All are on after signing in. The host keeps the choice (`account-features.json` in the
app's data folder) and enforces it: a request for a feature that's off gets a 403 saying so, whatever the window sends,
and the relay lists no providers. With **Shared chats** off, the **Share** buttons are hidden and **Share link…** says it's off; with **Sync** off,
nothing syncs, as when signed out, and connectors can't be kept in the account
([Where a connector is kept](connectors.md#where-a-connector-is-kept)).

## Security

- **The bundled server answers only the app.** `web/src/lib/surface.ts` (`desktopRequestAllowed`): the host must be loopback (no DNS rebinding)
  and the request must carry the `x-neuralgtr-desktop` header holding a 256-bit secret made fresh at each launch, which only the host knows.
  Other programs and web pages on the machine get 403. The window's own requests go to the host with
  [a key of their own](desktop-core.md#the-app-host).
- **No admin console** on the desktop surface (`productOnly`): `/admin` and `/api/admin/*` are 404,
  and `adminHandler` refuses there as the second layer.
- **The host checks every call itself:** projects are named by id (the window never passes a folder path to act on), and every path is
  resolved inside the project (symlinks too) before it is read or written.
- **Nothing on the internet runs in the window.** Websites and pages run in an engine in processes of its own, which reaches nothing on the
  computer or its network ([The browser engine](desktop-core.md#the-browser-engine)).
- **Computer access** ([Computer access](code.md#computer-access)): on in the desktop app; every command or file
  outside the project is asked about in a dialog of the app's, never in the chat, and keys and credentials stay blocked.
- **Agent commands and local models** start with an allowlisted environment (`commandEnv`): no
  provider keys, tokens or `NEURALGTR_*` values reach them.

## First run

The first time the desktop app opens, a setup screen fills its window (`first.rs`, saved as `neuralgtr.setup` once it is answered). It has three
steps, with **Back** and dots that show how far it is:

1. **How it looks:** system, light, dark or one of the built-in themes. The window wears what is pressed at once, as in **Settings → Appearance**.
2. **An account, or none:** two cards. One has a switch for each thing that goes through the account
   ([What goes through your account](#what-goes-through-your-account)) and **Sign in or sign up**; the other says what works the same without one and
   what is missed. The switches hold before anyone signs in, so nothing is sent that wasn't wanted. After signing in, the step says which account it is, with the same switches.
3. **Where should your chats run?** (its lifecycle is `web/src/lib/models/first-run-machine.ts`):

| Choice | What happens | Where messages go |
| --- | --- | --- |
| **On this computer** (recommended) | One click gets the best model for this computer and starts it, then the dialog closes into a chat with it (below) | Nowhere: they stay on the computer |
| **With your own API key** | Opens Settings → Models to connect a provider | That provider, under its terms |
| **NeuralGTR's hosted models** | Closes; chats use the hosted default | Our servers, to be answered (no training, no message text in logs) |

Escape closes the setup at any step, which is the same as choosing the hosted models without an account. Whatever is picked, the model button under the
message box names where each chat goes ([Model picker](web.md#model-picker)).

**On this computer in one click** (`firstRunPick` and `runFirstRun` in `web/src/lib/models/local-models.ts`): the card names what it will do, read from the
computer's memory and GPU ([Local models](local-models.md)):

- a model already here that fits, or one Ollama or LM Studio has: **Starts** it;
- else the best recommended model that fits (`top` in `suggestions`), at the size picked for this computer:
  **Gets** it (its size in GB on the card), then starts it.

The screen stays open with the download's progress, then **Starting…**, and closes into the chat with the model picked
(`takeStartedModel`). **Start chatting** closes it at any time: the download goes on in the header's **N models running**, and the
model is still picked when it runs. A failure stays on the card in plain words, and a click tries again. A model here
that may not fit is never started on its own (on a computer short of memory that can stall everything). When there is
nothing to do in one click (no llama-server, a download already running, or no recommended model fits), the card
opens Settings → Models instead, as before. No account and no settings are needed.

## Hosted models

The app gets NeuralGTR's hosted models from the service it uses (the one it was built
with, `NEURALGTR_ACCOUNT_SERVER`, or the one you signed in to), the way `ngtr` and the browser extension do. It never
calls the GPUs itself and holds no key for them, so its model list is always the web's, and the same limits apply.

1. The bundled server's one model server is the host's loopback relay, `<relay>/hosted` (`serverEnv` in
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

`NEURALGTR_API_URLS` (in `neuralgtr.env` in the [data folder](desktop-core.md#its-name), or the environment the app was started with; the shell wins) still points the app at model servers of your own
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

- Developer ID signing, hardened runtime, notarization, Apple silicon and Intel builds.
- Outside the Mac App Store: its sandbox doesn't fit an agent that runs shell commands, and the App
  Store Review Guidelines then don't apply. The Apple Developer Program License Agreement still does.
- Every bundled executable (Node, llama-server and its libraries, the browser engine, the terminal service, the input helper, the sandbox helper) is signed and notarized with the app.
- Auto-update from our own feed, which the website builds from the latest GitHub Release ([Updates](#updates)).
- Model weights are downloaded on demand, never bundled.

On a Mac, a copy opened from **Downloads** or a disk image offers to move itself to **Applications** ([Moving to Applications](desktop-core.md#moving-to-applications)).

## The Electron app

Until 0.7.0 the desktop app was built on Electron. That version is its last and came out together with the first one of today's app; since then its code is no
longer in the repository ([decision](../project/decisions.md#2026-12-31-the-electron-app-is-removed)). **It gets no fixes any more, not for security either:** the
answer is to move to today's app.

**What copies out there still get** (tested in `web/src/lib/changelog/old-copies.test.ts` with the files of the real release):

| They ask | They get |
| --- | --- |
| Their update feed, `/updates/desktop/<platform>-<arch>/…` | 0.7.0, the newest release that has their files, however many come after it. The website reads GitHub's newest 100 releases, and that one by its tag once it isn't among them |
| `latest.json` there | 0.7.0 too, and the newest version of today's app (`native`), with its release page |
| `/linux/apt` and `/linux/rpm` | The packages of 0.7.0, so `apt update` and `dnf` don't fail |

A new version reached them over some days, which [the admin console](admin.md#desktop-update-rollout) still sets.

**Its data stays where it is.** Today's app never changes or deletes that folder, and since 0.7.1 it doesn't copy from it either. Only 0.7.0 of both apps does that: the Electron one offers **Move to the new NeuralGTR**, and
[the guide](https://docs.neuralgtr.com/moving) says how. What 0.7.0 had already brought over stays. Its models are the same files under names of today's app's own, so deleting one in one app leaves the other's (`sharedFile` in
`desktop/src/local-core.ts`). A no to **Share usage statistics** in the Electron app holds here too, for which one small file in its folder is read (`desktop/src/install-count.ts`). `/download/earlier` leads to 0.7.0.

**Going back:** the Electron app is still there on Windows and Linux, and its data on every system, since nothing of today's app changes it. On a Mac both have the same file
name, so 0.7.0 is put back from its release. What was made in today's app since then stays there: there is no copy in that direction. Signed in, what the account
syncs is in both.

## What is left

Needs the owner (accounts, money or keys):

| Item | What is needed |
| --- | --- |
| Signed Windows installer | the Azure account of [Signing on Windows](#signing-on-windows), so that SmartScreen stops warning; updates work without it |
| Cloud coding | a paid sandbox provider and, for private repositories, a GitHub App. Version 1 is built behind `NEURALGTR_CLOUD_CODING`, and Code sessions there behind `NEURALGTR_CLOUD_SESSIONS` ([cloud-coding.md](cloud-coding.md)) |
| Flatpak, Snap and Arch in their stores | the owner's Flathub (a submission the owner writes and sends: Flathub accepts none made with AI tools), Snap Store (classic review) and AUR accounts |

What the app itself doesn't do yet is in [desktop-core.md](desktop-core.md#what-it-doesnt-do-yet).
Not in a browser paired with the computer: [session tabs](code.md#session-tabs) and [file previews](code.md#file-previews).
Tabs belong to the computer's windows, and a preview sends a whole file, which the paired link doesn't allow. A Code window
can't add a model by typing its id: that is a setting, and settings are changed in the main window.

## Owner decisions (2026-11-25)

- **Coding-agent training data:** decided after the agent is built; not part of v8 for now.
- **Price:** the desktop app is free.
- **Branch:** the work goes on the current branch.
- **Terminal version:** it keeps the name **NeuralGTR Code**, and its command is `ngtr` (`neuralgtr` is the
  Python training CLI).

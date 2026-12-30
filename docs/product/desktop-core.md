# The native desktop app

NeuralGTR Desktop is a native Rust app. This page covers its parts: the core in `app/`, the window, and the TypeScript program
behind them, in `desktop/src/app-host/`. The core starts that host, keeps its sessions current, and turns them into plain data the window draws.

Status: this is the desktop app people download. The Electron app before it ([desktop.md](desktop.md)) gets no new features;
[what differs](desktop-parity.md) and [how its users move](#from-the-electron-app) are written down.

## Contents

- [How it fits together](#how-it-fits-together)
- [The protocol types](#the-protocol-types)
- [The client](#the-client)
- [The host process](#the-host-process)
- [The app host](#the-app-host)
- [What the app calls](#what-the-app-calls)
- [Chats, settings and accounts](#chats-settings-and-accounts)
- [What the host asks](#what-the-host-asks)
- [The keychain](#the-keychain)
- [The session models](#the-session-models)
- [The text models](#the-text-models)
- [The window](#the-window)
- [Packages](#packages)
- [From the Electron app](#from-the-electron-app)
- [Updates](#updates)
- [ngtr-follow](#ngtr-follow)
- [Tests](#tests)
- [What it doesn't do yet](#what-it-doesnt-do-yet)

## How it fits together

The agent, its tools and the server stay TypeScript and run as a separate process. The app is one more client of
`agent-protocol/v1` ([agent-host.md](agent-host.md#the-protocol)). `app/` is a Cargo workspace of small crates; only
`ngtr-app` and the program around it, `ngtr-native`, know about an interface:

| Crate | What it is |
| --- | --- |
| `ngtr-protocol` | The protocol's messages and the view events fold into |
| `ngtr-client` | The connection: catching up, commands and answers, reconnecting |
| `ngtr-host` | Starts, watches and stops the host process |
| `ngtr-keychain` | Seals the host's secrets with a key in the system's keychain |
| `ngtr-chat` | Chats, settings and the account: their state, events and commands |
| `ngtr-session` | What the Code window shows of a session |
| `ngtr-system` | What the host asks of the computer without a window |
| `ngtr-text` | Markdown and diffs as data, and pictures named in a message |
| `ngtr-pictures` | Makes pictures the size a model gets and draws PDF pages |
| `ngtr-app` | The window |
| `ngtr-native` | The program that is installed: the window, its package and its updates |
| `ngtr-package` | Where an installed app's parts and data are, and that it runs once |
| `ngtr-update` | Finds, verifies and installs a new version |
| `ngtr-follow` | A command-line program that proves the rest |

The other crates give facts, never words: the window has the words, in the user's language.

## The protocol types

`HostView` is what a client knows: sessions, running turns, automations and the last event's number. `HostView::apply` folds
one event in and says whether anything changed, as `applyEvent` does in TypeScript. Sessions and items are shared
(`Arc`), so a copy of the view is cheap and an unchanged item is the same allocation as before.

- **A newer host doesn't break an older app.** An event, item or status it doesn't know is kept as it came, and unknown
  fields are kept beside the known ones. Something it does know but can't read is an error, never a guess.
- **Half an emoji** (JavaScript can cut one in two, in a shortened title) becomes the replacement character.

## The client

```rust
let client = Client::start(ServeConnector::new(address, &key)?, ServeConnector::retry(), &runtime);
let mut views = client.watch_view();
client.answer(&session, Approval::Once).await?;
```

`Client` runs as one tokio task and can be used from any thread and any executor. `view()` and `state()` give what is there
now, `watch_view()` and `watch_state()` tell of changes; changes faster than the reader are seen as one. The view has
everything a command changed before its answer arrives.

| State | Meaning |
| --- | --- |
| `Connecting` | Reaching the host, or catching up |
| `Live` | The view is current and commands go through |
| `Lost` | No connection, with why and how long until the next try; the view stays as it was |
| `Failed` | Not tried again until `retry()`: trying can't help, or was tried enough |
| `Closed` | Closed by the app |

After a drop it asks for the events since its last one. A host that started again gives everything anew. A command that was
sent but not answered before a drop ends in `CommandError::Lost`, since the host may have carried it out. A message over
the host's 32 MB limit isn't sent, because the host would drop it without a word.

`ServeConnector` reaches `ngtr serve` over a WebSocket. The key travels as a subprotocol, never in the address or an error.

## The host process

`HostProcess` starts the host as a child process and speaks the protocol over its stdin and stdout. It gets only the
environment the app lists, and its runtime is named by full path. Each try is a new process: three in a row, then it
counts as failed; one that ran for a minute starts the count again. Closing the client closes the host's stdin and waits
for it to end; after 5 seconds it is ended.

| Error | When |
| --- | --- |
| `MissingRuntime`, `MissingHost` | The runtime or the host's file isn't there |
| `CantStart` | The system refused to start it |
| `Exited` | It stopped by itself: the exit code and the end of what it wrote to stderr |
| `WrongProtocol` | It speaks another version |
| `Silent` | No hello within 30 seconds |

## The app host

`desktop/src/app-host/` is what the Electron main process does behind its window, in plain Node: projects, settings, models,
accounts, the agent's tools and the bundled server, behind one process. It is the same code, not a copy.
`scripts/build-main.mjs` bundles the main process's modules a second time, into `dist/app-host.js`, with two files swapped:

| In Electron | In the app host |
| --- | --- |
| `electron` | `electron.ts`: Node's own ways, and questions to the app for the rest; `web-view.ts` for its web pages ([The built-in browser](#the-built-in-browser)) |
| `code/screen-system.ts` | `screen-system.ts`: pictures, permissions and the glow come from `ngtr-input` ([Screen control](#screen-control)) |

`AppHost` in `ngtr-host` says how to start it, and `Client::start_own` connects to it:

```rust
let (client, from_host) = Client::start_own(app_host.process(std::env::vars_os()), HostProcess::retry(), &runtime);
```

- **The connection** is `agent-protocol/v1` on stdin and stdout, with questions, notices and bytes added
  (`{ "$bytes": "<base64>" }`). A subscribe is always answered with everything.
- **When the process that holds the sessions crashes,** the host starts it again and says hello a second time. The client
  then asks for everything anew; its state stays `Live`.
- **When the app ends,** however it ends, the host, the bundled server and the agent's process end too. Terminals go on, as in
  the Electron app.
- **One app per data folder.** The app makes sure it runs once.
- **Requests of the app's own** (chats, uploads) go to a loopback address with a key made for this launch, both from
  `app:info`. The key goes in the `x-neuralgtr-app` header. A request without it, with an `Origin`, or for another host name is
  refused. The bundled server's own secret never leaves the host.
- **Its environment** is the app's, without the variables that steer Node or its OpenSSL (`NODE_*` but `NODE_ENV`, `OPENSSL_*`): they load code, or turn
  off the check of who a server is.
- **Node's debugger stays closed.** Any program of the user could open it with a signal, so Node starts with `--disable-sigusr1`, here and in
  the processes the host starts.

The Electron package leaves these files out.

### Only its own host

An installed app takes no `--node` and no `--app-host`. On macOS that isn't enough: the keychain opens for the app alone, so a program that
could change the app's files, or put its own code into the host, would get the keys that the user typed there. So a Mac package also checks what runs:

| What | How |
| --- | --- |
| The host's scripts and data | `mac.mjs` lists every file of the host, the web app and the agent's host with its SHA-256 in `host-files.txt`, and builds the list's own SHA-256 into the program |
| Each file, when it is used | The program gives Node a checker as an argument (`ngtr-host/src/own-files.mjs`), which runs before anything else in the host, its processes and its threads. It checks the very bytes that Node is about to run or the host has read, so changing a file after a check gains nothing. Code from anywhere else is refused |
| Node | The running process, not its file, has to be signed by the app's own team. A build signed for one computer only has no team and skips this |

When something doesn't fit, the host doesn't start, and the app says to install it again. Runs from source and CI's use of `--node` and `--app-host` have
no list and no check.

**Windows and Linux have no such check,** since it would protect nothing there: DPAPI and the keyring open for every program of the user, which
can take the keys without touching the app. The helpers, ripgrep and llama-server aren't on the list either; they get no key.

What stays open on every system: a program of the user can change `~/.neuralgtr/network.json` or the `NEURALGTR_*` variables the app starts with, and so
send its traffic through a proxy ([Corporate networks](../operations/corporate-networks.md#security)).

### The whole app without a screen

`app/crates/ngtr-native/examples/whole.rs` is the app without a screen: the window's own code, the real host with its web server and agent, and a
made-up keychain. It is used a step a line from standard input (`click #send`, `/look`), and what would leave the app, such as a file opened by the
system, is only noted down. It starts only with a home folder of its own. `tests/whole/provider.mjs` beside it is a made-up provider that streams,
calls tools, and fails in the ways its message asks for: it breaks off, sends nonsense, hangs, or answers with a limit or an error.

`tests/whole/whole.test.mjs` uses both as a person would: a first start with a provider added, a chat whose reply breaks off, a file that Code
writes only after the yes, a host that is killed in the middle of a reply, a restart, that no program runs on after quitting, and a keychain that answers
late or is refused.
`.github/workflows/native-whole.yml` runs it on macOS, Windows and Linux.

```bash
(cd web && npm ci) && (cd desktop && npm ci && npm run build && npm run web)
cd app && cargo build --locked -p ngtr-native --example whole && node --test crates/ngtr-native/tests/whole/whole.test.mjs
```

## What the app calls

`client.call(channel, arg)` takes the channels a window of the Electron app has (`desktop/src/bridge-calls.ts`), checked by the
same handlers, and these:

| Call | Does |
| --- | --- |
| `app:info` | The address and key for the app's own requests, and the language |
| `app:focused { on }` | Says whether one of the app's windows is in front, so no notification is needed |
| `app:read-files { files, images, taken, videos?, folders?, keep? }` | Reads files for a message: paths, or a pasted picture's bytes. `videos`: the model watches them. `folders`: a folder's files are read too. `keep`: the chats' thread keeps whole what a message has no room for, a long document's text or a video. Gives `attachments`, the names to `mention` and an `error` in words |
| `app:add-documents { base, paths }` | Reads files, or a folder, into a knowledge base |
| `app:automations { list, draft }` | Automations in words: each one's schedule, next run and past runs, and what the schedule in the form means or what is wrong with it |
| `app:skills { project }`, `app:skill { project, name, source }` | Every skill of a project with the built-in ones, also those turned off; and one with its instructions |
| `app:troubleshoot { do }` | An item of Help → Troubleshooting: `logs`, `report`, `profile` or `heap`; what it asks and says comes as the host's dialogs |
| `app:preview { project, path, since }` | A project's file for the Files tab: its `text`, or a picture's or PDF's `data`, with a `note` when it is cut; `words` for why it isn't shown; or `unchanged` |
| `code:models` | The models, with the user's connections. `describer` is the model that describes pictures for one that can't see them |
| `code:settings`, `code:set-settings` | Settings → Code, turned-off skills and each project's permission rules, kept in `code-settings.json` |
| `code:stage-dropped { paths }` | Folders dropped on the window |

What the main process tells its windows (a terminal's output, a download's progress) arrives as `FromHost::Notice`.
`app:work` says what keeps the app running without a window.

## Chats, settings and accounts

Everything outside Code (chats, projects, memories, knowledge, settings, providers, sync, sharing, scheduled chats and who is
signed in) is kept by the web app's own hooks. The host runs them in a worker thread, without a page
([why](../project/decisions.md#2026-12-22-the-native-apps-chats-are-the-web-apps-own-code-run-without-a-page)):

| Part | Where |
| --- | --- |
| What the page and the native app both run | `web/src/hooks/use-workspace.ts` |
| React without a page, the state and its events | `web/src/lib/workspace/headless.ts`, `state.ts`, `publish.ts` |
| The messages, `chat-protocol/v1` | `web/src/lib/workspace/protocol.ts` |
| What a client may ask, each checked where it enters | `web/src/lib/workspace/commands.ts`, `provider-commands.ts`, `local-commands.ts`, `media-commands.ts` |
| What the hooks find in place of a page | `web/src/lib/workspace/page/` |
| The thread, and what starts it | `web/src/lib/workspace/worker.ts`, `desktop/src/app-host/workspace.ts` |
| The Rust side | `app/crates/ngtr-chat` |

`desktop/src/app-host/chats.ts` joins it to the host, and `scripts/build-main.mjs` bundles the thread into
`dist/app-host-chats.cjs`, which must be beside `app-host.js`. When the thread can't start, the calls below are refused and Code works on.

The window uses four names on the connection it has:

| Name | What it is |
| --- | --- |
| `chat:state` (call) | Everything as it is now: a `ChatState` |
| `chat:event` (notice) | What changed, numbered; `ChatState::apply` folds it in |
| `chat:reset` (notice) | The chats started again. Ask for the state anew, and pass over events until it is there |
| `chat:command` (call) | A `ChatCommand`: `{ "type": "send", "text": "Hi" }` |

- **Only the open chat's messages cross.** The list has titles, times and marks. An attachment comes without its text, which
  `attachment.text` gives. Text that streams comes as what was added, at most 30 times a second.
- **A command is answered when it is done,** or, for one that starts a reply, when the reply has started. What it changed has
  been told before its answer. An error is the words to show.
- **A message may be asked about first.** `send` answers `ask: "place"` when it needs to know where the user is and no place is
  set; the window asks and sends again with the answer.
- **Signing in or out starts the thread again,** as it loads the page again in the Electron app. So does a crash: what was
  kept is there, and a command that wasn't answered is refused with a note to look whether it was done. After three quick
  failures the host stops trying and says so.
- **Signing in** is the main process's (`account:sign-in`, `account:reopen`, `account:cancel`). Sign out with the `account.signOut` command, which sends what isn't in the account yet first.
- **Models on this computer** ([local-models.md](local-models.md)) are in the state as `local`, with the running download in
  `localDownload`, **Set it up** in `localSetup`, weights being imported in `localImport` and the local API in `localApi`, whose key the
  host gives only when the user asks to see or copy it (`local.api.key`); the `local.*` commands search, download, start and change them. The window
  doesn't call `local-models:*` itself: those answers carry the address and key of the gateway the models run behind.
- **Connectors** ([connectors.md](connectors.md)) are in `connectors` once `connectors.load` was sent, and what is on offer in
  `connectorDirectory`. A server is told by its name and site, never by its whole address or its headers, as a token may be in them.
- **Skills** outside a project ([web.md](web.md#skills)) are answered, not kept in the state: `skills.all` lists them,
  `skills.text` gives one as it is written, `skills.on` turns one on or off for chats and Code. The window saves, imports and exports
  them, and changes catalogs, with the main process's own calls (`code:skill-*`, `code:catalog-*`), which ask in its dialogs.
- **Plugins, the browser extension, paired devices and Local Anywhere** are answered (`code.plugins`, `code.browser`, `code.phones`,
  `anywhere`), never with a device's key. `pair` gives a link and its code as rows of dark and light, for a device of the user's own or a guest.
- **Shared models** are answered by `model-shares` and each change to them (`model-shares.create`, `.change`, `.delete`, `.remove`,
  `.leave`); `account.sharedModels` says whether the service has them. `voice.choices` gives the voices and languages to pick from.
- **Other computers** whose models are used here ([local-anywhere.md](local-anywhere.md#on-the-other-device)) are in `computers`, with
  how connecting one goes; `computers` asks each whether it is on, `computers.join`, `.check` and `.remove` change them. The chats'
  thread reaches them itself. Their keys never reach the window: the host keeps them in `computers.bin`, sealed by the system
  keychain, and gives them to that thread only (`desktop/src/app-host/computers.ts`). Without a keychain they last until the app quits.
- **Code's settings** ([code.md](code.md#settings)) are in `code`, with the permission modes the team's policy allows, the user's own
  rules as they are read, and what **Use Code in your editor** gives to copy. `code.set` changes only what it names, `code.rule` adds a rule or says why it can't
  be one, `code.reset` puts all of it back. The user's hooks and MCP servers for every project are answered (`code.hooks`, `code.mcp`) as rows of
  text fields and saved whole (`code.hooks.save`, `code.mcp.save`); of what is secret in a server, only the names are given.
- **Everything is kept in `chats.db`** in the data folder, which only the user can read. Provider and search keys are in the
  keychain. A client is told how a key ends, never the key.
- **The page it stands for can reach only the app's own server.** Any other address is refused, as the window's policy does.
- **Code's settings have one home,** the host's `code-settings.json`. Sync reads and changes them through the thread.

What it can't do yet is in [the roadmap's list](../project/roadmap.md#every-screen-outside-code).

## What the host asks

A question arrives as `FromHost::Question`, with an `Ask` and room for one `Answer`. There is no time limit. A question that is
dropped refuses itself. Only a host the app started may ask: `Client::start`, for `ngtr serve`, refuses every question.

| Questions | For |
| --- | --- |
| `dialog.message`, `dialog.open`, `dialog.save` | Approvals and file pickers |
| `dialog.sign-in` | The name and password that a website asks for, typed by the user |
| `keychain.available`, `keychain.seal`, `keychain.open` | Secrets ([The keychain](#the-keychain)) |
| `picture.fit`, `pdf.draw` | A picture as a JPEG no larger than asked, a scanned PDF's pages as pictures: Node has nothing to draw with |
| `window.show`, `app.quit` | The app itself |
| `place.find` | Where the user is, for a website that they let know. The system may ask them too, the first time |
| `open.*`, `clipboard.*`, `notify`, `beep`, `awake.*`, `proxy.resolve` | The system |

**No clear yes is a no.** An error, a button that isn't there or an answer of the wrong shape counts as the cancel button, with
the checkbox unticked. A file dialog gives nothing and a keychain keeps nothing. `dialog.message` is the user's decision: the app shows it in its own window, takes no yes
in its first half second, and never answers it by itself, and nothing the agent reads or writes may press its buttons.

## The keychain

`ngtr-keychain` makes one key, keeps it in the system's keychain (the login keychain, Credential Manager, the Secret Service)
and seals each text with it (XChaCha20-Poly1305). The host writes the sealed text to the same files as the Electron app.

- A key that can't be read now, because the keychain is locked, is never replaced: that would lose every secret.
- Without a keychain, or with one that is locked or refuses, sign-ins and keys last until the app quits. Settings says so beside a provider's or a search engine's key and names what to install on Linux. No key is written down unsealed instead.
- Calls may wait for the user to unlock the keychain, so they never go on the thread that draws.
- Texts the Electron app sealed can't be opened with this key, and the native app never asks for the Electron app's (**NeuralGTR Safe Storage**): macOS would ask the user for their password.
  So no key and no sign-in is carried over ([the whole handover](#the-whole-handover)).

**On macOS the entry opens without a question only for the app that made it.** macOS knows that app by the requirement in its signature:

| Signed | macOS knows it by | An update |
| --- | --- | --- |
| For a release, with a Developer ID | The app's id and the team | Opens the entry without a question |
| For one computer only, such as a test copy | The hash of that one build | Counts as another program: macOS asks for the user's password |

- **A new user is never asked:** the app makes the entry itself at its first start.
- **A test copy is asked about once,** each new one, when an older copy made the entry. **Always Allow** is the answer that lasts for that copy. After a no, sign-ins and keys last until the app quits, and what was kept stays closed. The first signed
  version asks once more on a computer that had a test copy.
- **A release's requirement is checked** (`app/packaging/requirement.mjs`): `mac.mjs` stops when a signed app is known by anything but its id and the team, and the release's build looks at the finished downloads again.
- **The id and the team can't change without asking every user.** The app's name can.

## The session models

| Function | Gives |
| --- | --- |
| `session_list` | A project's sessions, latest first, helpers below the session that leads them |
| `activity` | What a session is doing (waiting for an OK, running a tool, replying, paused, done) and whether it needs the user |
| `transcript` | Rows: an item, or a run of lookups and commands folded into one line ([A quieter transcript](code.md#a-quieter-transcript)) |
| `quiet_run` | How a folded line is going: failures, and the call running now |
| `first_change`, `text_change` | What is new since the last look, so only that is drawn again |

The question a session waits with is `HostView::question`, also when a subagent asks it. Queued messages are in `Run::queue`.

## The text models

- **Markdown** (`markdown::parse`) becomes a tree of blocks: GitHub's flavor with math, callouts and footnotes. Links and
  pictures keep only addresses that are safe to open; raw HTML is text.
- **While a reply streams in,** `parse_streaming` shows what its last words started as if it were finished (bold without its
  closing marks is bold) and holds back what can't be told yet: half a link's address, a table's first line. Use `parse` once
  the reply is done.
- **Diffs** (`diff::diff`) come as hunks with line numbers, in one column or side by side, with the changed words of a line.
  `parse_git_diff` reads git's own output: renames, binaries, quoted paths, and output that was cut short.

## The window

`ngtr-app` draws NeuralGTR Code with [Everglass](https://github.com/NeuralGTR/everglass), our interface framework. So far it has the
projects and their sessions ([below](#sessions-and-tabs)), [the transcript](#the-transcript), approvals, plans, the permission mode, the model, and adding to a running task.
On a narrow window the session list becomes a drawer. It has the web app's look: the same colors, icons and font, and on macOS
it draws up to the top edge with the window's own buttons in the sidebar, in the middle of its top row of 64 points (`title_bar_height`
in `desk.rs`), as in the Electron app. On Windows and Linux Everglass draws
those buttons at the top right (`window_buttons` in `desk.rs` has their names), and what reaches that corner leaves them room: `corner` in
`view.rs` at the end of a row, `above` as a line of its own where a row in a narrow window has none to give. The sidebar
has the web app's colour (`style::sidebar`) and lets no desktop through. Its words come from the web app's catalogs, in every language.

When no window can be opened, as without a graphics driver, a dialog says so with the reason and what to do, in the app's language, and
the reason is in `main.log` (`no_window.rs`). The dialog is one the system has by itself (`ngtr-system`'s `tell.rs`): `osascript` on macOS, a
message box through PowerShell on Windows, and `zenity` or `kdialog` on Linux, or else a notification. `--try-no-window` shows it.

From a checkout it is told where Node and the host are, both by their full path ([a package](#packages) brings its own). Build the host first
(`cd desktop && npm run web && npm run build`):

```bash
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"
```

| Option | Meaning |
| --- | --- |
| `--data FOLDER` | Where it keeps its data. Use a folder of its own, never the Electron app's; only one copy opens it at a time |
| `--language TAG` | The language, instead of the system's. One picked in Settings goes before both, and shows from the next start |
| `--electron-data FOLDER` | The Electron app's data, to [offer a copy of it](#from-the-electron-app). With `--data` it isn't looked for |

Its secrets are sealed with a key in the system's keychain, named "NeuralGTR Native". The host may ask for them, so **a packaged program
refuses `--node` and `--app-host`**, also when it is copied out of its package: another program could otherwise start the installed app with
a host of its own and be given every key.

- **Approvals** show all a call would do: the command, the diff, or everything a tool was given. They are answered by
  pressing a button; no key typed for the message field answers one.
- **The host's dialogs** are shown by the window. Closing one, or losing the host, never counts as a yes, and a ticked box
  counts only with a button. What the window can't do yet is refused.
- **No program can use the shipped window.** Everglass can be driven by an AI agent without a screen, which would let it
  approve its own commands, so the app is built without that part. Tests and the sample have it:

```bash
cd app && cargo run -p ngtr-app --example sample -- --look
```

### Another computer

**Open on another computer** (`elsewhere.rs`) opens the web app's dialog: choose a computer or type an SSH address, agree to what is
installed there, choose a folder ([remote.md](remote.md#projects-over-ssh-and-in-wsl)). The host holds the connection with the main
process's own code, and once it is up `app-host/elsewhere.ts` answers the window's view and commands from the agent there. A call goes
there only if it is one a paired device may make (`REMOTE_CALLS`). Any other that names a project is refused, since a project here could
have the same id.

While Code works there, the window leaves out what is only for this computer: opening folders, the project menu's entries for a folder, the
**Terminal** and **Browser** tabs, file previews, **Show in Finder**, the permission rules, where a session runs and the button for running
models. This computer's tabs wait, and are the ones kept for the next start. **Back to this computer** brings them back. If a connection
breaks for good, the dialog says why.

Different from the web app: sessions there have tabs too, which aren't kept, and opening a folder there starts a session in it, as it does here.

### Sessions and tabs

The sidebar has the open projects with their sessions, what each is doing and what waits for you, archived ones folded away, and
each project's menu; **⌘K** searches titles, messages and changed files. Open sessions are tabs across the top, as in the
Electron app ([code.md](code.md#session-tabs)): drag one to move it, or use the arrow keys, Delete and the menu. **⌘T** and **+** always start a session in a new one, but not from behind a dialog. The window starts with
the first project's latest session. Which tabs are open, what a search finds and how a folder's path is shown follow the web app's
code (`ngtr-session/src/tabs.rs` and `search.rs`, checked against recordings). Deleting a session and removing a project are asked about first.
**Open folders…** and a project's **Add folders…** open the web app's dialog (`folders.rs`): folders are picked or dropped a few at a
time and put in order, and the host keeps their paths and gives the window ids for them.

**Donate** (`donate.rs`), **Settings** and the account are at the foot of the
sidebar and open over Code, as in the web app, once the host has the chats. A worktree is named in the header, and opens the same menu as in the web app (`worktree.rs`): how far its branch is, merging it back and
removing it, which is asked about, and again when changes in it would be lost. A session whose worktree is gone is shown with its
project, and never runs there. While [local models](local-models.md) run or download, a button beside the Inspector's says so, in chats
too, and its menu stops them (`running.rs`).

### Automations

A project's menu opens its automations (`automations.rs`), as [in the web app](code.md#automations): the list with each one's runs, and
the form to make or change one. The host checks and saves them, and asks in a dialog before a command or a script is kept. The window
asks the host to put them in words (`app:automations`, `web/src/lib/agent/automation-words.ts`): a schedule, when it runs next, and what
is wrong with one being typed, so cron, time zones and dates are read by the web app's own code. Different from the web app: the time
is typed as `HH:MM` without a clock to pick from.

### The transcript

It is drawn as the web app draws it, from the same words and sizes (`rows.rs`, `markdown.rs`):

- **Replies** are Markdown: code in colors with **Copy**, tables that sort by a column and copy or save as CSV, callouts and
  links. Lookups and commands fold into one line that says what they did ("Ran 1 command, read 1 file"), and every other call is
  a card that opens to its diff, output or subagent's steps.
- **Approvals** are on the card of the call that waits, with all it would do; the card can't be folded while it is asked about.
  **Always allow** names the exact rule and shows only for a command one rule covers, as in the web app.
- **[Secrets](code.md#secrets)** have the same masked box as in the web app (`secret.rs`). The value goes to the host's
  `code:secret-offer` alone and is dropped from the window once the host has it, or once nothing asks for it; the call is
  allowed only while it is still the one that waits. It is never in a draft, a picture of the window or an error.
- **Questions** offer their choices as buttons while they are open, and a plan waits with **Approve and start**.
- **Files** a turn created or changed are listed under it, with **Open** for pages, pictures, PDFs and texts and **Show in
  Finder** for all. Earlier turns' are folded into a line.
- **Rewind** under a message puts back the files, the conversation or both. The message's words go into the field once the host has
  done it, and **Redo** above the field undoes it.

#### Visual answers

[Charts, questions and tables](web.md#visual-answers) are drawn in Code and in the chats by the same code (`visuals.rs`, `markdown.rs`).
Once a chart or a question is written to its end, the window asks the host to read it (`app:visual`,
`desktop/src/app-host/visuals.ts`), once for each. The host gives a chart as shapes on a sheet of 640 by 300 with its numbers in
words (`web/src/lib/visuals/chart-drawing.ts`), which the web app draws too, so a chart is the same in both. What the pointer is over is lit and
its numbers are said beside it: the window finds the place in the outlines the host gave, and asks once per label for the chart with
that label lit. It turns into a table,
and is copied and saved as CSV or saved as SVG. A table of more than 8 rows has a filter, and one with numbers is drawn by a column.
A question's answers can be pressed in the last reply of a chat; in a session it is a record, as in the web app. **Quizzes and
flashcards** (`quiz.rs`) are answered in both. One that a model wrote as lettered text is held back while it is written, so no answer
is seen early, and then the host reads the whole reply and puts it into its block. A callout written without its `>` is one.

An **SVG illustration** is drawn by the app itself (`svg.rs` in `ngtr-pictures`), away from the window's thread, as a page would show it:
in the room there is, in the color of the text around it, with the system's fonts. Nothing in one runs, and nothing it names outside
itself is loaded.

A **formula**, in a sentence or on lines of its own, is turned into shapes by the host (`desktop/src/app-host/formula.ts`, MathJax) and drawn the same way, as
large as the web app's and growing with the system's text size. One that is wrong stays as it was written, in red, and one on
lines of its own says why. In a sentence it stands on the line of the words; one too long for a narrow window gets a line of its
own that scrolls. It is read out and copied as it was written.

##### Diagrams

**Mermaid** needs a browser to measure its words. When a reply has a diagram, the window asks the host for a page
(`desktop/src/app-host/diagrams.ts`), opens it a point large in the system's web view (`diagrams.rs`), and gets each diagram back as a
picture for the light and one for the dark theme. The window draws those itself, so they scroll and lie under menus like the rest of a
reply. Diagrams are drawn one at a time and once each, and the page is gone when none waits.

A diagram's text comes from a model, so the page is treated as a stranger's:

- its Content-Security-Policy lets it run only its own script and load nothing: no network, no frames, no forms
- Mermaid is part of the app and runs in its `strict` mode, which a diagram can't change
- the text is sent to the page as a message and is never part of its HTML
- the web view may go nowhere, open nothing and download nothing, and keeps nothing
- the window takes messages only from the page itself, and only the answer it waits for. What comes back is read as a picture

One that takes more than 20 seconds is given up, and the next gets a new page. A broken diagram shows its source and what is wrong.
Where there is no web view, the source is shown with a note.

The words are part of the drawing, not HTML as in the web app. Bold, italic, underlined, struck-through and colored ones are drawn so (`wording` in
`diagrams.ts`); other tags in them are left out, so a `<span>` with a size is as large as the rest. **On Linux** they need X11 and WebKitGTK ([packages](#web-pages-and-sound));
on Wayland without XWayland [the browser engine](#the-apps-own-pages) draws them, and without one a diagram shows its source.

##### Previews of pages

**Preview** over HTML in a reply, **Run** in the canvas and a file the agent shared (`show_artifact`) open beside the chat or the
session (`peek.rs`), as in the web app: over everything on a phone, and in the talk's place where there is no room beside it. Drawings,
Markdown and pictures in it are drawn by the window. HTML runs in the system's web view (`pages.rs`), and is a stranger's whoever wrote it:

- it is HTML the window is given, not an address, so it has no site, no storage and nothing of the user's
- its first line is our Content-Security-Policy, which one of its own can't loosen: scripts, styles, pictures and requests over
  `https` only, so nothing on this computer or its network that speaks plain `http`, no frames, no plugins, no forms
- it may go nowhere, open no window, download nothing, and use neither the camera nor the microphone
- a link to a website (`http` or `https`) opens in the user's browser, after a question over the page that shows the whole address. The system's web view doesn't tell a press on a link from a script that goes there, so every one
  is asked about. After a no the page asks nothing more until it is loaded again. Nothing else asks: no window of a script's, no frame, no form, no other kind of address and none on this computer. A link to a part of the page goes there
- it can't talk to the window

**Reload** starts a new page, and closing the preview ends it. Where the system has no web view, and on Windows for a page of more than
2 MB, the panel says so and offers to save the page. When the page's process ends, it says that and offers to load it again.

Different from the web app: a link in a page is asked about first (the web app opens one that wants a tab at once), and pictures and data from `http` addresses don't load.

##### The app's own pages

Diagrams, previews, Python, servers' apps, plugins' panels and made videos all go through one place, `Shower` in `pages.rs`. It shows a page in the system's web view, or in the
[browser engine](#the-browser-engine), where the window can have no web view. What shows the page doesn't know which it is.

**The engine shows them by itself in one case** (since 2026-12-29): on Linux, in a window on Wayland where there is no X11, when the app has an engine that may start. Everywhere else it is the system's web view, so nobody else pays for a
second Chromium. `draws_own` in `ngtr-native` decides it at the start.

- **An engine that may start** is one in the `.deb`, `.rpm`, Arch's package and the Snap, and in an AppImage or archive where the system asks for no profile. Where [its setup](#the-engines-sandbox-in-each-linux-package) is still
  missing, there is none: on Ubuntu for an AppImage or archive, and in every Flatpak. The app doesn't offer the setup for these pages alone, on purpose: a password is too much for a few previews. It comes with websites, and until
  then a Flatpak on Wayland shows none.
- **Without one, or with one that doesn't start,** it is as before: a diagram shows its source, and the rest a note.
- **`NEURALGTR_OWN_PAGES=off`** keeps them out of the engine, in a package too. From source, an app started with `--engine` has them there on any system with `NEURALGTR_OWN_PAGES=engine`; a package takes no notice of that.
- **What it costs there:** 230 to 310 MB while a page shows, measured on a Mac.
- **Tried:** the whole app with its pages in the engine, on macOS, Linux and Windows without a screen (2026-12-28): diagrams, a preview, Python and a server's app, also after the engine was ended in the middle. Panels and made videos weren't
  tried in the app, and nothing of it on a real Wayland desktop.

- The window opens, fills and closes these pages itself (`own_pages.rs`). A page is there for as long as its element is on screen, as in a web view.
- The engine starts with the first page, gets a minute for that, and ends half a minute after the last page is gone. One that isn't on this computer yet is not downloaded for a diagram.
- Its only way out is a proxy of its own from the host, with its own password, that refuses this computer and its network. What a page may load is still said by its policy.
- In the engine (`own.rs`) the HTML is handed out once, at an address that is nowhere (`https://own-1.invalid/`, and so on), so each page has a site and a process of its own. No request to such an address leaves the engine.
- The page is in a sandbox without an origin: no storage, no cookies, no windows, dialogs or downloads. It stays where it is, and a frame in it has its text with it (`srcdoc`). Devices, the place, notifications, reading and writing the clipboard by a script, and calls between browsers (WebRTC) are closed. Nobody gets the developer tools of one.
- It speaks as in a web view: `window.ipc.postMessage` takes a text out, 32 MB at most, and the app's word arrives as the event `everglass`. What the app says before the page can hear it waits. A page that floods the app is stopped, and the others go on: also on a slow computer, where one goes once it has said 96 MB while the engine is behind. What it had still said is thrown away unread. One that empties itself (`about:blank`) is ended.
- **Python's worker is another kind there** (`data:` in its address, not `blob:`): in a page without an origin Chromium starts no module worker from a blob. It takes the page's policy with it, as do workers that it starts, and `test/python.test.mjs` holds it to that.
- MP4 videos play only where the engine has H.264 ([below](#the-browser-engine)): so far not on Macs with Intel. There a made video is named, and can be saved.
- What a page still can do, as in the system's web view: copy after the user pressed something in it (`execCommand`).
- When a page's process ends, or the engine can't make the page, a diagram says so and the next gets a new page, what Python ran is over and the next run starts anew, an app or a preview says that it ended and can be started again, and a video is named. That is so in the system's web view too.

##### Forms of servers

What an [MCP server asks for](code.md#input-forms-from-mcp-servers) while its tool runs is a dialog over whatever is on screen, in every window
(`server_form.rs`); the first answer counts. Closing it is an answer too, as the tool waits. A date is typed as `2026-12-24` or picked from a
calendar, with a clock where a time belongs to it (`when.rs`; an automation's time has the same clock).

##### Pages of servers and plugins

An MCP server's app ([code.md](code.md#mcp-apps)) shows under the call that brought it, in chats and in Code, and a plugin's panel
([code.md](code.md#panels)) in the overview or under the plugin in Settings, in the web app's frame (`frames.rs`): it always names its
maker and what it can reach, can be made larger or hidden, and is started when it comes into sight. The host reads the page and
decides what its words mean, with the web app's own code (`desktop/src/app-host/frames.ts`); the window passes them on as text.

Its security, reviewed on 2026-12-24:

- **The page is a stranger in a sandbox.** The web view shows a small page of ours with the stranger's in the web app's own sandboxed frame
  (`APP_SANDBOX`), under the policy that names its sites; a panel has none. It can't read our page, keep anything, open a window
  or a dialog, or go to another address (`frame-src 'none'`, also where the system doesn't ask the window about frames).
- **Only our page is heard.** A message counts when it comes from `about:blank`; one the frame sends past our page is dropped. Where a
  system can't tell the two apart, the frame gains nothing, since what our page passes on is the frame's words anyway.
- **What it wants is asked outside it.** A link or a message to send is shown whole, over the page, and done by the window after a
  yes. An address that wouldn't open (only a website's and a plain `mailto:` do) is refused without a question. In Code nothing is sent while a turn runs, and a panel in Settings can't ask to.
- **Its tools are the server's own, approved as the model's are.** The name of the call comes from the chat or session, never from the page.
- **It can't wear the app down.** Too many messages, questions, starts or frames, or a message of more than 4 MB, end it or are refused, and one that never
  greets is ended after a while. Leaving the chat or the session, hiding it, or losing the host closes it.
- **A panel's one value** is in `plugin-panels.json` in the app's data, 100,000 characters at most, and goes with the plugin.

A hostile page was tried in a real web view on macOS: windows, dialogs, storage, our page, other addresses, requests and a download were
all refused. Windows and Linux have the same checks in the tests, but weren't tried by hand.

An app that is scrolled far away goes on, with what was done in it: the lists of the chat and of Code keep the rows built whose page runs (`Frames::kept`). The system may slow a page down while nobody sees it. On Wayland without XWayland, and on Windows for a page of more than 2 MB,
the frame says that the page can't be shown.

##### Python

Code that a model runs in a chat ([web.md](web.md#how-it-works)) runs as in the web app: Pyodide in a browser's worker, by the
same code (`web/src/lib/chat/python-runner.ts`). The host makes the page (`desktop/src/app-host/python.ts`), and the window opens it in the
system's web view, too small to be seen (`python.rs`). It is there from the first run until ten minutes after the last one, since Python takes a while to
load. The model is offered it only where the window can show a page: not on Wayland without XWayland and without [the engine](#the-apps-own-pages), nor where the system's web view is missing, and the switch in Settings
isn't there then either.

- **It reaches Pyodide's own files and nothing else.** The page's policy, which the worker takes with it, names that one folder of the
  mirror, so what the code reads can't be sent anywhere. In the web app it may ask other sites, as any page may.
- **It has nothing of the user's:** no files, no app, and no site whose data it could read.
- **The page answers only for what runs,** and the host ends a run that nobody answers for. **Stop** ends the worker.
- **Tried in a real web view on macOS** (2026-12-24): packages load, requests to other addresses are refused and never leave, and an
  endless loop can be stopped. Windows and Linux weren't tried by hand.

Not there yet: HTML inside an SVG illustration. Code colors are our own reading of the common languages, and can differ in detail.

### The message field

The field and its row are the web app's: the permission mode, **Normal**, **Fast** or **Deep**, the model by its name, and under the
field where the task goes, or why it can't. The agent's task list is above it. While a turn runs, **Enter** adds a message before the
next step and **Alt+Enter** (or the clock) keeps it until the turn ends, and **Stop** is always there.

Typing `/` opens the menu of slash commands ([code.md](code.md#skills-and-slash-commands)) over the field, with the keys of the web
app's. The host lists them and works out what a typed one does (`app:commands` and `app:command`, `desktop/src/app-host/slash.ts`) with
the web app's own code, so built-in skills, your own and the project's are the same in both. The words stay in the field until it has
answered; if the command can't run, the reason is above them.

`@` opens the menu of the project's references, folders and files, at the word the caret is in ([mentions](code.md#mentions)). The
window ranks them itself (`ngtr_text::paths`, checked against what the web app's code answers in `app/fixtures/paths.json`), and
the host reads what a sent message names.

Misspelled words are marked in the message, a commit's message, an automation's task and what a skill is asked for, with the system's
dictionary in the app's language; the menu of the other mouse button offers others. Paths, names with `@`, code, commands and addresses
are never looked up. On Linux it needs hunspell or aspell; Windows has the dictionaries
of the languages installed there.

The model's name opens the menu the chats have (`code_models` in `chats_view.rs`), with where each runs and what it is good at, a search field,
and **Add a local model** and **Add an API key** at its foot, which open Settings → Models over Code. Presets are for chats, so they aren't in it.
The id of a model that a provider doesn't list can be typed there, and the list offers models for this computer to download.

The ring shows how full the model's window is, the message being typed included, and opens a card with the figures (`meter.rs`, the
same one in the chats).

Above it (`bars.rs`) are the goal and where it stands, how many subagents are at work, opening to their tree (what each does, its steps
and tokens, and **Stop** for one), and after a change of model what the new one has to read first. The overview shows the tree too.

Near a [usage limit](code.md#usage-limits) a line above the field says which one and how much of it is used (`limits.rs`, in the web
app's words: `app/fixtures/limits.json`). Limits, the mode for new sessions and computer access are those of Settings → Code at that
moment, without a restart.

Where the project or the user has [custom agents](code.md#custom-agents), the session's is chosen beside the mode. The host lists
those a session can run as (`app:agents`), read again each time a session is opened, and one whose file is gone is marked as missing.

Beside the permission mode, a new session chooses where it runs: **Local** or **Cloud** (`cloud.rs`; behind the same setting as in
the Electron app, [cloud-coding.md](cloud-coding.md#sessions-on-the-cloud-computer)). **Cloud** opens the notice first, or says why it can't be
used yet, and nothing is copied until **Start**. A session that runs there has a line over its message box: which copy, how long is left, and
**Stop and delete** or **Start again**. After the first message the choice is a label that says why it stays. The host holds the link to
the cloud computer, as the Electron app's main process does.

### Menus and the tray

**The menu bar** (`menus.rs`) has the items, words and keys of the [Electron app's](desktop.md#native-feel), the user's own keys
included. An item does what its key does, in the chats or in Code, whichever is in front, and is grey when that is nothing. On Windows
and Linux the bar stays away until **Alt** is pressed, and its keys work without it.
**Speech** is there on macOS only, as in the Electron app. **View → Zoom In** and the two beside it make everything larger in all windows, in the
steps Chromium has, and `native-windows.json` keeps how large (`windows.rs`).

**Without the window** (`life.rs`) the app follows the rules of `desktop/src/lifecycle.ts`, from the host's `app:work`:

| When | What happens |
| --- | --- |
| The window is closed while turns run, automations are on or Local Anywhere is on | The window goes, the app stays, and the tray says why |
| The last of these ends with the window closed | The app quits. On macOS it stays, as Mac apps do |
| A reply is written with the window closed | It stays closed. Only the user, a notification or a question of the host brings it back |
| The window is closed with none of them | The app quits; on macOS it stays |
| The user quits, from a menu, its keys or the tray | What runs is stopped, and its sessions are saved |
| Turns run | The tray says how many, and so does the icon in the Dock of macOS |

The tray's **Open NeuralGTR**, a notification, and starting the app a second time bring the window back. Wayland can't hide a window or
bring one to the front: where the app's windows are [Wayland's own](#web-pages-and-sound), closing makes it small, and the app doesn't quit by itself, since nobody has tried whether it notices there that
the user has the window open again. **Quit** in the Dock's own menu ends the app without asking it first. Neither app registers file types. Only the native one can [start at login](#starting-at-login) and be opened by [links](#links-that-open-the-app).

### The first moments

The window is there before the host is, which takes about a second. Until the host has said its chats, the window has the chats' empty page
with **Starting…** in it (`Desk::arriving`), without anything to press, and never Code's page on the way. It always opens on the chats, as the
Electron app does; a [link](#links-that-open-the-app) to a session goes to Code without waiting for them. A host that has no chats shows Code.

The host asks once whether the [keychain](#the-keychain) can be used and goes on only with the answer, so a question of the system's holds the start up. After 1.5 seconds
the window says that the computer is asking, and what a no means: the app starts anyway, what was saved stays locked in its files, and new sign-ins and keys
last until the app is closed. macOS' **Deny** and closing its question are the same no. `tests/whole/` tries a late answer and a no with the real host; the real question of macOS wasn't tried.

### Several windows

`windows.rs` holds the app's windows by the rules of the [Electron app's](desktop.md#windows): the main one, with chats, Settings and
Code, and up to nine Code windows beside it. **File → New Window** (⇧⌘N) opens one, the arrow at the end of the tabs takes the open
session along, and a tab's **⋯** menu moves it to any other window. Each window is a `Desk` that doesn't know there are others:

- **What the host says** goes to all of them, and an answer to the window that asked (`Tag::Of`). A question of the host's is asked once,
  in the window the user was in last. When that window is closed the question goes to another, since closing it is no answer.
- **A session is a tab of one window only.** Opened somewhere else, it is shown where it is. What is typed or attached and not sent goes with it.
- **Chats and Settings** are the main window's: a Code window's **Chats and settings**, and the keys and menu items for them, bring that forward.
- **Closing the main window** while others are open only hides it. The app [goes on or ends](#menus-and-the-tray) once none is left.
- **At the next start** the windows open when the app was quit are back with their tabs, where they were, or on a screen that is there.
  They are kept in `native-windows.json` in the data folder, and what can't be right in that file is left out.

Two things differ from the Electron app: the main window always opens at the start, also when only a Code window was open, and a Code window that was closed
last doesn't come back. Wayland doesn't tell an app where its own windows are, so without XWayland only their size and tabs are kept.
Tested without a screen (`tests/windows.rs`); nobody has tried several windows of this app on a real one yet.

### The chats

`chats.rs` is their state and what each press asks the host, `chats_view.rs` draws them with the sizes of the web app's chat page:
the sidebar with search, projects, pins and dates; a new chat with its starters; replies with their thinking and tool calls; the
message field with files, tools, thinking, the context ring and the model menu; editing, trying again with another model, stopping,
branching, exporting and private chats. Words the user typed stay in the field when sending fails, with the reason above it.

A quote and a long message come marked from the host (`quoted`, `long` in `publish.ts`), so the window has no rules of its own for them.
Typing `/` offers the chat's skills in the menu Code has (`offers` in `slash.rs`), and the + menu opens the dialog that picks which
[knowledge](web.md#knowledge-bases) the chat searches. Chats are dragged into a project, onto Pinned and out again (`Onto` in `chats.rs`);
on a phone their menu does it. Files and pictures can be dropped on the page or pasted.

The chats show only when the host has them, so until its `main.ts` opens them the window is Code alone. **Chats** in Code's sidebar and **Code**
in the chats' go from one to the other. `NGTR_SAMPLE_CHATS=start` (or `talk`) shows them with made-up chats in `examples/sample.rs`.

A new chat in a project is the project's page (`projects.rs`, `projects_view.rs`), as [in the web app](web.md#projects): its name and
description edited in place, and its chats, instructions, files, memory and Code folder in tabs, with who is in it beside them. A
session of its Code folder on this computer opens in Code. `project_dialog.rs` makes a project and changes its look. Files dropped on
the page go to the project while its Files are open, otherwise to the message.

**Share** in a chat's header and on a project's page opens the web app's share dialog (`share.rs`, `share_view.rs`): inviting by
account email, who has access, a chat's read-only link, reporting, and leaving or ending it, asked about in place. It shows where the
account's server offers sharing; signed out, a project's page offers to sign in first. An answer that comes after its dialog was
closed is dropped, and an error shows in the dialog that asked. `NGTR_SAMPLE_CHATS=project` (or `others`, a project shared by somebody
else) shows them with made-up data.

**Scheduled** in the sidebar opens the web app's list of [scheduled chats](web.md#scheduled-chats) (`schedules.rs`): making one, running
it now, pausing it, opening its chat and deleting it, asked about in place. It shows where the account's service runs them; signed out
it offers to sign in. How often each runs, and when next, comes from the host in words (`web/src/lib/workspace/beside.ts`).

**Continue in Code** ([web.md](web.md#continue-in-code); `handoff.rs`, `web/src/lib/workspace/handoff-commands.ts`) opens from a chat's menu or when
the model suggests it, over Code too. The dialog's state is the web app's own, in the host; the window keeps the goal while it is typed.
**Start in Code** answers with the project and the first message, and the window makes the session and sends it. Without a model to run
it the message waits in the field. `NGTR_SAMPLE_CHATS=handoff` shows it.

While a reply hasn't started, a line says what is going on ([Waiting](web.md#waiting); `waiting.rs`, the same in chats and Code). The
host gives the stages of this wait with the moment each begins, from the web app's own `waitSteps`: the state's `wait` for the open chat,
the command `wait.steps` for a session. The window only follows its clock, which starts with the wait and goes on when its stages change
(a local model reading on). In a session the window says whether the model on this computer answered there a moment ago; for our own models the
host knows it from the chats.

[Side questions](code.md#side-questions-in-code) (`side.rs`, `web/src/lib/workspace/side-commands.ts`) are asked in Code with `/btw`, while the
agent works too. The chats' part of the host asks the model, with the session as it is then, and nothing is added to it. They
can be about lines selected in a diff too (`comment.rs`). `NGTR_SAMPLE_CHATS=side` shows the panel.

The **canvas** (`canvas.rs`) is a document or code beside the chat, opened from the **+** menu, under a reply, or on a code block. What
is typed stays until the host has it, so an older text never replaces it; an edit is asked for the selection, or for the whole text
without one. On a phone it covers the chat. In a window without room for both it takes the chat's place, where the web app
cuts off the chat's buttons. `NGTR_SAMPLE_CHATS=canvas` (or `canvas-code`) shows it with a made-up document. **Canvas** on a block of code in a session opens the same canvas beside the session, as in the
Electron app; a window of its own for a session has no canvas, and no button for it.

**Pictures and videos the model made** show open on their own card, as in the web app, and **Download** writes the file where the user
picks. The host keeps them beside the chats (`web/src/lib/workspace/media-commands.ts`), and the window asks for those of the chat that
is open. A video plays in the system's web view (`made_video.rs`), with the decoders the computer already has; the app ships none. Its page is
the app's own, may load nothing and is told the video in pieces. Where there is no page for it (Wayland without XWayland and without [the engine](#the-apps-own-pages)), or it can't be played (Linux
without the GStreamer codecs; an MP4 in the engine on Macs with Intel), the card shows its name. A file made on another device isn't here, and the card says so.
`NGTR_SAMPLE_CHATS=media` shows the cards.

A hint in an empty field or line is darker than in the web app, so it can be read. As there,
selecting text in a chat opens no toolbar: one got in the way of copying (`selection-toolbar.tsx`).

### Settings

**Settings** at the foot of the chats' sidebar opens the web app's window of sections: General, Appearance, Models (models on this
computer, your own API keys and how models are used), Responses, Tools (with the search engine), Connectors, Skills (with the catalogs), Memory, Knowledge, Keyboard shortcuts, the account's own (Profile, Security, Devices, Usage; there once signed in), Your data and About. `chats_settings.rs` is what is open and typed, `chats_settings_view.rs` draws it; `models_settings.rs` and
`models_settings_view.rs` are the same for Models, with `local_models.rs` and `local_models_view.rs` for On this computer (`own_models.rs`, `local_import.rs` and `local_api_settings.rs` are parts of it); `connectors_settings.rs`, `skills_settings.rs`, `code_settings.rs` (its hooks and MCP servers in `code_lists_settings.rs`, its plugins in `plugins_settings.rs`, the browser extension and phones in `devices_settings.rs`), `anywhere_settings.rs` (Local Anywhere; `joins.rs` has the state of all four and the pairing dialog), `plan_settings.rs` (the ChatGPT plan), `shares_settings.rs` (Shared), `computers_settings.rs` (Your computers), `voice_settings.rs`, `knowledge_settings.rs`, `presets_settings.rs`, `shortcuts_settings.rs`, `account_settings.rs` and `about_settings.rs` are one part each, state and drawing. The host keeps
every setting; a change shows at once and goes back, with the reason, when the host refuses it. A provider's or search key goes to the host and is
dropped by the window; a list says only how a key ends. The model setup file is written and read by the
host at the place picked in the window, so keys the user wants in it never come to the window, and only the user can read that file. The providers' logos come from the host too (`brands.ts` in `web/src/components/ui`). The built-in themes' colors come from the host (`themes` in `ChatState`), so they exist once, in
`web/src/lib/built-in-themes.ts`, and the whole window wears the chosen one. Those of
turned-on plugins are under them (`plugin-looks.ts`): their colours come as hex, and one in use follows its plugin and goes with it.

**The first start** (`first.rs`) asks where chats run ([desktop.md](desktop.md#first-run)), with the same one click for a model on this
computer; `welcome` in `ChatState` says how far that is. An answer that closes it takes it off the window at once, and it is back only when the
host couldn't keep that. Then come the [tips](web.md#tips): the window tells the host which of their controls
are on screen once nothing has changed for a moment, and the host picks the one that is due. **Show tips** is in General. **Detect** there and
**Share location** over a message that needs the user's place (`locating.rs`) ask the system, only once they are pressed; the host looks up the
town's name with the place rounded to about a kilometer, and only the name is kept.

**The account's sections** ([accounts.md](accounts.md#in-settings)) make the same requests as the web app's (`web/src/lib/workspace/account-commands.ts`),
so the service keeps every check, and a refusal is said under the form it belongs to. A password is masked, goes to the host once, and is
dropped when the change is made or the section is left; the key for an authenticator app and recovery codes are in one answer, shown once,
and never in `ChatState`. A passkey, Google and the confirmation of an account without a password belong to the service's address, so those
open in the browser. Keeping the computer awake is in General; **Share usage statistics** is in Your data, as in the
Electron app: the host keeps the choice and makes the [daily count](analytics.md#app-installs) (`desktop/src/install-count.ts`).

**On this computer** has the computer's memory and GPU, the engines, the best setup, the running download, your models and their
settings, what other apps downloaded, the recommended ones and the search of Hugging Face ([local-models.md](local-models.md)).
A search goes out once typing pauses, and an answer to earlier words is passed over. Deleting asks first.
A model of the user's own is made on one that is there, or opened from a file somebody shared; the file dialogs are the host's, and an
adapter goes by the token it gets there. Safetensors weights are checked, with the disk and the memory they need, before anything is
downloaded. The local API has its switch, address, port and web pages, and the coding tools `ngtr launch` starts. Its key is covered:
the window asks the host for it only when the user presses **Show** or a copy button, and drops it when it is hidden or Settings closes.
A model that decides can be tried.

**Local Anywhere** ([local-anywhere.md](local-anywhere.md)) shows once a model can be used from other devices: its switch, the
server, the user's own devices, and the people invited with their limit and end.

**Browser** (`browser_settings.rs`) has the search engine, the sites the agent may use, what websites were answered, and clearing it all,
which the host asks about in the app's own dialog. The section is there only when the host says so: where websites open
([The built-in browser](#the-built-in-browser)). When the web view can't clear what pages keep, it says so and nothing is forgotten. **Import sign-ins**
(`browser_import.rs`) copies the cookies of picked sites from another browser ([code.md](code.md#importing-sign-ins)); other browsers are looked for only
when this section opens. **Extensions** are on macOS alone, and off for now ([why](../operations/security.md#websites-in-the-native-app)): each with
the sites it may read, a switch, and whether it could be loaded ([what is built](engine-extensions.md#what-is-built)).

**Code** also has the plugins, the browser extension and the paired phones and browsers. Installing, turning on and removing a plugin,
and what a device may do, are the main process's own calls and dialogs. While Code's settings are open the window asks every few
seconds whether a browser is there. A pairing link is held only while its dialog is open; closing it, using it or ten minutes end it.

**API keys** starts with the ChatGPT plan ([providers.md](providers.md#chatgpt-plan)): the main process signs in and keeps the tokens,
and the window shows how it is. **Shared** ([sharing.md](sharing.md#shared-models)) is there where the service has it: every change
answers with the shares after it, and what can't be undone is asked about first.

**Voice** has the same settings as the web app, which go with the account.

#### Dictation

The host already turns a recording into words (`web/src/lib/workspace/voice-commands.ts`), with the transcription model picked in Settings
or the user's own Whisper server ([web.md](web.md#voice-input)). `voice.ready` is asked before the microphone is turned on, and its error says
what is missing; `voice.transcribe` takes a WAV file of up to about ten minutes. The recording is in memory only and never leaves the
computer, unless the Whisper server is set to run elsewhere. The web app's third way, Whisper in the browser, isn't there: it needs a page.
In its place `voice.get` downloads one of the recommended models that transcribe or speak ([local-models.md](local-models.md#speech-transcription-and-decisions)) and
picks it for that. It takes no other model.

**Knowledge** has the collections, what is in each and where it is kept ([web.md](web.md#knowledge-bases)). The window gives the
host the paths of the files or the folder picked; the host reads them whole, by the web app's own rules, and never follows a link
inside a folder. How many are being read and what went wrong are in the state.

**Connectors** has the user's own, those on offer and a form for any other server. A token or headers typed there go to the host and
are dropped by the window. The sign-in opens in the browser, from the host.

**Keyboard shortcuts** sends the keys pressed to the host, which decides with the web app's own rules (`shortcut-commands.ts` in
`web/src/lib/workspace`) whether they can be used and whose they are. The chats and Code both follow them (`Desk::key`).

**About** shows the version and its updates. `ngtr-native` (`notice.rs`) tells the window how the updates are and answers its check and
restart; neither reaches the host. **Manage devices** opens the account's page on the website.

The System theme's picture is split straight, not at a slant.

### Signing in

**Sign in** at the foot of the sidebar opens the browser on the service at once, and a dialog says to finish there, with the page again,
**Cancel** and, when it failed, why and another server's address. The sign-in is the main process's own; the window only asks for it
(`account:sign-in`, `account:reopen`, `account:cancel`) and never sees a token. Signed in, the row has the account's picture (worked out
by `avatarBlend` in `web/src/lib/accounts/avatar.ts`, drawn by the window), its name and **Sign out**. While the service doesn't answer,
the row says so and offers to try again. `chats_account.rs` is all of it.

An administrator has a link to the admin console there.

### Attachments

Files are attached as in the web app ([code.md](code.md)): with the **+** button, by dropping them on the session, or by pasting files or a
copied picture. The host reads them with the web app's own code (`readAttachments`), so limits, types and refusals are the
same; only drawing is Rust's (`ngtr-pictures`). A picture is named in the text where the caret is (`@shot.png`), deleting
the name in any way takes the picture too, undoing that or pasting the name brings it back, and pressing the picture names it again. A folder dropped on a chat gives its files, up to 200; in Code the project has them. Files are read one lot at a time, for the session or
chat they were given to, and it sends nothing while one is read. Chats and Code share this (`Lots` and `Writing` in `attach.rs`).

The names of attached pictures are marked in the message field and in the sent message.

An AVIF picture is read by the page that draws [diagrams](#diagrams), and given to the host as a JPEG like the others; HEIC and SVG
pictures can't be read, as in the Electron app.

A chat's thread keeps the whole of a long document, and a video, whose length is read from its header (`video-length.ts`); one that
doesn't say its length, such as a WebM that a browser recorded, can't be attached, as in the Electron app. An MP4 written while it was recorded has
the length of its pieces. In Code only the part of a long document that fits the message is kept.

### The Inspector

The panel at the right of a session: beside it from 1024 px, where every session opens with it, and over it in a narrower window. The
button at the right of the header opens and closes it. It has the web app's tabs: **Overview**, **Files**,
**Changes**, **Terminal**, **Skills** and **Browser**. A session whose worktree was removed has its project's there.

**Overview** (`overview.rs`) shows what the session is doing, what runs now, its permission mode, the project (folder, sandbox,
network, computer access, other devices, `AGENTS.md`, git, hooks, MCP servers), its name and figures, what fills the model's
window, the task list, the checkpoints and **Delete session**. A remote MCP server that wants a sign-in is signed in to there.
What turned-on plugins add is there too (`plugged.rs`), with the project's own plugins and whether they are on; their buttons are
over an empty message field. The figures are worked out by `ngtr-session/src/stats.rs`, checked
against recordings of `web/src/lib/agent/stats.ts`, and only when the session's items change.

Lines selected in a diff, there or in the transcript, can be [commented on](code.md#commenting-on-code) (`comment.rs`): **Comment** puts
them into the message field with their place in the file, **Side question** asks about them beside the session. The two buttons stay until
something else is selected, the message is written on or a press lands anywhere else.

**Files** (`panes.rs`) lists the project with a filter, and opens a file or shows it in its folder. **Changes** has every file
changed since the session's first checkpoint, or what isn't committed when there is none, each with its diff as git wrote it,
**Commit all** with the user's own message, and **Undo all changes in this session**, asked about first. Both are read again when the
session goes on.

A click on a file's name, in the list or after a turn, shows the [file](code.md#file-previews) in **Files** (`preview.rs`): text with
its colours, Markdown, pictures, a PDF's pages (the first 500), and the text, tables and pictures of Word, Excel and PowerPoint files
(`office.rs`, read by the web app's own reader in the host, `desktop/src/app-host/office.ts`), read again as the session changes it. The host reads it through the same
`code:preview-file` as the web app's window (`app:preview`, `desktop/src/app-host/preview.ts`). Pictures and pages are drawn away from
the window's thread, and a damaged file says that it can't be read. An AVIF picture is read by the page that draws [diagrams](#diagrams), so where
there is no web view it has no preview. A PDF's pages are drawn when they come near and let go when they are far. The panel is wider while a file is in it, as in the web app. Nothing in a file runs, and nothing outside it is loaded.

The overview has the project's [permission rules](code.md#permission-rules), with the editor Settings → Code has for the user's own
(`rules.rs`). The host alone knows what a rule is and keeps them (`app:rules`, `desktop/src/app-host/rules.ts`); a worktree has its
project's. They are read again when **Always allow** adds one.

**Share link…** at the foot of the overview makes a session's [read-only link](sharing.md#code-session-links), with the web
app's dialog (`code_share.rs`). The chats' thread strips the session and sends it, since only it reaches the account
(`session-link` commands, `web/src/lib/workspace/session-link-commands.ts`). Signed out, the dialog offers to sign in and goes on
once someone has.

A session is saved as a file from the foot of the overview, whole or fit to share, and a project's menu makes a new session from one. The
host reads and cleans the session by the web app's own code and shows the system's dialogs (`app:session-save` and `app:session-open`,
`desktop/src/app-host/session-files.ts`; [what a file holds](code.md#exporting-and-importing-a-session)).

**Skills** (`skills.rs`) lists every [skill](code.md#skills-and-slash-commands) the agent can use, each with a switch, and makes,
changes, imports, exports and deletes them. The host lists them (`app:skills`, `desktop/src/app-host/skills.ts`) and the model writes
one through the chats' `skill.draft`. One that is turned off is neither in the `/` menu nor run.

**Browser** is the project's [built-in browser](#the-built-in-browser).

### The built-in browser

The Inspector's **Browser** tab has the web app's tabs, address field, menu, find bar, history, downloads and site information
([code.md](code.md#the-agent-browser)). What a tab is, what the agent may do in it and what the user is asked are the main process's own
`desktop/src/code/browser.ts`; only the page itself is another one.
When the host starts again its tabs are gone, but what is typed in the address field stays; Enter waits until there is a host to open it.

| Part | Where |
| --- | --- |
| State of the panel, and what each button asks of the host | `browser.rs`, drawn in `browser_view.rs` |
| The pages: the system's web views, one for each tab, in one window, also while the panel is closed | `web_pages.rs` |
| Which addresses a website's page, and a window it opens, may go to by itself | `websites.rs` |
| Bringing sign-ins over from another browser (Settings, **Browser**) | `browser_import.rs` |
| Electron's `WebContentsView` and `Session`, played by orders to the app (`app:web`) and what it says back (`app:web-said`) | `desktop/src/app-host/web-view.ts` |
| The way out for websites | `desktop/src/app-host/web-proxy.ts` ([Websites in the native app](../operations/security.md#websites-in-the-native-app)) |

**Everywhere:** the user's own servers and the project's pages, with zoom, finding words and stopping. Such a page, a redirect or a frame goes only to
`localhost`, `*.localhost`, `127.*` or `[::1]`, or, on a page of the project, to another of its files; links on disk that lead out of the project
give nothing, nor do hidden files and data ([why](../operations/security.md#websites-in-the-native-app)). Downloads, the camera, the microphone and every other permission are refused, and nothing a page stores is kept. Where websites are off, one that is typed isn't loaded: the
tab offers to open it in the user's own browser. Where [the engine has to be set up first](#the-engines-sandbox-in-each-linux-package), it also leads to the switch for that.

The agent's browser tools are offered for these pages and, where they open, for websites, on each site that the user allowed. Where websites are off, the model is told nothing about them (`browserToolIn`, `agentBrowserHow` in `web/src/lib/browser/agent-browser.ts`). The host then refuses it
any other address, whatever it asks for. **Settings → Code → Agent browser** turns them off, and says there that websites open in the user's own browser.

**Websites,** for the user and the agent, open on macOS, Windows and Linux (2026-12-29, in no release yet; [what Windows doesn't have](../operations/security.md#switching-websites-on)). `WEBSITES` in `ngtr-native/src/main.rs` lists the systems and processors, in the [engine](#the-browser-engine) only
([what a line there does, and what is still open](../operations/security.md#switching-websites-on)). `NEURALGTR_NATIVE_WEBSITES=on` turns them on elsewhere for trying them, in an app from source only: a package drops it. When what websites keep can't
be stored, the app says so once.

**Two ways to show a page:** where the app has [its engine](#the-browser-engine), as its packages do, the panel's pages are Chromium's ([why](../project/decisions.md#2026-12-25-the-native-apps-browser-moves-to-chromium)). What follows is about the system's web view, which shows
the user's own servers and the project's pages where there is no engine.

Not there yet, or not on every system:

- Websites: downloads and permissions, which are all refused. The host has its half, and the [engine](#the-browser-engine) does them; the system's web view doesn't.
- Extensions: [built for the engine](engine-extensions.md) on macOS, and off. In the web view the background of one gets past the proxy ([why](../operations/security.md#websites-in-the-native-app)), and only macOS 15.4 and newer has them. The web views of Windows and Linux take none on a page that has a proxy, and a website never opens without
  one.
- The agent's `browser_snapshot`, `browser_eval`, `browser_network`, `browser_performance` and `browser_heap` need a browser's developer tools and aren't offered.
- macOS: muting a page, and how many places finding has found. Before macOS 14 no website can open, as the web view takes no proxy.
- Wayland without XWayland: the system's web view shows no page. The app's own are [the engine's](#the-apps-own-pages) there.

### The browser engine

`app/browser/` is Chromium without a window, in a program of its own: pinned in `chromium.json` by its SHA-256, with
`ngtr-browser` on top. It is Chromium 160's beta: on Linux, Windows and Macs with Apple silicon [our own build](https://github.com/NeuralGTR/cef-builds), which has H.264 and AAC for MP4 videos, and on Macs with Intel the CEF project's own, of the same sources, until ours is ready there. The app's packages have the engine (no release does yet); an app built from source starts it with `--engine`, and the app can [fetch it](#fetching-the-engine), which is off. It is made for macOS, Linux and Windows, and has
passed its tests in CI on all three, each on both processors: see [Linux and Windows](#the-engine-on-linux-and-windows) and [Macs with Intel](#the-engine-on-macs-with-intel). It is apart from
the app's workspace, as it needs Chromium to build and has the `unsafe` for calling it.

The app starts it and speaks with it over its own pipes. It opens no port, takes no options from its command line, and writes no log.

**On macOS the system keeps it to the proxy** (`lock.rs`), whatever Chromium, a page or a setting wants: no process of the engine can connect to anything but the proxy's port, open a port, or look up a
name. macOS gives a process one sandbox only, for good, so there are two. The engine's own process takes one of ours before Chromium is loaded, which also lets it start no program but Chromium's others,
open nothing in another app, and ask only four of the system's services, since others would connect for it: two that it doesn't start without, and those for copying and pasting and for whether the user allowed the
microphone. It can't change its own app either, where the programs are that it may start. A new Chromium that needs one more shows it by failing its tests; then `SERVICES` gets it, if it can't connect for others.
Those start outside it and take Chromium's sandbox as before; the one for Chromium's network part gets our rules at its end. Each process then tries two connections that must be refused, and ends when one
isn't. A process that Chromium would start without a sandbox isn't started: that is the one for notifications, which nobody gets here. On Linux and Windows there is no such lock yet, and the proxy setting alone decides.
What it isn't: a sandbox against somebody who has taken over the engine's own process. That one can still ask those four services for what they do, read and write the user's files, also where macOS starts programs when the user signs in, and start one of Chromium's programs with options of its choice.
It also chooses their environment, in which macOS can be told to load one more library into a program (`DYLD_INSERT_LIBRARIES`), and those programs start outside the lock. The hardened runtime refuses that: a small program of
the same kind loaded such a library without it and not with it. So **a macOS release of the engine needs `APPLE_SIGN_IDENTITY` for the lock too**, as `engine.mjs` signs with the hardened runtime only then, and [makes no release without it](#fetching-the-engine).

| Way | What |
| --- | --- |
| Standard input, one line of JSON each (`orders.rs`) | First what its pages are, the proxy, a folder and [the certificates of the user's own](#the-engine-on-linux-and-windows): without a proxy on this computer that asks for a password it doesn't start. Also what the user reads, for websites that are there in more than one language, and [the cookies of last time](#what-websites-keep). Also [extensions](engine-extensions.md#what-is-built) with what each had stored, which the app names only with `NEURALGTR_NATIVE_EXTENSIONS=on`. Then `cookies` (from another browser), `site` (what the app has of a site that is opened) and `site-again` (it couldn't be written down), `open` (with the HTML of one of the app's own pages), `say` (a text for one of those), `close`, `go`, `move` (back, on, again, stop), `size`, `focus`, `hide`, `find`, `zoom`, `mute`, a person's `mouse`, `wheel`, `key` (on a Mac with what it does to text, which is done only when the page has no use for the key) and `edit`, `compose` and `write` (input methods), `inspect` (the agent uses this page), `tools` (the developer tools), `save` and `drop` (a website's download), `allow` (the user's answer to what a website asked for), `sign-in` (the name and password for one, or none), `quit` |
| Standard output (`out.rs`) | Where a page is and whether it loads, its title, console and pointer, what was found and what was refused (with the `ask` of a page that couldn't be made), the developer tools' answers, websites' cookies for the app to keep, which site's data it wants (`site-wanted`) and what a site has now (`site`), what one of the app's own pages tells it (`message`), and pictures. A slow app gets fewer pictures, only the newest of each page. So it is with a page's title, pointer and caret, said 20 times a second at most, and a page gets 1,000 console lines a second |

- **One engine has one kind of page** (`rules.rs`): the user's own, websites, or [the app's own](#the-apps-own-pages). Each has its own proxy, so a website never shares one with a page that
  may reach this computer. A page of the user's own, and any page inside it, goes to this computer's addresses only.
- **Every page goes out through the proxy,** this computer's own servers too. What Chromium asks its maker for by itself is switched off: also what the
  fields of a form are for, whether a download is harmful (Safe Browsing), and whether the network has a sign-in page. Tests fail when it asks anyone for anything before a website is opened, or anyone but
  the website after that.
- **The developer tools do what is on a list** (`Pages::tool`): scripts, for which the host makes a world apart from the page's (`neuralgtr`), pictures, the left mouse
  button, text and Enter. Requests, profiles, memory, the accessibility tree and a second world for the agent's own scripts (`neuralgtr-agent`) are for the user's own
  pages only, and there only from when the agent uses the tab (`inspect`) until it no longer does. Each has a list of the details it may be asked with. Of their news
  the app hears five kinds (`heard`): requests, answers, their ends, and the parts of a heap snapshot. The headers as they were sent, with their cookies, stay in the engine. A script runs only in a world that was made for the page that is there; the page's own is refused. Nothing else gets through, whoever asks.
- **Refused in the engine itself,** and said to the app: downloads of the user's own pages, choosing files, the camera, the screen, every permission but the two below, passwords
  for the user's own pages, addresses that aren't web pages, and windows that open without a press. `alert`, `confirm` and `prompt` show
  nothing and answer no. Passkeys and printing are switched off, as Chromium would ask in a window of its own;
  a website that asks for a passkey all the same waits until its own time is up.
- **Nothing that Chromium would ask about in a window of its own is there for a page** (`ITS_OWN_WINDOWS` in `lib.rs`): a page over all other windows, the pickers for files, folders and colors, sharing, paying, signing in with another site's account or a wallet, another screen, and devices. A site finds
  that they are missing. The folder that a site has for itself stays, as nobody is asked for that.
- **Chromium looks up no name, and signs in nowhere by itself.** The proxy looks names up and judges the address, on every system. A website that asks for the account of the user's computer, as a company's may, doesn't get it.
- **Speech recognition, translation and naming a language aren't there for a page** (`NOT_OFFERED` in `lib.rs`). Chromium has speech written down by its maker's servers, and the user is asked for the microphone only: a yes
  to one site would send what is said to another company. The models for the other two would come from there too, and as the engine fetches nothing by itself, a page would wait for ever. Websites see that these are missing and go
  another way. Of the models that run on this computer (`LanguageModel`, `Summarizer`) Chromium says itself that there are none.
- **A website's download is held until the user says yes.** The engine writes it into one folder only (`browser-downloads` in the app's data), stops it there at
  once, and tells the app its name, address and size. The app asks with the system's save dialog, which offers the Downloads folder. After a yes the rest comes, and
  the file gets a name of the app's in that folder, never over one that is there; the app marks it as from the internet and moves it to where the user
  picked. A no, an error, or the page's end leaves nothing of it. A page asks once for each press or address of the user's, and about one at a time, so it can't
  go on asking after a no. Nothing is opened. The name in the dialog is made safe first (`safeFileName` in `browser-web-rules.ts`): no folder, nothing invisible, no leading dot, no
  name that Windows keeps for itself, and the ending always in sight. The dialog names the site that the download is from, also for a file that a page or a frame in it made (`downloadSite`), and says so when that isn't known.
- **A PDF is shown,** alone and in a page, by Chromium's own viewer, in processes that are locked as a page's are. It is searched as a page is, and its button for saving asks as
  every download does. A script in a PDF opens nothing, sends nothing and shows no box, and a link in one leads only where a page may go. The viewer is there for a PDF only: the engine takes no page
  to it, and Chromium lets none ask for it (`rules.rs`; tried on macOS). Its button for printing does nothing, as printing is off. The agent can't read a PDF's text there, is told so, and looks at it with a
  screenshot. A PDF that its server gives as a download is one.
- **A website may ask for the microphone, for reading the clipboard, for the place and to show notifications,** and waits until the app has asked the user in the system's own dialog, for that site only
  (`permissionAnswer` in `browser-profile.ts`). On macOS the system then asks too, the first time, whether the app may have the microphone. Only the page itself may ask, for one thing at a time, and a page that is left gets no late yes. A page inside it may not, nor
  one that the page hands its own right to: it would ask in the page's name. For the clipboard Chromium doesn't say who asks, so nobody may while the keyboard is in a page inside.
  After a question, the page can't ask another until the user does something, unless the answer was yes, so two sites that lead to each other ask once.
  Chromium would keep an answer for the site; the engine takes that back when the page is left, so the app decides each time. The user's own pages get none of it.
- **The place and notifications go through the app, not through Chromium.** Chromium would ask the system or Google for the place in its own name, and show notifications by itself, where nobody could say whose they are. So the engine
  gives the page itself other functions for them before its scripts run (`asks.js`): `navigator.geolocation`, `Notification` and what `navigator.permissions` says of the two. They only carry the question. The engine decides who may ask, by the address
  that Chromium has for the page, and only a page with a certificate or on this computer may. Pages inside a page, workers and Chromium's own ways stay refused.
  After a yes the app asks the system for the place (`place.find`), to about a kilometre. When the system doesn't say, the page hears that it wasn't found.
  A notification begins with the site's name, so a page can't pass for the app. The host looks at the user's answer again before each one, so a yes that was taken back counts at once. The engine takes ten a minute from a page.
  A press shows the tab. Notifications come only from pages that are open: there is no push from a site's server. On Linux, where Chromium can't read the clipboard without a screen, `navigator.clipboard` asks in the same way, and the host hands over the text.
- **A website learns no names of microphones, cameras and loudspeakers** before the user has let it have the microphone. Chromium's own check for that says yes to every page here, and no setting changes
  it. So the engine puts other functions into each page and each page inside it before the page's own scripts run (`inside.rs`). Until a yes they say what other browsers say then, that there is a microphone and a loudspeaker,
  and ask Chromium for nothing.
- **A website that asks for a name and a password itself** (HTTP authentication) waits until the user has typed them in a dialog of the app's (`dialog.sign-in`), or cancelled. It names the site, says when the
  connection isn't encrypted, and opens only for the tab in front. The engine lets the site of the page ask, or the one it is going to, not a picture or page inside it from elsewhere. How the site is reached counts too: one with a certificate is never named for a question that came without one. After a no the
  page can't ask again until the user does something. What is typed goes to the engine and to that site: not to the page, the agent, a log or a file. Chromium
  knows it until the engine ends.
- **A site whose certificate isn't valid isn't opened,** and nothing in a page comes from one. There is no way past it: Chromium's own page about it opens the site for some words typed on it, and a
  setting stops that, with a test that types them. The user is never named to a website by a certificate of theirs.
- **What pages keep is in memory** and goes with the engine, but for [what the app keeps of websites](#what-websites-keep). Chromium writes no log.
- **Pages that nobody sees are to be hidden** (`hide`). Chromium keeps about ten pictures, a page's open menu among them, and draws no menu when all
  of them are of pages that count as seen. The window hides them.
- **Pages that never stop saying things are stopped.** Titles, icons, console lines, frames and refused addresses can come faster than Chromium takes them. They wait
  in its memory and hold up the other pages. The engine looks at itself four times a second (`watch` in `engine.rs`): once its main thread
  has cost the others about two seconds in all by answering late, the page that says the most has its process ended, and with it those that say more than a quarter as much
  ([the rule, and when an honest page goes too](../operations/security.md#websites-in-the-native-app)). The console says why, and a stopped page can be loaded again.
- **MP4 videos play on Linux, Windows and Macs with Apple silicon,** which have our own build. Macs with Intel have the CEF project's, which comes without H.264 and AAC. `h264` in `chromium.json` says it for each system, and a test holds the build to it. Ours
  also plays HEVC where macOS can decode it; no decoder for it is in our files.
  They get our own build too [with Chromium 160](../operations/chromium-updates.md#the-steps), with the same formats. [Patents hold on them](#patents-on-video-formats).

#### Patents on video formats

H.264, AAC and HEVC are covered by patents in some countries. Our Chromium builds contain decoders for H.264 and AAC, and none for HEVC. No patent licence comes with
those builds, with NeuralGTR or with its source code: the AGPL covers the code, not other people's patents on a format. **Whoever distributes the builds, or an app that contains them, is
responsible for the patent licences that apply to them.** That holds for forks too. The CEF project's own builds come without H.264 and AAC; with them, MP4 videos don't play.

We ship these formats ([what was decided](../project/decisions.md#2026-12-27-the-switch-from-electron-begins)). That isn't a finding that no licence is needed.

#### What websites keep

A website's cookies outlive a restart of the app, so the user stays signed in. So can what it stores in `localStorage` and IndexedDB, [in the same way](#what-websites-store). Everything else (caches, workers, `sessionStorage`) is gone when the
engine ends, and so are cookies that a site made for one visit.

- The engine looks at its cookies every ten seconds, and once more before it ends, and tells the app all of them when one has changed (`keep.rs`). It asks through a page of its own that is never shown: Chromium's other way to them leads to a
  store on the disk. After a crash the last ten seconds are lost.
- The app seals them (XChaCha20-Poly1305) with a key from the system's keychain and writes them to `browser-cookies` in its data folder (`kept_cookies.rs`), as one file that is either the old or the new. The engine that starts next gets them
  in its first line, before a page opens. The window never has them, and the host only those of an import.
- Only websites' engine that was started last writes there, never that of the user's own pages. The next one waits until the last cookies of the one before are written. Clearing in Settings ends the engine, removes the file at once, and then says so.
- The app takes only what can be a cookie, and at most 10,000. When it can't write them down, it asks the engine for them again (`cookies-again`), every ten seconds until it can.
- Without a keychain, or with a locked one, none is kept, a file that is there stays as it is, and the app says so once, after the welcome when that is open (`welcomed` in `workspace.ts`). A file that this computer's key doesn't open counts as empty.
- Bringing sign-ins over from another browser puts them into the engine, and from there they go the same way.
- The user's own pages keep nothing.

##### What websites store

Some sites have their sign-in in `localStorage` or a database and not in a cookie. The app keeps these too, on this computer until the user clears them (the owner's yes to the Privacy Policy's sentence: 2026-12-29). **Without a keychain, or with a
locked one, nothing is kept,** neither this nor a cookie: nothing is ever written unsealed, sites forget their sign-ins when the app is quit, and the app says so once.

- **Reading** (`sites.rs`, `take.js`): shortly after a site changed something, the engine reads it in the page that is open, in a world of its own beside the site's scripts. The site can't find it, and it only reads. It opens only databases that are
  there, lets go at once when the site wants to change one, and stops after half a second or at 10 MB.
- **Telling the app:** the whole of the site's data, once a second at most and less often the more there is. When a site takes something out of `localStorage`, the app forgets all of the site's `localStorage` at once, until what is left has been read, and keeps its databases. When the server clears the site, all of it goes at once. A page is read once more before it closes, which can take up to 0.7 seconds.
- **After a site was left** for another one, however that came about, or its page crashed or was closed before it could be read, an empty page of the engine's at the site's address reads it, 0.2 seconds later and for 2 seconds at most, as nobody is there who would wait. So leaving takes no
  longer, also when the page hangs. When the site is opened again meanwhile, that page goes at once. Neither the site's server nor its service worker is asked for it. A service worker that still runs can see, for a moment, that a page of its site is there.
- **When a read fails** or comes too late, what the app has of the site stays as it was (since 2026-12-30; before that a change in a database could make the app forget the whole site). Of a database Chromium doesn't say what changed, so a sign-in that a site
  took out of one is still kept when that couldn't be read any more.
- **Putting back** (`put.js`): the first page of a site waits, 2 seconds at most, until the app has said what it has, and when that is something, up to 6 more until it is in, which only a slow computer needs. An empty page of the engine's at the site's address puts it in, before anything of the site runs, and sends nothing. If that
  fails or comes too late, what was put in by then is cleared first, and the site is left alone until the engine ends: nothing is put in, and what the app has isn't replaced.
- **Keeping** (`kept_sites.rs`): one file for each site in `browser-sites` in the app's data folder, sealed as the cookies are, with the site's address inside. The names are random, and a sealed list says whose they are. The app takes data only for
  sites whose address a page was at. When a new state can't be written, the old one goes too, so that nobody is signed in again after signing out.
- **Clearing** goes with the cookies.
- **Caches** are in the engine's memory only, so they are gone when it ends, also after a crash. A test looks for them on the disk.

| | Limit | Beyond it |
| --- | --- | --- |
| One site | 10 MB | It isn't kept |
| All sites | 200 MB, 500 sites | The ones not opened for the longest go |

Not kept:

- A database with something that can't be copied out, such as a key that the site made unreadable. Some banks and encrypted messengers have those, and ask again.
- What takes too long to read. What counts is the rows rather than the megabytes. An open page is read for half a second at most, which on a Mac's fast cores was enough for 30,000 small rows (3.5 MB) and not for 40,000 (4.6 MB), and on its slow cores not for 20,000. After it was left or closed
  there are 2 seconds, and 80,000 rows (9.3 MB) were read on the fast ones. Until then the app has the site as it was before.
- The last change of a page that hangs, or of a site that takes longer than 0.7 seconds to read, when the app is quit. When the engine itself crashes, what wasn't read yet: mostly the last second, and up to ten after a slow read.
- What a site inside another site's page stores.

**The host's side is off** without `NEURALGTR_BROWSER_ENGINE=on`. Only an app that starts an engine, its package's own or one named with `--engine` or `--fetch-engine`, sets it for its host, and it drops one from the user's environment.

- `code/browser.ts` and `web-view.ts` stay as they are for the system's web view. `engine-pages.ts` turns their orders into the engine's, and
  what the engine says into what a web view would have said. The agent gets its snapshot, script, console, network, performance and memory tools with it.
- The app carries the messages: the notice `app:engine` has an engine to start, an order for it, or which page is which tab's. The call `app:engine-said`
  brings back what it said, or that it ended.
- **The user's own pages have a proxy of their own** (`own` in `web-proxy.ts`). It reaches what they reach in the Electron app, and gives out the
  project's files under a site made up for each page (`http://p-<random>.project.invalid/`), by the rules of `page-files.ts`: what pages are made of, and
  nothing hidden. The site isn't under `localhost`, as many dev servers let any page there read what they have; the engine still counts it as safe, so such
  a page may use what browsers keep for `https`. That name is replaced by the file's address in all that is said about the page.
- When an engine ends, its tabs say so, and the next address one goes to starts another.
- **The app's own pages** may get a third engine ([below](#the-apps-own-pages)). The host only starts a proxy for it, which refuses this computer and its network as the one for websites does.

**In the window:**

- `ngtr-engine` starts the engine without the user's environment, as Chromium reads some of its options from there, and with a folder of its own that only the
  user may read and that goes with it. It checks what comes back, as strangers' pages run in there: a message or picture of a size that can't be ends the
  engine, and so does not reading its orders.
  When the system can't even load the engine, as a library is missing or too old, the page says so and names the likely ones.
- `engine_pages.rs` in `ngtr-app` carries the messages beside the window, so a slow engine never holds the window up. At most 16 of an engine's messages wait for the
  host's answer, and until then no more is read from it, so what a page says can't hold up what the user asks of the host. The window gets a picture that
  Everglass shows (`Live`) and a way to tell the page what a person does; `engine_input.rs` puts that in the engine's words. The browser's own keys,
  such as **⌘L**, are the app's before they are the page's. **⌘T** and **⌘W** open and close the browser's tabs while an engine's page has the keyboard,
  and Code's session tabs otherwise.
- A page is in one window at most, the one that shows it. The others are hidden and have the size the host gave them, so the agent goes on in them as before.
- The engines end with the host, and with the app, which waits for them before an update may change its files.
- Pictures come as plain pixels, so far. Memory shared with the graphics card comes later.

To try it, after building the engine and the host:

```bash
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data <folder> --engine "$PWD/browser/build/ngtr-browser.app/Contents/MacOS/ngtr-browser"
```

`test/engine.test.mjs` tries the engine, `test/ordinary.test.mjs` that pages which do nothing wrong stay whole beside others that flood, `test/host.test.mjs` the app's browser tools on it through the host, with the window played by the test, and
`test/window.test.mjs` a person's steps on a page in the app's window, with the real host, which crashes in the middle.
`test/python.test.mjs` runs the page for Python with a made-up Pyodide. `test/pages.test.mjs` has [the app's own pages](#the-apps-own-pages) in
[the whole app](#the-whole-app-without-a-screen); it runs on Linux, Windows and Macs with Intel in `browser-engine.yml`, which `ci.yml` calls for Linux.
`test/proof.mjs` runs [the proof for websites](../operations/security.md#websites-in-the-native-app) on the engine. `ci.yml` does all the
others on macOS, the proof also when another failed.

```bash
(cd desktop && npm run build) && (cd app && cargo build -p ngtr-native --example engine_host)   # for window.test.mjs; needs `npm ci` in desktop/ and web/
(cd desktop && npm run web) && (cd app && cargo build -p ngtr-native --example whole)   # for pages.test.mjs, after the line above
cd app/browser && node scripts/build.mjs && node --test --test-force-exit test/*.test.mjs   # needs cmake and ninja; fetches Chromium once (145 MB)
```

#### The engine in the package

The first release has the engine in the app's package ([decision](../project/decisions.md#2026-12-27-the-switch-from-electron-begins)). The app starts it from there and never fetches one. It lies in `browser` in the app's
`resources`, the same on every system:

| | Folder |
| --- | --- |
| macOS | `NeuralGTR.app/Contents/Resources/browser/`, with `ngtr-browser.app` in it |
| Windows | `%LOCALAPPDATA%\Programs\NeuralGTR\<version>\browser\`, with `ngtr-browser\ngtr-browser.exe` in it |
| Linux | `/usr/lib/neuralgtr-native/resources/browser/`, with `ngtr-browser/ngtr-browser` in it |

Beside it are `licenses/`, and `files.txt`: a line for each file with its SHA-256, its size and whether it runs. `app/packaging/engine-files.mjs` makes all of it for a package's script:

1. `putEngine(resources, arch)` builds it, or takes [the one built for this run](#the-engine-in-ci), and lays it out. On a Mac it signs it too, as the lock needs it. On Windows every `.exe` and `.dll` of it that has no valid
   signature is then signed with the app's own certificate, and the package isn't built while one has none (`windows-signed.mjs`), nor when the three files that Chromium's starter compares are signed with different certificates. A package that can't have an engine isn't built.
2. `listEngine(resources)` writes the list and gives the variable that the program is built with (`NGTR_ENGINE_FILES`). Nothing in the folder may change after it. With `APPLE_SIGN_IDENTITY` it refuses an engine in
   which a program lacks the team's signature or the hardened runtime.

- **Each start:** the app reads every file and starts the engine only when all of them are as they were packed and no other lies there. That takes 0.10 to 0.12 s on a Mac with Apple silicon, 0.15 s on its slow
  cores. On Windows the files are held open while the engine runs. Whose the files are isn't asked, as with a fetched one: who may write there may replace the app too.
- **When one was changed,** no engine starts, no page opens, and the panel says to install the app again.
- **A package without the folder** has the system's web view as before, for the user's own pages. No website opens there.
- **The real path:** macOS' lock goes by it, so the app finds it out first. It may have been started through a link.
- **Inside another app Chromium took that one for its own** and never got ready, so the engine now tells it which is right (`main_bundle_path`). A test starts it that way.

**Status (2026-12-27):** on macOS the finished engine was laid into a made-up app, signed for this computer only, zipped and unpacked. The app's signature held, the engine passed its tests there, and a changed file was refused.
It makes the `.zip` 156 MB larger, and the `.dmg` 119 MB, which is compressed with `ULMO` for that. The packages' scripts take it now. On
Windows both packages were built with it, and it loaded a page there (2026-12-27); they are 198 and 217 MB. On Fedora, on ARM, the engine built for the packages loaded a page with only what the `.rpm` asks for, and in a container
without user namespaces it refused. On Arch, on x64, no library was missing. In CI the engine started from a package of every system (2026-12-29); on Fedora and Arch only its refusal is tried. **No package with a developer's signature was tried yet.**

**What tries it:** `--check` starts the package's own engine and has it load an empty page. It says `engine: yes`, or `none`, `damaged`, `ended`, `crashed` or `late`. `try.mjs start` expects a yes unless `NGTR_TRY_ENGINE` says
otherwise: `none` for packages without one, `there` for the app for Intel on a Mac with Apple silicon, which can't say how it runs, and `ended` in the containers of Fedora and Arch, which give Chromium no sandbox, so that the engine has to refuse. So **on Fedora and Arch only the refusal is tried in CI**.
GitHub's Mac with Intel starts the package for Intel. On a Mac `try.mjs changed` also changes a file of the engine, which must then not start. There the app is tried with 256 open files at most,
as the Finder starts it: the first version, 0.7.0, held more than that open, so its browser started from a shell and not from the Finder.

##### The engine in CI

`native-system.yml` (for one system) and `desktop-builds.yml` (for all) call `engine-parts.yml`, which builds the engine once for each system and processor, on the machines that make the packages, and for Macs with Intel on one of those. The jobs have no secrets.

- **Chromium's archive** is checked against its SHA-256 in `chromium.json` before anything of it is unpacked.
- **Only this run's engine is taken.** `engine-part.mjs` packs it, unsigned, and its SHA-256 goes on as the job's result, not beside the file. The package's script refuses another file, and one without a hash.
- **It is signed where the package is made,** with the app's own certificate.
- **A release needs the engine's own tests too,** passed on the same commit ([In a release](#in-a-release)).
- **How long it takes** (2026-12-27, one run, the whole job): Linux 3 minutes, a Mac with Apple silicon 3, Windows 6 on ARM and 7 on x64, a Mac with Intel 15, of which 13 are the build.

##### The engine's sandbox in each Linux package

Chromium locks each website in with user namespaces. Not every system and package gives them, and **without them the engine doesn't start** (`app/browser/src/linux.rs`); Chromium itself would end too. There is no switch around it.

| Package | Has the engine | Why |
| --- | --- | --- |
| `.deb` | Yes, with an AppArmor profile (`app/packaging/linux/apparmor-browser`) | Ubuntu since 24.04 gives them only to programs with a profile, which names the program by its path. The package installs it as `/etc/apparmor.d/neuralgtr-native-browser` where `/etc/apparmor.d/abi/4.0` is there, as Chrome's does; older systems can't read it and don't need it |
| `.rpm`, Arch | Yes | Fedora and Arch give them to every program. The path is the same, so a profile could be added. Arch's package is made from the `.deb` |
| AppImage, `.tar.xz` | Yes. Where the system wants a profile, once the user set it up | They lie at another path on each computer and install nothing. See below |
| Snap | Yes | A classic Snap runs under a profile of `snapd`'s. With it Ubuntu gives them: `native-builds.yml` started the engine in the Snap with Ubuntu's rule on (2026-12-28) |
| Flatpak | Yes, outside of the Flatpak, once the user set it up | Flatpak's own filter forbids them to everything in it. So a copy of the engine runs on the computer itself. See below |

The profile allows the engine's two programs one thing more than others have, and takes nothing from them. `browser-engine.yml` runs all of the engine's tests under it on Ubuntu, with Ubuntu's rule on. They passed, on x64 and ARM (2026-12-28).

**An AppImage or archive on Ubuntu** (`locked.rs` in `ngtr-system` and `ngtr-native`). A profile names a program by its path, and one for a file in the user's home would give what it
allows to any program that puts itself there. So the profile names a place that only root writes to:

1. The app asks at its start whether to set the browser up, and says what that does. A no is kept. **Settings → General → Built-in browser** does the same later, and undoes it.
2. After a yes the system asks for the password (`pkexec`), and root runs one script, `app/packaging/linux/engine-root.sh`. The app has it built in and hands over its text, not a file that could be changed.
3. The script goes on only where nobody but root can write to `/opt`. Root gets the engine's files from the app, as it can't read an AppImage's. It unpacks them into a new folder and checks them against the list whose SHA-256 the app was built with. One
   file more, one less, a link or a changed one, and nothing is installed.
4. The folder becomes `/opt/neuralgtr-native-browser`, and `/etc/apparmor.d/neuralgtr-native-browser-own` the profile for it. The app uses that copy from its next start, and checks it before each start as it does the one in its package.

- **An update of the app that changes the engine asks again.** An older copy in `/opt` is never started; until then websites open in the user's own browser.
- **What it opens to other programs** is what the `.deb`'s and Chrome's profile do: a program of the user's can start the engine, but not replace it.
- **Uninstalling:** turn the switch off first. The files in `/opt` and the profile stay otherwise, and do nothing by themselves.
- **It is asked** where websites open (`WEBSITES` in `ngtr-native`).
- **Tried:** the script with made-up files. `native-builds.yml` sets up a real engine on Ubuntu with its rule on, starts it and takes it away.
  **Passed on 2026-12-28** (`5ad1ab83`) on both processors, with what it has to refuse: an `/opt` that others can write to, and another list of files than the engine's.

**A Flatpak, on every system.** The same question, script, list and place in `/opt`, with these differences:

- **The engine runs outside of Flatpak's sandbox,** with the rights of the user's other programs, as the `.deb`'s does. The question says so. Chromium locks each website in as it does in the other packages.
- **The app reaches the computer through `flatpak-spawn --host`** (`outside` in `ngtr-system`), which the Flatpak may use for Code's commands anyway: once for the password question, and then for
  [the starter](#starting-the-engine-from-a-sandbox) beside the engine. `/opt` and `/tmp` have the same path on both sides.
- **The profile is installed only where the system wants one,** by the same setting that the engine looks at (`kernel.apparmor_restrict_unprivileged_userns`). Everything else is checked everywhere, and the engine's own look at its sandbox still refuses.
- **The Flatpak's own copy is never started.** Until the setup, the app has no engine.
- **Uninstalling the Flatpak leaves the copy in `/opt`:** turn the switch off first.
- **Why not `zypak`:** browsers in a Flatpak load that library into Chromium, which replaces Chromium's sandbox with one of Flatpak's. Pages then belong to a process of Flatpak's, where the engine can't stop a single
  one, as its guard against loud pages has to (`app/browser/src/hold.rs`), and Chromium would have to be told that it is locked in as usual.
- **Gaps:** where `/opt` is a link, as on Fedora Silverblue, the setup refuses and says why. Where the computer has no `pkexec`, or not at its usual place, as on NixOS, nothing is offered. Websites then open in the user's own browser.
- **Tried:** the script with made-up files, on macOS. `native-builds.yml` sets the real engine up from inside the Flatpak, with Ubuntu's rule off and on. It loads a page, the app is killed while a page is held
  (`app/packaging/flatpak-engine.mjs`), and [the proof for websites](../operations/security.md#websites-in-the-native-app) runs from inside.
  **All of it passed on `a147daf2` (2026-12-28), on both processors, with Ubuntu's rule off and on:** an `/opt` that is a link was refused, the engine was set up and the app loaded a page in it. After the app was killed nothing of the
  engine was left, the held page neither, and no request of a website reached the computer or its network.

##### Starting the engine from a sandbox

An app that is in a sandbox of its own, as in a Flatpak, has to start the engine outside of it, where it has neither the engine's process nor its group and can't end them. For that there is a small program that lies beside
the engine, `ngtr-engine-starter` (`starter.rs` in `ngtr-engine`), and `Engine::start_through`, which takes the command that starts it. The app asks for that with `Engines::packed_through`, after the same check of the files as for every packed engine. It is in every Linux package, as all of them put the same files into `/opt`, and [the Flatpak](#the-engines-sandbox-in-each-linux-package) uses it.

- **It takes no arguments,** and starts only `ngtr-browser` beside itself, in a group of its own and with nothing of the environment that it got.
- **The folder it is started in is the engine's,** so its path has to be the same inside and outside.
- **A pipe ends the engine.** It takes the place of the starter's errors, so the engine doesn't get it. Its end, also when the app is killed, gives the engine 6 seconds to end by itself. One byte ends it at once. A signal
  to end (`SIGINT`, `SIGTERM`, `SIGHUP`) does the same as the end of the pipe. The whole group goes with it, also pages that are held.
- **When the starter is killed,** the app closes the engine's input, which ends it. A page that was held at that moment could stay.
- **Tried** on macOS with a stand-in for the engine: orders, a crash, an engine that doesn't listen, an app that is killed, a starter that is killed. On Linux it was tried with the real engine through `flatpak-spawn`, from the Flatpak: a start, and an app that is killed while a page is held (2026-12-28).

#### Fetching the engine

The app can also fetch the engine when a page first needs it. **That is built and off,** and stays so: an installed app refuses the option. It takes the option
`--fetch-engine` and a build that knows where to fetch from (`NGTR_ENGINE_FROM`). There is no address yet, so no build of ours can do it. Only macOS on Apple
silicon has been tried, against a server on the same computer.

`app/packaging/engine.mjs` packs what `app/browser/scripts/build.mjs` has built, for the system it runs on:

| Part | Holds | Size on macOS | Changes with |
| --- | --- | --- | --- |
| Chromium | The files of the CEF project, or of our own build | 120 MB, 360 MB unpacked | A new Chromium |
| Engine | `ngtr-browser` and its helpers | 0.4 MB, 3 MB unpacked | Each version of the engine |

Each part is a `.tar.zst` that begins with a list of its files, with the SHA-256 of each. The script also writes the **pins**: the version, size and SHA-256 of both parts
and the SHA-256 of their lists. A package's build puts them into the program (`NGTR_ENGINE_PINS`), so an answer of the server never decides what is right.

```bash
node app/packaging/engine.mjs --trial                                 # for this computer only, into app/packaging/build/engine-trial/; needs cmake and ninja
node app/packaging/engine.mjs                                         # a release, into app/packaging/build/engine/; on macOS with APPLE_SIGN_IDENTITY
NGTR_ENGINE_FROM=https://<address> node app/packaging/mac.mjs arm64   # a package that can fetch it; without the address it can't
```

A package takes only an `https` address, and only pins that were made from the engine's sources as they are now and signed by the same identity. So an old Chromium can't slip into a new
package. **A release on macOS is refused unless it is signed as the lock needs it.** Without `APPLE_SIGN_IDENTITY` the script stops before it builds anything. At its end it unpacks the finished archives and asks
`codesign` about each program and library in them (`engine-signed.mjs`). There are no pins when one of them:

- isn't signed with a Developer ID of that team, or was changed since;
- lacks the hardened runtime;
- has an entitlement it doesn't need. The GPU, Renderer and Plugin helpers may have `allow-jit`, and the main program the microphone's;
- holds code for several processors, as `codesign` shows only one of them, or can be run and isn't a program that macOS checks.

`--trial` makes an engine that nobody signed. It says so, and so do the names of its archives and its pins (`"trial": true`). A package's build takes no such pins, and an app
made for a package doesn't use them if it got them another way. On Windows only `--trial` works until something signs the engine there. Linux signs no programs, so a release there is what its pins say.

To try it with a server on this computer, build `ngtr-native` with both variables yourself; the `pins` in the file are what the second one gets, on one line.

`ngtr-fetch` does the rest, in the folder `browser-engine` of the app's data:

- **Download:** over `https` only, with plain `http` for a server on this computer. It goes on where it was cut off, also after the app was closed. It waits on battery and on a
  metered network until the user presses **Download now**. A Mac tells that of a phone's hotspot, Windows and NetworkManager of any network marked so; behind a VPN it may not be seen.
  The panel shows how much is there, and **Cancel**. After a cancel nothing starts it but **Try again**, whoever asks for a page. So it is
  when the server gave a wrong file or has none, as each new page would fetch it again. A server that keeps cutting the line, or is slower than 2 KB a second, is given up.
- **Check:** the size and SHA-256 of a part are right before anything in it is read. What doesn't match is deleted.
- **Unpack:** only files and folders that the part's list names, each with the size and SHA-256 in it. Links of any kind, absolute paths, `..`, names that Windows keeps for
  itself and names that differ only in case are refused. It goes into a new folder that gets its name when it is whole.
- **Each start:** every file is checked again, and that no other is there. On macOS and Linux the folder and all in it have to be this user's, and nobody else may write there. On
  Windows the files are held open while the engine runs, so nobody can change them. What isn't right is deleted and fetched again.
- **Update:** a new version is fetched beside the old one, which goes when the new one has started.

**What macOS lets the engine do.** macOS asks which program is responsible for another. For the engine and most of its helpers that is the app that started it, although it has a name and signature of its own. A
trial with a small program, signed otherwise and started the same way, had what its starter had been allowed: the screen, accessibility and the microphone. So **what
the user allows the app counts for the engine too.** Three things hold a website back: Chromium's sandbox around the page, what the engine refuses, and the app's question before a site gets the microphone. The engine's main process
is only kept from the network and from starting programs, so whoever took that over could look at the screen once the user has allowed the app that. macOS has a way to start a program that answers for itself, but not a public one, and the app doesn't use it. The words
macOS shows for the microphone are in the engine's app too, in every language of the app's (`desktop.permissions.microphone`), as macOS ends a program that listens without any. With the hardened runtime macOS may also want the entitlement
`com.apple.security.device.audio-input` of the engine itself before it asks, so a release signs the engine's main program with it, and no helper. **No website was let listen on a Mac yet.**

**Not done, or not tried:**

- Windows and Linux: the code was type-checked for both on x64, and has never run there. Open questions are Chromium's sandbox reading the app's data folder on Windows, and on Linux an
  AppArmor profile for a program in there.
- The engine is signed on macOS when `APPLE_SIGN_IDENTITY` is set, but not notarized, and nothing signs it on Windows. With the hardened runtime it was tried without a developer's
  signature only: it works, its lock included, when just the GPU, Renderer and Plugin helpers may compile code while they run. That trial had to allow libraries of other signers, which one
  developer's signature on everything should make needless.
- A release of the engine has never been made: that takes the signing identity. Its check was tried on small programs and on a trial build of the engine, which it refuses, and an app of another
  maker passes it for the signer and the hardened runtime.
- Another program of the same user can still change a file after the check on macOS and Linux, and Chromium starts its helpers from there for as long as the engine runs. On Windows it can
  put a new file beside the program, such as a DLL. It could as well change the app's own data. That the files are the user's isn't checked on Windows, where the app's usual data folder is the user's alone.
- When the agent needs the browser while the panel is closed, nothing tells the user of the download.
- The [Privacy Policy](web.md#terms-and-privacy-policy) has to name the server before this is turned on, and every other one that it sends the app on to. They see the IP address, `NeuralGTR-Native`, and
  the file's name with the engine's version, the system and the processor. No account and no id is sent.

#### The engine on Macs with Intel

**Status (2026-12-29): everything passed in CI** (`884c779e`): 86 of the engine's tests, with 7 that are for other systems, the ordinary pages, the host's, the app's own pages, the window's and both proofs. What follows is how it got there. On `866a2452` (2026-12-28) 80 of the engine's tests passed on GitHub's Mac with Intel and two failed, both about what an extension stored. The host's, the app's own pages, the window's and both proofs passed. With what is said here
the two pass.

- **What an extension stored reached the app too late.** Our script in its background waited 200 ms with a timer before it said what had changed, and there that timer took 12 to 20 seconds. Chromium gives processes without a page to show macOS's lowest priority, which is probably why. The script now says a change at once, and the
  engine lets it say the next one 200 ms later (`first.js`, `Hears`). Slow looks at the computer's processes, which were taken for the reason before, take a second at most.
- **An extension's own timers are that late there too.** That is open, and so is what a higher priority for them would cost.
- **A background that works without end** was ended in two runs. In the third it was gone without a word of the engine. Its loop begins after a timer, and Chromium ends a background that does nothing for half a minute, so it may never have begun. That is being tried.
- **Eight loud pages weren't stopped in time** in one run of three. The thread that holds them now [comes before them](../operations/security.md).

Closed since `5ad1ab83`, where four failed too: a site was opened without what the app had kept of it, as putting that in took over two seconds, and a test took the processes that Chromium keeps ready for those of pages.

`chromium.json` has the CEF project's own build for them, which needs macOS 13; the app asks for 13.5. CEF makes one of Chromium 160 too. Its code is the same as on Apple silicon, the
system's lock included. A Mac with Apple silicon can link it, but not run it without Rosetta.

`browser-engine.yml` has GitHub's Mac with Intel (`macos-26-intel`), where the engine's tests, the host's on it, its pages in the app's window and the proof for websites run. Websites open
on those Macs too (`WEBSITES`), as the engine's tests, the lock's and both proofs pass there (2026-12-29). MP4 videos don't play there until our own build.

**It stays out of `ci.yml`,** as the one exception among the systems (2026-12-29). A run takes about 41 minutes there, where all of CI should take about five, and it isn't known to be steady: it passed whole on 2026-12-29, but in the full run before loud pages weren't all stopped in time, and a text of 32 MB didn't reach the app within 20 seconds. Pull requests that change the engine
and runs by hand still try it. It joins when it passes again and again, and a run is short enough.

#### The engine on Linux and Windows

**In `ci.yml`: Linux, on x64 and ARM** (2026-12-29), after five full runs in a row that passed on both. `ci.yml` calls `browser-engine.yml` with the systems that belong there, so each system's steps are written once. Pull requests start the workflow by itself for Windows and Macs with Intel. Windows joins, by a word in that list, once it passes as steadily.

**Status (2026-12-28): it passed on Linux and on Windows, on x64 and ARM** (on `a147daf2` and `866a2452`, with the extensions' tests on Linux and the profile for Ubuntu, the host's tools and the proof). On Windows on x64 a page that [sets short titles without end](../operations/security.md) held up another for up to 14.8 seconds; what was done about it was tried there alone, not with all tests.
On `27a2754f` (2026-12-27) all four had passed. What follows is how it got there. The workflow **Browser engine on Linux, Windows and Intel Macs** (`.github/workflows/browser-engine.yml`) builds and tries it on x64 and ARM: by hand, and on
pull requests that change the engine. In its second run 35 to 37 of its 41 own tests passed on each of the four machines, and two to four failed. Pages are in Chromium's sandbox on Linux, the engine's pages in the app's
window passed everywhere, and the hostile page reached nothing on the computer or its network on three of them. On the fourth, Ubuntu 26.04 on x64, it never got to its end. What was found then, and what was done about it:

- **On Ubuntu 26.04 a page's process was ended as soon as it logged a line.** The engine had Chromium's log go to `/dev/null`. The newer C library asks first whether that is a terminal, in a way that Chromium's sandbox doesn't know. The
  log now goes where no file can be. This is also what stopped the hostile page and a page with an MP4 video.
- **On Linux something of a website or its cookies was in the engine's folder** after half a minute, the test said. It was a checksum of Chromium's own, as the third run showed (below).
- **Windows still asked `redirector.gvt1.com` for a dictionary.** In a new profile there Chromium adds the first of the user's languages by itself. All of them are now on its list of those that are never loaded.
- **Windows left the engine's whole folder** when one file in it was still open. Now all others are removed, and the test names what is left.
- **A project's own page never opened on Windows,** in the Electron app's browser too: its address was read as a path with the drive in the wrong place (`browser-rules.ts`).
- **Two tests asked for more than they were about:** on Linux memory that a flood of titles once needed isn't given back, but it doesn't go on growing; on Windows on ARM another page answered after more than ten seconds while eight were flooding.

On `5ad1ab83` (2026-12-28) Windows on ARM passed. On Linux a background of an extension wasn't ended ([Extensions](engine-extensions.md#the-lock-on-linux)), and on ARM a page that wrote lines went on ([Security](../operations/security.md)). One more there was the test's: the empty page that each new one begins with is one step back in its history
only when it was there before the next was asked for, so the test counted 1 or 2. Nothing that a site stores was lost or came twice. On Windows on x64 three engines in a row, which had lived for less than a second, didn't end within their five seconds and were ended by their own guard, with 1. All they had to tell the app was told before that. Why isn't known: the engine
now says what it still waited for.

In the third run (2026-12-27) 36 or 37 of 41 passed on each machine, the hostile page reached nothing on all four, and nobody was asked for a dictionary any more:

- **No cookie was on Linux's disk.** The test looked for four digits, and Chromium's checksum of one empty setting begins with them on every computer that has no id, as all with Linux. It now looks for words.
- **Linux keeps up with each flooding page alone,** which the test took for impossible. Pages' processes now wait there too while the engine is behind.
- **Windows stopped honest pages** (closed as far as tried on a Mac): one with 100 frames while it opened, and a busy one beside it ([Security](../operations/security.md)).
- **Open on Windows:** some of Chromium's databases stay in the engine's folder, as its own process still has them open when it removes the rest. The app removes them after it, and when it is gone too, at its next start. The cookie test found no cookie and no site's name in the folder on Windows. And
  on x64 an engine ended with 1 instead of 0 once, which it does when it takes over five seconds; why isn't known. A test of the host's compared a short folder name of Windows with the long one.

In the next run (2026-12-27) 39 of 40 passed on Linux, on x64 and ARM, with the host's tests and the hostile page's proof. One failed on both: pages that were told to stop didn't end. The engine now ends their processes from outside
([Security](../operations/security.md)). Windows on x64 passed all. On ARM two tests found no page that was held, though the engine had been behind for seconds: each look started PowerShell anew, and one took longer than the whole flood. Now one program looks all
the time and says how many pages it found, how many were held, and how long each look took.

In the first run, before those:

- **Linux asked `redirector.gvt1.com` by itself.** Chromium gets dictionaries for spelling from Google where the system has none for it, as soon as it starts. The engine now writes into Chromium's settings, before it
  starts, that there are no languages to check, on Linux and Windows. So nothing marks misspelled words on a page there.
- **Linux asks nobody but for the microphone.** Without a screen, Chromium says no by itself to reading the clipboard, places and notifications. The engine asks for these in its own way (`asks.js`).
- **Windows' keys had no place** (`KeyboardEvent.code` was empty): Chromium counts them in its own way, not as Windows' messages do.
- **Linux had a line in Chromium's log,** though the engine sends the log nowhere. It now says so in the environment too, which all of its processes read. Whether that was the reason isn't known.
- **Windows left the engine's folder,** as other processes still had files in it open. The engine now tries for two seconds, as the app does.
- **Linux's engine plays nothing itself** (2026-12-29). Its lock keeps it from the system's sound service, through which one that somebody took over could hear the microphone and other programs. So Chromium gives what a page plays to the
  engine (`sound.rs`), which hands it to the app: 48,000 moments a second, left and right, in pieces of 20 ms, and an empty piece once it is over or the page is muted. An app that is slow gets the last half second, as what is late is worse
  than a gap. The app plays each page by itself (`Heard::Sound` in `engine_pages.rs`, Everglass's `play_live`), straight from the thread that reads the engine. Half a second waits at most, it begins once 80 ms are there, and what waits is
  dropped when the page is muted, closed or gone. Nothing of it is kept or goes to the host. The program without sound ([packages](#web-pages-and-sound)) stays silent. A test in CI has a page play a tone and counts its waves, and one with
  made-up pieces shows what the app plays and when it ends. On macOS and Windows Chromium plays by itself. On macOS a trial in CI asked the system who was playing (2026-12-29): the engine's helper while a page played a tone, and nobody before that or once the page was muted.
  **How late it is** (measured 2026-12-30 in CI, on x64 with PulseAudio): about 0.1 s behind the page's own clock, at the start and after ten seconds. After the app was held up for a second it stayed 0.5 s behind, which shows in a film. So when
  more than 0.1 s waited through a whole half second, the app now leaves out the oldest of it and keeps 0.06 s: 0.1 s behind again, for one short jump in the sound. A loudspeaker that takes much at once gets all of it, as then little waits in between.
  **CI hears it end to end** (`engine_sound.mjs`, in `browser-engine.yml` on Linux): the app's real window with the real host, one press on a page while another window has the keyboard, and a loudspeaker that nobody hears. It counts the tone's waves on both sides, looks for gaps, checks
  that the app alone plays and that the engine reaches no sound service, that it is never more than 0.15 s behind, and that a muted or closed page is silent. The same app without sound has to stay silent.
  **Not tried yet:** PipeWire, a real loudspeaker with a person listening, and the app itself in the Flatpak, the Snap or another package ([their way to the sound service](#sound-on-linux) has a trial of its own).
  **The microphone stays a gap on Linux:** a site can ask and the user can say yes, but behind the lock Chromium reaches no real microphone.
- **The machines have no microphone,** and Chromium tells a page so without a question. Their build has Chromium's made-up one (`scripts/build.mjs --made-up-devices`), with which a release can't be built.
- **The tests looked in the wrong place** for pages' processes on Linux, where Chromium makes them from another one, and read files on Windows that Chromium locks. So the sandbox on Linux isn't shown yet.

A system joins the engine's job in `ci.yml` once it passes there.

`scripts/build.mjs` makes the folder `build/ngtr-browser/`, with Chromium's files beside the program.

| | Linux | Windows |
| --- | --- | --- |
| Program | `ngtr-browser`, which finds `libcef.so` beside itself, and `ngtr-browser-helper` for Chromium's other processes | `ngtr-browser.exe` is Chromium's own starter (`bootstrap.exe`). It loads the engine, `ngtr-browser.dll`, and gives it the sandbox. The other processes are the same program. At each start it ends at once unless itself, `ngtr-browser.dll` and `chrome_elf.dll` are all signed with the very same certificate, or none of them is (read in CEF's source) |
| Sandbox | User namespaces, set up by Chromium. Where the system doesn't allow them the engine says so and doesn't start (`linux.rs`). Ubuntu since 24.04 allows them only to programs with an AppArmor profile ([what each package does](#the-engines-sandbox-in-each-linux-package)). The administrator's `chrome-sandbox` isn't used | The starter's. Without it the engine doesn't start (`windows.rs`) |
| Pipes | Taken away from the usual places before Chromium starts, so its other processes have none of them, as on macOS | The same. The first handles stay open, as Chromium noted their numbers when it was loaded |
| Environment | `HOME` is the engine's own folder. Without one Chromium would take `/tmp`, and trust certificates that anyone on the computer puts there. `CHROME_LOG_FILE` is a place where no file can be. With `/dev/null` a page's process was ended on Ubuntu 26.04 as soon as it logged a line | `TEMP` and `TMP` are the engine's own folder, and `SystemRoot` the system's |
| Screen | None: `--ozone-platform=headless`, so it can't see or type in other programs through X11 | It opens no window; a test looks for one |
| Keys | X11's numbers | The keyboard's own, with `0xE000` for those that came after the first PC |

- **Certificates of the user's own** are what the user, their company or a developer (with `mkcert`, for one) added to the system, or told it not to trust:
  - **On macOS the app reads them** and hands them to the engine at its start (`ngtr-engine/src/trust.rs`), as the lock keeps the engine from the service that knows them. It goes by the rules of Chromium's own reader: the user's
    settings before the computer's, and only those for all websites. One for a single program, a single website's name or mail only isn't handed on, neither a yes nor a no. When the settings can't be read, or the system takes over five seconds to give them, the engine doesn't start and the page says why.
    A change counts from the engine's next start.
  - **The engine takes them once**, in its first line, before a page can open. No order, page or tool of the agent's adds one later. Chromium holds an authority to what its certificate allows (names, uses, how many may follow, its
    dates), and one that isn't trusted is refused also when it is in the other list or in Chromium's own.
  - **Only one that says it may sign others is handed on as trusted** (`CA:TRUE`). So a website's or a device's certificate that signed itself is refused also when the user trusts it, and so is an authority of the oldest
    kind (version 1), which can't say it. A developer's `https://localhost` needs an authority of its own, as `mkcert` makes one.
  - **A no counts for the key,** not for the one certificate: an authority that was renewed with the same key is refused too. A no for a certificate that is in no keychain any more isn't known, as macOS doesn't list it; Chromium's own
    reader has the same gap.
  - **On Windows** Chromium reads the system's stores itself: the authorities, those between, trusted people and those that aren't allowed, of the user, the computer and the company. Read in its code, not tried.
  - **On Linux** Chromium looks only in the user's own store (`~/.pki/nssdb`). The engine has a home of its own, so it finds none there: neither what was added nor what isn't trusted counts. Read in its code, not tried.
  - The files in `NEURALGTR_CA_CERTS` ([Corporate networks](../operations/corporate-networks.md)) don't count in the engine on any system.
- **Before a package has it on Windows:** the starter has a check of its own for the DLL's certificate. How that goes with our signature has to be tried.

### The terminal

The panel's **Terminal** tab, or **⌃`**, shows the project's terminal. It is the same shell as everywhere else ([code.md](code.md#terminal)): the app's host runs it in the
terminal service, and it goes on when the panel is closed or the app quits. The window shows its output, gives it lines or, while a
full-screen program runs, every key, and tells it how many letters fit. What it makes of output and keys follows
`web/src/lib/agent/terminal.ts` (`ngtr-session/src/terminal.rs`, checked against recordings).

## Packages

`ngtr-native` is the app as it is installed: `ngtr-app`'s window with what a package needs around it. It is called **NeuralGTR**, as
the Electron app is, and is another app than that one, with an id, data folder, keychain entry and update feed of its own.

### Its name

What people see can change. What identifies the app and its data can't, or an update would leave the user's data behind, so the two are apart (`NAME` and `OWN` in `ngtr-package`, `stage.mjs`):

| People see **NeuralGTR** | Never changes |
| --- | --- |
| `NeuralGTR.app`, the window, the menus, notifications, the Linux menu entry | The id `com.neuralgtr.native`, and the installer's own on Windows |
| The Windows installer and its folder, `%LOCALAPPDATA%\Programs\NeuralGTR` (the Electron app's is `%LOCALAPPDATA%\NeuralGTR`) | The program `neuralgtr-native`, `neuralgtr-native.exe` on Windows, whose name the web view's folder has there and on Linux |
| Downloads: `NeuralGTR-<version>-<system>-<processor>.<ending>`, none of which is a name of the Electron app's | The data folder and the keychain's entry, both `NeuralGTR Native` |
| | The Linux packages `neuralgtr-native`: as `neuralgtr` they would take the Electron app's place at the next system update |
| | The update's product name and what its signature covers, and the feed's file `NeuralGTR-Native-latest.json` |

- `app/packaging/names.test.mjs` holds the right column, in the app and the packages, and that the agent may read none of its folders.
- **The inner name is seen** in macOS' question about the keychain, in Linux package lists and in folder names.
- **On a Mac both apps are `NeuralGTR.app`,** so in one folder one replaces the other. On Windows and Linux both can be installed.
- **Status (2026-12-27):** not tried in CI since the change. Under Wayland the window doesn't say which app it is, so a desktop may show it without its icon; that is Everglass's to add.

| | |
| --- | --- |
| Data on macOS | `~/Library/Application Support/NeuralGTR Native` |
| Data on Windows | `%APPDATA%\NeuralGTR Native` |
| Data on Linux | `$XDG_CONFIG_HOME/NeuralGTR Native`, or `~/.config/NeuralGTR Native` |

`app/packaging/` has one script per system. Each builds what it needs and puts the packages in `app/packaging/build/packages/`:

```bash
node app/packaging/mac.mjs arm64 x64     # .dmg to download, .zip for updates
node app/packaging/windows.mjs x64       # the installer; arm64 too
node app/packaging/linux.mjs             # .deb, .rpm, AppImage and .tar.xz for this processor
node app/packaging/linux.mjs flatpak     # from the same files; snap and aur too
```

They build the [browser engine](#the-engine-in-the-package) too, which needs cmake and ninja, and fetch Chromium once.

- **Every package brings its own Node,** never one from `PATH`, with the host, the web app, the agent's host, `ngtr`, the Rust helpers,
  ripgrep and llama-server beside it. Node, the Windows installer's compiler and the AppImage runtime are pinned by version and
  SHA-256 in `app/packaging/pins.json`; a download that doesn't match stops the build.
- **Oldest systems:** macOS 13.5 (Node's own limit), Windows 10 1809, and Linux with glibc 2.35 (Ubuntu 22.04), on
  arm64 glibc 2.39 (Ubuntu 24.04), which the bundled llama-server needs there.
- **On Linux** the packages also bring `libatomic` (Node needs it) and `libgomp` (llama-server does), since not every desktop has them.
  Under X11 it uses the system's `libxkbcommon-x11`, which has to match its `libxkbcommon`: the `.deb`, `.rpm` and Arch packages ask
  for it, while the AppImage, the Snap and the archive need it to be there.
- **On Windows** the program sits beside a folder named after its version. An installer writes the new folder whole, then
  replaces the program, so one that stops halfway leaves the old app. It installs for one user, without an administrator, and
  waits for the app to close instead of ending it.
- **Signing** comes from the environment and is left out when it isn't set:

| System | Variables |
| --- | --- |
| macOS | `APPLE_SIGN_IDENTITY`, and to notarize `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` or `APPLE_KEYCHAIN_PROFILE` |
| Windows | `WINDOWS_SIGNTOOL_PATH` with `AZURE_ARTIFACT_SIGNING_DLIB` and `AZURE_ARTIFACT_SIGNING_METADATA`, or with `WINDOWS_CERTIFICATE_FILE` and `WINDOWS_CERTIFICATE_PASSWORD` |
| Linux | `NEURALGTR_LINUX_REPO_KEY` for the `.rpm` |

The installed program takes `--data` and `--language` as [the window](#the-window) does, and `--check`, which opens the window, waits for the
host to answer and closes it again. `try.mjs` uses it to try a package with a data folder of its own and no Node in reach:

```bash
node app/packaging/try.mjs start "/path/to/NeuralGTR.app/Contents/MacOS/neuralgtr-native"
```

`try.mjs changed` alters one file of a Mac app's host at a time and expects the app to refuse each, and `try.mjs meet` checks that a Flatpak or a Snap
reaches the folder of [the whole handover](#the-whole-handover).

`try.mjs handover` tries that handover between the two packaged apps, on GitHub's machines only, since it deletes both apps' data at the end.
It gives the Electron app a large made-up install: 3,000 chats, 40 files of 1 MB, 300 sessions and a checkpoint of 400 MB in a real git store. It starts both apps
and presses the buttons a user would, by name, through what the system offers screen readers (`app/packaging/press/`). On
Linux the Electron app's own question box isn't among that, so the trial reads it from the screen. Neither app has a way around its questions. In order:

1. A no in the Electron app, after which nothing may be sent.
2. A copy during which the native app is killed. Its next start must say so, with nothing half done left behind.
3. A copy during which the Electron app is killed. The native app must say so too.
4. A copy that goes through. The trial looks for what came over, and that no key did. All of a store that holds checkpoints must be the same
   file for file, its settings new and nothing else there (`app/packaging/checkpoints.mjs`; what differs is named with sizes and sums). Going back
   to the checkpoint must give the files that were there. `desktop/src/handover/handover.test.ts` checks the same without the apps, with a copy that is cut at every line of a store.
5. The native app's data is deleted and the Electron app started again. Its chats, files, sessions and checkpoints must be what they were.

On a Mac it goes through [the copy in a file](#the-copy-on-a-mac): a no writes nothing, half a copy is never offered and goes at the Electron app's next
start, nobody else can open a whole one, and it still waits after the native app was killed while adding it. It goes once it was added.

**Status (2026-12-28): all five steps passed in one run on a Mac with Apple silicon, Windows, the `.deb`, the Flatpak and the Snap** (x64 but for the Mac; `61992989`, with the packages of `c36def81`).
With 3000 chats, 300 sessions and 400 MB to go back to, bringing it all over took 45 s on the Mac and 20 to 30 s on the others.

It waits for two things: on Windows, that Chromium has written down what it encrypts the made-up keys with before that first start is ended, and that the
result can be read whole, since a screen reader may get only a part of a window that is changing. Before all that, the Electron app is given what the feed would say, and its page must show that the new NeuralGTR is here, with the button to move (not run yet, 2026-12-29).
`.github/workflows/native-handover.yml` runs it on macOS,
Windows and Linux (the `.deb`, both Flatpaks, both Snaps and both Arch packages): by hand, with the number of an earlier run whose native packages it takes, for all of them or for one system (`-f system=Arch`).
On Arch both packages are made from their recipes in Arch's own container (`app/packaging/press/arch.sh`), as no machine of GitHub's has Arch.
**Status (2026-12-28):** passed there too, in 1 min 48 s, once a mistake in the Electron app's recipe was fixed that let only root start it.

It also offers the package another host with `--node` and `--app-host`, which must be refused without being run, and prints how long the parts of the
start and of closing took.

`try.mjs link` has the system open a link to a session in an installed app, first with the app closed and then with it open. It refuses to run where the
app already has data, so use it on CI's machines.

`.github/workflows/native-builds.yml` builds the packages, starts each one, opens a link to the installed app, runs an update on macOS, Windows and Linux, and
[uses each package](#using-a-package). It runs by
hand and on pull requests that change the packaging, never on a release, and reads no secrets. Each system goes by itself, in
`native-system.yml`: its engine, then its packages. One that gets no machine or fails turns the run red and keeps no other waiting, and what would have
used its packages is skipped.

On every system the window ends within half a second of being told to close (2026-12-25, commit `cf0ba5a8`). On CI's Windows machines, which have no
graphics card, that took about 9 s (x64) and 11 to 21 s (arm64) while Direct3D drew in software (WARP): the window's thread waited while
WARP still drew. Since `8ed4078` Everglass draws such windows with the processor, and closing takes 0.3 s or less there. A real computer without a
working graphics card wasn't tried.
`.github/workflows/native-closing.yml` shows what closing waits for: by hand, with the number of an earlier run, it starts that run's Windows packages
and prints every two seconds what each thread is doing.

`.github/workflows/native-msix.yml` tries the Windows app in an MSIX package, as the Microsoft Store takes it: by hand, with the number of an earlier run. It makes a package from that run's installer with a made-up name, installs it on
the machine, and `msix-trial.mjs` has its programs try the command sandbox, their files, the keychain, the terminal, screen control and the browser engine, beside the same from our own installer. The answers are a table in the run's
summary. There is no such package to download. **Status (2026-12-28, `c36def81`): it ran on x64 and ARM.** In the package
the app and its host start, a page and the engine load, commands run in the sandbox and are kept from other folders, and the terminal service and screen control work. **The sandbox with the network off doesn't:** it can't change the
permissions of its own file there, so a command is refused, never run with the network on. What the app keeps in AppData goes to the package's private folder.

Sizes in MB (millions of bytes), as downloaded: version 0.1.0 with the browser engine (2026-12-30, commit `41edd753`, the first
with our own Chromium on four systems) beside the Electron app 0.6.1, from the files themselves. Each run says them in its **Sizes** steps too, in whole MiB.

| Package | x86_64 | Electron | aarch64 | Electron |
| --- | --- | --- | --- | --- |
| macOS `.dmg` | 238 | 245 | 213 | 237 |
| macOS `.zip`, for updates | 302 | 286 | 285 | 278 |
| Windows installer | 234 | 323 | 211 | 313 |
| `.deb` | 238 | 138 | 224 | 130 |
| `.rpm` | 239 | 156 | 225 | 146 |
| `.tar.xz`; the Electron app has a `.zip` | 239 | 303 | 215 | 296 |
| AppImage | 314 | 291 | 294 | 285 |
| Snap | 377 | 227 | 359 | |
| Flatpak, without the runtime it shares with other apps | 230 | 143 | 208 | |

The Electron app 0.6.1 still has the website's prerendered pages, which its next release leaves out.

### Using a package

`try.mjs use` does with an installed package what a person does, against a made-up model on the same computer. It presses the buttons by name like the
handover's trial, and runs on GitHub's machines only, as it uses the app's real folders and deletes them:

1. The first start and its welcome, then quitting.
2. A session with a command, which mustn't run before the yes, and a question, whose answer must reach the model.
3. Quitting and starting again, with the session still there.
4. A second start, which must bring the first one's window back and end.
5. **Start at login** turned on, the app started by what the system then has, and turned off again.
6. A newer version during a reply: the app's own update, or the package manager's under the running app.
7. Uninstalling, after which the user's sessions and project are still there and nothing starts at login.

| Package | How it is updated there | Not tried |
| --- | --- | --- |
| Mac app | By itself | The app for Intel: GitHub's machine has Apple silicon, where it is only started |
| Windows, x64 and ARM | By itself | |
| AppImage | By itself | |
| `.deb`, `.rpm` | `apt-get`, `dnf`, from a file | An update from our repositories, which don't have it yet |
| Flatpak, Snap | `flatpak install --or-update`, `snap install --ignore-running`, from a file | Their stores. From one, snapd waits until the app is closed |
| Arch | | An update, as it needs a second build of the package |

On no system is the computer really started again: the trial starts what the system would start at the login. `.deb`, AppImage and the Mac and Windows
apps are used on both processors where GitHub has both, `.rpm`, Flatpak, Snap and Arch on x64.

**Status (2026-12-27, commit `5ce50fae`): the Windows app on both processors, the Flatpak, the Snap, the `.rpm` and the Arch package went through all of it** in CI,
and the `.deb` too. **The Mac app** went through steps 1 to 5 and then waited for an answer about the keychain after its update ([since then](#the-keychain-in-the-trial)). **The AppImage** passed all of it
on both processors on `61992989` (2026-12-28). Until then it didn't end when it was closed during a reply after its update: the reply was written, but the app waited for
its next event. Everglass had taken any event about focus or being seen as the window coming back, also while X11 had it hidden, and an app that thinks its window is there
doesn't end with the reply. The Everglass that the app has since `c8679d54` doesn't. No other Linux package is closed during a reply in the trial. On `27a2754f` (2026-12-28) the Mac app, the Windows app, the `.rpm` and the Arch package went through all of it. The Flatpak stopped at its first start: it asks everyone whether to copy
the Electron app's data, as it can't see whether there is any, and the trial didn't answer that. It does now: on `5ad1ab83` (2026-12-28) the Flatpak, without its engine, and the Snap went through all of it on x64. When an app doesn't end, the trial now says which programs are left, with what started them and their command lines,
whether the reply is still being written, and on Linux what the app's threads wait for.

**The Snap took 57 s to open on GitHub's machine, and 8 to 10 s since** `start.sh` takes `SNAP_NAME` and `SNAP_REVISION` away before it starts the app. WebKitGTK takes every program with a Snap's
variables for a confined one, which ours isn't, and asks the desktop's portal about it, which didn't answer there: 25 s, twice. The same silent portal costs 5 s on every Linux package there, when the app asks
for the proxy; that wait stays, as a slow answer may name a company's proxy.

**The Snap is packed with `lzo`,** as a Snap stays packed on the disk and is unpacked as it is read. With `xz`, snapcraft's own choice, it is 290 MB instead of 376, but whenever
the system had none of it in memory, as after a restart of the computer, the browser engine worked only 14 to 15 s after the start on x64, and 12 s on ARM. With `lzo` it is 4 s and 3 s, and the same as before
once it is in memory (2026-12-30, on GitHub's machines, with a D-Bus session of its own).

#### The keychain in the trial

The Mac trial's two versions were signed for that computer only, so each was another program to the [keychain](#the-keychain), and macOS asked after the update. For a release it must not, and macOS looks at two things before
it opens an entry without a question:

| What macOS looks at | With a certificate from Apple | With any other |
| --- | --- | --- |
| The requirement of the app that made the entry | The app's id and the team | The app's id and that certificate |
| The entry's list of who may open it ([Apple's source](https://github.com/apple-oss-distributions/Security/blob/main/securityd/src/clientid.cpp)) | The team | The hash of one build |

So the trial shows the first and can't show the second:

- `throwaway.mjs` makes a certificate for one run, in a keychain of its own that is deleted at the end, and `mac.mjs` signs both versions with it (`NGTR_TRIAL_IDENTITY`). What the app keeps goes to a fresh keychain too.
- Before the update the trial compares the requirements in the two signatures. It fails when they differ, or when one names a build's hash.
- It then writes the next version's hash into the entry's list itself, which a team makes unnecessary, and says so in its output. Any question that still comes up stops the trial.
- **Only versions with real signatures can show that an update asks nothing.** That is part of [the rehearsal](#a-rehearsal).

**Status (2026-12-27): not run yet.** It works on GitHub's machines only, so no keychain has been touched with it so far.

### Web pages and sound

The app shows web pages in the system's own web view and hears and plays sound with the system's libraries, so no package carries a
browser. The cargo features `pages` and `sound` turn them on, and both are on by default.

| System | Web pages | Microphone and loudspeaker |
| --- | --- | --- |
| macOS | WebKit, part of the system. `http://` pages are allowed in a web view only | macOS asks the user, with the reason in their language (`permissions.microphone` in the catalogs, one `.lproj` folder each) |
| Windows | WebView2. Where it is missing, the installer gets Microsoft's own, checks its signature and installs it for the user | Part of the system |
| Linux: `.deb`, `.rpm`, Arch | WebKitGTK 4.1, asked for by the package | ALSA, asked for by the package, and [its way to the sound service](#sound-on-linux), recommended |
| Linux: Flatpak | WebKitGTK in GNOME's runtime | ALSA in the runtime, which goes to PulseAudio's or PipeWire's socket |
| Linux: AppImage, archive, Snap | WebKitGTK 4.1, if the computer has it | ALSA, if the computer has it |

Finding the user's place goes through the system too. macOS asks the user first and shows the reason from `permissions.location`, kept like the
microphone's; Windows and Linux need nothing from the package. The cargo feature `location`
turns it on, also in the program without pages and sound. The window asks once the user presses the button for it
([Settings](#settings)).

On Linux two more things come from programs of the computer, which the `.deb` and `.rpm` recommend and the Arch package names as optional: `hunspell`
marks misspelled words, and `espeak-ng` reads aloud with a voice of the computer. The app works without them, and **Settings → General** says so
where there is neither `hunspell` nor `aspell`. The Flatpak has both: `hunspell` is in its
runtime, and it brings eSpeak NG itself. The Snap uses the computer's own; CI checks spelling in both.

- **The last three can't ask for a library,** and WebKitGTK can't be carried along: it starts programs of its own from fixed folders. A
  program linked to it doesn't start at all without it. So they hold the program twice, and `start` runs the one without pages and
  sound where the other can't run. **Settings → General** then says what is missing and which packages to install (`missing` in `switches.rs`).
- **On a Wayland desktop the app runs through XWayland** (`App::prefers_x11`), as the web view needs X11. On a screen with a scale such as
  125% many desktops then draw the whole app a little blurred. Without XWayland, and in the program without pages, the windows are Wayland's own
  and the system's web view shows no pages: the app's own are then [the browser engine's](#the-apps-own-pages), if it may start. The Flatpak's `fallback-x11` gives it no X11 on any Wayland desktop, and its engine wants a setup first, so it has none there. Not tried on a real Wayland desktop yet.
- **Building on Linux** needs `libwebkit2gtk-4.1-dev` and `libasound2-dev`, or `--no-default-features --features location`.
- `--check` says whether a page came, and `try.mjs` fails when none did; `NGTR_TRY_PAGES=no` expects none. Nothing tries the
  microphone of a packaged app yet, and of the loudspeaker only the way to it on Linux is tried.

#### Sound on Linux

The app plays through ALSA's device `default`, also what [websites play](#the-engine-on-linux-and-windows). Where nothing else is installed that is the sound card itself, and it plays nothing while another program has the card. On a desktop it
has to go to the sound service, for which ALSA needs a plugin of the computer's:

| Package | The way to PipeWire or PulseAudio |
| --- | --- |
| `.deb` | Recommends `pipewire-alsa`, or `libasound2-plugins` where PulseAudio is installed, so `apt` installs what is missing. Ubuntu's own desktop has it, Kubuntu 24.04 doesn't |
| `.rpm` | Recommends `pipewire-alsa` or `alsa-plugins-pulseaudio`, and `dnf` installs one of them where neither is there |
| Arch | Names `pipewire-alsa` and `pulseaudio-alsa` as optional, as the user chooses there |
| Flatpak | In the runtime, set as the default. `--socket=pulseaudio` lets the app reach the service |
| AppImage, archive, Snap | The computer's own ALSA with what is installed there. Where websites are silent, installing `pipewire-alsa` helps. They can't bring ALSA along, as it looks for its plugins in folders that each distribution names in its own way |

The Snap is classic, so `audio-playback` doesn't apply and there is nothing to connect by hand.

`sound.mjs` tries it for each package where that runs: it starts the sound service with a loudspeaker that nobody hears, plays a tone through ALSA's `default` with the libraries found there, and listens. It doesn't start the app.
**Status (2026-12-29):** written and not run yet. Which desktops have the plugin was read in Ubuntu's, Debian's, Fedora's and Arch's package lists, and the Flatpak's in the runtime's sources.

### What the system does for it

`ngtr-system` answers what the host asks of the computer when no window is needed, before the window sees the question:

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Staying awake while something runs | `caffeinate` | The system's execution state | GNOME's session, the desktop's power service, or the portal |
| Opening a file or folder | `open` | The shell | `xdg-open` |
| Showing it in its folder | `open -R` | The shell | The file manager over D-Bus, or its folder is opened |
| The clipboard's text | The pasteboard | The clipboard | X11's selection, or Wayland's data-control protocol |
| The system's proxy | `scutil`; an automatic file through CFNetwork | Internet Settings; an automatic file through .NET | The portal; on KDE its own settings |

Only full paths to something that is there are opened. The clipboard is read only for the agent's `read_clipboard`, which the host has
asked the user about by then, in a dialog, every time; a clipboard that isn't shared is an error, never an empty text. However many parts of the host want the computer awake, one lock is held, and
the system ends it with the app, even after a crash.

An automatic configuration file (PAC) is a program that may come from the network, so the system runs it in a process of its own, which
is ended when it takes too long. One that can't be used leaves the proxy that is set by hand. KDE's automatic file isn't followed: there
it has to be set in the [network settings](../operations/corporate-networks.md).

### Starting at login

**Settings → General → Start at login** opens the app when the user signs in to the computer. It is off until they turn it on, and the
Electron app has none. What the system has is the setting, with no copy of ours, so turning it off in the system's own settings shows here:

| System | Where (`login.rs` in `ngtr-system`) |
| --- | --- |
| macOS | A launch agent, `~/Library/LaunchAgents/com.neuralgtr.native.plist`, listed in System Settings under Login Items |
| Windows | The user's `Run` key in the registry, listed in Task Manager |
| Linux | `com.neuralgtr.native.desktop` in `~/.config/autostart` |

- **It starts what an update leaves in place:** the `.app` through `open`, the installed program, the AppImage, or the Flatpak's or Snap's own
  command (`starts` in `ngtr-package`). An entry for another copy counts as off; turning it on writes this one's.
- **The switch isn't there** for a program that isn't in a package, one with a `--data` folder of its own, or one opened from its disk image.
- `ngtr-native` answers the switch (`login:get`, `login:set`; `switches.rs`), since the host doesn't know how the app was installed.
- **Uninstalling** takes the entry away on Windows. On macOS and Linux it stays and starts nothing, so turn it off first.

### Moving to Applications

A Mac app opened from its disk image, from Downloads or from the copy macOS makes of a download can't update itself or start at login.
Such a copy offers once, at its start, to move to Applications (`settle.rs` in `ngtr-update` and `ngtr-native`), as the Electron app does. One the user
put into another folder isn't asked about. **Not Now** is kept in the data folder.

- **It goes to** `/Applications`, or to `~/Applications` for a user who can't write there.
- **A copy is made and checked first,** signature and signer, then changed over in one step. The one it was opened from stays.
- **What is there already:** an older or the same version is replaced. For a newer one, or an app that isn't ours, there is no offer. The Electron
  app, which has the same file name, becomes **NeuralGTR (earlier version)** beside it, and the question says so. If that name is taken too, nothing moves.
- **An app that is open there** is left alone, and the user is told to quit it first.
- **The copy isn't marked as a download,** since the user has opened this app and asked for the move. Otherwise macOS would go on running it from a copy.

### Dictation

The microphone beside **Send**, in chats and in Code (`dictation.rs`), writes what is said after what is typed. A second press (a tick by then) ends it, and
**×** drops it.

- **It stays on this computer.** The words come from the transcription model picked under Settings → Models → On this computer, or a
  Whisper server that runs here ([web.md](web.md#voice-input)), through `voice.transcribe` in `web/src/lib/workspace/voice-commands.ts`.
  The recording is in memory only, and the line over the button says where it goes.
- **The microphone is off until the button is pressed,** and the host has said by then that something can write (`voice.ready`). The
  system asks the user the first time; after a no, the window says how to allow it. It goes off when the chat or session is left,
  Settings opens or the window is hidden, and after ten minutes.
- **Send** waits for the words, which go to the chat or session they were said in, also when another is open by then.
- **Without a model or a server,** the line offers one: a model that is here and only transcribes, or the smallest recommended one with the size of its download (`Offers::speech` in
  `local_offer.rs`). One press gets it and picks it, the line shows how far it is, and then says that voice input is ready. Nothing downloads before the press. It takes the place of the web app's Whisper that runs in the
  page. That one is smaller (about 80 MB, against 1.2 GB), but would need a page, which not every desktop shows.
- The tests use made-up sound (`tests/dictation.rs`); no test turns a microphone on.

### Reading aloud

**Read aloud** under a reply (`aloud.rs`) reads all of the turn, and **Stop reading** ends it. The host cuts the text into sentences
(`voice.sentences`, the web app's own rules for what is said and what is left out) and makes each into a WAV file (`voice.speak`); the
window plays them, with the next one made while one is heard.

- **The voice** is the model picked to speak under Settings → Models → On this computer. Without one, or when it fails, it is the
  computer's own (`desktop/src/app-host/system-voice.ts`): `say` on macOS, the speech engine on Windows, and eSpeak NG on Linux when it
  is installed (the Flatpak brings it). The text goes to them through stdin, and nothing leaves the computer.
- It stops when its chat is left, Code is shown, another reply is read or the microphone is turned on, which would hear it.
- **The natural voice** is Kokoro as in the web app, but run by the bundled engine and not in a page. Settings → Voice offers it (270 MB) while no model is picked to speak and the app is in English, the only language it reads.
  A reply in another language is left to the computer's own voice, also with Kokoro picked: its short words and its letters tell (`looksEnglish` in `web/src/lib/voice/voice.ts`), once for the whole reply.
- On Linux without eSpeak NG and without such a model, the window says how to get either.

### Voice mode

The wave button beside **Send**, while the message field is empty, starts [voice mode](web.md#voice-mode) with the chat's model. The
conversation is the web app's own code (`web/src/hooks/use-chat-voice.ts`), run by the host with the window as its microphone and
loudspeaker (`web/src/lib/workspace/voice-sound.ts`, `voice_mode.rs`):

- `voice.start`, `voice.interrupt` and `voice.end` are the user's. The state's `voice` part says in words how it goes.
- The host tells the window through the notice `chat:voice` to `listen`, to `play` a piece of the reply, to be `quiet` and to `close` the
  microphone. The window answers with `voice.mic`, a tenth of a second at a time with `voice.sound`, and `voice.played`.
- **The recording stays on this computer,** as with [dictation](#dictation), and the screen says so. The words go to the chat's model as a
  typed message does.
- The microphone comes on only after the user pressed the button here: the window ignores the host's `listen` otherwise. It is
  off once voice mode ends, the window is hidden or the host's chats start again.
- **Talking over the reply** stops it, as in the web app, and so does a tap on the circle. The framework's microphone (`cx.converse`)
  takes what the window plays out of what it hears. It needs a second or two of a reply to know the room; what is left of the reply until
  then is told from the user by the web app's own echo gate, for which the host works out how loud each piece it sends is.
- The circle grows with what is louder, the user or the piece of the reply that plays.
- **What is missing is offered on its screen:** a model that transcribes, or one that speaks where the computer has no voice. With **Natural voice** off in Settings → Voice, the computer's own voice reads the replies.
- Not there: Silero's speech detection, which needs a page. Loudness decides when a turn begins and ends, so a noisy room starts turns
  more easily than in the web app.
- Nobody has tried it with a real microphone yet; the tests use made-up sound (`tests/voice_mode.rs`, `headless.test.ts`). How well
  echo goes away in a real room is untried too.

### Realtime voice

With **Realtime voice** on and a model of the user's own OpenAI connection picked, the same button starts a
[realtime call](web.md#realtime-voice), with the same screen, limits and instructions. Only the line differs, as there is no page for
WebRTC: the host opens OpenAI's WebSocket (`web/src/lib/workspace/realtime-socket.ts`).

- **The screen says that what is said goes to OpenAI,** with the user's own key. The setting is off at first.
- The key stays in the bundled server. `POST /api/voice/realtime` with `socket: true` asks OpenAI for a secret that is good for a minute, and
  gives it to the host. Only the desktop app's server does that, and the window never has it.
- Sound goes there at 24000 moments a second and comes back so. What is left of the reply in the microphone is sent as silence.
- When the user cuts in, OpenAI is told how much of the reply was heard, so its model knows what wasn't.
- A key that is kept in the account can't be used: the account's service only passes chats on. The app says so.
- Tried with a made-up socket only (`headless.test.ts`), never with OpenAI itself.

### Screen control

[Screen control](code.md#screen-control) has the same rules as in the Electron app, since the same code decides
(`desktop/src/code/screen.ts`). The window has its settings, the setup and the live view below. The host starts `ngtr-input --screen` (`desktop/native/input/src/screen/`), a second
copy of the program that sends the input, and it does what Electron did: it knows the screens and macOS's permissions, takes
the pictures, draws the glow, the cursor and the Pause/Stop bar, and hears Esc.

| | macOS | Windows | Linux, X11 | Linux, Wayland |
| --- | --- | --- | --- | --- |
| The glow, the cursor, the bar | Panels that never take the keyboard | Layered windows | Windows no window manager moves | The same, through XWayland |
| A picture of the screen | `screencapture` | GDI | The X server | The Screenshot portal, which may ask first |
| A picture of a window that others cover | `screencapture` | `PrintWindow` | The compositor's own; none without one | Not available |
| Esc from anywhere | Yes | Yes | Yes | Only **Stop** on the bar: no program hears keys meant for another |

- **Setting it up on macOS** (`screen_setup.rs`): when a tool finds that macOS doesn't allow it yet, the main window opens the web
  app's setup: both permissions with **Open Settings** for each, looked at again every 1.5 seconds while it is open, and a restart
  once Screen Recording needs one. macOS's own questions are never triggered. **Settings → Tools** has the same setup, turns screen
  control on and off, and sets whether to ask before each app.
- **The live view** (`live.rs`): while a reply uses an app in the background, its window is shown under the reply, in Code and in chats,
  as in the web app ([code.md](code.md#the-live-view)). Pictures that come while nothing runs aren't shown, and each is let go with the next.
- **All of it or nothing.** If the glow, the cursor or the bar can't be shown, none is and screen control ends. It also ends when the
  program stops or doesn't answer in time.
- **NeuralGTR's own windows** are those of the app, the host and this program, so the agent can't press the bar's buttons. On X11 the
  bar is in no window list, so it carries a mark that the input side looks for. On Wayland, where no window can be told from
  another, every action is asked about.
- **On macOS nothing asks for a permission by itself:** without Screen Recording no picture is tried. The system's own prompt
  comes only from **Open Settings** in the setup.
- **A picture passes through a file** on macOS (in a folder only the user can read) and with the portal; it is deleted right after.
- **The bar's words** are in English, as in the Electron app. The glow doesn't pulse.
- **Tested** without a screen: the drawing, the refusals and the conversation between the programs. The windows, the pictures and Esc
  haven't been tried on a real screen on any system.

**One running copy.** A lock in the data folder lets one copy use it. A second start tells the first through a socket (a named pipe
on Windows), hands it the link it was started with, if any, and ends. The first one shows its window.

### Links that open the app

An address of the app carries an id and nothing else, and shows something that is already in it, for a note, a script or another program:

| Address | Shows |
| --- | --- |
| `neuralgtr://session/<id>` | A Code session |
| `neuralgtr://chat/<id>` | A chat |

Any web page can hold such a link, so it can only show things (`address.rs` in `ngtr-app`):

- **Nothing is written, sent, run, approved or changed by one,** and none fills in a message. Any other address, or an id that isn't there,
  only opens the app.
- **It never interrupts:** while a question is in front, a message is being changed or a private chat is open, the window comes forward as it is.
- **A link counts only alone.** Windows puts it into a command, where a quote in it could end the word and add options such as
  `--node`. The program refuses to start with a link and anything beside it.
- **From a second copy** at most 512 bytes are read, and checked again by the first.

The packages register the address with the system. The AppImage and the `.tar.xz` install nothing, so there the user turns it on: **Settings →
General → Show in the apps menu** (`menu.rs` in `ngtr-system`) writes the package's own menu entry, with this copy's path, and its icon to
`~/.local/share`, and makes the app the one that opens these links. Turning it off takes the files and that choice away. The entry is the setting: one
for another copy counts as off, so after moving the app it is turned on again. Desktops stop showing it once the app is deleted: they look for the program that `TryExec` names.
Xfce reads that line as a shell would and GNOME doesn't, so for a path with a space or a quote it names a link to the program, `com.neuralgtr.native.program` beside the entry, which goes with it. When the user's home folder has a space too,
the line is left out, and an Xfce before 4.20 then goes on showing a deleted app.
`.github/workflows/native-menu.yml` tries that on Xfce without a screen, by hand, with an earlier run's AppImage and `.tar.xz` (`try.mjs menu`): the press in Settings, starting it from the desktop's
own application finder, links with the app closed and open, turning it off, and a deleted program. **Status (2026-12-29):** the
`.tar.xz` and the AppImage, which is tried in a folder with a space, passed all of it. It says nothing about GNOME or KDE, or how the entry and its icon look on a real screen.

The app doesn't show or copy these addresses anywhere yet.

## From the Electron app

Until the user answers, the native app's window offers to bring over what the Electron app has (`desktop/src/app-host/handover.ts`).
**Nothing waits for the answer:** chats, models and settings work meanwhile. After **Not now** it stays in Settings → Your data, and a second
time adds only what is new. The user starts all of it:

- **Copy** brings everything, with the Electron app's help ([the whole handover](#the-whole-handover)).
- **Whoever has that app's data and not the app any more** is told **Your earlier chats are still on this computer**, with **Get the earlier app**. The
  website's `/download/earlier` leads to the last release that has it, also after later ones without it. On a Mac it is opened from Downloads: in
  Applications it would take this app's place, and [it doesn't offer to move there](desktop.md#installing-on-a-mac).
- **Copy only Code** needs no other app: it reads what Code keeps as files in the Electron app's data folder, also while that app
  runs, and changes nothing there. It is offered while there are such files.

Both show how far they are and can be stopped. Once all of it is there and no turn or reply is running, the app starts its host again, which adds
it first. Of NeuralGTR Code, both bring the same:

| Copied | How |
| --- | --- |
| Projects | As they are, with the sandbox on where it was on |
| Worktrees | Only what git itself knows as a worktree of a project that is here or in the copy, in `~/NeuralGTR Code/.worktrees`. The sandbox, network and other folders are its project's here, as the user's rules for that project hold in it too |
| Sessions | What was said and where they work, in **Ask** mode. Without a running turn or goal, computer access, and what plugins and the project's instructions had put into the prompt, which the app makes anew |
| Checkpoints | So a copied session can still be rewound. Only git's own data: its settings are written anew, as they can name a program for git to run. A store that isn't in git's usual format is left out and named |
| Automations | Turned off, so none runs in both apps, in **Ask** mode, and with the project as it is here. One without its project is left out and named |

- **Not copied on purpose:** remembered approvals, trusted hooks, screen control's permission, paired phones and browsers, and the
  computer's id. The app asks again.
- **Only with the Electron app's help:** chats, settings, memories and knowledge bases, which its window keeps in Chromium's own storage.
- **What can't be read** is left out and named in the window. If the projects can't be read or the disk is full, nothing is copied, the app
  says so and the user can try again.
- **A session's worktree is shared:** it is a folder in `~/NeuralGTR Code`, not in either app's data, so removing it in one app removes it for
  the other.

### The whole handover

Everything else needs the Electron app's help, so here the Electron app gives its data and the native app takes it.

On macOS it goes through a file ([the copy on a Mac](#the-copy-on-a-mac)); on Windows and Linux like this:

1. The user starts it in the native app, which waits for up to 5 minutes.
2. In the Electron app they press **Move to the new NeuralGTR**, in [the notice](desktop.md#moving-to-the-native-app) or in Settings → Your data, and say yes
   in a native dialog that names what is copied and what isn't. Nothing else starts it: no other page, model, link or paired device.
3. The data is streamed. Both apps show how far it is and can stop it.
4. When all of it is there and no turn or reply is running, the native app starts its host again, which adds it before anything else reads the
   data. Then the window says what was added, what was there already, what couldn't be copied, and what to set up again.

| Copied | How |
| --- | --- |
| Chats, projects, memories, knowledge bases, attachments, canvases, made pictures and videos | Read by the Electron app's own window (`web/src/lib/handover/read.ts`), one item at a time |
| Settings, shortcuts, presets, skills, theme and language | Taken only where the native app still has the default |
| Local models, and your own on top of them | The same files, without taking space twice ([Models](#models)) |
| Code's projects, sessions, checkpoints and automations | As in the table above |
| MCP servers with a plain web address | Only its scheme and host, with no path, `/mcp` or `/sse`. Any other part may hold a key, so a server with more in its address, with a header or with a command is named, to be set up again |

- **Signed in to or typed again:** the account, a ChatGPT plan, connectors, provider keys and search keys. The result names them, also on
  a computer without a keychain; no key is in what is sent.
- **What the user wrote comes as it is.** A key that they put into a chat, a session or an automation's words is in the copy too.
- **Left in the account:** chats shared with others. They are back once the user signs in, and the result names them.
- **Asked anew:** permission modes (sessions and automations come in **Ask**), computer access, rules, remembered approvals, trusted hooks, screen control, paired phones and browsers.
- **The Electron app only reads its data.** Both apps go on side by side, and what is deleted later in one stays in the other.
- **Nothing here is replaced, and a second time adds only what is new.** What was brought over once and deleted here doesn't come back.
- **An interruption leaves nothing half done.** What arrives waits in `handover/` in the native app's data folder, and counts only once its last line, with
  the number of items and their SHA-256, matches. Adding it is one transaction for the chats and a rename for each file; when the app is closed
  meanwhile, the next start does it again. What a crash left half done is deleted at the next start of either app.
- **A copy that failed is said until the user has read it,** also after the native app was closed (`handover-failed` in its data folder).
- **On Windows and Linux, in every package.** The two meet in `~/.neuralgtr/handover/`, which the Flatpaks reach too (`--filesystem=host`), and the Snaps, being classic. A Flatpak doesn't see whether
  the other app is installed, so there it is always offered.

#### The copy on a Mac

On a Mac both apps are `NeuralGTR.app`, so putting the new one into Applications can take the earlier one's place, and then there is none to ask.
So the Electron app writes its copy into a file, which waits for the native one (`desktop/src/handover/copy-file.ts`). It says what the stream
would and has the same in it: no sign-in and no key.

1. In the Electron app the user presses **Move to the new NeuralGTR** and says yes in a native dialog, which names what is copied and what
   becomes of the file. When the disk is too full, that is said instead.
2. The copy is written to `handover-copy/` in the Electron app's own data folder. Settings then says that it waits, and has **Delete the copy**.
3. The native app looks every few seconds whether there is one, asks **Add it here?** with its day and the number of chats, and adds it like the stream.

| | |
| --- | --- |
| Who can open it | Only the user: the folder and the file are theirs alone from the moment they are made. The native app takes no file that others can open, that belongs to someone else, or that has a second name |
| Links | None is followed, for the folder or the file, by either app |
| Half a copy | Has another name until all of it is on the disk, and is never offered. One that a crash left is deleted at the Electron app's next start |
| Backups | The folder is taken out of Time Machine before anything is in it; if macOS refuses, there is no copy. A local snapshot of the whole disk can still have it for as long as macOS keeps that |
| How long it stays | Until it was added and the native app's own data says so, until **Delete the copy** in either app, or for 7 days: then either app deletes it, at its start or within the hour while it runs. If neither is opened again it stays, which the dialog says |
| The agent | The folder is in the Electron app's data, one of `PRIVATE_HOME_PATHS`: file tools refuse it, and sandboxed and computer-access commands can't read it. A command that the user allows in a project without the sandbox, or with their credentials, runs as the user and can, as it can the data itself |
| Another program of the same user | Can read it, as it can the Electron app's data ([Who can take part](#who-can-take-part)). The dialog says so |

#### Who can take part

On macOS there is no such channel. Elsewhere the Electron app opens a Unix socket (Windows: a named pipe with a random name) after the user's yes, for 5 minutes and one connection, and
leaves its address and a random 256-bit word in that folder, which only the user can open: by its mode, and on Windows by an access list with the user alone. Files there
and in `handover/` are the user's only from the moment they are made, and no link is followed. Node can't set who may open a named pipe on Windows; its
default lets others read at most, and without the word nothing is said. Whoever connects must say the word first; a wrong one
closes the door.

| Who | What stops them |
| --- | --- |
| Another user of the computer | The folder's permissions, and the word |
| A web page, a model's reply, a link, a paired device | The calls answer only the app's own window, and the dialog is the main process's |
| Something that pretends to be the Electron app | What arrives is treated as a backup of unknown origin: checked, never over what is there, no path from it is used, and nothing in it can run (only git's data of a checkpoint and none of its settings or hooks, sessions and automations in **Ask** mode, automations off, no folder that takes a project's rules or approvals for itself, no project that the app wouldn't open, no MCP server that is a command). A session, project or automation with a part that isn't what the app writes is left out and named (`web/src/lib/agent/shapes.ts`). An automation brings no instructions that the user doesn't see, and the result names each MCP server with its address. A server with the name of one whose tools the user no longer wants to be asked about is left out |
| **The agent** | The folder is one of `PRIVATE_HOME_PATHS`: file tools refuse it, and sandboxed and computer-access commands can't read it. bubblewrap covers only what is there when a command starts, so on Linux the app makes the folder before each one, and it is never deleted. A command without a sandbox runs as the user and can read it |
| **Another program of the same user** | **Nothing.** It can read the word. It could already read the same data from the Electron app's folder, except where a package keeps that folder from it (Flatpak), and there only in the minutes after a yes |

The last row is why no key goes this way. A program can't soundly prove which app it is to another one of the same user on Windows (DPAPI opens
for every program of the user) or Linux (nor does the keyring tell programs apart). On macOS it can, between two apps signed by
the same team, with a keychain group both are in; that isn't built ([decision](../project/decisions.md#2026-12-24-the-electron-app-hands-its-data-over-without-keys)).

#### Models

The Electron app's downloaded models aren't sent. While the rest is added, the native app reads that app's list itself and gives each file a second name (a
hard link) in its own `models` folder (`desktop/src/handover/models.ts`, `desktop/src/local-earlier.ts`). There is one file on the disk, which each app has
under a name of its own.

- **Only after the user's Copy or Add of everything.** Whoever copied only Code, or said no, finds these models in **Settings → Models → On this computer →
  Already on this computer** and takes them one at a time.
- **Neither app changes a finished file.** A download, an import and a conversion write a new file and rename it, so what one app downloads or deletes
  leaves the other's file whole, also while it runs. Windows may refuse to delete a file that a program has open: the app then says to stop the model in the other app first.
- **Deleting a model in one app frees no space while the other has it.** The question before says so, in both apps.
- **Kept elsewhere:** a file of the user's own, one in a folder they chose for downloads, and Ollama's and LM Studio's are used where they are, and this
  app never deletes them.
- **The user's own models** come with their instructions, settings and adapter. The instructions are text for the model; nothing in them runs or
  turns a tool on. How models are run (idle time, context, what speaks and listens) comes too while nothing was set here. The downloads folder and the conversations
  kept on disk don't, and a model that was too big for the computer's memory has to be started by hand again.
- **Not the engines.** A GPU engine and the MLX engine are programs, which this app downloads and checks for itself. The result says when one is needed.
- **What can't come is named** under **Still to set up here**: on another disk, on one without hard links (exFAT), or where a package doesn't see the other
  app's folder (Flatpak). Nothing is copied in full instead.

The list and the files count as being of unknown origin:

| Checked | How |
| --- | --- |
| The list | At most 16 MB and 1,000 models. One that can't be read means no models, and the rest is added all the same |
| Names | Only a plain name directly in that app's `models` or `adapters` folder. The size in the list isn't believed |
| Files | Only a regular file of the same user, opened without following a link. After it has its second name, that must be the very file that was opened (device and file number); otherwise the new name goes again |
| Content | Read under the new name, as for **Add from a file**: a GGUF model, all parts of a split one, or a whole MLX folder |
| What is here | Never replaced: another file of that name makes the new one `name-2` |

The code is in `desktop/src/handover/` (the channel, the format and both ends), `desktop/src/app-host/handover.ts` (the native app's state and
calls) and `web/src/lib/handover/` (what the window has, and adding it to the chats' file).

## Updates

`ngtr-update` looks 10 seconds after the start and every four hours, downloads a newer version, and puts it in place when the app
closes. Restart Now in its dialog closes the app for it and opens it again. `--update` does all of it without the window.

**A build updates itself only when it was given both** `NGTR_UPDATE_FEED` (an `https` address) and `NGTR_UPDATE_KEYS` (Ed25519 public keys,
separated by commas). Neither can be changed later by a setting, a file or the environment. No build was given them outside of CI's trials, so updates are off.

**A release is counted** when it was also given `NGTR_COUNT_FEED`, the Electron app's `NEURALGTR_UPDATE_FEED`: our server's `/updates/desktop`,
over `https`. The same address serves newer [recommended local models](local-models.md#the-recommended-list), asked for once a day. A build without
updates is refused one, so test builds and CI's never [count](analytics.md#app-installs), and recommend what they came with. CI's packages have
their updates from this computer, so they can't be given one either.

| Installed as | How it updates |
| --- | --- |
| The Mac app | Unpacked beside the old one, checked, then swapped by renaming |
| Windows | The new installer runs without a window once the app has closed |
| AppImage | The file is replaced in one step |
| `.deb`, `.rpm` with [our repository](#linux-repositories) | With the system's updates. **Settings → About** says that a new version is out and that the system installs it, and no dialog comes |
| Snap from the store | With the store's updates, said in the same way |
| Arch, `.tar.xz`, Flatpak, a Snap from a file, a `.deb` or `.rpm` whose repository was taken out | By hand; the app says once that a new version is out, and leads to its page |

`release.mjs` makes the feed's answer, signed with the private key in `NGTR_UPDATE_SIGNING_KEY`, and `release.mjs key FILE` makes a pair of
keys. A release reaches everyone over some days (seven by default); a check the user asks for doesn't wait.

**What is refused,** each with a test in `crates/ngtr-update/tests/`: an answer none of the keys signed, one for another app, an older or
equal version, a file whose size or SHA-256 isn't the signed one (checked after the download and again right before installing), and an
address that isn't `https`. On macOS the new app must also have the right id and version and a whole signature, from the same developer as
the app it replaces when that one has a developer's. After a refusal the app that was there is still there.

**What this can't prevent:** someone who controls the network can hold back the feed, and the app then only says it couldn't check, or
finds nothing when given an old answer. A program that already runs as the user can change the user's files, this app's too.

### Linux repositories

The `.deb` and the `.rpm` add a repository when they are installed, as [the Electron app's](desktop.md#linux-repositories) do, and it works the same way: signed lists as files of the
GitHub Release, to which the website redirects. **It is another one than the Electron app's**, with files of its own:

| | Address | Added as |
| --- | --- | --- |
| apt | `https://<site>/linux/native/apt` | `/etc/apt/sources.list.d/neuralgtr-native.sources`, key in `/usr/share/keyrings/neuralgtr-native.asc` |
| dnf | `https://<site>/linux/native/rpm` | `/etc/yum.repos.d/neuralgtr-native.repo`, key in `/etc/pki/rpm-gpg/RPM-GPG-KEY-neuralgtr-native` |

- **Why files of its own:** purging the Electron app's `.deb`, or removing its `.rpm`, deletes that app's file and key. A shared one would go too, and the native app would never hear of an update again.
- **Why an address of its own:** apt refuses one address that two files give different keys for, and then no update of the whole system works.
- **Only a release's package adds it,** one built with an `https` update feed. `add_repository=false` in `/etc/default/neuralgtr` keeps both apps' out. The scripts are in `app/packaging/linux/`.
- **Status (2026-12-27): no release has it, so the address answers 404.** `linux-repo.test.mjs` runs the scripts of both apps on a made-up system. `native-builds.yml` makes the lists with a throwaway key.
  In its first run apt's were empty, as they went by the files' names; since then [every package has to be in them](desktop.md#linux-repositories). With that, small made-up packages under the real names were
  installed by apt on Ubuntu 24.04 and dnf on Fedora, both on ARM, through the website's redirects and from the repository that the packages' own scripts add. The app's real packages weren't tried that way.

### The served feed

The website answers `/updates/native/latest.json` (`web/src/lib/changelog/native-feed.ts`), apart from the Electron app's `/updates/desktop`. It looks for
the file `NeuralGTR-Native-latest.json` in the newest stable GitHub release that has one, and hands out what is signed as it is: that was done when the release was made, with a key the website doesn't have. It adds only [when the release was published](#in-a-release).
**There is no such release, so the answer is 404,** and the app then says that it couldn't check.

- Pre-releases, drafts and tags other than `vX.Y.Z` are passed over, so a beta is never offered as an update. A newer release without the native app is passed over too.
- An answer that isn't its release's own gets a 404 as well: another version than the tag's, another app, no files, or a file that release doesn't have.
- When GitHub can't be reached, the last list the website read counts for a day; without one the answer is 503, and nothing keeps it. The website [reads the list every five minutes](web.md#changelog), so a new release shows within minutes.

### In a release

`.github/workflows/desktop-builds.yml` can build the native app for the same tag as the Electron one, with the same version, and put it into the same draft. **That is off**, and a release is
made as before, unless the repository variable `NEURALGTR_NATIVE_RELEASE` is `on`. Then a tag needs all of this, or there is no draft at all, for the Electron app either:

| Name | Kind | What |
| --- | --- | --- |
| `NGTR_UPDATE_SIGNING_KEY` | secret | The private update key. Only the job that looks at the settings and the one that makes the draft get it |
| `NGTR_UPDATE_KEYS` | variable | The public update key and that of a spare, with a comma between them |
| `NGTR_UPDATE_FEED` | variable | `https://<the website>/updates/native/latest.json` |
| The Apple and Linux ones | [as for the Electron app](desktop.md#publishing-a-release) | All of them. That release goes on without the Linux key; this one doesn't |
| The six Azure ones | [as for the Electron app](desktop.md#publishing-a-release) | All or none. With none the Windows installers are unsigned, and the build's log and the draft's notes say so; with some of them there is no release |

- `engine-passed.mjs` refuses when the [browser engine](#the-browser-engine)'s own tests didn't pass on the very commit of the tag: `browser-engine.yml` on Linux and Windows, `ci.yml` on macOS. Start both by hand on it
  before tagging: `ci.yml` skips the engine for a commit that didn't touch it, and skipped isn't passed. Nor is a run that isn't there or can't be read. It is asked in the first of the
  native app's jobs (`native-shared`), and all the others wait for that one. A test holds its list to `WEBSITES`: a system on which websites open can't be left out.
- `draft.mjs ready` says what is missing before anything is built, and that the private key belongs to a public one.
- Each system builds its packages, looks at the signatures in what it built (on macOS the notarization too, on Windows those of the installed programs) and starts them. Without a certificate for Windows ours must have none; a broken one is refused.
- The Flatpak and the Snap are made from the archives of that run, for both processors, and installed and started. The Arch package is built from the run's `.deb` for x64, installed and started.
- `draft.mjs gather` stops when one of the 18 packages is missing, writes [Arch's recipe](#flatpak-snap-and-arch), signs the `.rpm` files, the [Linux repositories](#linux-repositories) and the update answer, checks that answer with the public keys, and writes the checksums again.
- Both apps' packages are some 15 GB while they are gathered, so that job makes room first and leaves the browser engine's own parts out: the packages have them.

`.deb` files carry no signature of their own; the repository's covers them. Nor do the Flatpak and the Snap: `SHA256SUMS.txt` has their sums.

**A release reaches everybody over seven days, or at once:** `app/packaging/rollout.json` names the versions that take another number of days, `{ "1.2.3": 0 }` for everybody at once. Write it before the version is tagged, as it is
signed into the answer; the job that makes the draft says how many days it took. A copy only hears of the newest version, so when another release follows within days of a security fix, name that one too, or copies that
don't have the fix yet wait for it again.

**The days begin when the release is published.** The signed answer has the date of the draft, so the website adds when GitHub published it (`publishedAt`), and the app counts from the later of the two. Nobody signs that date. A false one can
only make copies wait longer, never shorter, and whoever could send it could hold back the whole answer as well. A release for everybody at once waits for no date.

**The app's own update doesn't look at Windows' signature,** so it goes from an unsigned version to another and to a signed one. What it demands on every system is the update key's signature on the answer and the file's SHA-256 in it.
`native-builds.yml` tries that with a forged answer and a changed file: on ARM between two unsigned versions, on x64 to one that a certificate made in the run has signed.

**Status (2026-12-29): the release job has never run on GitHub.** On Windows x64 an unsigned app updated itself there to a version signed with a certificate made for the run, and on ARM to another unsigned one. `draft.test.mjs` tries `draft.mjs` with made-up packages and keys. Not tried: real signing, and the Azure tool on Windows on ARM.

### Flatpak, Snap and Arch

A release has them as files. None is in a store: Flathub, the Snap Store and the AUR each need an account, and somebody who sends it in.

| | From the release | An update, until it is in a store |
| --- | --- | --- |
| Flatpak | `flatpak install --user NeuralGTR-<version>-linux-<processor>.flatpak`. The runtime comes from Flathub | The same with the new file |
| Snap | `sudo snap install --dangerous --classic NeuralGTR-<version>-linux-<processor>.snap`. `--dangerous` is `snapd`'s word for a Snap that no store signed | The same with the new file |
| Arch | Unpack `NeuralGTR-<version>-linux-aur.tar.gz`, then `makepkg -si` in its folder | The same with the new one |

- **The app says that a new version is out** and opens the release's page. It installs nothing over a package that something else put there.
- **Arch's recipe** (`app/packaging/aur.mjs`, from `linux/PKGBUILD` and `linux/SRCINFO`) names the release's two `.deb` files with their SHA-256. It is what the AUR takes, as `neuralgtr-native-bin`. CI
  compares `SRCINFO` with what `makepkg` says of the `PKGBUILD`.
- **From the Electron app's Flatpak, Snap or Arch package:** install the native one beside it, start it and bring the data over ([the whole handover](#the-whole-handover)). They have different names, so neither replaces the
  other. The Electron app says that the new one is there. Its Flatpak, and a Snap from a file, now hear of its own last version too: before, they were told to wait for a store that doesn't have it.
- **Status (2026-12-28): the release's jobs for these three have never run.** `native-builds.yml` made and used the x64 ones before; the ones for ARM are new. `native-handover.yml` tries the handover between both Flatpaks, both Snaps and both Arch packages.

### Homebrew and winget

`release-channels.yml` sends them when a release is published, and gives the native app when that release has it. Until then both go on with the Electron app.

- **Homebrew:** the same cask, `neuralgtr/tap/neuralgtr`, from `app/packaging/neuralgtr.rb`. `brew upgrade` leaves it alone, as the app updates itself. `brew upgrade --greedy` puts the native app in the Electron app's place; that one's data stays,
  and the cask says how to bring it over. `brew uninstall --zap` deletes the native app's data only.
- **winget:** the same package, `NeuralGTR.NeuralGTR`. `app/packaging/winget.mjs` writes the whole entry, as `wingetcreate update` wants an earlier version with an installer of the same kind. `winget upgrade --all` passes it over; who names
  it gets the native app beside the Electron one.
- **Status (2026-12-28): never sent.** The cask passes `brew style`, and winget's entry Microsoft's own schemas, both with made-up sums. `brew audit` and winget's review need a release that is there.

### A rehearsal

`try.mjs update` goes through an update with two packages, throwaway keys and a feed on this computer. An answer signed with another key and a file with one byte changed must be refused, then the app updates
itself, refuses an older version that is signed with the right key, and starts. CI does it on every system in `native-builds.yml`.

```bash
node app/packaging/release.mjs key key.pem                                       # prints the public key
export NGTR_UPDATE_KEYS=<public key> NGTR_UPDATE_FEED=http://127.0.0.1:47391/latest.json
NGTR_APP_VERSION=0.90.0 node app/packaging/mac.mjs arm64                         # again with 0.91.0, whose packages go to a folder of their own
NGTR_UPDATE_SIGNING_KEY="$(cat key.pem)" node app/packaging/try.mjs update "<the older app>/Contents/MacOS/neuralgtr-native" <folder> 0.91.0
```

**The whole release** is rehearsed by `.github/workflows/native-rehearsal.yml`, by hand, with the number of a **Native app builds** run of the last 24 hours. Its keys are made there, and it
sends nothing anywhere: no tag, no draft, no upload. It builds two Linux versions with the update address that a release has, takes the other packages from that run, and then

- has `draft.mjs` refuse without certificates, and gather, sign and list the 18 packages;
- makes what npm, Homebrew and winget get: `npm publish --dry-run`, `brew style` and `brew audit`, `winget validate`, and it installs the app by winget's entry and by the cask;
- puts the release on a stand-in for GitHub on the same machine (`rehearse.mjs`), whose certificate only that machine believes. The website's own code reads it there: a draft and a pre-release give no update, a published one does, and the
  Electron app's feed goes on with its last version;
- lets the earlier AppImage update itself through `https://neuralgtr.com`, and apt and dnf update the `.deb` and the `.rpm` from the repository that the packages themselves added.

```bash
gh workflow run native-rehearsal.yml -f run=<the number of the run>
gh workflow run native-rehearsal.yml -f run=<the number of the run> -f entries=<the number of a rehearsal>   # Homebrew's and winget's part alone, with what that one made for them
```

**Status (2026-12-29): passed,** over two runs. The 18 packages were made, signed and gathered, the `.rpm` signatures are right, the website answered for a draft, a pre-release and a published release as it should, and the AppImage, apt and dnf updated the app. `brew style`, `brew audit` and `winget validate` passed, and the app installed and opened by the cask and by winget's entry. From an entry on the computer itself, winget marks the installer as a file from the internet, and Windows asks about it, so the rehearsal turns that question off. By winget's own code, what comes from its own list is marked as trusted, and users aren't asked. A step that fails doesn't keep the later ones from being tried. It can't show real certificates, notarization, the token for winget, or a release on GitHub itself. How a release reaches copies over days is tested in `ngtr-update`.

**With real signatures it also has to show that macOS asks nothing,** on a Mac that never had the app: save a provider's key in the older version, let it update itself, and use that key in the newer one. No question
about the keychain may come up, neither at the first start nor after the update ([why](#the-keychain)). Nothing else shows this: [the packages' trial can't](#the-keychain-in-the-trial).

**Status (2026-12-26):** passed on a Mac with Apple silicon, with the key in use and again with only the spare's signature. The packages were signed for that computer only, and the feed was
the trial's own. The answer that `draft.mjs` makes was given to the website's check too, which took it, and not for another version. **Not tried:** a developer's signature and notarization, the keychain after an update, Windows and Linux
with these new refusals, and the website itself in between.

## ngtr-follow

A developer's tool, not shipped. It lists and follows sessions, never answering what the agent asks in one, and calls the app's
functions. In changes, calls and dialogs it writes out what can't be seen (`<U+202E>`), as the window does.

```bash
cd app
NGTR_SERVE_KEY=<key> cargo run -p ngtr-follow -- --serve http://127.0.0.1:4790 list
NGTR_SERVE_KEY=<key> cargo run -p ngtr-follow -- --serve http://127.0.0.1:4790 follow <session id or its start>
cargo run -p ngtr-follow -- --host /full/path/to/node list -- ../desktop/build/cli/ngtr.cjs host
cargo run -p ngtr-follow -- --app-host /full/path/to/desktop/dist/app-host.js --node /full/path/to/node --data /full/path/to/a/new/folder call code:projects
```

`ngtr serve key` prints the key. With `--host` it starts a host of its own, which sees the sessions saved on disk.

With `--app-host` it starts the app's own host (`npm run build` and `npm run web` in `desktop/` first) and shows its dialogs in
the terminal. Give it a folder of its own, never one an app is using. `--keychain` lets it keep secrets, sealed with a key named
`ngtr-follow` in your keychain.

## Tests

`cargo test` in `app/` needs no network and no keys. Most tests replay `app/fixtures/`, which
`web/src/lib/agent/app-fixtures.test.ts` records from the TypeScript code: whole conversations between the real host and
client with the view after each step, every command, transcripts, activities, lists, diffs, named pictures and the terminal's rules. The web tests fail when a
recording is out of date, so the two sides can't drift apart. After a change to the protocol or the host, record again, then
run the Rust tests:

```bash
cd web && npx vitest run src/lib/agent/app-fixtures.test.ts -u
```

The questions are recorded the same way by `desktop/src/app-host/native.test.ts`, into `app/fixtures/native.json`:

```bash
cd desktop && npx vitest run src/app-host/native.test.ts -u
```

Chats are recorded by `web/src/lib/workspace/headless.test.ts`, which runs the real hooks against a made-up server, into
`app/fixtures/chats.json` and `chat-answers.json`; `chat-commands.json` beside them has one of every command, written by hand:

```bash
cd web && npx vitest run src/lib/workspace -u
```

`desktop/src/app-host/workspace.test.ts` bundles the thread and runs it through the real loopback address: a reply, a sign-in,
a stop and a second start.

The window's tests (`ngtr-app/tests/window.rs`, and `chats.rs` for the chats) press and type in it without a screen or a host, and audit every session at
several sizes, in both themes and in every language.

`desktop/src/app-host/texts.test.ts` looks for every text of the app's catalogs in the window's source and in what the host's bundles hold. One
that neither has is listed in `unused-texts.ts` with the reason; the test fails for a text that isn't, and for a reason that no longer holds.

The other tests in `desktop/src/app-host/` write the lines the app writes to the real services, and check the refusals. The
rest run the client against a WebSocket server on loopback, and `HostProcess` against a stand-in host that crashes,
hangs or speaks another version.

## What it doesn't do yet

- **What [the checklist](desktop-parity.md) names,** row by row.
- **Try it for a model that listens** (`speech_trial.rs`) takes WAV, MP3 and FLAC files of up to 20 MB, not the other kinds a browser can read.
- **Screen control on a real screen:** it hasn't been tried on one yet ([Screen control](#screen-control)).
- **Extensions in the built-in browser** are off ([what is built](engine-extensions.md#what-is-built)), and [some of its parts](#the-built-in-browser) aren't on every system.
- **Calls of the Electron app's window and package** (`windows:*`, `shortcuts:set`, `updates:check`, `updates:restart`, `updates:status`) are refused by the host: the app has its own windows, asks
  `ngtr-native` for updates, and its menus take the user's keys from the chats' state, which is what `shortcuts:set` is for in the Electron app.
- **Around the package:** the stores: Flathub, the Snap Store and the AUR ([as files until then](#flatpak-snap-and-arch)).
- **The Electron app's account and keys** never come over ([the whole handover](#the-whole-handover)): the user signs in and types them again.

# app/AGENTS.md

Rules for the native desktop app (`app/`), on top of the repository's [AGENTS.md](../AGENTS.md), which always applies.
What each part does is in [docs/product/desktop-core.md](../docs/product/desktop-core.md). Read both before changing anything here.

- **Interface code lives in `crates/ngtr-app` only** (`ngtr-native` starts it and shows its update dialog); no other crate depends on a UI library. The others hold facts; words, colors
  and layout are the window's, and its words come from the web app's message catalogs (`words.rs`), never from the code.
- **The window is [Everglass](https://github.com/NeuralGTR/everglass),** pinned to a commit in `Cargo.toml`. A flaw in the framework is
  fixed there, with its test, not worked around here. The app itself is built without its `agent` feature, so no program
  can press an approval's buttons; tests and the sample have it. CI checks this.
- **Look at a change to the window** with the sample (`cargo run -p ngtr-app --example sample -- --look`, `--picture FILE`), and keep
  `tests/window.rs`' audit clean: every session, window size, theme and language.
- **The window looks like the web app:** black, white and neutral greys, hairlines rather than boxes, round buttons, Geist
  ([web.md](../docs/product/web.md#design)). Colors, icons and buttons come from `style.rs`, which follows the web app's
  `globals.css` and `icons.tsx`: change them together. Before a change to the look is done, put its picture beside the web
  app's own screen, in light, dark and at phone width; a clean audit doesn't say that it looks right.
- **`crates/ngtr-protocol` follows the TypeScript types,** field by field. What it doesn't know it keeps or passes over
  (`Other`, `extra`), so a newer host never breaks an older app; what it knows but can't read is an error, never a guess.
- **Tests replay `fixtures/`,** recorded by `web/src/lib/agent/app-fixtures.test.ts` and, for the app host's questions
  (`native.json`), `desktop/src/app-host/native.test.ts`, for a reply's charts, questions and quizzes (`visuals.json`) `desktop/src/app-host/visuals.test.ts`, for Office files (`office.json`) `desktop/src/app-host/office.test.ts`, and for chats (`chats.json`) `web/src/lib/workspace/headless.test.ts`. Never edit a fixture by hand: add the
  case there and record again. A Rust-only test is for what the TypeScript side doesn't have.
- **Lifecycles** follow [web/AGENTS.md](../web/AGENTS.md#lifecycles-are-state-machines): one enum, one pure `transition`, a
  driver at the edge.
- **The host process gets only the environment it is given,** and is started by its full path, never looked up in `PATH`.
- **A dialog the host asks for is the user's to answer.** Never answer one in code, and connect with `Client::start_own` only
  to a host this app started. A new question is added in `desktop/src/app-host/native.ts` and `ngtr-protocol/src/native.rs` together.
- **The installed app is apart from the Electron one:** its own name, id, data folder, keychain name and feed (`ngtr-package`). Never read or
  write the Electron app's.
- **A link only shows what is there** (`address.rs`, [Links](../docs/product/desktop-core.md#links-that-open-the-app)). Never let one write, send, run or
  approve anything, fill in a message, or bring an option of the program with it.
- **An update that isn't provably ours is refused** (`ngtr-update`, [Updates](../docs/product/desktop-core.md#updates)): signature, app, version, size and
  SHA-256, with the feed and keys fixed at build time. Never add a way around a check, and test each refusal.
- The serve key never goes into an error, a log or an address.
- `unsafe` is forbidden in the workspace. Dependency versions are declared once, in `Cargo.toml`; note a new one's license in
  the decision log.

## Layout

```
Cargo.toml            the workspace: versions of every dependency, lints
fixtures/             recorded host conversations, views, transcripts, activities, calls in words, turns' files, folders, sessions' figures and subagents, lists, diffs, code colors, tables, session tabs and search, named pictures, comments on code and the terminal's rules (JSON, one row a line)
packaging/            stage.mjs (what every package has), mac.mjs, windows.mjs + windows.iss, linux.mjs + linux/ (start.sh picks the program where the system may lack WebKitGTK), pins.json (Node and the tools, by SHA-256),
                      release.mjs (the signed feed), host-files.mjs (the list of a Mac app's host files, by SHA-256), try.mjs (starts, alters or updates a package); build/ is output, gitignored
crates/
  ngtr-protocol/      agent-protocol/v1 as types: item.rs, session.rs, view.rs (HostView, apply), wire.rs, command.rs, native.rs (what the app's own host asks, and the answers), terminal.rs (a project's terminal)
  ngtr-client/        the client: core.rs (no I/O), state.rs (its lifecycle), driver.rs, client.rs (the handle), serve.rs (`ngtr serve`), link.rs, own.rs (questions and notices of the app's own host), error.rs
  ngtr-host/          HostProcess: starts, watches and stops the TypeScript host; app.rs (AppHost: how the app's own is started), own.rs + own-files.mjs (a Mac package's host runs only its own files and Node)
  ngtr-keychain/      seals the host's secrets with a key in the system's keychain
  ngtr-chat/          chat-protocol/v1: state.rs (ChatState, apply), event.rs, message.rs, parts.rs (settings, projects, the account, ...), account.rs (the account's sections in Settings), connectors.rs, code.rs (Settings → Code), devices.rs (plugins, the browser extension, paired devices, Local Anywhere), shares.rs (shared models, what Voice offers), computers.rs (other computers whose models are used here), command.rs (every command, and the answers)
  ngtr-session/       what the Code window shows: list.rs, tabs.rs (open tabs), search.rs (finding past work, shown paths), activity.rs, transcript.rs, changes.rs, stats.rs (a session's figures), subagents.rs (their tree), terminal.rs (its output and keys)
  ngtr-system/        awake.rs (keeping the computer awake), files.rs (opening and showing them), clipboard.rs (its text), proxy.rs (the system's proxy), login.rs (starting with the computer)
  ngtr-text/          markdown.rs, mend.rs (half-written text), diff.rs, highlight.rs (what each part of a piece of code is), table.rs (sorting and copying tables), mentions.rs (pictures named in a message)
  ngtr-pictures/      pictures made smaller and PDF pages drawn, for the host and the window; svg.rs (SVG files and illustrations)
  ngtr-app/           the window: desk.rs (one window: state and what changes it), windows.rs (all of them, and who is told what), attach.rs (files for a message), handover.rs (bringing over what the Electron app has: the offer, progress and result), made_video.rs (a video the model made), overview.rs (the Inspector's first tab), plugged.rs (what plugins add there and over the message field), browser.rs (the user's own servers in the Inspector), browser_settings.rs (Settings, Browser: only where websites open), running.rs (the button for the local models that run), server_form.rs (what an MCP server asks for), frames.rs (pages of MCP servers and plugins, and what they ask), python.rs (the hidden page that runs a chat's Python), donate.rs (the Donate dialog), speech_trial.rs (Try it for models that speak or listen), control_settings.rs (what is allowed without asking, and an organization's policy), panes.rs (its files and changes), preview.rs (a file shown there) + office.rs (Word, Excel and PowerPoint files), chats.rs + chats_view.rs (the chats: state, and how they look), waiting.rs (the line while a reply hasn't started, in chats and Code), handoff.rs (Continue in Code), side.rs (a side question about a session), chats_settings.rs + chats_settings_view.rs (Settings), models_settings.rs + models_settings_view.rs (its Models), local_models.rs + local_models_view.rs (the models on this computer), local_offer.rs (those the model menu can start or get), locating.rs (asking the system where the user is), own_models.rs (models of one's own, and trying one that decides), local_import.rs (Safetensors weights), local_api_settings.rs (the local API and the tools to launch), connectors_settings.rs (Settings → Connectors), code_settings.rs + code_lists_settings.rs (Settings → Code; the hooks and MCP servers in it), rules.rs (the permission rules editor there and in the overview), code_share.rs (a session's read-only link), comment.rs (lines selected in a diff: Comment and Side question), secret.rs (the masked box for `request_secret`), screen_setup.rs (screen control: its setup on macOS, and its settings), aloud.rs (reading a reply aloud), voice_mode.rs (voice mode), dictation.rs (the microphone of the message fields), joins.rs + plugins_settings.rs + devices_settings.rs + anywhere_settings.rs (plugins, the browser extension and phones, Local Anywhere; joins.rs has their state and the pairing dialog), plan_settings.rs (the ChatGPT plan), shares_settings.rs (Shared), computers_settings.rs (Your computers), voice_settings.rs, skills_settings.rs (Settings → Skills; the form is skills.rs's `Form`), knowledge_settings.rs, presets_settings.rs, shortcuts_settings.rs, account_settings.rs, first.rs (the first start and the tips), folders.rs (the folders of a project, gathered in a dialog), cloud.rs (a session on a cloud computer), live.rs (the window of an app a reply uses in the background), elsewhere.rs (Code on another computer: its dialog, and the sidebar's card), about_settings.rs (its Knowledge, Presets, Keyboard shortcuts, the account's sections and About), chats_account.rs (signing in, and the account's row), projects.rs + projects_view.rs (a project's page), project_dialog.rs (making and changing one, and the frame of the chats' dialogs), share.rs + share_view.rs (sharing a chat or a project, reporting), schedules.rs (scheduled chats), canvas.rs (the document beside a chat), chats_sample.rs (made-up ones), terminal.rs (the project's terminal), view.rs, foot.rs (the message field and its row, tasks, Redo), slash.rs (its menu of slash commands and what one does), mention.rs (its menu for `@`), bars.rs (above it: the goal, subagents at work, a cap that is near by limits.rs, a change of model), worktree.rs (the branch's menu in the header), automations.rs (a project's automations), skills.rs (the panel's skills), meter.rs (how full the model's window is, for Code and the chats), sidebar.rs (projects, their menus and sessions), tabs.rs (the session tabs), menus.rs (the menu bar, and what an action does wherever the user is), address.rs (the links that open the app), life.rs (the app without its window: tray, Dock badge, when it ends), style.rs (colors, icons, buttons, fonts), talk.rs (the transcript, ready to draw), rows.rs (its rows: messages, calls, approvals, files), describe.rs (a call and a run of lookups in words), markdown.rs (replies as blocks, with their code and tables), visuals.rs (charts, questions and illustrations in them) + diagrams.rs (Mermaid, drawn by a page in the system's web view) + quiz.rs (quizzes and flashcards), peek.rs (the preview beside a chat or session) + pages.rs (strangers' HTML in the system's web view, and what it may reach), words.rs
                      (the message catalogs), link.rs (the real host), sample.rs (a made-up host, for tests and examples/sample.rs);
                      fonts/ (Geist and its license)
  ngtr-native/        the installed program: main.rs (options, one copy, installing an update at the end), notice.rs (the update dialog), login.rs (the switch for starting at login), places.rs (the windows kept for the next start), system.rs (the host's questions `ngtr-system` answers)
  ngtr-package/       where an installed app's parts and data are; once.rs (one running copy, and what a second one hands it)
  ngtr-update/        release.rs (the signed answer), updater.rs (check, download, verify), place.rs (replacing the app), state.rs
  ngtr-follow/        the command-line program: main.rs, print.rs, ask.rs (the host's questions in the terminal)
```

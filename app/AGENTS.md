# app/AGENTS.md

Rules for the native desktop app (`app/`), on top of the repository's [AGENTS.md](../AGENTS.md), which always applies.
What each part does is in [docs/product/desktop-core.md](../docs/product/desktop-core.md). Read both before changing anything here.

- **No interface code in these crates,** and no dependency on a UI library. They hold facts; words, colors and layout are the
  interface's, and its words come from the message catalogs.
- **`crates/ngtr-protocol` follows the TypeScript types,** field by field. What it doesn't know it keeps or passes over
  (`Other`, `extra`), so a newer host never breaks an older app; what it knows but can't read is an error, never a guess.
- **Tests replay `fixtures/`,** recorded by `web/src/lib/agent/app-fixtures.test.ts` and, for the app host's questions
  (`native.json`), `desktop/src/app-host/native.test.ts`. Never edit a fixture by hand: add the
  case there and record again. A Rust-only test is for what the TypeScript side doesn't have.
- **Lifecycles** follow [web/AGENTS.md](../web/AGENTS.md#lifecycles-are-state-machines): one enum, one pure `transition`, a
  driver at the edge.
- **The host process gets only the environment it is given,** and is started by its full path, never looked up in `PATH`.
- **A dialog the host asks for is the user's to answer.** Never answer one in code, and connect with `Client::start_own` only
  to a host this app started. A new question is added in `desktop/src/app-host/native.ts` and `ngtr-protocol/src/native.rs` together.
- The serve key never goes into an error, a log or an address.
- `unsafe` is forbidden in the workspace. Dependency versions are declared once, in `Cargo.toml`; note a new one's license in
  the decision log.

## Layout

```
Cargo.toml            the workspace: versions of every dependency, lints
fixtures/             recorded host conversations, views, transcripts, activities, lists and diffs (JSON, one row a line)
crates/
  ngtr-protocol/      agent-protocol/v1 as types: item.rs, session.rs, view.rs (HostView, apply), wire.rs, command.rs, native.rs (what the app's own host asks, and the answers)
  ngtr-client/        the client: core.rs (no I/O), state.rs (its lifecycle), driver.rs, client.rs (the handle), serve.rs (`ngtr serve`), link.rs, own.rs (questions and notices of the app's own host), error.rs
  ngtr-host/          HostProcess: starts, watches and stops the TypeScript host; app.rs (AppHost: how the app's own is started)
  ngtr-keychain/      seals the host's secrets with a key in the system's keychain
  ngtr-session/       what the Code window shows: list.rs, activity.rs, transcript.rs, changes.rs
  ngtr-text/          markdown.rs, mend.rs (half-written text), diff.rs
  ngtr-follow/        the command-line program: main.rs, print.rs, ask.rs (the host's questions in the terminal)
```

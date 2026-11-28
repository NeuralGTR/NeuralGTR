# desktop/AGENTS.md

Rules for NeuralGTR Desktop (`desktop/`), on top of the repository's [AGENTS.md](../AGENTS.md), which
always applies (its **Desktop** section has the security rules for the window, the server, the sandbox
and computer access). Read both before changing anything here.

## Lifecycles

Main-process lifecycles (quitting, updates, the bundled server, local models, MCP servers, the
terminal, background commands) follow the state-machine rules in [web/AGENTS.md](../web/AGENTS.md#lifecycles-are-state-machines):
one union, a pure `transition`, a driver at the edge, and consumers (quit handlers, menus, IPC handlers,
windows) that branch only on selectors of the machine. Use them for new lifecycles and when you rework one.

## Tests

- **Test IPC through the raw message the page sends**, through the real handler and its sender check,
  not through a mock client. Test the refusals (wrong sender, a path outside the project, a missing
  approval) as well as the happy path.
- **`src/code/host.test.ts` is the IPC harness** for `host.ts`: only `electron` is stood in for (ipcMain collects the
  real handlers, `invoke` sends the page's raw message from a sender URL, the native dialogs answer as the test says),
  with `HOME` and `userData` in a temporary folder and real git. Add new `code:*` channel tests there.
- **Write contracts as tables.** Sandbox rules, path rules, IPC validation, approvals and packaging are
  contracts: one table of cases across channels or paths, not one test per case.
- Never add test-only parameters or exports to production modules (`now`, `delay`, a budget); use
  vitest's fake timers and stubbed globals.
- No tests that only check a file, export or feature is gone.

## Rebuilding the app

- **Every rebuild sets the account service** so sign-in works (owner, 2026-11-26): build with
  `NEURALGTR_ACCOUNT_SERVER=https://<the service>` (`npm run build`, `npm run make*`), since the address is fixed at
  build time (`scripts/build-info.mjs`). If you don't know the address, ask the owner before building; never ship a
  build without it. Details in [desktop.md](../docs/product/desktop.md#builds).

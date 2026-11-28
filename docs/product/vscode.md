# VS Code extension

Status: built (2026-11-28). Installed from a `.vsix` for now; not yet in the Visual Studio Marketplace or Open VSX.

**NeuralGTR for VS Code** (`vscode/`) opens [`ngtr`](desktop.md#ngtr), NeuralGTR Code in a terminal, beside your
editor. One key opens it in the folder you're working in, with the open file or the lines you selected already in the
message box. This page covers installing it, using it, its settings, and how it works.

## Installing it

The extension needs `ngtr` on your computer ([Installing ngtr from npm](desktop.md#installing-ngtr-from-npm)):

```bash
npm install -g @neuralgtr/ngtr
```

Then build the extension and install it:

```bash
cd vscode && npm ci && npm run build && npx @vscode/vsce package --no-dependencies
code --install-extension neuralgtr-vscode-0.1.0.vsix
```

It needs VS Code 1.146 or later. Editors built on VS Code that install `.vsix` files (Cursor, VSCodium, Windsurf) work
the same way.

## Using it

Press **Cmd+Alt+G** (**Ctrl+Alt+G** on Windows and Linux), run **NeuralGTR: Open ngtr with this file** from the
Command Palette, or pick it from the editor's right-click menu.

- **The first time** in a folder, it opens `ngtr` in a terminal in the editor area beside the file. `ngtr` runs in the
  workspace folder that holds the open file (the first workspace folder when no file is open, or the file's own
  folder when it isn't in one).
- **The file or selection** goes in `ngtr`'s message box as a mention: `@src/a.ts` for the file, `@src/a.ts#L12` for
  one line, `@src/a.ts#L37-42` for several. A selection that ends at the start of a line doesn't take that line. Type
  your question after it and press Enter; `ngtr` attaches those lines to the message
  ([The full-screen interface](desktop.md#the-full-screen-interface)). Nothing is sent until you press Enter.
- **Pressed again,** it adds the new mention to the `ngtr` already open for that folder and brings it to the front,
  so you can collect several places before you ask. Each workspace folder gets its own `ngtr`.
- A file outside the folder `ngtr` runs in isn't added, since `ngtr` only reads files in its project; a note says so.
- If `ngtr` isn't found, the terminal closes and a message says how to install it or where to set its path.

To use another key, change it in **Keyboard Shortcuts** (the command is `neuralgtr.ngtr`).

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `neuralgtr.ngtr.path` | `ngtr` | The `ngtr` command: a name on your `PATH` or a full path. |
| `neuralgtr.ngtr.args` | `[]` | Extra arguments, such as `["--mode", "auto-edit"]`, `["--standalone"]` or `["--server", "https://…"]` ([ngtr](desktop.md#ngtr)). |

`ngtr` reads its own settings as always: the server, your sign-in, `~/.neuralgtr/ngtr.json` for
[themes and keys](desktop.md#themes-and-keybinds).

## How it works

- `vscode/src/extension.ts` registers the command and opens the terminal with `ngtr` as its program (no shell in
  between), in the editor area beside the file (`ViewColumn.Beside`).
- `vscode/src/mention.ts` is the pure part, tested with vitest: the selected lines, the path from the folder (with `/`
  on every system and spaces escaped as `\ `), and the mention text. `ngtr` reads the same format
  (`desktop/cli/attach.ts`).
- **A new `ngtr`** gets the mention in `NGTR_PREFILL`. `ngtr` puts it in the message box at start and removes it from
  its environment, so the agent's commands never see it. That avoids typing into the terminal before `ngtr` is ready
  for keys.
- **An open `ngtr`** gets the mention typed into its terminal, with a space before and after and no Enter.
- The extension sends nothing over the network and has no settings of its own beyond the two above. What `ngtr` sends,
  and where, is as described in [ngtr](desktop.md#ngtr).
- CI runs `npm run lint` (eslint and the TypeScript typecheck), `npm test` and `npm run build` in `vscode/`
  (`.github/workflows/ci.yml`, the **VS Code extension** job).

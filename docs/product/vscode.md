# VS Code extension

Status: built (2026-11-28). Installed from a `.vsix` for now; not yet in the Visual Studio Marketplace or Open VSX.

**NeuralGTR for VS Code** (`vscode/`) opens [`ngtr`](code.md#ngtr), NeuralGTR Code in a terminal, beside your
editor. One key opens it in the folder you're working in, with the open file or the lines you selected already in the
message box. It also puts the models on your computer in VS Code's own chat. This page covers installing it, using
both, its settings, and how it works.

## Installing it

The key that opens `ngtr` needs `ngtr` on your computer ([Installing ngtr from npm](code.md#installing-ngtr-from-npm));
local models in Chat don't:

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
  ([The full-screen interface](code.md#the-full-screen-interface)). Nothing is sent until you press Enter.
- **Pressed again,** it adds the new mention to the `ngtr` already open for that folder and brings it to the front,
  so you can collect several places before you ask. Each workspace folder gets its own `ngtr`.
- A file outside the folder `ngtr` runs in isn't added, since `ngtr` only reads files in its project; a note says so.
- If `ngtr` isn't found, the terminal closes and a message says how to install it or where to set its path.

To use another key, change it in **Keyboard Shortcuts** (the command is `neuralgtr.ngtr`).

## Local models in VS Code's Chat

Your [local models](local-models.md) are in Chat's model picker under **NeuralGTR**, for asking, editing and VS Code's
agent. They run on your computer: what you ask them goes to
[the local API](local-models.md#a-local-api-for-other-apps) and nowhere else.

### Setting it up

A guide, **Use your own models in VS Code**, is on VS Code's **Welcome** page, with a button for each step; it ticks a
step off once it works. **NeuralGTR: Set up local models** in the Command Palette, or a click on **NeuralGTR** in the
status bar, opens a menu that says where things stand and offers the steps that help.

1. In the NeuralGTR desktop app, turn on **Settings → Models → On this computer → Local API for other apps** and copy
   its key. `ngtr models serve` has the same API and works too.
2. In VS Code, run **NeuralGTR: Set the local API key** from the Command Palette and paste it. A message says how many
   models were found.
3. Pick one in Chat's model picker (under **Manage Models** when it isn't shown there yet).

The status bar always says which it is:

| Status bar | What it means | What helps |
| --- | --- | --- |
| **NeuralGTR: set up** | No key yet | **Set key**, or the guide |
| **NeuralGTR: 3 models** | Connected | **Open Chat** |
| **NeuralGTR: no models** (yellow) | Connected, but no local model that can chat | Get one in the desktop app, then **Check again** |
| **NeuralGTR: API off** (yellow) | Nothing answers at the address | Turn the local API on, then **Check again** |
| **NeuralGTR: wrong key** (red) | The API refused the key | **Set key** with the current one |
| **NeuralGTR: wrong address** (red) | The address in the settings isn't on this computer | **Change the address** |
| **NeuralGTR: problem** (yellow) | The API answered something else | The message says what |

To hide it, right-click the status bar and untick **NeuralGTR local models**.

### Good to know

- **The key** is kept in VS Code's secret storage, encrypted with the system keychain, never in a settings file. Run the
  command again to change it, or leave the box empty to remove it.
- **Tools.** VS Code's agent can use every chat model; small models make more mistakes with its many tools. A tool call
  with a common slip (a number as text, a wrong name for the same tool) is repaired as in our own apps.
- **Stopping** a reply ends the request, so the model stops working at once.
- **A model's thinking** isn't shown: VS Code has no published way for an extension to show it. A model that thinks for
  long looks quiet until its answer starts.
- **When something is off,** the chat says what to do: nothing answers at the address (turn the local API on), the key
  was refused (a new one was made in the app), or the API's own words, such as a model that doesn't fit in memory. The
  models stay in the picker while the API is off.
- **What VS Code still does itself.** Chat with a local model is meant to work without a GitHub sign-in, but VS Code's
  own small tasks (titles, commit messages) use GitHub's models unless you point `chat.utilityModel` at another, or
  set `chat.byokUtilityModelDefault` to the main model. A Copilot Business or Enterprise administrator can turn off
  models from extensions.
- **Remote windows** (SSH, containers, WSL): the extension runs on the remote machine there, and looks for the local
  API on that machine.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `neuralgtr.ngtr.path` | `ngtr` | The `ngtr` command: a name on your `PATH` or a full path. |
| `neuralgtr.ngtr.args` | `[]` | Extra arguments, such as `["--mode", "auto-edit"]`, `["--standalone"]` or `["--server", "https://…"]` ([ngtr](code.md#ngtr)). |
| `neuralgtr.localModels.address` | `http://127.0.0.1:11800` | Where the local API is, when you changed its port. Only an address on this computer is taken, and only from your own settings, never a project's. |

`ngtr` reads its own settings as always: the server, your sign-in, `~/.neuralgtr/ngtr.json` for
[themes and keys](code.md#themes-and-keybinds).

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
- `vscode/src/models.ts` registers the `neuralgtr` language model provider
  ([VS Code's API for it](https://code.visualstudio.com/api/extension-guides/ai/language-model-chat-provider)): the key,
  the model list, VS Code's messages and tools in and out, and the words for what goes wrong. The list is read again
  when the window comes to the front. It also holds the status bar entry and its menu; `vscode/src/status.ts` is what
  they say for each state, tested on its own. The guide is `walkthroughs` in `vscode/package.json`, its pictures in
  `vscode/media/` (no words in them, in the theme's colours).
- `vscode/src/local-api.ts` is its part without VS Code, tested against a real HTTP server: `GET /v1/models` and
  `POST /v1/chat/completions` with streaming. It reads replies and repairs tool calls with the web app's own code
  (`web/src/lib/chat/sse.ts`, `web/src/lib/tools/repair.ts`).
- The extension itself talks only to the local API, on this computer. What `ngtr` sends, and where, is as described in
  [ngtr](code.md#ngtr).
- **Checked** (2026-12-22) in VS Code 1.151 with a stand-in for the local API: the list, streaming, a tool call and its
  result, stopping, each message above, the status bar's states and the guide. Not yet with a real model, or by hand in the Chat view.
- CI runs `npm run lint` (eslint and the TypeScript typecheck), `npm test` and `npm run build` in `vscode/`
  (`.github/workflows/ci.yml`, the **VS Code extension** job).

/**
 * NeuralGTR for VS Code (docs/product/vscode.md): one command, Cmd+Alt+G (Ctrl+Alt+G), opens `ngtr` in a terminal
 * beside the editor, in the folder of the open file, with that file or its selection in the message box as
 * `@path#L37-42`. Pressed again, it adds the new mention to the ngtr already open for that folder. It also puts this
 * computer's local models in VS Code's own chat (models.ts).
 */
import path from "node:path";

import * as vscode from "vscode";

import { startLocale, translator } from "@/lib/i18n/core";
import { negotiateLocale } from "@/lib/i18n/locale";

import { mention, projectPath, selectedLines } from "./mention.js";
import { registerLocalModels } from "./models.js";

const say = translator("vscode");

/** The ngtr terminal opened for each folder. */
const open = new Map<string, vscode.Terminal>();

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  // VS Code's display language, matched to a catalog and loaded before any words are shown.
  await startLocale(negotiateLocale({ acceptLanguage: vscode.env.language }));
  registerLocalModels(context);
  context.subscriptions.push(
    vscode.commands.registerCommand("neuralgtr.ngtr", () => openNgtr()),
    vscode.window.onDidCloseTerminal((t) => {
      for (const [folder, term] of open) if (term === t) open.delete(folder);
      // A terminal that ends at once with an error is almost always ngtr not being found.
      const started = startedAt.get(t);
      startedAt.delete(t);
      if (started && Date.now() - started < 5000 && t.exitStatus?.code !== 0) {
        void vscode.window.showErrorMessage(say("notStarted"), say("openSettings")).then((pick) => {
          if (pick) void vscode.commands.executeCommand("workbench.action.openSettings", "neuralgtr.ngtr");
        });
      }
    }),
  );
}

export function deactivate(): void {}

const startedAt = new WeakMap<vscode.Terminal, number>();

function openNgtr(): void {
  const editor = vscode.window.activeTextEditor;
  const doc = editor?.document;
  const file = doc && doc.uri.scheme === "file" ? doc.uri.fsPath : null;
  const folder = (doc && vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath) ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? (file ? path.dirname(file) : undefined);

  let text = "";
  if (file && folder) {
    const rel = projectPath(folder, file, path.sep === "\\" ? "\\" : "/");
    if (rel) {
      const s = editor!.selection;
      text = mention(rel, selectedLines({ startLine: s.start.line, startChar: s.start.character, endLine: s.end.line, endChar: s.end.character }));
    } else void vscode.window.showWarningMessage(say("outsideFolder"));
  }

  const key = folder ?? "";
  const running = open.get(key);
  if (running && running.exitStatus === undefined) {
    // Typed into ngtr's message box, after a space so ngtr reads it as a mention; not sent.
    if (text) running.sendText(` ${text} `, false);
    running.show(false);
    return;
  }

  const config = vscode.workspace.getConfiguration("neuralgtr.ngtr");
  const term = vscode.window.createTerminal({
    name: "ngtr",
    shellPath: config.get<string>("path") || "ngtr",
    shellArgs: config.get<string[]>("args") ?? [],
    cwd: folder,
    // ngtr puts it in the message box at start and drops it from its environment (desktop/cli/tui-app.ts).
    env: text ? { NGTR_PREFILL: `${text} ` } : undefined,
    location: { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
    iconPath: new vscode.ThemeIcon("terminal"),
  });
  startedAt.set(term, Date.now());
  open.set(key, term);
  term.show(false);
}

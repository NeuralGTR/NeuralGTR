/**
 * This computer's local models in VS Code's own chat (docs/product/vscode.md#local-models-in-vs-codes-chat): a language
 * model provider on the local API of the NeuralGTR desktop app or of `ngtr models serve` (local-api.ts talks to it).
 *
 * The key is kept in VS Code's SecretStorage (encrypted with the system keychain), typed once in a password box, and sent
 * only to the API. The address is an application setting, so a project's own settings can't point it elsewhere, and only
 * an address on this computer is taken.
 *
 * The status bar always says where things stand (status.ts); a click on it opens a menu with the steps that help, and
 * the welcome guide (package.json's `walkthroughs`) goes through the setup the first time.
 */
import * as vscode from "vscode";

import { translator } from "@/lib/i18n/core";
import { LOCAL_API_ORIGIN, localKeyOk, localOrigin, type LocalApiModel } from "@/lib/models/local-api";

import { ApiError, chat, limits, listModels, tokensOf, type Message, type Part } from "./local-api.js";
import { statusOf, type State, type Step } from "./status.js";

const say = translator("vscode");

/** The provider's id in package.json (`languageModelChatProviders`). */
const VENDOR = "neuralgtr";
const KEY = "neuralgtr.localApiKey";
const SETTING = "neuralgtr.localModels.address";
/** The last list the API gave, kept across restarts. */
const KNOWN = "neuralgtr.localModels";
/** The context keys that tick the welcome guide's steps off. */
const CONNECTED = "neuralgtr.localModels.connected";
const HAS_KEY = "neuralgtr.localModels.hasKey";
const GUIDE = "neuralgtr.neuralgtr-vscode#neuralgtr.localModels";

interface ModelInfo extends vscode.LanguageModelChatInformation {
  readonly vision: boolean;
}

const info = (m: LocalApiModel): ModelInfo => {
  const { input, output } = limits(m);
  return {
    id: m.id,
    name: m.id,
    family: m.id,
    version: "1",
    detail: say("thisComputer"),
    maxInputTokens: input,
    maxOutputTokens: output,
    // The API doesn't say which models call tools; without it a model isn't offered to VS Code's agent at all.
    capabilities: { toolCalling: true, imageInput: !!m.vision },
    vision: !!m.vision,
  };
};

function toPart(p: unknown): Part[] {
  if (p instanceof vscode.LanguageModelTextPart) return [{ type: "text", text: p.value }];
  if (p instanceof vscode.LanguageModelToolCallPart) return [{ type: "call", id: p.callId, name: p.name, input: p.input }];
  if (p instanceof vscode.LanguageModelToolResultPart) return [{ type: "result", id: p.callId, parts: p.content.flatMap(toPart) }];
  if (p instanceof vscode.LanguageModelPromptTsxPart) return [{ type: "text", text: JSON.stringify(p.value) }];
  if (p instanceof vscode.LanguageModelDataPart) {
    if (p.mimeType.startsWith("image/")) return [{ type: "image", mime: p.mimeType, data: p.data }];
    if (p.mimeType.startsWith("text/") || p.mimeType === "application/json") return [{ type: "text", text: new TextDecoder().decode(p.data) }];
  }
  // Marks meant for other providers (cache hints, another model's thinking) aren't part of the conversation.
  return [];
}

const toMessage = (m: vscode.LanguageModelChatRequestMessage): Message => ({
  // VS Code sends its instructions with a role its published types don't name.
  role: m.role === vscode.LanguageModelChatMessageRole.Assistant ? "assistant" : m.role === vscode.LanguageModelChatMessageRole.User ? "user" : "system",
  parts: m.content.flatMap(toPart),
});

/** Runs `work` with a signal that a cancelled token aborts. */
async function cancellable<T>(token: vscode.CancellationToken, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ac = new AbortController();
  if (token.isCancellationRequested) ac.abort();
  const sub = token.onCancellationRequested(() => ac.abort());
  try {
    return await work(ac.signal);
  } catch (e) {
    throw ac.signal.aborted ? new vscode.CancellationError() : e;
  } finally {
    sub.dispose();
  }
}

class LocalModels implements vscode.LanguageModelChatProvider<ModelInfo> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeLanguageModelChatInformation = this.changed.event;
  /** The models VS Code was last given, to tell it only of a real change. */
  private given = "";
  private state: State = { is: "checking" };
  private readonly bar = vscode.window.createStatusBarItem("neuralgtr.localModels", vscode.StatusBarAlignment.Right, 90);

  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly memory: vscode.Memento,
  ) {
    this.bar.name = say("statusName");
    this.bar.command = "neuralgtr.localModels.setup";
    this.to(this.state);
    this.bar.show();
  }

  dispose(): void {
    this.bar.dispose();
    this.changed.dispose();
  }

  /** The state found out, shown in the status bar. */
  private to(state: State): void {
    this.state = state;
    const s = statusOf(state);
    this.bar.text = s.text;
    this.bar.tooltip = s.detail;
    this.bar.backgroundColor = s.tone === "plain" ? undefined : new vscode.ThemeColor(`statusBarItem.${s.tone}Background`);
    this.bar.accessibilityInformation = { label: `${say("statusName")}: ${s.detail}`, role: "button" };
    void vscode.commands.executeCommand("setContext", CONNECTED, state.is === "on");
    // A refused key isn't one to tick the step off with.
    void vscode.commands.executeCommand("setContext", HAS_KEY, state.is !== "setup" && state.is !== "key" && state.is !== "checking");
  }

  /** The state a failure means; null when it says nothing about the API (a chat stopped, one reply cut off). */
  private stateOf(e: unknown, origin: string): State | null {
    if (e instanceof vscode.CancellationError) return null;
    if (!origin) return { is: "address" };
    if (!(e instanceof ApiError) || e.why === "cut") return null;
    if (e.why === "down") return { is: "down", origin };
    return e.why === "key" ? { is: "key" } : { is: "other", origin, detail: e.message };
  }

  /** The API's address from the setting; throws what to fix when it isn't one on this computer. */
  private origin(): string {
    const origin = localOrigin(vscode.workspace.getConfiguration().get<string>(SETTING) || LOCAL_API_ORIGIN);
    if (!origin) throw new Error(say("badAddress"));
    return origin;
  }

  private words(e: unknown, origin: string): string {
    if (!(e instanceof ApiError)) return e instanceof Error ? e.message : String(e);
    if (e.why === "down") return say("apiDown", { origin });
    if (e.why === "key") return say("keyRefused");
    if (e.why === "cut") return say("cutOff");
    return say("apiFailed", { origin, detail: e.message });
  }

  async provideLanguageModelChatInformation(options: vscode.PrepareLanguageModelChatModelOptions, token: vscode.CancellationToken): Promise<ModelInfo[]> {
    let key = await this.secrets.get(KEY);
    // Asked for only when the user is adding models, never while VS Code looks on its own.
    if (!key && !options.silent) key = (await this.askKey()) ?? undefined;
    if (!key) this.to({ is: "setup" });
    const models = key ? await this.list(key, options.silent, token) : [];
    this.given = JSON.stringify(models);
    return models;
  }

  /**
   * The models, or the last ones known while the API is off or refuses the key: a chat with one then says what to do,
   * where a model gone from the picker would leave the user with VS Code's own "not found".
   */
  private async list(key: string, silent: boolean, token: vscode.CancellationToken): Promise<ModelInfo[]> {
    let origin = "";
    try {
      origin = this.origin();
      const models = await cancellable(token, (signal) => listModels({ origin, key }, signal));
      await this.memory.update(KNOWN, models);
      this.to({ is: "on", count: models.length });
      return models.map(info);
    } catch (e) {
      const state = this.stateOf(e, origin);
      if (state) this.to(state);
      if (!silent && !(e instanceof vscode.CancellationError)) this.show(e, origin);
      return this.memory.get<LocalApiModel[]>(KNOWN, []).map(info);
    }
  }

  private show(e: unknown, origin: string): void {
    const setKey = say("setKey");
    void vscode.window.showErrorMessage(this.words(e, origin), ...(e instanceof ApiError && e.why === "key" ? [setKey] : [])).then((pick) => {
      if (pick === setKey) void this.manage();
    });
  }

  async provideLanguageModelChatResponse(
    model: ModelInfo,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const origin = this.origin();
    const key = await this.secrets.get(KEY);
    if (!key) throw new Error(say("keyNeeded"));
    try {
      await cancellable(token, (signal) =>
        chat(
          { origin, key },
          {
            model: { id: model.id, vision: model.vision },
            messages: messages.map(toMessage),
            tools: (options.tools ?? []).map((t) => ({ name: t.name, description: t.description, schema: t.inputSchema })),
            required: options.toolMode === vscode.LanguageModelChatToolMode.Required,
            options: options.modelOptions,
          },
          {
            text: (text) => progress.report(new vscode.LanguageModelTextPart(text)),
            call: (id, name, input) => progress.report(new vscode.LanguageModelToolCallPart(id, name, input)),
          },
          signal,
        ),
      );
    } catch (e) {
      if (e instanceof vscode.CancellationError) throw e;
      // One chat's own trouble (a prompt too long, a model that doesn't fit) isn't the API's.
      const state = this.stateOf(e, origin);
      if (state && state.is !== "other") this.to(state);
      throw new Error(this.words(e, origin), { cause: e });
    }
  }

  provideTokenCount(_model: ModelInfo, text: string | vscode.LanguageModelChatRequestMessage): Promise<number> {
    return Promise.resolve(tokensOf(typeof text === "string" ? [{ type: "text", text }] : text.content.flatMap(toPart)));
  }

  /** Asks for the key; "" to remove the one kept, null when the box was closed. */
  private async askKey(): Promise<string | null> {
    const typed = await vscode.window.showInputBox({
      title: say("keyTitle"),
      prompt: say("keyPrompt"),
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (!v.trim() || localKeyOk(v.trim()) ? null : say("keyMalformed")),
    });
    if (typed === undefined) return null;
    const key = typed.trim();
    if (key) await this.secrets.store(KEY, key);
    else await this.secrets.delete(KEY);
    return key;
  }

  /** The command that sets the key, then says whether it works and how many models it gives. */
  async manage(): Promise<void> {
    const key = await this.askKey();
    if (key === null) return;
    if (!key) {
      this.to({ is: "setup" });
      return void vscode.window.showInformationMessage(say("keyRemoved"));
    }
    await this.check("keySaved");
  }

  /** Asks the API again and says the result: after a new key, or because the user asked. */
  private async check(why: "keySaved" | "checked"): Promise<void> {
    const key = await this.secrets.get(KEY);
    if (!key) return this.to({ is: "setup" });
    this.to({ is: "checking" });
    const source = new vscode.CancellationTokenSource();
    const now = JSON.stringify(await this.list(key, false, source.token));
    source.dispose();
    // `list` has moved it on from "checking", through `to`.
    const state = this.state as State;
    if (state.is === "on") this.connected(why === "keySaved" ? say("keySaved", { count: state.count }) : statusOf(state).detail, state.count > 0);
    if (now !== this.given) this.changed.fire();
  }

  private connected(text: string, canChat: boolean): void {
    const open = say("openChat");
    void vscode.window.showInformationMessage(text, ...(canChat ? [open] : [])).then((pick) => {
      if (pick) void this.step("chat");
    });
  }

  /** The status bar's menu: where things stand, then the steps that help. */
  async menu(): Promise<void> {
    const s = statusOf(this.state);
    const words: Record<Step, { label: string; description?: string }> = {
      chat: { label: `$(comment-discussion) ${say("openChat")}`, description: say("openChatHint") },
      key: { label: `$(key) ${say("setKey")}` },
      check: { label: `$(refresh) ${say("checkAgain")}` },
      address: { label: `$(gear) ${say("changeAddress")}` },
      guide: { label: `$(book) ${say("openGuide")}` },
    };
    const pick = await vscode.window.showQuickPick(
      s.steps.map((step) => ({ ...words[step], step })),
      { title: say("statusName"), placeHolder: s.detail },
    );
    if (pick) await this.step(pick.step);
  }

  private async step(step: Step): Promise<void> {
    if (step === "key") return this.manage();
    if (step === "check") return this.check("checked");
    if (step === "chat") await vscode.commands.executeCommand("workbench.action.chat.open");
    else if (step === "address") await vscode.commands.executeCommand("workbench.action.openSettings", SETTING);
    else await vscode.commands.executeCommand("workbench.action.openWalkthrough", GUIDE, false);
  }

  refresh(): void {
    this.changed.fire();
  }

  /** Looks again when the window comes to the front: the app may have been opened, or a model added, meanwhile. */
  async look(): Promise<void> {
    const key = await this.secrets.get(KEY);
    if (!key) return this.to({ is: "setup" });
    const source = new vscode.CancellationTokenSource();
    const now = JSON.stringify(await this.list(key, true, source.token));
    source.dispose();
    if (now !== this.given) this.changed.fire();
  }
}

export function registerLocalModels(context: vscode.ExtensionContext): void {
  const provider = new LocalModels(context.secrets, context.globalState);
  context.subscriptions.push(
    provider,
    vscode.lm.registerLanguageModelChatProvider(VENDOR, provider),
    vscode.commands.registerCommand("neuralgtr.localModels.setKey", () => provider.manage()),
    vscode.commands.registerCommand("neuralgtr.localModels.setup", () => provider.menu()),
    context.secrets.onDidChange((e) => {
      if (e.key === KEY) provider.refresh();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SETTING)) provider.refresh();
    }),
    vscode.window.onDidChangeWindowState((s) => {
      if (s.focused) void provider.look();
    }),
  );
  void provider.look();
}

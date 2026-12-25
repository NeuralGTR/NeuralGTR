/** What the app keeps, as `chat-protocol/v1` shows it (protocol.ts). */

import { connectorTile, makerTile } from "@/components/ui/brands";
import * as marks from "@/components/ui/brand-marks";
import { avatarBlend } from "@/lib/accounts/avatar";
import { consoleUrl } from "@/lib/accounts/client";
import { projectCodeSessions } from "@/lib/chat/projects";
import type { Workspace } from "@/hooks/use-workspace";
import { ACCOUNT_FEATURES } from "@/lib/accounts/features";
import { chatWindow, type ModelInfo } from "@/lib/chat/api-client";
import { estimateTokens } from "@/lib/chat/attachments";
import { chatUsage, spendState } from "@/lib/chat/chat-usage";
import { chatContextInfo, chatTotal, contextRows } from "@/lib/chat/context-info";
import { contextUsage } from "@/lib/chat/context-usage";
import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { modelSwitch } from "@/lib/chat/model-switch";
import { chatEntries, sameTurn, toolRunsState, toolRunsSummary } from "@/lib/chat/tool-runs";
import { basesFor } from "@/lib/knowledge/knowledge";
import { effortChoices, type ModelOptions } from "@/lib/models/model-options";
import { ADAPTER_SCALE, CUSTOM_OPTIONS, MAX_CUSTOM_NAME, MAX_CUSTOM_SYSTEM, OPTION_NAMES } from "@/lib/models/local-custom";
import { SPECIALISTS } from "@/lib/models/local-jobs";
import { formatter, translator } from "@/lib/i18n/core";
import { activePreset } from "@/lib/models/presets";
import { INSTALL_NGTR, LAUNCH_PICKER, launchCommandOf, LISTED_TOOLS } from "@/lib/models/launch-tools";
import { apiEnv, maskedKey, type ApiStatus } from "@/lib/models/local-api-status";
import type { ImportView, LocalStatus } from "@/lib/models/local-models";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { localConnectionId } from "@/lib/models/local-label";
import type { Connectors, useMcpApps } from "@/hooks/use-connectors";
import { IDLE } from "@/lib/connectors/connect-machine";
import { connectorFor, CONNECTORS } from "@/lib/connectors/directory";
import { codeSettings, DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import type { ManagedPolicy } from "@/lib/managed-policy";
import { SETUP_IDLE } from "@/lib/models/local-setup-machine";
import { externalModelId } from "@/lib/models/providers";
import { readAheadState, readingOf } from "@/lib/models/read-ahead";
import { bestFor, isFast, MAKER_NAMES, makerFromName, modelCard, modelTitle, STRENGTHS, strengthScore } from "@/lib/models/model-strengths";
import { modelFacts, tagLines } from "@/lib/models/model-tags";
import { isLocalModel, isMissing } from "@/lib/models/model-choice";
import type { Preferences } from "@/lib/sync/preferences";
import { syncedSize } from "@/lib/sync/size";
import type { ChatMessage } from "@/types/chat";

import type { AccountView, ChatInfo, ConnectorOffer, ConnectorsView, ChatMeter, ChatState, HandoffView, LocalApiKeys, LocalApiView, LocalSetupView, LocalView, Made, MessageView, ModelNameView, RowView, SideView, VoiceView, WelcomeView } from "./protocol";
import { agoWords } from "./ago";
import { canvasView, NO_SCHEDULES, schedulesView } from "./beside";
import { attachmentView, chatInfo, codeSessionView, messageView, projectView } from "./publish";
import { codeView } from "./code-commands";
import { computersView } from "./computers";
import { pluginLook, themeViews } from "./plugin-looks";
import { shortcutsView } from "./shortcut-commands";
import { waitView } from "./wait-commands";

const CONNECTOR_OFFERS: ConnectorOffer[] = CONNECTORS.map(({ id, name, auth, category, token }) => ({ id, name, auth, category, makeToken: token?.url ?? null, tile: connectorTile(id, marks) }));
const MAKER_TILES = Object.fromEntries(MAKER_NAMES.map((m) => [m, makerTile(m, marks)]));

const NO_METER: ChatMeter = { context: { used: 0, exact: false }, usage: chatUsage([]), summarized: false, switched: null, total: null, rows: [], bases: [], searched: "" };

export const emptyState = (): ChatState => ({
  seq: 0,
  chats: {},
  open: null,
  messages: [],
  settings: DEFAULT_SETTINGS,
  look: { theme: "system", look: null, language: "auto" },
  shortcuts: { mac: false, list: [] },
  themes: themeViews(),
  models: [],
  modelNames: {},
  serverError: null,
  handoff: null,
  side: null,
  voice: null,
  wait: null,
  projects: [],
  codeSessions: [],
  ago: agoWords("en"),
  memories: [],
  knowledge: { bases: [], reading: {}, error: null, missing: 0, syncError: null },
  schedules: NO_SCHEDULES,
  account: {
    status: "loading",
    host: "",
    mode: null,
    user: null,
    unanswered: null,
    error: null,
    keychain: true,
    announcement: "",
    off: [],
    sharing: false,
    sharedProjects: false,
    sharedModels: false,
    sync: { status: "off", at: null, error: null, tooBig: 0, usage: null },
  },
  local: null,
  localDownload: { status: "idle" },
  localSetup: { plan: null, state: SETUP_IDLE },
  welcome: null,
  localImport: { status: "idle" },
  localApi: null,
  connectors: { servers: null, loadError: null, state: IDLE, placing: null, placeError: null, apps: { on: null, error: null } },
  computers: computersView(),
  code: codeView(DEFAULT_CODE_SETTINGS, null),
  connectorDirectory: CONNECTOR_OFFERS,
  makerTiles: MAKER_TILES,
  rows: [],
  queue: [],
  canvas: null,
  meter: NO_METER,
  typing: null,
  zone: 0,
  notice: null,
  streaming: [],
  replying: [],
});

function accountView({ account, features, sharingOn, sharedProjectsOn, chat }: Workspace): AccountView {
  const { info } = account;
  const s = chat.accountSync;
  return {
    // The app's own sign-in says first; the session follows once the service has answered.
    status: features.app?.status === "waiting" ? "waiting" : !info ? "loading" : info.user ? "signed-in" : "signed-out",
    host: features.host,
    mode: info?.mode ?? null,
    user: info?.user
      ? {
          id: info.user.id,
          email: info.user.email,
          name: info.user.name,
          picture: avatarBlend(info.user.id),
          ...(info.user.role === "admin" ? { admin: { console: consoleUrl(info.adminUrl, features.app && "server" in features.app ? features.app.server : undefined) } } : {}),
        }
      : null,
    unanswered: features.app?.status === "signed-in" && info && !info.user ? features.app.user.email : null,
    error: features.error ?? (features.app?.status === "signed-out" ? features.app.error : null) ?? account.error,
    keychain: features.app?.keychain !== false,
    announcement: info?.announcement ?? "",
    off: ACCOUNT_FEATURES.filter((f) => features.off(f)),
    sharing: sharingOn,
    sharedProjects: sharedProjectsOn,
    sharedModels: !!info?.user && info.mode !== "off" && info.sharedModels === true && !features.off("providers"),
    sync: { status: s.status, at: s.lastSyncedAt, error: s.error, tooBig: s.tooBig, usage: s.usage && { ...s.usage, size: syncedSize(s.usage.bytes) } },
  };
}

function meterOf({ chat }: Workspace): ChatMeter {
  const project = chat.projects.find((p) => p.id === chat.active?.projectId);
  const bases = basesFor(chat.knowledge.bases, chat.active ?? undefined, project, activePreset(chat.settings)).map((b) => b.name);
  const searched = formatter().list(bases, "unit");
  if (!chat.active) return { ...NO_METER, bases, searched };
  const { messages, summary, id } = chat.active;
  const model = chat.models.find((m) => m.id === chat.settings.model);
  const usage = chatUsage(messages);
  const context = contextUsage(messages, summary ? estimateTokens(summary.text) : 0);
  const last = messages.findLast((m) => m.role === "assistant" && m.stats)?.stats;
  const spend = model?.pricing ? spendState(chat.conversations, id, chat.settings.spendLimits, Date.now()) : null;
  return {
    context,
    contextLength: chatWindow(model),
    usage,
    ...(spend ? { spend: { chat: spend.chat, day: spend.day, reached: spend.reached?.kind ?? null } } : {}),
    summarized: !!summary,
    switched: chat.isStreaming ? null : modelSwitch(last?.model, model, context.used),
    total: chatTotal(usage),
    rows: model ? contextRows(chatContextInfo(chat.active, model, context, chat.settings, chat.conversations), 0) : [],
    bases,
    searched,
  };
}

function modelNames(models: ModelInfo[], options: Record<string, ModelOptions>, chosen: string): Record<string, ModelNameView> {
  const best = bestFor(models);
  const missing = isMissing(models, chosen);
  return Object.fromEntries(
    [...models, ...(missing ? [{ id: chosen }] : [])].map((m: ModelInfo) => {
      const card = modelCard(m);
      const ranks = STRENGTHS.map((s) => [s.id, strengthScore(m, s.id)] as const).filter(([, n]) => n > 0);
      const view: ModelNameView = {
        title: modelTitle(m, options[m.id]?.alias),
        place: missing && m.id === chosen ? "missing" : isLocalModel(m) ? "device" : isAnywhereModel(m) ? "anywhere" : m.provider ? "provider" : "hosted",
        ...(m.provider ? { provider: m.provider.label } : {}),
        ...(m.provider && !isLocalModel(m) && !isAnywhereModel(m) ? { prefix: externalModelId(m.provider.id, "") } : {}),
        ...(card ? { blurb: card.blurb } : {}),
        best: best.get(m.id) ?? [],
        ranks: Object.fromEntries(ranks),
        fast: isFast(m),
        facts: modelFacts(m, true).map(({ label, note }) => ({ label, note })),
        tags: tagLines(m),
        efforts: effortChoices(m.id),
      };
      return [m.id, view];
    }),
  );
}

export const made = <T extends object>(x: T, name: string): Made<T> => {
  const maker = makerFromName(name);
  return maker ? { ...x, maker } : x;
};

const CUSTOM_LIMITS: LocalView["customLimits"] = {
  name: MAX_CUSTOM_NAME,
  system: MAX_CUSTOM_SYSTEM,
  scale: ADAPTER_SCALE,
  options: OPTION_NAMES.map((name) => ({ name, min: CUSTOM_OPTIONS[name].min, max: CUSTOM_OPTIONS[name].max, whole: CUSTOM_OPTIONS[name].step === 1 })),
};

function localView({ gateway: _key, download: _own, better: _plan, ...s }: LocalStatus): LocalView {
  void [_key, _own, _plan];
  const ahead = readAheadState();
  return {
    ...s,
    models: s.models.map((m) => {
      const reading = readingOf(ahead, externalModelId(localConnectionId(m.id), m.id));
      return made(reading ? { ...m, reading } : m, m.repo ?? m.name);
    }),
    found: s.found.map((f) => made(f, f.name)),
    suggestions: s.suggestions.map((x) => made(x, x.repo)),
    specialists: SPECIALISTS.filter((x) => !s.models.some((m) => m.repo === x.repo)).map((x) => made(x, x.name)),
    customLimits: CUSTOM_LIMITS,
  };
}

export const apiKeys = (url: string, key: string): LocalApiKeys => ({ key, ...apiEnv(url, key) });

function apiView({ key, ...s }: ApiStatus): LocalApiView {
  const task = translator("localModels")("launchTools.task");
  return { ...s, masked: apiKeys(s.url, maskedKey(key)), tools: LISTED_TOOLS.map((x) => ({ id: x.id, name: x.name, command: launchCommandOf(x, task) })), install: INSTALL_NGTR, picker: LAUNCH_PICKER };
}

function rowsOf(messages: readonly ChatMessage[], streaming: boolean): RowView[] {
  const place = new Map(messages.map((m, i) => [m.id, i]));
  const entries = chatEntries(messages, streaming ? messages.at(-1)?.id : undefined);
  return entries.map((e, i) => {
    const turn = { joined: i > 0 && sameTurn(entries[i - 1], e), goesOn: sameTurn(e, entries[i + 1]) };
    if (e.kind === "message") return { id: e.message.id, at: [place.get(e.message.id)!], ...turn };
    const { failed, running } = toolRunsState(e.runs);
    return { id: e.id, at: e.runs.map((r) => place.get(r.id)!), ...turn, tools: { words: running ?? toolRunsSummary(e.runs), failed, running: running !== null } };
  });
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

function connectorsView({ servers, loadError, state, placing, placeError, apps }: LocalPart["connectors"]): ConnectorsView {
  return {
    servers:
      servers &&
      servers
        .filter((s) => s.type === "http")
        .map((s) => {
          const c = connectorFor(s.url);
          // A token or public connector has nothing to sign in to; a custom one might use OAuth.
          return { name: s.name, id: c?.id ?? null, title: c?.name ?? s.name, host: hostOf(s.url ?? ""), place: s.place ?? "device", signsIn: (c?.auth ?? "oauth") === "oauth", signedIn: s.signedIn === true, needsSignIn: s.needsSignIn === true };
        }),
    loadError,
    state,
    placing,
    placeError,
    apps: { on: apps.on, error: apps.error },
  };
}

/** What runs on this computer, for {@link stateOf}. */
export interface LocalPart {
  status: LocalStatus | null;
  setup: LocalSetupView;
  welcome: WelcomeView | null;
  importing: ImportView;
  api: ApiStatus | null;
  policy: ManagedPolicy | null;
  handoff: HandoffView | null;
  side: SideView | null;
  voice: VoiceView | null;
  connectors: Connectors & { apps: Pick<ReturnType<typeof useMcpApps>, "on" | "error"> };
}

/** `before` keeps the messages' list when none of them changed. */
export function stateOf(w: Workspace, p: Preferences, { status, setup, welcome, importing, api, connectors, policy, handoff, side, voice }: LocalPart, before: ChatState): ChatState {
  const { chat } = w;
  const chats: Record<string, ChatInfo> = {};
  for (const c of chat.conversations) chats[c.id] = chatInfo(c);
  if (chat.active?.private) chats[chat.active.id] = chatInfo(chat.active);
  const messages: MessageView[] = (chat.active?.messages ?? []).map((m, i, all) => messageView(m, { citations: !!chat.settings.citations, writing: chat.isStreaming && i === all.length - 1 }));
  const { bases, reading, error, missing, syncError } = chat.knowledge;
  return {
    seq: before.seq,
    chats,
    open: chat.active?.id ?? null,
    messages: messages.length === before.messages.length && messages.every((m, i) => m === before.messages[i]) ? before.messages : messages,
    settings: chat.settings,
    look: { theme: p.theme, look: p.look ?? pluginLook(), language: p.language ?? "auto" },
    shortcuts: shortcutsView(),
    themes: themeViews(),
    models: chat.models,
    modelNames: modelNames(chat.models, chat.settings.modelOptions, chat.settings.model),
    serverError: chat.serverError,
    projects: chat.projects.map(projectView),
    handoff,
    side,
    voice,
    wait: waitView(w),
    codeSessions: chat.projects.flatMap((x) => projectCodeSessions(x, chat.codeSessions)).map(codeSessionView),
    ago: agoWords(),
    memories: chat.memories,
    knowledge: { bases, reading, error, missing, syncError },
    schedules: schedulesView(chat.schedules.state, chat.models),
    account: accountView(w),
    local: status && localView(status),
    localDownload: status && status.download.status !== "idle" ? made(status.download, status.download.label) : { status: "idle" },
    localSetup: setup,
    welcome,
    localImport: importing,
    localApi: api && apiView(api),
    connectors: connectorsView(connectors),
    computers: computersView(),
    code: codeView(codeSettings(), policy),
    connectorDirectory: CONNECTOR_OFFERS,
    makerTiles: MAKER_TILES,
    rows: rowsOf(chat.active?.messages ?? [], chat.isStreaming),
    queue: chat.queue.map((q) => ({ id: q.id, text: q.text, attachments: q.attachments.map(attachmentView) })),
    canvas: chat.canvas ? canvasView(chat.canvas) : null,
    meter: meterOf(w),
    typing: chat.sync.typing,
    zone: -new Date().getTimezoneOffset(),
    notice: chat.sync.notice,
    streaming: [...chat.streamingIds],
    replying: [...chat.replyingIds],
  };
}

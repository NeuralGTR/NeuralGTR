/**
 * What the native app may ask of its chats, settings and account (`chat-protocol/v1`, protocol.ts). Each command is
 * checked here, where it enters, then done by the function the page's own button calls. A command that starts a reply is
 * answered once it has started: the reply itself comes as events. An error is the words to show.
 */

import { ago, api, deviceName } from "@/lib/accounts/client";
import type { AccountDetails } from "@/lib/accounts/types";
import type { ChatVoice } from "@/hooks/use-chat-voice";
import { removeChat, type Workspace } from "@/hooks/use-workspace";
import type { useConnectors, useMcpApps } from "@/hooks/use-connectors";
import type { useLocalApi } from "@/hooks/use-local-api";
import type { useLocalSetup } from "@/hooks/use-local-setup";
import { builtInTheme } from "@/lib/built-in-themes";
import { parseLanguage, saveLanguage } from "@/lib/i18n/language-choice";
import { loadCustomTheme, loadTheme, saveThemes } from "@/lib/theme";
import { loadChatSkill, chatSkills, skillCommand, skillHintName } from "@/lib/tools/skill-tools";
import { canvasTitle, undo, withVersion } from "@/lib/chat/canvas";
import { backupJson, conversationToMarkdown, fileSlug, parseBackup } from "@/lib/chat/chat-export";
import { chatEntries, sameTurn, toolRunsState, toolRunsSummary } from "@/lib/chat/tool-runs";
import { draftSkill } from "@/lib/chat/api-client";
import { cleanSettings, createId, DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { getFullText, putFullText } from "@/lib/chat/file-store";
import { LOCATION_ASK_KEY, LOCATION_SKIP_KEY, placeAt, shouldAskLocation } from "@/lib/chat/location";
import { withQuestion } from "@/lib/chat/side-question";
import { searchChats } from "@/lib/chat/search-chats";
import { translator } from "@/lib/i18n/core";
import { MAX_SOURCES } from "@/lib/knowledge/knowledge";
import { cleanPresets, pickModel, pickPreset, removePreset, savePreset } from "@/lib/models/presets";
import { createSchedule, deleteSchedule, pauseSchedule, runScheduleNow } from "@/lib/schedules/client";
import { parseScheduleInput, zoneName } from "@/lib/schedules/schedules";
import { shareApi, shareUrl } from "@/lib/sharing/client";
import { avatarBlend } from "@/lib/accounts/avatar";
import { linkCode, unlinkCode } from "@/lib/chat/projects";
import { projectShareApi } from "@/lib/sharing/projects";
import { REPORT_REASONS } from "@/lib/sharing/types";
import { runOutputTool } from "@/lib/tools/tool-output";
import type { Attachment, ChatSettings, MemoryCategory, Project } from "@/types/chat";
import { REALTIME_MODEL, REALTIME_VOICES, TRANSCRIBE_MODEL } from "@/lib/voice/realtime-request";
import { languageLabel, SPEECH_LANGUAGES } from "@/lib/voice/voice";

import { quickInstruction } from "./beside";
import { bool, list, object, oneOf, optional, text, whole, type Fields, within } from "./fields";
import { accountCommands } from "./account-commands";
import { codeCommands } from "./code-commands";
import { controlCommands } from "./control-commands";
import { deviceCommands } from "./device-commands";
import { connectorCommands } from "./connector-commands";
import { computerCommands } from "./computers";
import { firstCommands, type First } from "./first-commands";
import { handoffCommands, type Handoff } from "./handoff-commands";
import { sessionLinkCommands } from "./session-link-commands";
import { sideCommands, type Side } from "./side-commands";
import { shareCommands } from "./share-commands";
import { skillCommands } from "./skill-commands";
import { localCommands } from "./local-commands";
import { mediaCommands } from "./media-commands";
import { providerCommands } from "./provider-commands";
import type { DeviceView, VoiceChoices } from "./protocol";
import { pluginTheme } from "./plugin-looks";
import { shortcutCommands } from "./shortcut-commands";
import { voiceCommands } from "./voice-commands";
import { waitCommands } from "./wait-commands";

export interface Reach {
  /** The app as last rendered. Read again after `settle`. */
  now(): Workspace;
  /** **Set it up** for a model on this computer. */
  setup(): ReturnType<typeof useLocalSetup>;
  /** The first start's welcome. */
  first(): First;
  /** The local API for other apps. */
  api(): ReturnType<typeof useLocalApi>;
  /** The connectors, and whether MCP servers may show pages of their own. */
  connectors(): { list: ReturnType<typeof useConnectors>; apps: ReturnType<typeof useMcpApps> };
  /** The **Continue in Code** dialog. */
  handoff(): Handoff;
  /** The panel with a side question about a Code session. */
  side(): Side;
  /** Voice mode. */
  voice(): ChatVoice;
  /** Renders what was changed, so `now` has it. */
  settle(): void;
}

/** People with the picture their account has, for a client that draws it itself. */
const withPicture = <T extends { id: string }>(m: T) => ({ ...m, picture: avatarBlend(m.id) });

export type Command = (a: Fields, r: Reach) => unknown;

const id = (a: Fields, name = "id") => text(a[name], name, 200);
const CATEGORIES = ["identity", "preference", "work", "project", "relationship", "other"] as const satisfies readonly MemoryCategory[];
const MAX_TEXT = 4_000_000;
/** Room for the largest video (MAX_VIDEO_BYTES) as a data URL. */
const MAX_KEPT = 30_000_000;

const attachments = (v: unknown, most = 50): Attachment[] =>
  list(v ?? [], "attachments", most).map((x) => {
    const a = object(x, "attachments");
    return {
      ...(a as unknown as Attachment),
      id: text(a.id, "id", 200),
      name: text(a.name, "name", 1000),
      size: Number(a.size) || 0,
      kind: oneOf(a.kind, ["text", "pdf", "image", "video"] as const, "kind"),
      text: typeof a.text === "string" ? a.text : "",
      truncated: a.truncated === true,
      ...(a.dataUrl === undefined ? {} : { dataUrl: /^data:image\/[a-z+.-]+;base64,/.test(String(a.dataUrl)) ? String(a.dataUrl) : undefined }),
    };
  });

/** The chat being shown is the one a command is about: the window may be a moment behind. */
function openChat(a: Fields, { now }: Reach) {
  const { chat } = now();
  if (a.chat !== undefined && a.chat !== chat.activeId) throw new Error(translator("chat")("chatApp.anotherChatOpen"));
  if (!chat.active) throw new Error(translator("chat")("chatApp.noChatOpen"));
  return chat;
}

/** Any chat, the private one too. */
function chatOf(a: Fields, { now }: Reach) {
  const { chat } = now();
  const c = [...chat.conversations, ...(chat.active ? [chat.active] : [])].find((x) => x.id === id(a));
  if (!c) throw new Error(translator("chat")("chatApp.chatGone"));
  return c;
}

const project = (a: Fields, { now }: Reach): Project => {
  const p = now().chat.projects.find((x) => x.id === id(a));
  if (!p) throw new Error(translator("chat")("chatApp.projectGone"));
  return p;
};

/** A change to the settings: known ones only, each of its default's kind. */
function settingsPatch(v: unknown): Partial<ChatSettings> {
  const patch = object(v, "settings");
  const optionals: Record<string, string> = { sendKey: "string", toolRounds: "number", memorySync: "string", presets: "object", preset: "string", spendLimits: "object", analytics: "boolean" };
  for (const [k, value] of Object.entries(patch)) {
    const kind = Object.hasOwn(DEFAULT_SETTINGS, k) ? typeof DEFAULT_SETTINGS[k as keyof ChatSettings] : optionals[k];
    // null puts an optional one back to unset.
    if (!kind || (value === null ? !(k in optionals) : typeof value !== kind || (kind === "number" && !Number.isFinite(value)))) throw new Error(`Not a setting: ${k}`);
  }
  return Object.fromEntries(Object.entries(patch).map(([k, value]) => [k, value ?? undefined]));
}

const COMMANDS: Record<string, Command> = {
  // ---- Chats
  open: (a, r) => void r.now().chat.setActiveId(chatOf(a, r).id),
  new: (a, { now }) => now().chat.newChat(optional(a.project, (v) => text(v, "project", 200))),
  private: (a, { now }) => now().chat.setPrivate(bool(a.on, "on")),
  keep: (_a, { now }) => now().chat.saveChat(),
  /**
   * `place`: the answer to `{ ask: "place" }`, which a message that needs to know where the user is gets while no
   * location is set (docs/product/web.md#location): a place, or "skip" / "never" to send without one.
   */
  send(a, r) {
    const chat = openChat(a, r);
    const said = typeof a.text === "string" ? a.text.slice(0, MAX_TEXT) : "";
    const files = attachments(a.attachments);
    if (!said.trim() && !files.length) return { sent: false };
    const place = optional(a.place, (v) => object(v, "place"));
    if (place?.skip === "never") window.localStorage.setItem(LOCATION_ASK_KEY, "never");
    else if (place?.skip === "once") window.sessionStorage.setItem(LOCATION_SKIP_KEY, "1");
    else if (place) {
      const location = text(place.location, "location", 120);
      chat.setSettings((s) => ({ ...s, location }));
      // The message is sent with the settings it is rendered with.
      r.settle();
    } else if (shouldAskLocation(chat.settings.location, said)) return { sent: false, ask: "place" };
    void r.now().chat.send(withQuestion(said), files);
    return { sent: true };
  },
  /** The name of the town at a position, which the window had from the system after the user asked for it. */
  "place.name": (a) => placeAt(within(a.latitude, "latitude", -90, 90), within(a.longitude, "longitude", -180, 180)),
  stop: (a, r) => openChat(a, r).stop(),
  "queue.now": (a, { now }) => now().chat.sendNow(id(a)),
  "queue.remove": (a, { now }) => now().chat.unqueue(id(a)),
  regenerate: (a, r) => void openChat(a, r).regenerate(optional(a.model, (v) => text(v, "model", 300))),
  continue: (a, r) => void openChat(a, r).continueReply(),
  edit: (a, r) => void openChat(a, r).editMessage(id(a), text(a.text, "text", MAX_TEXT)),
  version: (a, r) => openChat(a, r).switchBranch(id(a), whole(a.to, "to")),
  rename: (a, r) => r.now().chat.renameChat(chatOf(a, r).id, text(a.title, "title", 1000)),
  pin: (a, r) => r.now().chat.setPinned(chatOf(a, r).id, bool(a.on, "on")),
  move: (a, r) => r.now().chat.moveChat(chatOf(a, r).id, optional(a.project, (v) => text(v, "project", 200))),
  delete: (a, r) => removeChat(r.now().chat, chatOf(a, r).id),
  "delete.all": (_a, { now }) => now().chat.clearAll(),
  search: (a, { now }) => searchChats(now().chat.conversations, typeof a.query === "string" ? a.query : "").map(({ chat, snippet }) => ({ id: chat.id, title: chat.title, snippet })),
  /** A chat as Markdown, to save as a file. */
  export: (a, r) => {
    const c = chatOf(a, r);
    return { name: `${fileSlug(c.title)}.md`, text: conversationToMarkdown(c) };
  },
  backup: (_a, { now }) => ({ name: `neuralgtr-chats-${new Date().toISOString().slice(0, 10)}.json`, text: backupJson(now().chat.conversations.filter((c) => c.messages.length)) }),
  "backup.add": (a, { now }) => {
    const chats = parseBackup(text(a.text, "text", 500_000_000));
    return { found: chats.length, added: now().chat.importChats(chats) };
  },
  /** The transcript as it is shown: messages, and runs of tool calls folded into one line in words. */
  entries: (_a, { now }) => {
    const { active, isStreaming } = now().chat;
    const shown = chatEntries(active?.messages ?? [], isStreaming ? active?.messages.at(-1)?.id : undefined);
    return shown.map((e, i) => ({
      ...(e.kind === "message" ? { message: e.message.id } : { tools: e.runs.map((m) => m.id), id: e.id, summary: toolRunsSummary(e.runs), state: toolRunsState(e.runs) }),
      sameTurn: sameTurn(e, shown[i + 1]),
    }));
  },
  /** What an attachment says, or a tool's whole output. */
  "attachment.text": async (a, { now }) => {
    const wanted = id(a);
    const { active, projects, queue } = now().chat;
    const found = [...(active?.messages ?? []), ...queue].flatMap((m) => m.attachments ?? []).concat(projects.flatMap((p) => p.files)).find((x) => x.id === wanted);
    return (await getFullText(wanted)) ?? found?.text ?? null;
  },
  /** From the host (desktop/src/app-host/chats.ts): what an attached file's message has no room for, a long document's text or a video. */
  "attachment.keep": (a) => putFullText(id(a), text(a.text, "text", MAX_KEPT)),
  output: (a) => runOutputTool({ id: id(a), ...(a.offset === undefined ? {} : { offset: whole(a.offset, "offset") }) }),
  "notice.seen": (_a, { now }) => now().chat.sync.dismissNotice(),
  "message.remove": (a, r) => r.now().chat.sync.removeMessage(openChat(a, r).activeId!, id(a)),
  /** What the message field's / menu offers; nothing while skills are off. */
  skills: async (_a, { now }) => {
    if (!now().chat.settings.skills) return [];
    const t = translator("composer");
    return (await chatSkills()).map((s) => skillCommand(s, t("skillHint", { name: skillHintName(s) })));
  },
  skill: (a) => loadChatSkill(text(a.name, "name", 200)),
  /** Written by the model from what the user asks for; nothing is saved. */
  "skill.draft": (a) => {
    const now = optional(a.current, (v) => object(v, "current"));
    const part = (name: string, most: number) => (typeof now?.[name] === "string" ? now[name].slice(0, most) : "");
    const current = now && { name: part("name", 200), description: part("description", 2000), body: part("body", MAX_TEXT) };
    return draftSkill(text(a.model, "model", 300), text(a.request, "request", 20_000), oneOf(a.where, ["chat", "code"] as const, "where"), current);
  },

  // ---- Settings and models
  settings: (a, { now }) => {
    const patch = settingsPatch(a.change);
    now().chat.setSettings((s) => cleanSettings({ ...s, ...patch }));
  },
  /** Every setting as it was at first, but the model and the tips already seen. */
  "settings.reset": (_a, { now }) => now().chat.setSettings((s) => ({ ...DEFAULT_SETTINGS, model: s.model, tipsSeen: s.tipsSeen ?? [] })),
  /** The theme, one of our own or a plugin's on top of it, and the language, which the next start uses. */
  look: async (a) => {
    const look = optional(a.look, (v) => builtInTheme(text(v, "look", 300)) ?? pluginTheme(v as string) ?? undefined);
    if (a.look && !look) throw new Error("Not a valid command: look");
    if (a.theme !== undefined || a.look !== undefined)
      saveThemes(a.theme === undefined ? loadTheme() : oneOf(a.theme, ["system", "light", "dark"] as const, "theme"), a.look === undefined ? loadCustomTheme() : (look ?? null));
    if (a.language === undefined) return;
    const language = parseLanguage(a.language);
    if (!language) throw new Error("Not a valid command: language");
    await saveLanguage(language);
  },
  model: (a, { now }) => {
    const model = text(a.id, "id", 300);
    now().chat.setSettings((s) => ({ ...pickModel(s, model), ...(a.custom === true ? { customModels: [...s.customModels.filter((x) => x !== model), model].slice(-50) } : {}) }));
  },
  preset: (a, { now }) =>
    now().chat.setSettings((s) => {
      const p = s.presets?.find((x) => x.id === id(a));
      return p ? pickPreset(s, p) : s;
    }),
  /** A new one has no id yet. */
  "preset.save": (a, { now }) => {
    const raw = object(a.preset, "preset");
    const [preset] = cleanPresets([{ ...raw, id: raw.id ?? createId() }]);
    if (!preset) throw new Error("Not a valid command: preset");
    now().chat.setSettings((s) => savePreset(s, preset));
  },
  "preset.remove": (a, { now }) => now().chat.setSettings((s) => removePreset(s, id(a))),
  /** What Settings → Voice offers, beside the settings themselves. */
  "voice.choices": (): VoiceChoices => ({
    voices: REALTIME_VOICES.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) })),
    languages: SPEECH_LANGUAGES.map((id) => ({ id, name: id === "auto" ? translator("settings")("page.autoDetect") : languageLabel(id) })),
    model: REALTIME_MODEL,
    transcribe: TRANSCRIBE_MODEL,
  }),
  "models.refresh": (_a, { now }) => now().chat.refreshModels(),
  ...accountCommands,
  ...firstCommands,
  ...providerCommands,
  ...mediaCommands,
  ...voiceCommands,
  ...shortcutCommands,
  ...localCommands,
  ...connectorCommands,
  ...codeCommands,
  ...controlCommands,
  ...deviceCommands,
  ...skillCommands,
  ...shareCommands,
  ...handoffCommands,
  ...sessionLinkCommands,
  ...sideCommands,
  ...waitCommands,
  ...computerCommands,

  // ---- Canvas
  canvas: (a, r) => {
    const doc = object(a.doc, "doc");
    const content = typeof doc.content === "string" ? doc.content.slice(0, MAX_TEXT) : "";
    const language = text(doc.language ?? "markdown", "language", 40);
    const title = typeof doc.title === "string" && doc.title ? doc.title.slice(0, 200) : canvasTitle(content, language);
    openChat(a, r).setCanvas((c) => (c ? { ...withVersion(c, content), title, language, open: true } : { title, language, content, versions: [], open: true }));
  },
  "canvas.write": (a, r) =>
    openChat(a, r).setCanvas(
      (c) =>
        c && {
          ...c,
          ...(typeof a.title === "string" ? { title: a.title.slice(0, 200) } : {}),
          ...(typeof a.content === "string" ? { content: a.content.slice(0, MAX_TEXT) } : {}),
        },
    ),
  "canvas.show": (a, r) => openChat(a, r).setCanvas((c) => c && { ...c, open: bool(a.on, "on") }),
  "canvas.undo": (a, r) => openChat(a, r).setCanvas((c) => c && undo(c)),
  "canvas.remove": (a, r) => openChat(a, r).setCanvas(() => undefined),
  "canvas.edit": async (a, r) => {
    const range = optional(a.range, (v) => object(v, "range"));
    const chat = openChat(a, r);
    const quick = a.quick === undefined ? undefined : chat.canvas && quickInstruction(chat.canvas, text(a.quick, "quick", 40));
    const error = await chat.editCanvas(quick ?? text(a.instruction, "instruction", 20_000), range && { start: whole(range.start, "start"), end: whole(range.end, "end") });
    if (error) throw new Error(error);
  },

  // ---- Memory
  "memory.add": (a, { now }) => now().chat.addMemory(text(a.text, "text", 2000), oneOf(a.category ?? "other", CATEGORIES, "category"), optional(a.project, (v) => text(v, "project", 200))),
  "memory.change": (a, { now }) =>
    now().chat.updateMemory(id(a), {
      ...(a.text === undefined ? {} : { text: text(a.text, "text", 2000) }),
      ...(a.category === undefined ? {} : { category: oneOf(a.category, CATEGORIES, "category") }),
      ...(a.pinned === undefined ? {} : { pinned: bool(a.pinned, "pinned") }),
      ...(a.project === undefined ? {} : { projectId: optional(a.project, (v) => text(v, "project", 200)) }),
    }),
  "memory.delete": (a, { now }) => now().chat.deleteMemory(id(a)),
  "memory.clear": (_a, { now }) => now().chat.clearMemories(),

  // ---- Projects
  "project.save": (a, { now }) => {
    const { chat } = now();
    const was = chat.projects.find((p) => p.id === a.id);
    const made: Project = {
      ...(was ?? { id: createId(), instructions: "", files: [], createdAt: Date.now() }),
      name: text(a.name ?? was?.name, "name", 200).trim(),
      ...(a.description === undefined ? {} : { description: String(a.description ?? "").trim().slice(0, 200) || undefined }),
      ...(a.icon === undefined ? {} : { icon: (a.icon ?? undefined) as Project["icon"] }),
      ...(a.color === undefined ? {} : { color: (a.color ?? undefined) as Project["color"] }),
      ...(a.instructions === undefined ? {} : { instructions: String(a.instructions).slice(0, 100_000) }),
      ...(a.knowledge === undefined ? {} : { knowledge: list(a.knowledge, "knowledge", 100).map((k) => text(k, "knowledge", 200)) }),
      updatedAt: Date.now(),
    };
    chat.saveProject(made);
    return { id: made.id };
  },
  "project.files.add": (a, r) => {
    const files = attachments(a.files);
    r.now().chat.updateProject(project(a, r).id, (p) => ({ ...p, files: [...p.files, ...files] }));
  },
  "project.files.remove": (a, r) => r.now().chat.updateProject(project(a, r).id, (p) => ({ ...p, files: p.files.filter((f) => f.id !== a.file) })),
  /** One you share stops being shared for everyone first; when that fails it stays, and shared. */
  "project.delete": async (a, r) => {
    const p = project(a, r);
    const { chat, me } = r.now();
    if (p.shared?.role === "owner" && me) await chat.projectShares.unshare(p.id, me.id);
    chat.deleteProject(p.id);
  },
  /** A Code folder on a computer: its sessions follow the project. */
  "project.code.link": (a, r) => {
    const link = { computer: text(a.computer, "computer", 200), computerName: text(a.computerName, "computerName", 200), project: text(a.project, "project", 200), name: text(a.name, "name", 200) };
    r.now().chat.updateProject(project(a, r).id, (p) => linkCode(p, link));
  },
  "project.code.unlink": (a, r) => r.now().chat.updateProject(project(a, r).id, (p) => unlinkCode(p, text(a.computer, "computer", 200))),
  "project.share": async (a, r) => ({ shared: await r.now().chat.projectShares.share(project(a, r).id) }),
  "project.unshare": (a, r) => r.now().chat.projectShares.unshare(project(a, r).id, r.now().me?.id ?? ""),
  "project.people": async (a, r) => {
    const shared = project(a, r).shared;
    return shared ? projectShareApi.get(shared.id).then((d) => ({ members: d.members.map(withPicture) })) : null;
  },
  "project.invite": async (a, r) => {
    const shared = await r.now().chat.projectShares.share(project(a, r).id);
    if (shared) await projectShareApi.addMember(shared, text(a.email, "email", 320));
    await r.now().chat.projectShares.refresh();
  },
  "project.uninvite": async (a, r) => {
    const shared = project(a, r).shared;
    if (shared) await projectShareApi.removeMember(shared.id, text(a.user, "user", 200));
    await r.now().chat.projectShares.refresh();
  },

  // ---- Knowledge
  "knowledge.create": (a, { now }) => ({ id: now().chat.knowledge.create(text(a.name, "name", 200)) }),
  "knowledge.rename": (a, { now }) => now().chat.knowledge.rename(id(a), text(a.name, "name", 200)),
  "knowledge.remove": (a, { now }) => now().chat.knowledge.remove(id(a)),
  "knowledge.sync": (a, { now }) => now().chat.knowledge.setSync(id(a), bool(a.on, "on")),
  "knowledge.link": (a, { now }) => now().chat.knowledge.addLink(id(a), text(a.url, "url", 4000)),
  /** What goes wrong with one is in the state's `knowledge.error`, as on the page. */
  "knowledge.files.add": (a, { now }) => now().chat.knowledge.addRead(id(a), attachments(a.files, MAX_SOURCES), list(a.errors ?? [], "errors", 10_000).map((e) => text(e, "errors", 2000))),
  /** From the host (desktop/src/app-host/documents.ts): so many more documents are being read, or fewer. */
  "knowledge.reading": (a, { now }) => now().chat.knowledge.busy(id(a), Math.round(Number(a.by) || 0)),
  "knowledge.export": (a, { now }) => now().chat.knowledge.exported(id(a)),
  "knowledge.import": (a, { now }) => now().chat.knowledge.importFile(new File([text(a.text, "text", 500_000_000)], text(a.name, "name", 300))),
  "knowledge.source.remove": (a, { now }) => now().chat.knowledge.removeSource(id(a), id(a, "source")),
  /** Which bases the chat searches. */
  "knowledge.use": (a, r) => r.now().chat.setChatKnowledge(chatOf(a, r).id, list(a.bases, "bases", 100).map((b) => text(b, "bases", 200))),

  // ---- The account
  /** Where the account is signed in. */
  "account.devices": async (): Promise<DeviceView[]> => {
    const { sessions } = await api<AccountDetails>("/api/account");
    return [...sessions]
      .sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt)
      .map((d) => ({ id: d.id, name: deviceName(d.userAgent), admin: d.admin === true, current: d.current, used: ago(d.lastSeenAt) }));
  },
  "account.feature": async (a, { now }) => {
    const { features } = now();
    await features.set(oneOf(a.feature, ["providers", "sync", "schedules", "sharing"] as const, "feature"), bool(a.on, "on"));
  },
  /** What isn't in the account yet is sent first; then the chats start again without it. */
  "account.signOut": async (_a, { now }) => {
    const { chat, account } = now();
    await chat.accountSync.syncNow().catch(() => undefined);
    await account.signOut();
  },
  "account.refresh": (_a, { now }) => now().account.refresh(),
  "sync.now": (_a, { now }) => now().chat.accountSync.syncNow(),
  /** With `project`, everyone in the chat's shared project gets it. */
  share: async (a, r) => {
    const c = chatOf(a, r);
    const { chat } = r.now();
    const shared = a.project ? chat.projects.find((p) => p.id === c.projectId)?.shared?.id : undefined;
    // Its project may have stopped being shared while the button was there: then nobody gets it.
    if (a.project && !shared) return { shared: null };
    return { shared: await chat.sync.share(c.id, shared) };
  },
  "share.stop": (a, r) => r.now().chat.sync.stopSharing(chatOf(a, r).id),
  "share.leave": (a, r) => r.now().chat.sync.leave(chatOf(a, r).id),
  /** To the admins of the service it is shared on: the chat, or one `message` of it. */
  "share.report": async (a, r) => {
    const reason = oneOf(a.reason, REPORT_REASONS, "reason");
    const { shared } = chatOf(a, r);
    if (!shared) throw new Error(translator("errors")("sharing.cantReport"));
    const messageId = a.message === undefined ? undefined : text(a.message, "message", 100);
    await shareApi.report({ chatId: shared.id, messageId }, reason, String(a.details ?? "").slice(0, 2000));
  },
  "share.link": async (a, r) => {
    const { sync } = r.now().chat;
    const c = chatOf(a, r);
    const shared = await sync.share(c.id);
    return { token: shared ? await sync.setLink(c.id, bool(a.on, "on"), shared) : null };
  },
  "share.people": async (a, r) => {
    const { shared } = chatOf(a, r);
    return shared ? shareApi.get(shared.id).then(({ messages: _said, ...rest }) => (void _said, { ...rest, members: rest.members.map(withPicture), ...(rest.link ? { url: shareUrl(rest.link, r.now().features.app?.server) } : {}) })) : null;
  },
  "share.invite": async (a, r) => {
    const shared = await r.now().chat.sync.share(chatOf(a, r).id);
    if (shared) await shareApi.addMember(shared, text(a.email, "email", 320));
  },
  "share.uninvite": async (a, r) => {
    const { shared } = chatOf(a, r);
    if (shared) await shareApi.removeMember(shared.id, text(a.user, "user", 200));
  },

  // ---- Scheduled chats
  "schedule.add": async (a, { now }) => {
    // A new one gets a chat of its own, and the hours are the user's.
    const input = parseScheduleInput({ chatId: createId(), tz: zoneName(), ...object(a.schedule, "schedule") });
    if (typeof input === "string") throw new Error(input);
    await createSchedule(input);
    now().chat.schedules.refresh();
  },
  "schedule.pause": async (a, { now }) => {
    await pauseSchedule(id(a), bool(a.on, "on"));
    now().chat.schedules.refresh();
  },
  "schedule.run": async (a, { now }) => {
    await runScheduleNow(id(a));
    now().chat.schedules.refresh();
  },
  "schedule.delete": async (a, { now }) => {
    await deleteSchedule(id(a));
    now().chat.schedules.refresh();
  },
  "schedules.refresh": (_a, { now }) => now().chat.schedules.refresh(),
};

export const COMMAND_NAMES: readonly string[] = Object.keys(COMMANDS);

export async function runCommand(cmd: unknown, reach: Reach): Promise<unknown> {
  const a = object(cmd, "command");
  const run = typeof a.type === "string" && Object.hasOwn(COMMANDS, a.type) ? COMMANDS[a.type] : null;
  if (!run) throw new Error(`This app can't do that: ${String(a.type).slice(0, 60)}`);
  return (await run(a, reach)) ?? null;
}

/**
 * What the native app knows of chats, settings and the account (docs/product/desktop-core.md#chats-settings-and-accounts):
 * `chat-protocol/v1`. The web app's own code keeps the state (hooks/use-workspace.ts) and runs in the app's host without
 * a page (headless.ts); this is how it crosses to a client: one snapshot, then numbered events that fold into it with
 * `applyChatEvent`, and commands (commands.ts). Only the open chat's messages cross, and never a provider's key.
 */

import type { DonateAddress } from "@/lib/donate";
import type { CodeSettings } from "@/lib/agent/code-settings";
import type { EditorSetup } from "@/lib/agent/editor-setup";
import type { HookRow } from "@/lib/agent/hook-rows";
import type { McpRow } from "@/lib/agent/mcp-rows";
import type { PluginSource } from "@/lib/agent/plugins";
import type { Effect } from "@/lib/agent/policy";
import type { Mode } from "@/lib/agent/tools";
import type { AvatarBlend } from "@/lib/accounts/avatar";
import type { RememberedItem } from "@/lib/desktop/remembered";
import type { TileView } from "@/components/ui/brands";
import type { Specialist } from "@/lib/models/local-jobs";
import type { ApiStatus } from "@/lib/models/local-api-status";
import type { DownloadState, FoundModel, ImportView, LocalModel, LocalStatus, SearchResult, Suggestion } from "@/lib/models/local-models";
import type { ConnectorPlace } from "@/lib/connectors/account";
import type { ConnectState } from "@/lib/connectors/connect-machine";
import type { Connector } from "@/lib/connectors/directory";
import type { SetupPlan, SetupState } from "@/lib/models/local-setup-machine";
import type { Strength } from "@/lib/models/model-strengths";
import type { AccountFeature } from "@/lib/accounts/features";
import type { AccountsMode, PublicUser } from "@/lib/accounts/types";
import type { ModelInfo } from "@/lib/chat/api-client";
import type { ChatUsage } from "@/lib/chat/chat-usage";
import type { ContextUsage } from "@/lib/chat/context-usage";
import type { ModelSwitch } from "@/lib/chat/model-switch";
import type { WaitStep } from "@/lib/chat/wait-status";
import type { LanguageChoice } from "@/lib/i18n/language-choice";
import type { Access, AccountTrust, ModelsTrust } from "@/lib/pairing/pairing";
import type { Reach } from "@/lib/pairing/anywhere-client";
import type { Schedule } from "@/lib/schedules/schedules";
import type { SourceNotes } from "@/lib/search/source-notes";
import type { Limits, SchedulesState } from "@/lib/schedules/schedules-machine";
import type { ShortcutId } from "@/lib/shortcuts";
import type { Theme } from "@/lib/theme";
import type { VoiceStatus } from "@/hooks/use-voice-mode";
import type { Attachment, Canvas, ChatMessage, ChatSettings, CodeRun, KnowledgeBase, Memory, Project, SharedInfo } from "@/types/chat";

/** A chat in the list: everything but what was said. */
export interface ChatInfo {
  id: string;
  title: string;
  updatedAt: number;
  /** The start of what was said last, of a project's chats: its page shows it. */
  last?: string;
  /** Nothing said yet: not listed. */
  empty?: boolean;
  pinned?: boolean;
  private?: boolean;
  projectId?: string;
  knowledge?: string[];
  shared?: SharedInfo;
}

/** An attached file without its text, which is asked for (`attachment.text`) when it is opened. */
export type AttachmentView = Omit<Attachment, "text"> & { chars: number };

/** A message as a client draws it: attachments without their text, versions as "2 of 3". */
export type MessageView = Omit<ChatMessage, "attachments" | "branches"> & {
  attachments?: AttachmentView[];
  versions?: { index: number; count: number };
  codeRun?: CodeRun;
  /** The user's own message, when it quotes something: its quotes and own words, in order. */
  quoted?: { quote: boolean; text: string }[];
  /** The user's own message, when it is long enough to show only its beginning. */
  long?: true;
  /** A reply's text with its [n] as links to the sources, where that differs from `content`, which is what is copied. */
  shown?: string;
  /** Under a finished reply that searched the web. */
  under?: SourcesView;
};

/** The **Sources** button under a reply, and what to check the reply against. */
export interface SourcesView extends SourceNotes {
  /** The ones it cites first; the numbers are of `search.sources`. */
  list: { n: number; cited: boolean }[];
  /** The first few sites, for the button. */
  sites: string;
}

export type ProjectView = Omit<Project, "files"> & { files: AttachmentView[] };

/** A message waiting for the reply being written. */
export interface QueuedView {
  id: string;
  text: string;
  attachments: AttachmentView[];
}

/** The composer's figures for the open chat (docs/product/web.md#context). */
export interface ChatMeter {
  context: ContextUsage;
  contextLength?: number;
  usage: ChatUsage;
  /** Dollars the user's own keys have spent, with the limits set. Only for a model with a price. */
  spend?: { chat: number; day: number; reached: "chat" | "day" | null };
  /** The older turns go as a summary. */
  summarized: boolean;
  /** The next message goes to another model than the last reply's. */
  switched: ModelSwitch | null;
  /** What the chat came to so far, in words. */
  total: string | null;
  /** The meter's card: what each line is, and its value. */
  rows: [string, string][];
  /** The names of the knowledge bases the next message searches, and all of them as words. */
  bases: string[];
  searched: string;
}

/** The open **Continue in Code** dialog (docs/product/web.md#continue-in-code). */
export interface HandoffView {
  /** Another one is another request, whose goal takes the place of what was typed. */
  id: string;
  via: "menu" | "tool";
  goal: string;
  include: boolean;
  /** How many of the chat's messages go along, with how many files. */
  messages: number;
  files: number;
  /** Null while they are read. */
  projects: { id: string; name: string; root: string }[] | null;
  project: string | null;
  busy: boolean;
  error: string | null;
}

/** A reply that hasn't started: what to say, and from when (docs/product/web.md#waiting). */
export interface WaitView {
  /** Another wait, whose clock starts anew, has another one. */
  key: string;
  /** Said instead of a step: it tries again soon. */
  retry?: string;
  /** In order. Before the first, and while a search shows how it goes, nothing is said. */
  steps: WaitStep[];
}

/** Voice mode (docs/product/web.md#voice-mode), in words. */
export interface VoiceView {
  /** "off" once it `failed`: `title` is why. */
  status: VoiceStatus;
  title: string;
  note: string | null;
  /** What the user said last. */
  heard: string;
  failed: boolean;
  /** The user may cut in by talking. */
  talkOver: boolean;
  /** Where the recording goes. */
  place: string;
}

/** The open panel with a side question about a Code session (docs/product/code.md#side-questions-in-code). */
export interface SideView {
  session: string;
  status: "open" | "asking" | "answered" | "failed";
  quote: string;
  question: string;
  answer: string;
  stopped: boolean;
  error: string | null;
  /** The quote and the question as a message for the agent. */
  message: string;
}

/** Who is signed in, and how the account's parts are doing. */
export interface AccountView {
  /** `loading` until the first answer. */
  status: "loading" | "signed-out" | "waiting" | "signed-in";
  /** The service's address, as the user sees it. */
  host: string;
  mode: AccountsMode | null;
  /** `admin`: an administrator of the service, and where its console is, when it has one. */
  user: (Pick<PublicUser, "id" | "email" | "name"> & { picture: AvatarBlend; admin?: { console: string | null } }) | null;
  /** The email the app is signed in with while the service doesn't say who that is: nothing syncs until it answers. */
  unanswered: string | null;
  /** Why the last sign-in or check failed. */
  error: string | null;
  /** The system has a keychain; without one a sign-in lasts until the app quits. */
  keychain: boolean;
  /** The service's message to everyone, or "". */
  announcement: string;
  off: AccountFeature[];
  /** Chats can be shared, once signed in; and projects too. */
  sharing: boolean;
  sharedProjects: boolean;
  /** Provider connections can be shared with other accounts: signed in, and not kept out of the account. */
  sharedModels: boolean;
  sync: { status: "off" | "idle" | "syncing" | "error"; at: number | null; error: string | null; tooBig: number; usage: { items: number; bytes: number; size: string } | null };
}

export interface KnowledgeView {
  bases: KnowledgeBase[];
  /** Documents being read, per base. */
  reading: Record<string, number>;
  error: string | null;
  /** Documents whose text is still on its way from the account. */
  missing: number;
  syncError: string | null;
}

/** How the app looks and reads, which follow the account (docs/product/sync.md#what-syncs). */
export interface LookView {
  theme: Theme;
  /** A theme on top of light or dark, by its id in `themes`. */
  look: string | null;
  /** The language picked; it takes effect at the next start. */
  language: LanguageChoice;
}

/** The ways to donate (lib/donate.ts). */
export interface DonateView {
  network: string;
  coins: DonateAddress[];
  binance: { username: string; email: string };
}

/** A theme for a client that draws itself: one of our own (lib/built-in-themes.ts) or a plugin's, with its colors by their token as `#rrggbb`. */
export interface ThemeView {
  id: string;
  /** A plugin's own name for it; ours are named in the catalog. */
  name?: string;
  base: "light" | "dark";
  colors: Record<string, string>;
}

/** How a model is named and where it runs, as the picker shows it (docs/product/web.md#model-picker). */
export interface ModelNameView {
  title: string;
  /** "anywhere": on another of the user's computers. "missing": the chosen one, which can't be reached or whose connection is gone. */
  place: "device" | "anywhere" | "provider" | "hosted" | "missing";
  /** The provider's name, for one of the user's own. */
  provider?: string;
  /** What the id of any model of that provider begins with: its own name for the model follows, also for one that isn't listed. */
  prefix?: string;
  /** One line on what it is good at, for a model we know. */
  blurb?: string;
  /** What it ranks highest at of the models on offer, in words. */
  best: string[];
  /** How it ranks for each use it has a rank for (lib/models/model-strengths.ts). */
  ranks: Partial<Record<Strength, number>>;
  fast: boolean;
  /** Its context, price and what else is worth saying, with what each means. */
  facts: { label: string; note: string }[];
  /** How open it is (lib/models/model-tags.ts): what each tag says and means, a line each. */
  tags: string;
  /** How hard it can be told to think. */
  efforts: readonly string[];
}

/** Whose model it is (`makerTiles`), where we can tell. */
export type Made<T> = T & { maker?: string };

/**
 * The models that run on this computer (docs/product/local-models.md), as Settings shows them: `LocalStatus` without the
 * gateway's address and key, which stay in the host.
 */
export interface LocalView extends Omit<LocalStatus, "gateway" | "download" | "models" | "found" | "suggestions" | "better"> {
  /** `reading`: it reads the open chat ahead, and how far it is. */
  models: Made<LocalModel & { reading?: { share: number | null } }>[];
  found: Made<FoundModel>[];
  suggestions: Made<Suggestion>[];
  /** Models for one job that aren't here yet. */
  specialists: Made<Specialist>[];
  /** What a model of one's own can have (lib/models/local-custom.ts). */
  customLimits: { name: number; system: number; scale: { min: number; max: number; step: number }; options: { name: string; min: number; max: number; whole: boolean }[] };
}

/** A picture or video the model made (`media`): what to call its file, and all of it as a `data:` address. */
export interface MadeView {
  name: string;
  data: string;
}

/** The first start's **Where should your chats run?** (docs/product/desktop.md#first-run). */
export interface WelcomeView {
  /** What one click on **On this computer** gets or starts; null when nothing fits or nothing is known yet. */
  pick: { kind: "get" | "start" | "use"; name: string; size?: number } | null;
  /** What this computer has too little of for any recommended model. */
  missing: "memory" | "disk" | null;
  /** It is being got and started; `localDownload` says how far. */
  working: boolean;
  error: string | null;
}

/** The best setup for this computer: what it would be, and how far setting it up is. */
export interface LocalSetupView {
  plan: SetupPlan | null;
  state: SetupState;
}

/** The local API's key, and the settings a tool reads from its environment with the key in them. */
export interface LocalApiKeys {
  key: string;
  openai: string;
  anthropic: string;
}

/** A remote MCP server of the user's. Its address stays in the host but for the site: one may have a token in it. */
export interface ConnectorView {
  /** What its commands call it. */
  name: string;
  /** Whose it is in the directory, if it is there. */
  id: string | null;
  title: string;
  host: string;
  place: ConnectorPlace;
  /** It may sign in with an account of its own. */
  signsIn: boolean;
  signedIn: boolean;
  needsSignIn: boolean;
}
export interface ConnectorsView {
  /** null until `connectors.load`. */
  servers: ConnectorView[] | null;
  /** Why the file they are in couldn't be read. */
  loadError: string | null;
  state: ConnectState;
  /** The one whose place is being changed. */
  placing: string | null;
  placeError: string | null;
  /** MCP servers may show pages of their own; null until it was read. */
  apps: { on: boolean | null; error: string | null };
}
export interface ConnectorOffer extends Pick<Connector, "id" | "name" | "auth" | "category"> {
  /** Where a token is made. */
  makeToken: string | null;
  tile: TileView;
}

export interface SkillLine {
  name: string;
  description: string;
}
/** What `skills.all` answers: the user's own skills, those built in for chats and for Code, and the names turned off. */
export interface SkillsAll {
  own: SkillLine[];
  chat: SkillLine[];
  code: SkillLine[];
  off: string[];
}

/** What Settings → Voice offers (lib/voice): the realtime model's voices, what is spoken, and the models used when none is named. */
export interface VoiceChoices {
  voices: { id: string; name: string }[];
  languages: { id: string; name: string }[];
  model: string;
  transcribe: string;
}

/** What every `model-shares` command answers: the user's shares, those they are in, and the connections not shared yet. */
export interface ModelSharesView {
  /** `link`: whoever has it can join; null while it is off. */
  owned: { id: string; name: string; line: string; perDay: number; link: string | null; members: { id: string; name: string; line: string }[] }[];
  joined: { id: string; name: string; line: string }[];
  connections: { id: string; label: string; models: string[] }[];
  /** What a new share starts with. */
  perDay: number;
  maxMembers: number;
}

/** What every `session-link` command answers: a Code session's read-only link, null without one. */
export interface SessionLinkView {
  id: string;
  /** Null once an admin removed it. */
  url: string | null;
  /** The changed lines are in it, not only which files changed. */
  diffs: boolean;
  /** When the session last changed, as the link shows it. */
  sessionUpdatedAt: number;
  /** Why an admin removed it, "none" without a reason; null while it works. */
  removed: string | null;
}

/** Settings → Code (lib/agent/code-settings.ts), with what a client needs to show them. */
export interface CodeView {
  settings: CodeSettings;
  /** The permission modes the team's policy allows, and the one new sessions start in under it. */
  modes: Mode[];
  mode: Mode;
  /** The user's own rules, read. */
  rules: { rule: string; effect: Effect; target: string }[];
  steps: { min: number; max: number };
  depth: { min: number; max: number };
  defaults: { depth: number; total: number };
  /** For using Code in another editor: how ngtr is installed, and what each editor wants. */
  install: string;
  editors: EditorSetup[];
}
/** The user's hooks and MCP servers for Code as the editors have them, and why a file couldn't be read. */
export interface CodeHooks {
  rows: HookRow[];
  error: string | null;
  examples: HookRow[];
}
export interface CodeServers {
  rows: McpRow[];
  /** The saved remote ones, which can sign in, by name and address. */
  remote: { name: string; url: string; signedIn: boolean; needsSignIn: boolean }[];
  error: string | null;
  examples: McpRow[];
}

/** A plugin for Code, in words (lib/agent/plugin-words.ts). Turning it on or off and installing are the main process's calls. */
export interface PluginView {
  id: string;
  name: string;
  version: string | null;
  description: string | null;
  on: boolean;
  error: string | null;
  adds: string | null;
  from: string;
  /** Installed from npm or a git repository, so it can be updated and removed. */
  source: PluginSource["kind"] | null;
  /** Its pages for Settings (docs/product/code.md#panels), while it is on. */
  panels: { id: string; title: string }[];
}

/** The link to the user's own browser: how it is in one sentence, and the code to type into the extension while it pairs. */
export interface BrowserLinkView {
  summary: string;
  failed: boolean;
  paired: boolean;
  code: string | null;
}

/** Phones and browsers paired for Code. */
export interface PhonesView {
  phones: { id: string; name: string; access: Access; line: string }[];
  /** The relay used last, offered for the next one. */
  relay: string;
  keychain: boolean;
  /** Listed in the account the app is signed in to, whose site is `account`. */
  listed: boolean;
  account: string | null;
  trust: AccountTrust;
}

/** Something the user doesn't want to be asked about again; `kind` and `value` go back as they came to be asked again. */
export type RememberedView = RememberedItem;

/** An organization's managed policy: where its file is, and what it fixes or why it can't be read. */
export interface PolicyView {
  path: string;
  lines: string[];
  unreadable: boolean;
}

/** Local Anywhere: this computer's models for the user's other devices, and for people they invited. */
export interface AnywhereView {
  on: boolean;
  awake: boolean;
  trust: ModelsTrust;
  relay: string;
  keychain: boolean;
  /** Browsers signed in to the account can reach this computer. */
  account: boolean;
  devices: { id: string; name: string; since: string }[];
  guests: { id: string; name: string; line: string; ended: boolean; perDay: number }[];
  /** How many requests a day an invite starts with, and the days it may last (0: until removed). */
  perDay: number;
  lengths: readonly number[];
}

/** A pairing link, and its QR code as rows of "1" (dark) and "0", the light edge included. Who has it can connect. */
export interface PairView {
  link: string;
  expiresAt: number;
  code: string[];
}

/** The local API for other apps. Its key stays in the host until the user asks to see or copy it (`local.api.key`). */
export interface LocalApiView extends Omit<ApiStatus, "key"> {
  /** As they show until then, with the key covered. */
  masked: LocalApiKeys;
  /** The coding tools `ngtr launch` starts, with what to type; what each is, is in the catalogs. */
  tools: { id: string; name: string; command: string }[];
  /** What gets `ngtr`, and what lists the tools in it. */
  install: string;
  picker: string;
}

export type LocalFound = Made<SearchResult>[];

/** A row of the open chat: a message, or a run of tool calls folded into one quiet line (lib/chat/tool-runs.ts). */
export interface RowView {
  id: string;
  /** The messages in it, by their place. */
  at: number[];
  /** It goes on with the turn of the row before it: set close to it. */
  joined: boolean;
  /** More of the turn follows: a reply leaves its actions to the turn's last one. */
  goesOn: boolean;
  tools?: { words: string; failed: number; running: boolean };
}

/** What has a keyboard shortcut, in the order Settings lists them, with its keys as lib/shortcuts.ts writes them. */
export interface ShortcutsView {
  mac: boolean;
  list: { id: ShortcutId; keys: string | null; also: string[]; shown: string[]; own: boolean }[];
}

/** A device the account is signed in on, the one asking first. */
export interface DeviceView {
  id: string;
  name: string;
  admin: boolean;
  current: boolean;
  /** When it was last used, in words. */
  used: string;
}

/** The account as its sections in Settings show it (account-commands.ts). Asked for when one opens; never in the state. */
export interface AccountPageView {
  id: string;
  name: string;
  email: string;
  since: string;
  badges: { words: string; strong: boolean }[];
  /** False for an account made with Google: a change is then confirmed on the service's site. */
  hasPassword: boolean;
  /** What to do about an address that isn't confirmed yet; null once it is, or when the service sends no email. */
  unconfirmed: string | null;
  /** The connected Google account's address. */
  google: string | null;
  passkeys: { id: string; name: string; synced: boolean; line: string }[];
  /** When the password was last changed, and what a new one needs, in words. */
  password: string;
  passwordRule: string;
  twoFactor: boolean;
  twoFactorHint: string;
  devices: { id: string; name: string; line: string; admin: boolean; current: boolean }[];
  usage: AccountUsageView;
  /** The service's address, for what is only done there: a passkey, Google. */
  site: string;
}

export interface AccountUsageView {
  stats: { label: string; value: string; hint: string }[];
  /** Model time on the hosted models; empty when there is no allowance. `used` in percent. */
  allowance: { label: string; used: number; words: string; frees: string }[];
  /** How much of today's limit is used, in percent; null without one. */
  today: number | null;
  /** The last 30 days, oldest first. */
  days: { day: string; requests: number; words: string }[];
}

export interface AccountActivityView {
  id: number;
  name: string;
  line: string;
  newDevice: boolean;
  byStaff: boolean;
}

/** How a change to the account went. */
export interface AccountChanged {
  said: string | null;
  error: string | null;
  /** The service wants a fresh Google sign-in first, which happens on its site. */
  confirm: boolean;
  /** The account after it; null when it couldn't be read again. */
  account: AccountPageView | null;
  /** The key for an authenticator app, to show once. */
  setup?: { key: string; link: string };
  /** New recovery codes, to show once. */
  codes?: string[];
}

/** A Code session of a linked folder on one of the account's computers. */
export interface CodeSessionView {
  id: string;
  title: string;
  updatedAt: number;
  /** The computer's id and name, and the folder's name there. */
  computer: string;
  computerName: string;
  folder: string;
}

export const AGO_UNITS = ["second", "minute", "hour", "day", "week", "month", "year"] as const;
export type AgoView = Record<(typeof AGO_UNITS)[number], string[]>;

/** Parts that are sent whole when they change. */
export interface ChatParts {
  settings: ChatSettings;
  look: LookView;
  shortcuts: ShortcutsView;
  /** The themes on offer, ours first. */
  themes: ThemeView[];
  models: ModelInfo[];
  /** By a model's id. */
  modelNames: Record<string, ModelNameView>;
  /** Why there are no models, or what failed with the last request to a server. */
  serverError: string | null;
  projects: ProjectView[];
  /** Code sessions kept in the account, of folders linked to a project. */
  codeSessions: CodeSessionView[];
  /** How long ago in words, for a client without them: by unit, then by how many. */
  ago: AgoView;
  memories: Memory[];
  knowledge: KnowledgeView;
  schedules: SchedulesView;
  account: AccountView;
  /** Null until the host has looked. */
  local: LocalView | null;
  /** The download that runs or failed; on its own, as it changes many times while it runs. */
  localDownload: Made<DownloadState>;
  localSetup: LocalSetupView;
  /** Null once it was closed on this computer. */
  welcome: WelcomeView | null;
  /** Safetensors weights on their way to a model here (docs/product/local-models.md#importing-safetensors-weights). */
  localImport: ImportView;
  /** null until it was read. */
  localApi: LocalApiView | null;
  connectors: ConnectorsView;
  computers: ComputersView;
  /** Null while it is closed. */
  handoff: HandoffView | null;
  /** Null while it is closed. */
  side: SideView | null;
  /** Voice mode; null while it is off. */
  voice: VoiceView | null;
  /** The open chat's reply that hasn't started. */
  wait: WaitView | null;
  code: CodeView;
  /** The connectors on offer. They never change while the app runs. */
  connectorDirectory: ConnectorOffer[];
  /** The makers' logos, by name. They never change while the app runs. */
  makerTiles: Record<string, TileView>;
  /** Of the open chat, as are the ones up to `meter`. */
  rows: RowView[];
  queue: QueuedView[];
  canvas: CanvasView | null;
  meter: ChatMeter;
  /** Someone else's reply being written in the open shared chat, by whose message. */
  typing: string | null;
  /** Minutes the user's clock is ahead of UTC, for a client without time zones ("Today", "Good evening"). */
  zone: number;
  /** Something about shared chats to tell the user once. */
  notice: string | null;
  /** Chats with text arriving, and chats whose turn is still running (tools, then the replies after them). */
  streaming: string[];
  replying: string[];
}

/**
 * The other computers whose models are used here (docs/product/local-anywhere.md#on-the-other-device), in words. No key,
 * room or link is in it.
 */
/** A few words, and what is said when the pointer rests on them. */
export interface Told {
  words: string;
  note?: string;
}

export interface ComputersView {
  /** `account`: its id in the account, when it was asked through it. */
  list: { id: string; account: string | null; name: string; reach: Reach; line: string; about: Told[] }[];
  /** Connecting one: `account` is its id there when it was asked through the account, `code` the digits its question shows. */
  join: { status: "idle" } | { status: "asking"; account: string | null; code: string | null } | { status: "connected"; line: string } | { status: "failed"; error: string };
}

/** A computer of the account that is on and offers its models; it may be in the list already. */
export interface OtherComputer {
  id: string;
  name: string;
}

/** A scheduled chat, with how often and when next in words. */
export interface ScheduleView extends Schedule {
  often: string;
  next: string | null;
}

/** Scheduled chats: "off" where the service doesn't offer them. */
export interface SchedulesView {
  status: SchedulesState["status"];
  error?: string;
  limits?: Limits | null;
  schedules: ScheduleView[];
  /** The models that can run on one: not those reached only from this computer. */
  models: string[];
  /** The time zone here, by its name, and Sunday to Saturday, for the form of a new one. */
  tz: string;
  days: string[];
}

/** The document beside the chat; its earlier versions only as how many there are. */
export interface CanvasView extends Omit<Canvas, "versions"> {
  versions: number;
  /** What it is called as a file. */
  file: string;
  /** The quick edits it offers, by the ids `canvas.edit` takes. */
  quick: string[];
}

export interface ChatState extends ChatParts {
  /** The number of the last event that is in it. */
  seq: number;
  /** In no order: a client sorts by `updatedAt`. */
  chats: Record<string, ChatInfo>;
  open: string | null;
  messages: MessageView[];
}

export type PartName = keyof ChatParts;
export type PartEvent = { [K in PartName]: { type: "part"; name: K; value: ChatParts[K] } }[PartName];

export type ChatEventBody =
  | { type: "chat"; chat: ChatInfo }
  | { type: "chat.gone"; id: string }
  /** The chat shown, or its messages, changed as a whole. */
  | { type: "messages"; open: string | null; messages: MessageView[] }
  /** The message at `at` is this one now; one past the end is a new one. */
  | { type: "message"; at: number; message: MessageView }
  /** Text arrived at the end of a message's reply or thinking. */
  | { type: "text"; at: number; field: "content" | "reasoning"; add: string }
  | PartEvent;
export type ChatEvent = ChatEventBody & { seq: number };

export function applyChatEvent(s: ChatState, ev: ChatEvent): ChatState {
  if (ev.seq <= s.seq) return s;
  const next = { ...s, seq: ev.seq };
  switch (ev.type) {
    case "chat":
      return { ...next, chats: { ...s.chats, [ev.chat.id]: ev.chat } };
    case "chat.gone": {
      const { [ev.id]: _gone, ...chats } = s.chats;
      void _gone;
      return { ...next, chats };
    }
    case "messages":
      return { ...next, open: ev.open, messages: ev.messages };
    case "message":
      return { ...next, messages: ev.at < s.messages.length ? s.messages.with(ev.at, ev.message) : [...s.messages, ev.message] };
    case "text": {
      const m = s.messages[ev.at];
      return m ? { ...next, messages: s.messages.with(ev.at, { ...m, [ev.field]: (m[ev.field] ?? "") + ev.add }) } : next;
    }
    case "part":
      return { ...next, [ev.name]: ev.value };
    default:
      return next;
  }
}

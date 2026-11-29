"use client";

import { REALTIME_VOICES } from "@/lib/voice/realtime-request";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  ArrowLeftIcon,
  BulbIcon,
  CanvasIcon,
  CodeIcon,
  DownloadIcon,
  FileIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  SparkleIcon,
  SpeakerIcon,
  SunIcon,
  TerminalIcon,
} from "@/components/ui/icons";
import type { AccountSync } from "@/hooks/use-account-sync";
import { ACCOUNT_FEATURES, featureOff, useDesktopAccount } from "@/hooks/use-desktop-account";
import type { ModelInfo } from "@/lib/chat/api-client";
import { ago } from "@/lib/accounts/client";
import { backupJson, downloadFile, parseBackup } from "@/lib/chat/chat-export";
import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { detectLocation } from "@/lib/chat/location";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { MAX_TOOL_ROUNDS, MAX_TOOL_ROUNDS_LIMIT } from "@/lib/tools/chat-tools";
import { usePlugins } from "@/lib/desktop/plugins-client";
import type { CustomTheme, Theme } from "@/lib/theme";
import { SPEECH_LANGUAGES } from "@/lib/voice/voice";
import type { ChatSettings, Conversation, Memory, MemoryCategory, Project } from "@/types/chat";

import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";

import { ScreenControlSettings } from "./screen-control-settings";
import { CodeSettingsSection } from "./code-settings";
import { MemorySettings, type MemoryPatch } from "./memory-settings";
import { SkillsSettings } from "./skills-settings";
import { ModelsSettings } from "./models-settings";
import { SearchBackendSettings } from "./search-backend-settings";
import { input, Row, secondaryBtn, Switch } from "./settings-controls";

/** A language code in the user's own language ("tr" -> "Turkish"), from the browser. */
function languageLabel(code: string): string {
  try {
    const name = new Intl.DisplayNames([typeof navigator === "undefined" ? "en" : navigator.language], { type: "language" }).of(code);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code;
  } catch {
    return code;
  }
}

interface SettingsPageProps {
  open: boolean;
  /** The section to open on (default General). */
  section?: SectionId;
  onClose: () => void;
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  /** A plugin's theme in use, and picking one (docs/product/desktop.md#plugins). */
  customTheme: CustomTheme | null;
  onCustomTheme: (theme: CustomTheme | null) => void;
  serverError: string | null;
  onRetryServer: () => void;
  conversations: Conversation[];
  /** Adds chats from a backup; returns how many were new. */
  onImport: (chats: Conversation[]) => number;
  onClearAll: () => void;
  onShowShortcuts: () => void;
  memories: Memory[];
  projects: Project[];
  onAddMemory: (text: string, category: MemoryCategory, projectId?: string) => void;
  onUpdateMemory: (id: string, patch: MemoryPatch) => void;
  onDeleteMemory: (id: string) => void;
  onClearMemories: () => void;
  /** Account sync (docs/product/sync.md); "off" when nobody is signed in. */
  accountSync?: AccountSync;
  /** Every model listed, the user's own providers' included (Settings → Models). */
  models?: ModelInfo[];
}

export type SettingsSection = SectionId;
type SectionId = "general" | "models" | "responses" | "tools" | "skills" | "code" | "memory" | "voice" | "data";

const SECTIONS: { id: SectionId; label: string; icon: ReactNode }[] = [
  { id: "general", label: "General", icon: <SettingsIcon size={17} /> },
  { id: "models", label: "Models", icon: <CanvasIcon size={17} /> },
  { id: "responses", label: "Responses", icon: <SparkleIcon size={17} /> },
  { id: "tools", label: "Tools", icon: <TerminalIcon size={17} /> },
  { id: "skills", label: "Skills", icon: <FileIcon size={17} /> },
  { id: "code", label: "Code", icon: <CodeIcon size={17} /> },
  { id: "memory", label: "Memory", icon: <BulbIcon size={17} /> },
  { id: "voice", label: "Voice", icon: <SpeakerIcon size={17} /> },
  { id: "data", label: "Your data", icon: <DownloadIcon size={17} /> },
];

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Themes from your turned-on plugins (desktop app, docs/product/desktop.md#plugins), under the built-in ones. A saved
 * theme whose plugin was turned off or changed it is dropped or updated once the list has loaded.
 */
function PluginThemes({ current, onPick }: { current: CustomTheme | null; onPick: (t: CustomTheme | null) => void }) {
  const { plugins } = usePlugins();
  const themes = useMemo(
    () => (plugins ?? []).flatMap((p) => (p.approved ? (p.themes ?? []).map((t): CustomTheme => ({ key: `${p.id}/${t.id}`, name: t.name, base: t.base, colors: t.colors })) : [])),
    [plugins],
  );
  useEffect(() => {
    if (!plugins || !current) return;
    const now = themes.find((t) => t.key === current.key);
    if (!now) onPick(null);
    else if (JSON.stringify(now) !== JSON.stringify(current)) onPick(now);
  }, [plugins, current, themes, onPick]);
  if (!themes.length) return null;
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-md sm:grid-cols-3" role="radiogroup" aria-label="Plugin themes">
      {themes.map((t) => (
        <button
          key={t.key}
          type="button"
          role="radio"
          aria-checked={current?.key === t.key}
          onClick={() => onPick(t)}
          className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm transition-colors ${current?.key === t.key ? "border-foreground font-medium" : "border-border hover:bg-hover"}`}
        >
          <span className="flex shrink-0 overflow-hidden rounded-full border border-border" aria-hidden>
            <span className="size-3.5" style={{ background: t.colors.background ?? (t.base === "dark" ? "#212121" : "#ffffff") }} />
            <span className="size-3.5" style={{ background: t.colors.accent ?? (t.base === "dark" ? "#ececec" : "#0d0d0d") }} />
          </span>
          <span className="truncate">{t.name}</span>
        </button>
      ))}
    </div>
  );
}

const THEMES: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System", icon: <MonitorIcon size={18} /> },
  { value: "light", label: "Light", icon: <SunIcon size={18} /> },
  { value: "dark", label: "Dark", icon: <MoonIcon size={18} /> },
];


/**
 * Settings as a full-screen page over the app. A native <dialog> opened with showModal()
 * gives the focus trap and Esc for free; it is sized to fill the window.
 */
export function SettingsPage(props: SettingsPageProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const { open } = props;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={props.onClose}
      aria-labelledby="settings-title"
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-background p-0 text-foreground"
    >
      {/* Mounted only while open, so its local state (section, confirmations, drafts) resets on close. */}
      {open && <SettingsBody {...props} />}
    </dialog>
  );
}

function SettingsBody(props: SettingsPageProps) {
  const desktop = useDesktopBridge();
  const desktopAccount = useDesktopAccount();
  const { onClose, settings, onChange } = props;
  const [section, setSection] = useState<SectionId>(props.section ?? "general");
  const [confirmClear, setConfirmClear] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Free-form text while typing; clamped to 1-8192 when the field loses focus.
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null);

  const set = <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => onChange({ ...settings, [key]: value });
  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return;
    const n = Math.round(Number(maxTokensDraft));
    if (maxTokensDraft.trim() && Number.isFinite(n)) set("maxTokens", Math.max(1, Math.min(8192, n)));
    setMaxTokensDraft(null);
  };

  const saved = props.conversations.filter((c) => c.messages.length > 0);
  const current = SECTIONS.find((s) => s.id === section)!;

  const importFile = async (file: File) => {
    try {
      const chats = parseBackup(await file.text());
      const added = props.onImport(chats);
      setImportMsg({
        ok: true,
        text: added ? `Imported ${added} chat${added === 1 ? "" : "s"}.` : "Those chats are already here.",
      });
    } catch (e) {
      setImportMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header data-titlebar="page" className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-3 sm:px-5">
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to chat"
          title="Back to chat (Esc)"
          className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
        >
          <ArrowLeftIcon size={19} />
        </button>
        <h1 id="settings-title" className="text-lg font-semibold tracking-tight">
          Settings
        </h1>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col md:flex-row">
        {/* Sections: a side menu on desktop, a scrolling row of tabs on phones. */}
        <nav
          aria-label="Settings sections"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 py-2 md:w-60 md:flex-col md:overflow-visible md:border-b-0 md:px-4 md:py-6"
        >
          {SECTIONS.filter((s) => desktop || s.id !== "code").map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSection(s.id)}
              aria-current={section === s.id ? "page" : undefined}
              className={`flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors ${
                section === s.id ? "bg-hover font-medium text-foreground" : "text-foreground/80 hover:bg-hover hover:text-foreground"
              }`}
            >
              <span className="max-md:hidden">{s.icon}</span>
              {s.label}
            </button>
          ))}
        </nav>

        <main className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 sm:px-8 md:pt-6">
          <h2 className="mt-6 mb-1 text-2xl font-semibold tracking-tight md:mt-1">{current.label}</h2>

          {section === "general" && (
            <>
              <Row title="Appearance" hint="Match your system, or always use light or dark." stack>
                <div className="grid grid-cols-3 gap-3 sm:max-w-md" role="radiogroup" aria-label="Theme">
                  {THEMES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      role="radio"
                      aria-checked={!props.customTheme && props.theme === t.value}
                      onClick={() => props.onThemeChange(t.value)}
                      className={`flex flex-col items-center gap-2 rounded-xl border px-3 py-4 text-sm transition-colors ${
                        !props.customTheme && props.theme === t.value ? "border-foreground font-medium" : "border-border hover:bg-hover"
                      }`}
                    >
                      {t.icon}
                      {t.label}
                    </button>
                  ))}
                </div>
                <PluginThemes current={props.customTheme} onPick={props.onCustomTheme} />
              </Row>
              <ManagedPolicyRow />
              <LocationRow value={settings.location} onChange={(v) => set("location", v)} />
              <Row title="Model server" hint={props.serverError ?? "Connected."}>
                <button type="button" onClick={props.onRetryServer} className={secondaryBtn}>
                  Reconnect
                </button>
              </Row>
              <Row title="Keyboard shortcuts" hint="Work without the mouse.">
                <button type="button" onClick={props.onShowShortcuts} className={secondaryBtn}>
                  Show shortcuts
                </button>
              </Row>
              <Row title="Show tips" hint="Small hints next to features you haven't used yet, one at a time. Turning this on shows them again.">
                <Switch
                  checked={settings.tips !== false}
                  onChange={(v) => onChange({ ...settings, tips: v, tipsSeen: v ? [] : (settings.tipsSeen ?? []) })}
                  label="Show tips"
                />
              </Row>
              <Row title="Reset settings" hint="Put every setting except the theme back to its default. Chats and memories are kept.">
                <button
                  type="button"
                  onClick={() => onChange({ ...DEFAULT_SETTINGS, model: settings.model, tipsSeen: settings.tipsSeen ?? [] })}
                  className={secondaryBtn}
                >
                  Reset to defaults
                </button>
              </Row>
            </>
          )}

          {section === "models" && (
            <ModelsSettings
              settings={settings}
              onChange={onChange}
              models={props.models ?? []}
              // The desktop app is signed in whether or not sync is on; its own switch decides the account's providers.
              signedIn={
                ((!!props.accountSync && props.accountSync.status !== "off") || desktopAccount.account?.status === "signed-in") &&
                !featureOff(desktopAccount.account, "providers")
              }
              onModelsChanged={props.onRetryServer}
            />
          )}

          {section === "responses" && (
            <>
              <Row title={`Temperature · ${settings.temperature.toFixed(1)}`} hint="Lower is more focused, higher is more creative.">
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.1}
                  value={settings.temperature}
                  onChange={(e) => set("temperature", Number(e.target.value))}
                  aria-label="Temperature"
                  className="w-full accent-[var(--accent)] sm:w-64"
                />
              </Row>
              <Row title="Max reply length" hint="Upper limit on tokens per reply. A cut-off reply can be continued.">
                <input
                  type="number"
                  min={1}
                  max={8192}
                  value={maxTokensDraft ?? settings.maxTokens}
                  onChange={(e) => setMaxTokensDraft(e.target.value)}
                  onBlur={commitMaxTokens}
                  onKeyDown={(e) => e.key === "Enter" && commitMaxTokens()}
                  aria-label="Max tokens"
                  className={`${input} sm:w-40`}
                />
              </Row>
              <Row title="Send with" hint="Which key sends a message, in chats and in Code. The other one adds a new line.">
                <select
                  value={settings.sendKey ?? "enter"}
                  onChange={(e) => set("sendKey", e.target.value as ChatSettings["sendKey"])}
                  aria-label="Send with"
                  className="max-w-44 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
                >
                  <option value="enter">Enter</option>
                  <option value="mod-enter">{isMac() ? "⌘ Enter" : "Ctrl Enter"}</option>
                </select>
              </Row>
              <Row title="System prompt" hint="Optional instructions sent at the start of every chat." stack>
                <textarea
                  value={settings.systemPrompt}
                  onChange={(e) => set("systemPrompt", e.target.value)}
                  rows={6}
                  placeholder="None"
                  aria-label="System prompt"
                  className={`${input} resize-y`}
                />
              </Row>
            </>
          )}

          {section === "tools" && (
            <>
              <Row
                title="Automatic web search"
                hint="The model searches the web on its own when a question needs current information. The Search button in the message box always searches."
              >
                <Switch checked={settings.autoSearch} onChange={(v) => set("autoSearch", v)} label="Let the model decide when to search" />
              </Row>
              <SearchBackendSettings />
              <Row
                title="Read linked pages"
                hint="When a message has links, the model reads those pages first (up to 3) and cites them. Pages are fetched by this app's server."
              >
                <Switch checked={settings.readLinks} onChange={(v) => set("readLinks", v)} label="Read linked pages" />
              </Row>
              <Row
                title="Citation numbers"
                hint="Show [1], [2] after facts in answers from the web, and a warning when a figure isn't found in the page it cites. Off keeps answers clean to read and copy; the Sources list under an answer always shows."
              >
                <Switch checked={!!settings.citations} onChange={(v) => set("citations", v)} label="Show citation numbers and source checks" />
              </Row>
              <Row
                title="Visual answers"
                hint="The model answers with tables, charts, diagrams, quizzes and flashcards when they make things clearer. They always render; this tells the model it can use them."
              >
                <Switch checked={settings.visuals} onChange={(v) => set("visuals", v)} label="Let the model answer visually" />
              </Row>
              <Row
                title={`Tool rounds per message · ${settings.toolRounds ?? MAX_TOOL_ROUNDS}`}
                hint="How many rounds of tool calls (search, pages, memory, skills, computer) the model may make for one message before it has to answer."
              >
                <input
                  type="range"
                  min={1}
                  max={MAX_TOOL_ROUNDS_LIMIT}
                  step={1}
                  value={settings.toolRounds ?? MAX_TOOL_ROUNDS}
                  onChange={(e) => set("toolRounds", Number(e.target.value))}
                  aria-label="Tool rounds per message"
                  className="w-full accent-[var(--accent)] sm:w-64"
                />
              </Row>
              <Row
                title="Run Python"
                hint="The model writes Python and runs it in this browser (Pyodide, sandboxed) for exact math and data work, then answers with the result."
              >
                <Switch checked={settings.codeTool} onChange={(v) => set("codeTool", v)} label="Let the model run Python" />
              </Row>
              {desktop && (
                <Row
                  title="Computer access"
                  hint="The model can run commands in the terminal and read, list and write files on this computer when you ask. The app asks you before every one; keys and credentials (~/.ssh, ~/.aws, ...) stay blocked. Not in shared chats."
                >
                  <Switch checked={settings.computerAccess} onChange={(v) => set("computerAccess", v)} label="Computer access" />
                </Row>
              )}
              {desktop && settings.computerAccess && <ScreenControlSettings />}
              {desktop && (
                <Row
                  title="MCP servers in chats"
                  hint="Offer the tools of your MCP servers (Settings → Code) in chats, to any model. The app asks you before every call that may change something. Not in shared chats."
                >
                  <Switch checked={settings.mcpInChats} onChange={(v) => set("mcpInChats", v)} label="MCP servers in chats" />
                </Row>
              )}
            </>
          )}

          {section === "skills" && <SkillsSettings settings={settings} set={set} />}

          {section === "code" && desktop && <CodeSettingsSection />}

          {section === "memory" && (
            <MemorySettings
              settings={settings}
              set={set}
              memories={props.memories}
              projects={props.projects}
              onAdd={props.onAddMemory}
              onUpdate={props.onUpdateMemory}
              onDelete={props.onDeleteMemory}
              onClear={props.onClearMemories}
            />
          )}

          {section === "voice" && (
            <>
              <Row
                title="Natural voice"
                hint="The natural voice (Kokoro) runs in this browser and speaks English; the first use downloads its model once (326 MB with WebGPU, 92 MB without), and your system's voice speaks until it is ready. Off, or for other languages, your system's voice speaks."
              >
                <Switch checked={settings.naturalVoice} onChange={(v) => set("naturalVoice", v)} label="Natural voice" />
              </Row>
              <Row
                title="Realtime voice"
                hint="With a model from your OpenAI connection, voice mode talks to OpenAI's realtime model directly, speech to speech: quicker turns, and you can talk over it. It's billed to your OpenAI key by the minute, and calls end after 30 minutes. What you both say is kept in the chat as text. Tools and web search aren't used in a realtime call. With other models, voice mode works as before."
              >
                <Switch checked={!!settings.realtimeVoice} onChange={(v) => set("realtimeVoice", v)} label="Realtime voice" />
              </Row>
              {settings.realtimeVoice && (
                <Row title="Realtime voice's voice" hint="The voice OpenAI's realtime model speaks with.">
                  <select
                    value={settings.realtimeVoiceName || "marin"}
                    onChange={(e) => set("realtimeVoiceName", e.target.value)}
                    aria-label="Realtime voice's voice"
                    className="max-w-44 rounded-lg border border-border bg-background px-2.5 py-2 text-sm capitalize outline-none focus:border-muted"
                  >
                    {REALTIME_VOICES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Row>
              )}
              <Row
                title="Speech language"
                hint="What you speak in voice mode and with the mic, when local Whisper transcribes it. Auto-detect hears any language each turn; choosing yours makes each turn about a second faster."
              >
                <select
                  value={settings.voiceLanguage || "auto"}
                  onChange={(e) => set("voiceLanguage", e.target.value)}
                  aria-label="Speech language"
                  className="max-w-44 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
                >
                  {SPEECH_LANGUAGES.map((code) => (
                    <option key={code} value={code}>
                      {code === "auto" ? "Auto-detect" : languageLabel(code)}
                    </option>
                  ))}
                </select>
              </Row>
            </>
          )}

          {section === "data" && (
            <>
              {desktopAccount.account?.status === "signed-in" && <AccountFeaturesRow desktop={desktopAccount} />}
              {props.accountSync && props.accountSync.status !== "off" && <SyncRow sync={props.accountSync} />}
              <Row title="Export chats" hint={`Download all ${saved.length} saved chats as a backup file.`}>
                <button
                  type="button"
                  disabled={!saved.length}
                  onClick={() =>
                    downloadFile(
                      `neuralgtr-chats-${new Date().toISOString().slice(0, 10)}.json`,
                      backupJson(saved),
                      "application/json",
                    )
                  }
                  className={`${secondaryBtn} disabled:opacity-40`}
                >
                  Export all chats
                </button>
              </Row>
              <Row title="Import chats" hint="Bring chats over from a backup file.">
                <button type="button" onClick={() => fileInput.current?.click()} className={secondaryBtn}>
                  Import chats…
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".json,application/json"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void importFile(f);
                  }}
                />
                {importMsg && (
                  <p role="status" className={`text-xs ${importMsg.ok ? "text-muted" : "text-danger"}`}>
                    {importMsg.text}
                  </p>
                )}
              </Row>
              <Row title="Delete all chats" hint={props.accountSync && props.accountSync.status !== "off" ? "Removes every chat from this browser and your account. This cannot be undone." : "Removes every chat from this browser. This cannot be undone."}>
                {confirmClear ? (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setConfirmClear(false)} className="rounded-full px-4 py-2 text-sm hover:bg-hover">
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        props.onClearAll();
                        onClose();
                      }}
                      className="rounded-full bg-danger px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                    >
                      Delete all chats
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmClear(true)} className={`${secondaryBtn} text-danger`}>
                    Delete all chats…
                  </button>
                )}
              </Row>
            </>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * Where the user is, so GTR can answer "weather tomorrow" or "near me" (lib/chat/context.ts).
 * Typed by hand, or found with Detect: the browser asks for the position, our server turns it
 * (rounded to about 1 km) into a city name with OpenStreetMap's geocoder, and only the name is kept.
 */
function LocationRow({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const commit = () => {
    if (draft !== null) onChange(draft.trim().slice(0, 120));
    setDraft(null);
  };
  const detect = () => {
    setBusy(true);
    setStatus(null);
    detectLocation()
      .then((place) => {
        onChange(place);
        setDraft(null);
      })
      .catch((e: Error) => setStatus(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Row
      title="Your location"
      hint={
        <>
          For questions about weather, places near you or local times. Without it the model goes by your time zone. Stays in this
          browser and is sent with your messages. {status && <span className="text-foreground">{status}</span>}
        </>
      }
      stack
    >
      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <div className="flex gap-2">
          <input
            value={draft ?? value}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
            placeholder="City, country"
            aria-label="Your location"
            maxLength={120}
            className={input}
          />
          <button type="button" onClick={detect} disabled={busy} className={secondaryBtn}>
            {busy ? "Detecting…" : "Detect"}
          </button>
          {value && (
            <button type="button" onClick={() => (onChange(""), setDraft(null))} className={secondaryBtn}>
              Clear
            </button>
          )}
        </div>
        <p className="text-xs text-muted">
          Detect looks up the city with{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">
            © OpenStreetMap
          </a>{" "}
          contributors.
        </p>
      </div>
    </Row>
  );
}

/** Settings -> Your data: where account sync stands, and a button to sync now. */
/**
 * NeuralGTR Desktop, signed in: what goes through the account's service, each with its own switch (the main process
 * keeps and enforces them; docs/product/desktop.md#what-goes-through-your-account).
 */
function AccountFeaturesRow({ desktop }: { desktop: ReturnType<typeof useDesktopAccount> }) {
  const account = desktop.account;
  if (account?.status !== "signed-in") return null;
  let host = account.server;
  try {
    host = new URL(account.server).host;
  } catch {
    // shown as saved
  }
  return (
    <Row
      stack
      title="Through your account"
      hint={`Signed in to ${host}. These send data to that service; turn off any you'd rather keep on this computer. Chats, Code and keys saved on this device never go there.`}
    >
      <div className="flex flex-col gap-3">
        {ACCOUNT_FEATURES.map((f) => (
          <div key={f.id} className="flex items-center justify-between gap-6">
            <div className="min-w-0">
              <p className="text-sm">{f.title}</p>
              <p className="text-xs leading-5 text-muted">{f.hint}</p>
            </div>
            <Switch checked={account.features?.[f.id] !== false} onChange={(on) => void desktop.setFeature(f.id, on)} label={f.title} />
          </div>
        ))}
        {desktop.error && <p className="text-xs text-danger">{desktop.error}</p>}
      </div>
    </Row>
  );
}

function SyncRow({ sync }: { sync: AccountSync }) {
  const bytes = sync.usage?.bytes ?? 0;
  const mb = sync.usage ? (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`) : null;
  const state =
    sync.status === "syncing"
      ? "Syncing…"
      : sync.status === "error"
        ? `Couldn't sync: ${sync.error}`
        : sync.lastSyncedAt
          ? `Synced ${ago(sync.lastSyncedAt)}${mb ? ` · ${sync.usage!.items} items, ${mb}` : ""}`
          : "Not synced yet.";
  return (
    <Row
      title="Account sync"
      hint={`Your chats, projects, memories and settings are saved to your account, encrypted, and kept the same on every device you sign in on. Private and shared chats are not included. ${state}${
        sync.tooBig ? ` ${sync.tooBig} chat${sync.tooBig === 1 ? " is" : "s are"} too big to sync and stay only in this browser.` : ""
      }`}
    >
      <button type="button" onClick={() => void sync.syncNow()} disabled={sync.status === "syncing"} className={`${secondaryBtn} disabled:opacity-40`}>
        Sync now
      </button>
    </Row>
  );
}

/** Shown when a team's managed policy is in force (desktop app, docs/product/desktop.md#managed-policy): what it fixes. */
function ManagedPolicyRow() {
  const { policy, path } = useManagedPolicy();
  if (!policy) return null;
  const lines = policy.error
    ? [policy.error]
    : [
        policy.modes && `Permission modes: ${policy.modes.join(", ")}`,
        policy.sandbox === "required" && "The command sandbox is always on",
        policy.commands.deny.length > 0 && `Blocked commands: ${policy.commands.deny.join(", ")}`,
        policy.commands.allow.length > 0 && `Commands allowed without asking: ${policy.commands.allow.join(", ")}`,
        policy.tools.deny.length > 0 && `Turned-off tools: ${policy.tools.deny.join(", ")}`,
        policy.providers.allow && `Providers: ${policy.providers.allow.join(", ") || "none"}`,
        policy.providers.endpoints && `Custom endpoints: ${policy.providers.endpoints.join(", ") || "none"}`,
        policy.rules.length > 0 && `Rules (the last that matches decides): ${policy.rules.join("; ")}`,
      ].filter((l): l is string => !!l);
  // Team settings from a URL (docs/product/desktop.md#team-settings-from-a-url): where they come from and how fresh.
  const remote = policy.remote;
  if (remote) lines.push(remote.note ?? (remote.fetched ? `Fetched from ${remote.url} on ${new Date(remote.fetched).toLocaleString()}` : `From ${remote.url}`));
  return (
    <Row title="Managed by your organization" hint={<>These settings come from your admin&apos;s policy file ({path}) and can&apos;t be changed here.</>} stack>
      <ul className={`flex list-disc flex-col gap-1 pl-5 text-sm break-words ${policy.error ? "text-danger" : "text-muted"}`}>
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </Row>
  );
}
